#!/usr/bin/env bash
# Validates channel/tag/SHA invariants for the shared distribution publication workflow (#121, #122).

set -euo pipefail

CHANNEL=""
SOURCE_BRANCH=""
COMMIT_SHA=""
TAGS=""
GITHUB_OUTPUT_FILE=""

while [ "$#" -gt 0 ]; do
    case "$1" in
        --channel) CHANNEL="$2"; shift 2 ;;
        --source-branch) SOURCE_BRANCH="$2"; shift 2 ;;
        --commit-sha) COMMIT_SHA="$2"; shift 2 ;;
        --tags) TAGS="$2"; shift 2 ;;
        --github-output) GITHUB_OUTPUT_FILE="$2"; shift 2 ;;
        *)
            printf 'Unknown option: %s\n' "$1" >&2
            exit 2
            ;;
    esac
done

python3 - "${CHANNEL}" "${SOURCE_BRANCH}" "${COMMIT_SHA}" "${TAGS}" "${GITHUB_OUTPUT_FILE}" <<'PY'
import re
import sys

channel, source_branch, commit_sha, tags_raw, github_output = sys.argv[1:6]

if not re.fullmatch(r"[0-9a-f]{40}", commit_sha):
    raise SystemExit(f"commit_sha must be a 40-character lowercase hex SHA, got: {commit_sha!r}")

if not source_branch or any(ord(ch) < 32 or ord(ch) == 127 for ch in source_branch):
    raise SystemExit("source_branch must be a non-empty string without control characters.")

tags = [t.strip() for t in tags_raw.split(",") if t.strip()]
if not tags or len(tags) != len(tags_raw.split(",")):
    raise SystemExit(f"tags must be a non-empty comma-separated list without blank entries: {tags_raw!r}")

if len(set(tags)) != len(tags):
    raise SystemExit(f"tags must not contain duplicates: {tags_raw!r}")

oci_tag_re = re.compile(r"^[a-zA-Z0-9_][a-zA-Z0-9._-]{0,127}$")
for tag in tags:
    if not oci_tag_re.fullmatch(tag):
        raise SystemExit(f"Invalid OCI tag: {tag!r}")

if channel == "manual":
    if len(tags) != 1:
        raise SystemExit(f"Manual channel must publish exactly one tag, got: {tags}")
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
    if tags != ["dev"]:
        raise SystemExit(f"Dev channel must publish strictly the single tag 'dev', got: {tags}")
    compose_source = "docker/docker-compose-dev.yml"
else:
    raise SystemExit(f"Unsupported distribution channel: {channel!r}")

primary_tag = tags[0]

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
        fh.write(f"compose_source={compose_source}\n")
        fh.write(f"app_refs={app_refs}\n")
        fh.write(f"demo_app_refs={demo_app_refs}\n")
        fh.write(f"load_balancer_refs={load_balancer_refs}\n")
        fh.write(f"load_generator_refs={load_generator_refs}\n")
        fh.write(f"branch_label<<__INFRACTURE_EOF__\n{branch_label}\n__INFRACTURE_EOF__\n")
else:
    print(f"primary_tag={primary_tag}")
    print(f"compose_source={compose_source}")
    print(f"app_refs={app_refs}")
    print(f"demo_app_refs={demo_app_refs}")
    print(f"load_balancer_refs={load_balancer_refs}")
    print(f"load_generator_refs={load_generator_refs}")
    print(f"branch_label={branch_label}")
PY
