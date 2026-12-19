#!/usr/bin/env bash
# Verifies that a remote release tag still peels to commit_sha and is not superseded by a
# numerically higher X.Y release tag, preventing older re-runs from moving latest backwards (#123).
# Runs inside the serialized publish-release lock without registry credentials.

set -euo pipefail

REPO_URL=""
TAG=""
COMMIT_SHA=""

while [ "$#" -gt 0 ]; do
    case "$1" in
        --repo-url) REPO_URL="$2"; shift 2 ;;
        --tag) TAG="$2"; shift 2 ;;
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

if [[ ! "${TAG}" =~ ^[0-9]+\.[0-9]+$ ]]; then
    printf 'Release tag (--tag) must follow strict X.Y format, got: %s\n' "${TAG}" >&2
    exit 1
fi

if [[ ! "${COMMIT_SHA}" =~ ^[0-9a-f]{40}$ ]]; then
    printf 'commit_sha must be a 40-character lowercase hex SHA, got: %s\n' "${COMMIT_SHA}" >&2
    exit 1
fi

if ! LS_OUT="$(GIT_TERMINAL_PROMPT=0 git ls-remote --tags "${REPO_URL}")"; then
    printf 'Failed to query remote tags from %s.\n' "${REPO_URL}" >&2
    exit 1
fi

python3 - "${LS_OUT}" "${TAG}" "${COMMIT_SHA}" <<'PY'
import re
import sys

ls_out, target_tag, expected_sha = sys.argv[1:4]

target_ver = tuple(int(part) for part in target_tag.split("."))
target_ref = f"refs/tags/{target_tag}"
target_peeled = f"{target_ref}^{{}}"

raw_sha = None
peeled_sha = None
higher_tags = []

tag_re = re.compile(r"^refs/tags/([0-9]+\.[0-9]+)(?:\^\{\})?$")

for line in ls_out.splitlines():
    if not line.strip():
        continue
    parts = line.split()
    if len(parts) < 2:
        continue
    sha, ref = parts[0], parts[1]
    if ref == target_peeled:
        peeled_sha = sha
    elif ref == target_ref:
        raw_sha = sha

    match = tag_re.fullmatch(ref)
    if match:
        other_tag = match.group(1)
        other_ver = tuple(int(part) for part in other_tag.split("."))
        if other_ver > target_ver and other_tag not in higher_tags:
            higher_tags.append(other_tag)

live_sha = peeled_sha or raw_sha
if not live_sha or not re.fullmatch(r"[0-9a-f]{40}", live_sha):
    raise SystemExit(f"Could not resolve live remote tag {target_ref}.")

if live_sha != expected_sha:
    raise SystemExit(
        f"Remote tag {target_ref} points to {live_sha}, expected {expected_sha}; refusing to publish."
    )

if higher_tags:
    higher_sorted = sorted(higher_tags, key=lambda t: tuple(int(p) for p in t.split(".")))
    raise SystemExit(
        f"Remote repository already has higher release tag(s) {', '.join(higher_sorted)} than {target_tag}; "
        f"refusing to move latest backwards."
    )

print(f"Confirmed {target_ref} points to {expected_sha} and is the highest X.Y release tag.")
PY
