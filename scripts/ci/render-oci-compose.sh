#!/usr/bin/env bash
# Renders a distributable OCI docker-compose.yml pinned to one commit's image tag/digests (#121).
# Never receives registry credentials.

set -euo pipefail

SOURCE_FILE=""
OUTPUT_FILE=""
NAMESPACE="pruizz"
IMAGE_TAG=""
CHANNEL=""
BRANCH=""
COMMIT_SHA=""
BUILD_DATE=""
APP_VERSION=""
APP_DIGEST=""
DEMO_APP_DIGEST=""
LOAD_BALANCER_DIGEST=""
LOAD_GENERATOR_DIGEST=""

while [ "$#" -gt 0 ]; do
    case "$1" in
        --source) SOURCE_FILE="$2"; shift 2 ;;
        --output) OUTPUT_FILE="$2"; shift 2 ;;
        --namespace) NAMESPACE="$2"; shift 2 ;;
        --image-tag) IMAGE_TAG="$2"; shift 2 ;;
        --channel) CHANNEL="$2"; shift 2 ;;
        --branch) BRANCH="$2"; shift 2 ;;
        --commit) COMMIT_SHA="$2"; shift 2 ;;
        --build-date) BUILD_DATE="$2"; shift 2 ;;
        --app-version) APP_VERSION="$2"; shift 2 ;;
        --app-digest) APP_DIGEST="$2"; shift 2 ;;
        --demo-app-digest) DEMO_APP_DIGEST="$2"; shift 2 ;;
        --load-balancer-digest) LOAD_BALANCER_DIGEST="$2"; shift 2 ;;
        --load-generator-digest) LOAD_GENERATOR_DIGEST="$2"; shift 2 ;;
        *)
            printf 'Unknown option: %s\n' "$1" >&2
            exit 2
            ;;
    esac
done

python3 - \
    "${SOURCE_FILE}" \
    "${OUTPUT_FILE}" \
    "${NAMESPACE}" \
    "${IMAGE_TAG}" \
    "${CHANNEL}" \
    "${BRANCH}" \
    "${COMMIT_SHA}" \
    "${BUILD_DATE}" \
    "${APP_VERSION}" \
    "${APP_DIGEST}" \
    "${DEMO_APP_DIGEST}" \
    "${LOAD_BALANCER_DIGEST}" \
    "${LOAD_GENERATOR_DIGEST}" <<'PY'
import json
import pathlib
import re
import sys

(
    source_path,
    output_path,
    namespace,
    image_tag,
    channel,
    branch,
    commit_sha,
    build_date,
    app_version,
    app_digest,
    demo_app_digest,
    load_balancer_digest,
    load_generator_digest,
) = sys.argv[1:14]

for name, val in [
    ("--source", source_path),
    ("--output", output_path),
    ("--namespace", namespace),
    ("--image-tag", image_tag),
    ("--channel", channel),
    ("--branch", branch),
    ("--commit", commit_sha),
    ("--build-date", build_date),
    ("--app-version", app_version),
]:
    if not val:
        raise SystemExit(f"Missing required option: {name}")

if not re.fullmatch(r"[0-9a-f]{40}", commit_sha):
    raise SystemExit(f"Invalid full commit SHA: {commit_sha!r}")

digest_re = re.compile(r"^sha256:[0-9a-f]{64}$")
digests = {
    "infracture": app_digest,
    "demo_app": demo_app_digest,
    "load_balancer": load_balancer_digest,
    "load_generator": load_generator_digest,
}
present_digests = [d for d in digests.values() if d]
if present_digests and len(present_digests) != 4:
    raise SystemExit("Either provide all four image digests or none (dry-run).")
for key, val in digests.items():
    if val and not digest_re.fullmatch(val):
        raise SystemExit(f"Invalid digest for {key}: {val!r}")


def format_ref(repo: str, digest: str) -> str:
    base = f"{namespace}/{repo}:{image_tag}"
    return f"{base}@{digest}" if digest else base


