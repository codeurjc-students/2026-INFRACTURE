#!/usr/bin/env bash
# Verifies that a target commit SHA is still the live tip of a remote branch.
# Runs inside the serialized publish-dev lock so stale runs or "Re-run failed jobs"
# cannot move the dev channel backwards. Never uses credentials.

set -euo pipefail

REPO_URL=""
BRANCH=""
COMMIT_SHA=""

while [ "$#" -gt 0 ]; do
    case "$1" in
        --repo-url) REPO_URL="$2"; shift 2 ;;
        --branch) BRANCH="$2"; shift 2 ;;
        --commit-sha) COMMIT_SHA="$2"; shift 2 ;;
        *)
            printf 'Unknown option: %s\n' "$1" >&2
            exit 2
            ;;
    esac
done

if [ -z "${REPO_URL}" ]; then
    printf 'Repository URL (--repo-url) must not be empty.\n' >&2
    exit 1
fi

if [ -z "${BRANCH}" ]; then
    printf 'Branch (--branch) must not be empty.\n' >&2
    exit 1
fi

case "${BRANCH}" in
    refs/*)
        printf 'Pass a bare branch name, not a full ref: %s\n' "${BRANCH}" >&2
        exit 1
        ;;
esac

if ! git check-ref-format --branch "${BRANCH}" >/dev/null 2>&1; then
    printf 'Invalid branch name: %s\n' "${BRANCH}" >&2
    exit 1
fi

if ! printf '%s' "${COMMIT_SHA}" | grep -Eq '^[0-9a-f]{40}$'; then
    printf 'commit_sha must be a 40-character lowercase hex SHA, got: %s\n' "${COMMIT_SHA}" >&2
    exit 1
fi

FULL_REF="refs/heads/${BRANCH}"
if ! LS_OUT="$(GIT_TERMINAL_PROMPT=0 git ls-remote --refs "${REPO_URL}" "${FULL_REF}")"; then
    printf 'Failed to query live tip of %s from %s.\n' "${FULL_REF}" "${REPO_URL}" >&2
    exit 1
fi

LIVE_SHA="$(printf '%s\n' "${LS_OUT}" | awk -v ref="${FULL_REF}" '$2 == ref { print $1; exit }')"
if ! printf '%s' "${LIVE_SHA}" | grep -Eq '^[0-9a-f]{40}$'; then
    printf 'Could not resolve live tip of %s from %s.\n' "${FULL_REF}" "${REPO_URL}" >&2
    exit 1
fi

if [ "${LIVE_SHA}" != "${COMMIT_SHA}" ]; then
    printf 'Commit %s is no longer the live tip of %s (current tip is %s); refusing to move channel backwards.\n' \
        "${COMMIT_SHA}" "${BRANCH}" "${LIVE_SHA}" >&2
    exit 1
fi

printf 'Confirmed %s is the live tip of %s.\n' "${COMMIT_SHA}" "${BRANCH}"
