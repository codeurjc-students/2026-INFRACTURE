#!/usr/bin/env bash
# Resolves and validates an integrated main commit for automatic dev-channel publication.
# Delegates packaging/version/timestamp checks to resolve-manual-target.sh to avoid duplication.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

REPO_DIR="."
EVENT_NAME=""
SOURCE_BRANCH=""
CONCLUSION=""
COMMIT_SHA=""
NOW_UTC=""
GITHUB_OUTPUT_FILE=""

while [ "$#" -gt 0 ]; do
    case "$1" in
        --repo) REPO_DIR="$2"; shift 2 ;;
        --event-name) EVENT_NAME="$2"; shift 2 ;;
        --source-branch) SOURCE_BRANCH="$2"; shift 2 ;;
        --conclusion) CONCLUSION="$2"; shift 2 ;;
        --commit-sha) COMMIT_SHA="$2"; shift 2 ;;
        --now) NOW_UTC="$2"; shift 2 ;;
        --github-output) GITHUB_OUTPUT_FILE="$2"; shift 2 ;;
        *)
            printf 'Unknown option: %s\n' "$1" >&2
            exit 2
            ;;
    esac
done

if [ "${EVENT_NAME}" != "push" ]; then
    printf 'Dev publication requires triggering event "push", got: %s\n' "${EVENT_NAME}" >&2
    exit 1
fi

if [ "${SOURCE_BRANCH}" != "main" ]; then
    printf 'Dev publication requires branch "main", got: %s\n' "${SOURCE_BRANCH}" >&2
    exit 1
fi

if [ "${CONCLUSION}" != "success" ]; then
    printf 'Dev publication requires upstream Full CI conclusion "success", got: %s\n' "${CONCLUSION}" >&2
    exit 1
fi

if ! printf '%s' "${COMMIT_SHA}" | grep -Eq '^[0-9a-f]{40}$'; then
    printf 'commit_sha must be a 40-character lowercase hex SHA, got: %s\n' "${COMMIT_SHA}" >&2
    exit 1
fi

REMOTE_REF="refs/remotes/origin/main"
if ! git -C "${REPO_DIR}" show-ref --verify --quiet "${REMOTE_REF}"; then
    printf 'Branch main does not exist on origin.\n' >&2
    exit 1
fi

LIVE_MAIN_SHA="$(git -C "${REPO_DIR}" rev-parse --verify "${REMOTE_REF}^{commit}")"

if ! git -C "${REPO_DIR}" cat-file -e "${COMMIT_SHA}^{commit}" 2>/dev/null; then
    printf 'Commit %s does not exist in repository history.\n' "${COMMIT_SHA}" >&2
    exit 1
fi

if ! git -C "${REPO_DIR}" merge-base --is-ancestor "${COMMIT_SHA}" "${REMOTE_REF}"; then
    printf 'Commit %s does not belong to origin/main.\n' "${COMMIT_SHA}" >&2
    exit 1
fi

emit_kv() {
    local dest="$1"
    shift
    if [ -n "${dest}" ]; then
        printf '%s\n' "$@" >> "${dest}"
    else
        printf '%s\n' "$@"
    fi
}

if [ "${COMMIT_SHA}" != "${LIVE_MAIN_SHA}" ]; then
    emit_kv "${GITHUB_OUTPUT_FILE}" \
        "should_publish=false" \
        "skip_reason=superseded_by_newer_main" \
        "source_branch=main" \
        "commit_sha=${COMMIT_SHA}" \
        "current_main_sha=${LIVE_MAIN_SHA}"
    exit 0
fi

if ! git -C "${REPO_DIR}" cat-file -e "${COMMIT_SHA}:docker/docker-compose-dev.yml" 2>/dev/null; then
    printf 'Commit %s is incompatible with dev distribution packaging: missing docker/docker-compose-dev.yml.\n' "${COMMIT_SHA}" >&2
    exit 1
fi

MANUAL_ARGS=(
    --repo "${REPO_DIR}"
    --branch "main"
    --default-branch "main"
    --commit "${COMMIT_SHA}"
)
if [ -n "${NOW_UTC}" ]; then
    MANUAL_ARGS+=(--now "${NOW_UTC}")
fi

MANUAL_OUT="$("${SCRIPT_DIR}/resolve-manual-target.sh" "${MANUAL_ARGS[@]}")"
BUILD_DATE="$(printf '%s\n' "${MANUAL_OUT}" | awk -F= '$1 == "build_date" { sub(/^[^=]*=/, ""); print; exit }')"
APP_VERSION="$(printf '%s\n' "${MANUAL_OUT}" | awk -F= '$1 == "app_version" { sub(/^[^=]*=/, ""); print; exit }')"

emit_kv "${GITHUB_OUTPUT_FILE}" \
    "should_publish=true" \
    "source_branch=main" \
    "commit_sha=${COMMIT_SHA}" \
    "build_date=${BUILD_DATE}" \
    "app_version=${APP_VERSION}" \
    "current_main_sha=${LIVE_MAIN_SHA}"
