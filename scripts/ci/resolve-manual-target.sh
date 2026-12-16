#!/usr/bin/env bash
# Resolves and validates a branch + commit target for manual distribution builds (#121).
# Requires a full checkout (fetch-depth: 0) with refs/remotes/origin/<branch> available.

set -euo pipefail

REPO_DIR="."
BRANCH_INPUT=""
DEFAULT_BRANCH="main"
COMMIT_INPUT=""
NOW_UTC=""
GITHUB_OUTPUT_FILE=""

while [ "$#" -gt 0 ]; do
    case "$1" in
        --repo) REPO_DIR="$2"; shift 2 ;;
        --branch) BRANCH_INPUT="$2"; shift 2 ;;
        --default-branch) DEFAULT_BRANCH="$2"; shift 2 ;;
        --commit) COMMIT_INPUT="$2"; shift 2 ;;
        --now) NOW_UTC="$2"; shift 2 ;;
        --github-output) GITHUB_OUTPUT_FILE="$2"; shift 2 ;;
        *)
            printf 'Unknown option: %s\n' "$1" >&2
            exit 2
            ;;
    esac
done

TARGET_BRANCH="${BRANCH_INPUT:-${DEFAULT_BRANCH}}"

if [ -z "${TARGET_BRANCH}" ]; then
    printf 'Target branch must not be empty.\n' >&2
    exit 1
fi

