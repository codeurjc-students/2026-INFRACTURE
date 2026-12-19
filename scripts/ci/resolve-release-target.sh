#!/usr/bin/env bash
# Resolves and validates a release tag or dry-run candidate commit against #60 ID41 (#123).
# Delegates branch/commit/ancestry/packaging/timestamp/pom checks to resolve-manual-target.sh.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

REPO_DIR="."
EVENT_NAME=""
TAG_NAME=""
COMMIT_INPUT=""
DEFAULT_BRANCH="main"
NOW_UTC=""
GITHUB_OUTPUT_FILE=""

while [ "$#" -gt 0 ]; do
    case "$1" in
        --repo) REPO_DIR="$2"; shift 2 ;;
        --event-name) EVENT_NAME="$2"; shift 2 ;;
        --tag-name) TAG_NAME="$2"; shift 2 ;;
        --commit) COMMIT_INPUT="$2"; shift 2 ;;
        --default-branch) DEFAULT_BRANCH="$2"; shift 2 ;;
        --now) NOW_UTC="$2"; shift 2 ;;
        --github-output) GITHUB_OUTPUT_FILE="$2"; shift 2 ;;
        *)
            printf 'Unknown option: %s\n' "$1" >&2
            exit 2
            ;;
    esac
done

case "${EVENT_NAME}" in
    release|workflow_dispatch) ;;
    *)
        printf 'Release resolution requires event "release" or "workflow_dispatch", got: %s\n' "${EVENT_NAME}" >&2
        exit 1
        ;;
esac

if [[ ! "${TAG_NAME}" =~ ^[0-9]+\.[0-9]+$ ]]; then
    printf 'Release tag must follow strict X.Y format (e.g. 0.1), got: %s\n' "${TAG_NAME}" >&2
    exit 1
fi

if [ "${EVENT_NAME}" = "release" ]; then
    if [ -n "${COMMIT_INPUT}" ]; then
        printf 'Do not pass --commit on a real release event; commit SHA is derived strictly from refs/tags/%s.\n' "${TAG_NAME}" >&2
        exit 1
    fi

    TAG_REF="refs/tags/${TAG_NAME}"
    if ! git -C "${REPO_DIR}" show-ref --verify --quiet "${TAG_REF}"; then
        printf 'Release tag does not exist in repository: %s\n' "${TAG_REF}" >&2
        exit 1
    fi

    if ! TAG_COMMIT_SHA="$(git -C "${REPO_DIR}" rev-parse --verify --quiet "${TAG_REF}^{commit}")"; then
        printf 'Release tag %s does not resolve to a commit object.\n' "${TAG_REF}" >&2
        exit 1
    fi

    TARGET_BRANCH="main"
    TARGET_COMMIT="${TAG_COMMIT_SHA}"
else
    TARGET_BRANCH="${DEFAULT_BRANCH}"
    TARGET_COMMIT="${COMMIT_INPUT}"
fi

MANUAL_ARGS=(
    --repo "${REPO_DIR}"
    --branch "${TARGET_BRANCH}"
    --default-branch "${TARGET_BRANCH}"
    --commit "${TARGET_COMMIT}"
)
if [ -n "${NOW_UTC}" ]; then
    MANUAL_ARGS+=(--now "${NOW_UTC}")
fi

MANUAL_OUT="$("${SCRIPT_DIR}/resolve-manual-target.sh" "${MANUAL_ARGS[@]}")"
RESOLVED_SHA="$(printf '%s\n' "${MANUAL_OUT}" | awk -F= '$1 == "commit_sha" { sub(/^[^=]*=/, ""); print; exit }')"
BUILD_DATE="$(printf '%s\n' "${MANUAL_OUT}" | awk -F= '$1 == "build_date" { sub(/^[^=]*=/, ""); print; exit }')"
POM_VERSION="$(printf '%s\n' "${MANUAL_OUT}" | awk -F= '$1 == "app_version" { sub(/^[^=]*=/, ""); print; exit }')"

if ! git -C "${REPO_DIR}" cat-file -e "${RESOLVED_SHA}:frontend/package.json" 2>/dev/null; then
    printf 'Commit %s is incompatible with release packaging: missing frontend/package.json.\n' "${RESOLVED_SHA}" >&2
    exit 1
