#!/usr/bin/env bash
# Validates channel/tag/SHA invariants for the shared distribution publication workflow (#121, #122, #123).

set -euo pipefail

CHANNEL=""
SOURCE_BRANCH=""
COMMIT_SHA=""
TAGS=""
COMPOSE_TAGS=""
APP_VERSION=""
GITHUB_OUTPUT_FILE=""

while [ "$#" -gt 0 ]; do
    case "$1" in
        --channel) CHANNEL="$2"; shift 2 ;;
        --source-branch) SOURCE_BRANCH="$2"; shift 2 ;;
        --commit-sha) COMMIT_SHA="$2"; shift 2 ;;
        --tags) TAGS="$2"; shift 2 ;;
        --compose-tags) COMPOSE_TAGS="$2"; shift 2 ;;
        --app-version) APP_VERSION="$2"; shift 2 ;;
        --github-output) GITHUB_OUTPUT_FILE="$2"; shift 2 ;;
        *)
            printf 'Unknown option: %s\n' "$1" >&2
            exit 2
            ;;
    esac
done

python3 - \
    "${CHANNEL}" \
    "${SOURCE_BRANCH}" \
    "${COMMIT_SHA}" \
    "${TAGS}" \
    "${COMPOSE_TAGS}" \
    "${APP_VERSION}" \
    "${GITHUB_OUTPUT_FILE}" <<'PY'
import re
import sys

channel, source_branch, commit_sha, tags_raw, compose_tags_raw, app_version, github_output = sys.argv[1:8]

if not re.fullmatch(r"[0-9a-f]{40}", commit_sha):
    raise SystemExit(f"commit_sha must be a 40-character lowercase hex SHA, got: {commit_sha!r}")

if not source_branch or any(ord(ch) < 32 or ord(ch) == 127 for ch in source_branch):
    raise SystemExit("source_branch must be a non-empty string without control characters.")


def parse_tags(raw: str, label: str) -> list[str]:
    parts = [t.strip() for t in raw.split(",") if t.strip()]
    if not parts or len(parts) != len(raw.split(",")):
        raise SystemExit(f"{label} must be a non-empty comma-separated list without blank entries: {raw!r}")
    if len(set(parts)) != len(parts):
        raise SystemExit(f"{label} must not contain duplicates: {raw!r}")
    oci_tag_re = re.compile(r"^[a-zA-Z0-9_][a-zA-Z0-9._-]{0,127}$")
    for tag in parts:
        if not oci_tag_re.fullmatch(tag):
            raise SystemExit(f"Invalid OCI tag in {label}: {tag!r}")
    return parts


tags = parse_tags(tags_raw, "tags")
compose_tags = parse_tags(compose_tags_raw, "compose_tags") if compose_tags_raw else list(tags)

if channel == "manual":
    if len(tags) != 1:
        raise SystemExit(f"Manual channel must publish exactly one tag, got: {tags}")
    if compose_tags != tags:
        raise SystemExit(f"Manual channel requires compose_tags to equal tags, got: {compose_tags} vs {tags}")
    tag = tags[0]
    manual_re = re.compile(r"^[a-z0-9][a-z0-9._-]*-[0-9]{8}-[0-9]{6}Z-([0-9a-f]{7})$")
    match = manual_re.fullmatch(tag)
    if not match:
        raise SystemExit(
            f"Manual tag must follow <branch-name>-<YYYYMMDD-HHMMSSZ>-<7-hex-commit>, got: {tag!r}"
        )
    if match.group(1) != commit_sha[:7]:
        raise SystemExit(
            f"Manual tag short SHA ({match.group(1)}) does not match commit_sha prefix ({commit_sha[:7]})"
        )
    compose_source = "docker/docker-compose.yml"
elif channel == "dev":
    if source_branch != "main":
        raise SystemExit(f"Dev channel must publish from branch 'main', got: {source_branch!r}")
    if tags != ["dev"] or compose_tags != ["dev"]:
        raise SystemExit(f"Dev channel must publish strictly the single tag 'dev', got: tags={tags}, compose_tags={compose_tags}")
    compose_source = "docker/docker-compose-dev.yml"
elif channel == "release":
    rel_match = re.fullmatch(r"refs/tags/([0-9]+\.[0-9]+)", source_branch)
    if not rel_match:
        raise SystemExit(
            f"Release channel requires source_branch in refs/tags/<X.Y> format, got: {source_branch!r}"
        )
    release_tag = rel_match.group(1)
    expected_app_version = f"{release_tag}.0"
    if app_version != expected_app_version:
        raise SystemExit(
            f"Release channel requires app_version {expected_app_version!r} for {source_branch}, got: {app_version!r}"
        )
    expected_image_tags = [expected_app_version, release_tag, "latest"]
    expected_compose_tags = [release_tag, "latest"]
    if tags != expected_image_tags:
        raise SystemExit(
            f"Release channel requires image tags {expected_image_tags}, got: {tags}"
        )
    if compose_tags != expected_compose_tags:
        raise SystemExit(
            f"Release channel requires compose_tags {expected_compose_tags}, got: {compose_tags}"
        )
    compose_source = "docker/docker-compose.yml"
else:
    raise SystemExit(f"Unsupported distribution channel: {channel!r}")

primary_tag = compose_tags[0]
compose_tags_csv = ",".join(compose_tags)

# Buildx parses docker/build-push-action `labels` via CSV (with quote handling),
# so CSV-quoting the label preserves commas, quotes, spaces and shell metacharacters.
escaped_branch = source_branch.replace('"', '""')
branch_label = f'"es.codeurjc.infracture.branch={escaped_branch}"'

namespace = "pruizz"
app_refs = ",".join(f"docker.io/{namespace}/infracture:{t}" for t in tags)
demo_app_refs = ",".join(f"docker.io/{namespace}/infracture-demo-app:{t}" for t in tags)
load_balancer_refs = ",".join(f"docker.io/{namespace}/infracture-load-balancer:{t}" for t in tags)
load_generator_refs = ",".join(f"docker.io/{namespace}/infracture-load-generator:{t}" for t in tags)

if github_output:
    with open(github_output, "a", encoding="utf-8") as fh:
        fh.write(f"primary_tag={primary_tag}\n")
        fh.write(f"compose_tags={compose_tags_csv}\n")
        fh.write(f"compose_source={compose_source}\n")
        fh.write(f"app_refs={app_refs}\n")
        fh.write(f"demo_app_refs={demo_app_refs}\n")
        fh.write(f"load_balancer_refs={load_balancer_refs}\n")
        fh.write(f"load_generator_refs={load_generator_refs}\n")
        fh.write(f"branch_label<<__INFRACTURE_EOF__\n{branch_label}\n__INFRACTURE_EOF__\n")
else:
    print(f"primary_tag={primary_tag}")
    print(f"compose_tags={compose_tags_csv}")
    print(f"compose_source={compose_source}")
    print(f"app_refs={app_refs}")
    print(f"demo_app_refs={demo_app_refs}")
    print(f"load_balancer_refs={load_balancer_refs}")
    print(f"load_generator_refs={load_generator_refs}")
    print(f"branch_label={branch_label}")
PY