def yaml_safe_scalar(value: str) -> str:
    # Docker Compose interpolates `${...}` even inside `x-*` extension blocks.
    # Doubling `$` prevents interpolation, and JSON-quoting guarantees valid YAML
    # for any untrusted characters (quotes, commas, colons, spaces, etc.).
    return json.dumps(value.replace("$", "$$"), ensure_ascii=False)


text = pathlib.Path(source_path).read_text(encoding="utf-8")

replacements = [
    (
        r"(^\s*image:\s*)[^\s/]+/infracture:[^\s]+$",
        lambda m: f"{m.group(1)}{format_ref('infracture', app_digest)}",
        "infracture image",
    ),
    (
        r"(^\s*INFRACTURE_EXECUTION_HTTP_SERVICE_IMAGE:\s*\$\{INFRACTURE_EXECUTION_HTTP_SERVICE_IMAGE:-)[^}]+(\}$)",
        lambda m: f"{m.group(1)}{format_ref('infracture-demo-app', demo_app_digest)}{m.group(2)}",
        "HTTP service demo image",
    ),
    (
        r"(^\s*INFRACTURE_EXECUTION_LOAD_BALANCER_IMAGE:\s*\$\{INFRACTURE_EXECUTION_LOAD_BALANCER_IMAGE:-)[^}]+(\}$)",
        lambda m: f"{m.group(1)}{format_ref('infracture-load-balancer', load_balancer_digest)}{m.group(2)}",
        "load balancer demo image",
    ),
    (
        r"(^\s*INFRACTURE_EXECUTION_LOAD_GENERATOR_IMAGE:\s*\$\{INFRACTURE_EXECUTION_LOAD_GENERATOR_IMAGE:-)[^}]+(\}$)",
        lambda m: f"{m.group(1)}{format_ref('infracture-load-generator', load_generator_digest)}{m.group(2)}",
        "load generator demo image",
    ),
]

for pattern, repl, desc in replacements:
    text, count = re.subn(pattern, repl, text, flags=re.MULTILINE)
    if count != 1:
        raise SystemExit(f"Expected exactly 1 occurrence of {desc} in {source_path}, found {count}.")

# Normalize legacy short-syntax port mapping from pre-#121 commits so
# `docker compose publish` (v5.x non-interpolated parser) accepts it.
legacy_ports_re = re.compile(
    r'^(?P<indent>\s*)ports:\n(?P=indent)  - "127\.0\.0\.1:\$\{INFRACTURE_HTTPS_PORT:-443\}:8443"$',
    flags=re.MULTILINE,
)
text = legacy_ports_re.sub(
    lambda m: (
        f"{m.group('indent')}ports:\n"
        f"{m.group('indent')}  - target: 8443\n"
        f"{m.group('indent')}    published: \"${{INFRACTURE_HTTPS_PORT:-443}}\"\n"
        f"{m.group('indent')}    host_ip: 127.0.0.1\n"
        f"{m.group('indent')}    protocol: tcp"
    ),
    text,
)

text = text.rstrip() + "\n"

provenance_lines = [
    "",
    "x-infracture-provenance:",
    f"  channel: {yaml_safe_scalar(channel)}",
    f"  branch: {yaml_safe_scalar(branch)}",
    f"  commit: {yaml_safe_scalar(commit_sha)}",
    f"  short_commit: {yaml_safe_scalar(commit_sha[:7])}",
    f"  tag: {yaml_safe_scalar(image_tag)}",
    f"  built_at: {yaml_safe_scalar(build_date)}",
    f"  app_version: {yaml_safe_scalar(app_version)}",
    "  digests:",
    f"    infracture: {yaml_safe_scalar(app_digest or 'dry-run')}",
    f"    demo_app: {yaml_safe_scalar(demo_app_digest or 'dry-run')}",
    f"    load_balancer: {yaml_safe_scalar(load_balancer_digest or 'dry-run')}",
    f"    load_generator: {yaml_safe_scalar(load_generator_digest or 'dry-run')}",
    "",
]

out = pathlib.Path(output_path)
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(text + "\n".join(provenance_lines), encoding="utf-8")
PY