fi

PACKAGE_JSON="$(git -C "${REPO_DIR}" show "${RESOLVED_SHA}:frontend/package.json")"
COMPOSE_YAML="$(git -C "${REPO_DIR}" show "${RESOLVED_SHA}:docker/docker-compose.yml")"

python3 - "${TAG_NAME}" "${POM_VERSION}" "${PACKAGE_JSON}" "${COMPOSE_YAML}" "${RESOLVED_SHA}" <<'PY'
import json
import re
import sys

tag_name, pom_version, package_json_raw, compose_yaml, commit_sha = sys.argv[1:6]

expected_app_version = f"{tag_name}.0"

if pom_version != expected_app_version:
    raise SystemExit(
        f"Commit {commit_sha}: backend/pom.xml version {pom_version!r} does not match "
        f"release tag {tag_name!r} (expected {expected_app_version!r} per #60 ID41)."
    )

try:
    pkg = json.loads(package_json_raw)
except json.JSONDecodeError as exc:
    raise SystemExit(f"Commit {commit_sha}: invalid frontend/package.json: {exc}") from exc

pkg_version = pkg.get("version")
if not isinstance(pkg_version, str) or pkg_version != expected_app_version:
    raise SystemExit(
        f"Commit {commit_sha}: frontend/package.json version {pkg_version!r} does not match "
        f"release tag {tag_name!r} (expected {expected_app_version!r} per #60 ID41)."
    )

compose_checks = [
    (
        r"^\s*image:\s*pruizz/infracture:([^\s@]+)$",
        "pruizz/infracture",
    ),
    (
        r"^\s*INFRACTURE_EXECUTION_HTTP_SERVICE_IMAGE:\s*\$\{INFRACTURE_EXECUTION_HTTP_SERVICE_IMAGE:-pruizz/infracture-demo-app:([^}@\s]+)\}$",
        "pruizz/infracture-demo-app",
    ),
    (
        r"^\s*INFRACTURE_EXECUTION_LOAD_BALANCER_IMAGE:\s*\$\{INFRACTURE_EXECUTION_LOAD_BALANCER_IMAGE:-pruizz/infracture-load-balancer:([^}@\s]+)\}$",
        "pruizz/infracture-load-balancer",
    ),
    (
        r"^\s*INFRACTURE_EXECUTION_LOAD_GENERATOR_IMAGE:\s*\$\{INFRACTURE_EXECUTION_LOAD_GENERATOR_IMAGE:-pruizz/infracture-load-generator:([^}@\s]+)\}$",
        "pruizz/infracture-load-generator",
    ),
]

for pattern, desc in compose_checks:
    matches = re.findall(pattern, compose_yaml, flags=re.MULTILINE)
    if len(matches) != 1:
        raise SystemExit(
            f"Commit {commit_sha}: expected exactly 1 {desc} reference in docker/docker-compose.yml, found {len(matches)}."
        )
    if matches[0] != tag_name:
        raise SystemExit(
            f"Commit {commit_sha}: docker/docker-compose.yml references {desc}:{matches[0]}, "
            f"expected :{tag_name} for release tag {tag_name!r} (#60 ID41)."
        )
PY

EXPECTED_APP_VERSION="${TAG_NAME}.0"
SOURCE_REF="refs/tags/${TAG_NAME}"
IMAGE_TAGS="${EXPECTED_APP_VERSION},${TAG_NAME},latest"
COMPOSE_TAGS="${TAG_NAME},latest"

emit_kv() {
    local dest="$1"
    shift
    if [ -n "${dest}" ]; then
        printf '%s\n' "$@" >> "${dest}"
    else
        printf '%s\n' "$@"
    fi
}

emit_kv "${GITHUB_OUTPUT_FILE}" \
    "source_branch=${SOURCE_REF}" \
    "commit_sha=${RESOLVED_SHA}" \
    "app_version=${EXPECTED_APP_VERSION}" \
    "build_date=${BUILD_DATE}" \
    "image_tags=${IMAGE_TAGS}" \
    "compose_tags=${COMPOSE_TAGS}"