case "${TARGET_BRANCH}" in
    refs/*)
        printf 'Pass a bare branch name, not a full ref: %s\n' "${TARGET_BRANCH}" >&2
        exit 1
        ;;
esac

if ! git -C "${REPO_DIR}" check-ref-format --branch "${TARGET_BRANCH}" >/dev/null 2>&1; then
    printf 'Invalid branch name: %s\n' "${TARGET_BRANCH}" >&2
    exit 1
fi

REMOTE_REF="refs/remotes/origin/${TARGET_BRANCH}"
if ! git -C "${REPO_DIR}" show-ref --verify --quiet "${REMOTE_REF}"; then
    printf 'Branch does not exist on origin: %s\n' "${TARGET_BRANCH}" >&2
    exit 1
fi

if [ -z "${COMMIT_INPUT}" ]; then
    RESOLVED_SHA="$(git -C "${REPO_DIR}" rev-parse --verify "${REMOTE_REF}^{commit}")"
else
    if ! printf '%s' "${COMMIT_INPUT}" | grep -Eq '^[0-9a-fA-F]{7,40}$'; then
        printf 'Commit must be a 7-to-40 character hexadecimal SHA: %s\n' "${COMMIT_INPUT}" >&2
        exit 1
    fi

    COMMIT_LOWER="$(printf '%s' "${COMMIT_INPUT}" | tr '[:upper:]' '[:lower:]')"
    if ! RESOLVED_SHA="$(git -C "${REPO_DIR}" rev-parse --verify --quiet "${COMMIT_LOWER}^{commit}")"; then
        printf 'Commit SHA does not exist or is ambiguous: %s\n' "${COMMIT_INPUT}" >&2
        exit 1
    fi

    # Guard against a tag or branch whose name happens to look like a short hex SHA.
    case "${RESOLVED_SHA}" in
        "${COMMIT_LOWER}"*) ;;
        *)
            printf 'Input %s resolved to a ref pointing at %s instead of a matching commit SHA.\n' "${COMMIT_INPUT}" "${RESOLVED_SHA}" >&2
            exit 1
            ;;
    esac

    if ! git -C "${REPO_DIR}" merge-base --is-ancestor "${RESOLVED_SHA}" "${REMOTE_REF}"; then
        printf 'Commit %s does not belong to branch %s.\n' "${RESOLVED_SHA}" "${TARGET_BRANCH}" >&2
        exit 1
    fi
fi

# Verify before building or publishing that the commit contains every required packaging file.
REQUIRED_PATHS=(
    "backend/pom.xml"
    "docker/Dockerfile"
    "docker/docker-compose.yml"
    "demo-app/Dockerfile"
    "load-balancer/Dockerfile"
    "load-generator/Dockerfile"
)
for rel_path in "${REQUIRED_PATHS[@]}"; do
    if ! git -C "${REPO_DIR}" cat-file -e "${RESOLVED_SHA}:${rel_path}" 2>/dev/null; then
        printf 'Commit %s is incompatible with distribution packaging: missing %s.\n' "${RESOLVED_SHA}" "${rel_path}" >&2
        exit 1
    fi
done

if [ -z "${NOW_UTC}" ]; then
    NOW_UTC="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
fi

if ! printf '%s' "${NOW_UTC}" | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'; then
    printf 'Build timestamp must be ISO-8601 UTC (YYYY-MM-DDTHH:MM:SSZ): %s\n' "${NOW_UTC}" >&2
    exit 1
fi

POM_CONTENT="$(git -C "${REPO_DIR}" show "${RESOLVED_SHA}:backend/pom.xml")"

eval_vars="$(
    python3 - "${TARGET_BRANCH}" "${RESOLVED_SHA}" "${NOW_UTC}" "${POM_CONTENT}" <<'PY'
import re
import sys
import xml.etree.ElementTree as ET

branch, sha, now_utc, pom_xml = sys.argv[1:5]

# Normalize branch into a lowercase OCI-safe slug (max 40 chars).
slug = branch.lower()
slug = re.sub(r"[^a-z0-9._-]+", "-", slug)
slug = re.sub(r"-{2,}", "-", slug)
slug = slug.strip("-._")
slug = slug[:40].strip("-._")
if not slug:
    slug = "branch"

tag_date = now_utc.replace("-", "").replace(":", "").replace("T", "-")
short_sha = sha[:7]
manual_tag = f"{slug}-{tag_date}-{short_sha}"

if not re.fullmatch(r"[a-z0-9][a-zA-Z0-9._-]{0,127}", manual_tag):
    raise SystemExit(f"Generated invalid OCI tag: {manual_tag}")

root = ET.fromstring(pom_xml)
app_version = None
for child in root:
    tag_name = child.tag.split("}", 1)[-1]
    if tag_name == "version" and child.text and child.text.strip():
        app_version = child.text.strip()
        break
if not app_version:
    raise SystemExit("Could not read project <version> from backend/pom.xml at resolved commit.")

print(f"MANUAL_TAG={manual_tag}")
print(f"APP_VERSION={app_version}")
PY
)"

MANUAL_TAG="$(printf '%s\n' "${eval_vars}" | awk -F= '$1 == "MANUAL_TAG" { print $2; exit }')"
APP_VERSION="$(printf '%s\n' "${eval_vars}" | awk -F= '$1 == "APP_VERSION" { print $2; exit }')"

emit_output() {
    local dest="$1"
    if [ -n "${dest}" ]; then
        {
            printf 'source_branch<<__INFRACTURE_EOF__\n%s\n__INFRACTURE_EOF__\n' "${TARGET_BRANCH}"
            printf 'commit_sha=%s\n' "${RESOLVED_SHA}"
            printf 'manual_tag=%s\n' "${MANUAL_TAG}"
            printf 'build_date=%s\n' "${NOW_UTC}"
            printf 'app_version=%s\n' "${APP_VERSION}"
        } >> "${dest}"
    else
        printf 'source_branch=%s\n' "${TARGET_BRANCH}"
        printf 'commit_sha=%s\n' "${RESOLVED_SHA}"
        printf 'manual_tag=%s\n' "${MANUAL_TAG}"
        printf 'build_date=%s\n' "${NOW_UTC}"
        printf 'app_version=%s\n' "${APP_VERSION}"
    fi
}

emit_output "${GITHUB_OUTPUT_FILE}"
