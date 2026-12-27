#!/usr/bin/env bash
# Anonymously inspects all four published DockerHub images and the Compose OCI artifact
# to prove public downloadability, multi-arch revision provenance, and exact digest matching (#121).

set -euo pipefail

NAMESPACE="pruizz"
TAGS=""
COMPOSE_TAGS=""
COMMIT_SHA=""
APP_DIGEST=""
DEMO_APP_DIGEST=""
LOAD_BALANCER_DIGEST=""
LOAD_GENERATOR_DIGEST=""

while [ "$#" -gt 0 ]; do
    case "$1" in
        --namespace) NAMESPACE="$2"; shift 2 ;;
        --tags) TAGS="$2"; shift 2 ;;
        --compose-tags) COMPOSE_TAGS="$2"; shift 2 ;;
        --commit-sha) COMMIT_SHA="$2"; shift 2 ;;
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

if [ -z "${COMPOSE_TAGS}" ]; then
    COMPOSE_TAGS="${TAGS}"
fi

ORIG_DOCKER_CONFIG="${DOCKER_CONFIG:-${HOME}/.docker}"
ANON_DOCKER_CONFIG="$(mktemp -d)"
trap 'rm -rf "${ANON_DOCKER_CONFIG}"' EXIT
# Preserve CLI plugins (including pinned Compose v5.8.1) while keeping config.json absent for anonymous pulls.
if [ -d "${ORIG_DOCKER_CONFIG}/cli-plugins" ]; then
    ln -s "${ORIG_DOCKER_CONFIG}/cli-plugins" "${ANON_DOCKER_CONFIG}/cli-plugins"
fi
export DOCKER_CONFIG="${ANON_DOCKER_CONFIG}"

IFS=',' read -r -a IMAGE_TAG_ARRAY <<< "${TAGS}"
IFS=',' read -r -a COMPOSE_TAG_ARRAY <<< "${COMPOSE_TAGS}"
if [ "${#IMAGE_TAG_ARRAY[@]}" -eq 0 ] || [ "${#COMPOSE_TAG_ARRAY[@]}" -eq 0 ]; then
    printf 'At least one image tag and one Compose tag must be provided.\n' >&2
    exit 1
fi
PRIMARY_TAG="${COMPOSE_TAG_ARRAY[0]}"

PRIMARY_FOUND="false"
for img_tag in "${IMAGE_TAG_ARRAY[@]}"; do
    if [ "${img_tag}" = "${PRIMARY_TAG}" ]; then
        PRIMARY_FOUND="true"
        break
    fi
done
if [ "${PRIMARY_FOUND}" != "true" ]; then
    printf 'Primary Compose tag %s must be present in image tags (%s).\n' "${PRIMARY_TAG}" "${TAGS}" >&2
    exit 1
fi

IMAGE_REPOS=(
    "infracture:${APP_DIGEST}"
    "infracture-demo-app:${DEMO_APP_DIGEST}"
    "infracture-load-balancer:${LOAD_BALANCER_DIGEST}"
    "infracture-load-generator:${LOAD_GENERATOR_DIGEST}"
)

for entry in "${IMAGE_REPOS[@]}"; do
    repo="${entry%%:*}"
    expected_digest="${entry#*:}"
    digest_ref="docker.io/${NAMESPACE}/${repo}@${expected_digest}"

    for tag in "${IMAGE_TAG_ARRAY[@]}"; do
        tag_ref="docker.io/${NAMESPACE}/${repo}:${tag}"
        printf 'Checking anonymous tag digest for %s...\n' "${tag_ref}"
        actual_digest="$(docker buildx imagetools inspect --format '{{.Manifest.Digest}}' "${tag_ref}")"
        if [ "${actual_digest}" != "${expected_digest}" ]; then
            printf 'Tag %s resolved to digest %s, expected %s.\n' "${tag_ref}" "${actual_digest}" "${expected_digest}" >&2
            exit 1
        fi
    done

    printf 'Checking anonymous multi-arch revision provenance for %s...\n' "${digest_ref}"
    images_json="$(docker buildx imagetools inspect --format '{{json .Image}}' "${digest_ref}")"
    python3 - "${images_json}" "${COMMIT_SHA}" "${digest_ref}" <<'PY'
import json
import sys

images = json.loads(sys.argv[1])
expected_sha = sys.argv[2]
ref = sys.argv[3]

for required in ("linux/amd64", "linux/arm64"):
    entry = images.get(required)
    if entry is None and required == "linux/arm64":
        entry = images.get("linux/arm64/v8")
    if entry is None:
        raise SystemExit(f"Missing platform {required} in {ref}; found: {sorted(images.keys())}")
    labels = (entry.get("config") or {}).get("Labels") or {}
    actual_sha = labels.get("org.opencontainers.image.revision")
    if actual_sha != expected_sha:
        raise SystemExit(
            f"Platform {required} of {ref} has revision {actual_sha!r}, expected {expected_sha!r}"
        )
PY
done

MAILPIT_IMAGE=""
for tag in "${COMPOSE_TAG_ARRAY[@]}"; do
    compose_ref="oci://docker.io/${NAMESPACE}/infracture-compose:${tag}"
    printf 'Checking anonymous Compose OCI artifact %s...\n' "${compose_ref}"
    compose_json="$(docker compose -f "${compose_ref}" config --format json)"
    tag_mailpit_image="$(python3 - \
        "${compose_json}" \
        "${NAMESPACE}" \
        "${PRIMARY_TAG}" \
        "${COMMIT_SHA}" \
        "${APP_DIGEST}" \
        "${DEMO_APP_DIGEST}" \
        "${LOAD_BALANCER_DIGEST}" \
        "${LOAD_GENERATOR_DIGEST}" <<'PY'
import json
import re
import sys

cfg = json.loads(sys.argv[1])
ns, primary_tag, expected_sha, d_app, d_demo, d_lb, d_lg = sys.argv[2:9]

prov = cfg.get("x-infracture-provenance") or {}
if prov.get("commit") != expected_sha:
    raise SystemExit(f"Compose provenance commit {prov.get('commit')!r} != {expected_sha!r}")
if prov.get("tag") != primary_tag:
    raise SystemExit(f"Compose provenance tag {prov.get('tag')!r} != {primary_tag!r}")

services = cfg.get("services") or {}
svc = services.get("infracture") or {}
expected_app = f"{ns}/infracture:{primary_tag}@{d_app}"
if svc.get("image") != expected_app:
    raise SystemExit(f"Compose app image {svc.get('image')!r} != {expected_app!r}")

env = svc.get("environment") or {}
expected_envs = {
    "INFRACTURE_EXECUTION_HTTP_SERVICE_IMAGE": f"{ns}/infracture-demo-app:{primary_tag}@{d_demo}",
    "INFRACTURE_EXECUTION_LOAD_BALANCER_IMAGE": f"{ns}/infracture-load-balancer:{primary_tag}@{d_lb}",
    "INFRACTURE_EXECUTION_LOAD_GENERATOR_IMAGE": f"{ns}/infracture-load-generator:{primary_tag}@{d_lg}",
}
for key, expected_val in expected_envs.items():
    actual_val = env.get(key)
    if actual_val != expected_val:
        raise SystemExit(f"Compose {key}={actual_val!r} != {expected_val!r}")

mail_svc = services.get("platform-mail")
if mail_svc is not None:
    mail_image = mail_svc.get("image") or ""
    if not re.fullmatch(r"axllent/mailpit:v[0-9]+\.[0-9]+\.[0-9]+@sha256:[0-9a-f]{64}", mail_image):
        raise SystemExit(f"Compose platform-mail image must be digest-pinned Mailpit, got {mail_image!r}")
    ports = mail_svc.get("ports") or []
    if len(ports) != 1:
        raise SystemExit(f"Compose platform-mail must publish only the localhost Web UI port, got {ports!r}")
    port = ports[0]
    if port.get("host_ip") != "127.0.0.1" or int(port.get("target", -1)) != 8025:
        raise SystemExit(f"Compose platform-mail port must bind 127.0.0.1 -> 8025, got {port!r}")
    depends_on = svc.get("depends_on") or {}
    if isinstance(depends_on, dict) and "platform-mail" in depends_on:
        raise SystemExit("Compose infracture service must not depend_on platform-mail")
    if isinstance(depends_on, list) and "platform-mail" in depends_on:
        raise SystemExit("Compose infracture service must not depend_on platform-mail")
    expected_mail_envs = {
        "INFRACTURE_MAIL_HOST": "platform-mail",
        "INFRACTURE_MAIL_PORT": "1025",
        "INFRACTURE_MAIL_ENCRYPTION": "none",
        "INFRACTURE_MAIL_USERNAME": "",
        "INFRACTURE_MAIL_PASSWORD": "",
        "INFRACTURE_MAIL_FROM": "no-reply@infracture.local",
        "INFRACTURE_MAIL_FROM_NAME": "Infracture",
    }
    for key, expected_val in expected_mail_envs.items():
        if key not in env:
            raise SystemExit(f"Compose infracture environment missing {key}")
        actual_val = "" if env.get(key) is None else str(env.get(key))
        if actual_val != expected_val:
            raise SystemExit(f"Compose {key}={actual_val!r} != {expected_val!r}")
    print(mail_image)
PY
)"
    if [ -n "${tag_mailpit_image}" ]; then
        if [ -n "${MAILPIT_IMAGE}" ] && [ "${MAILPIT_IMAGE}" != "${tag_mailpit_image}" ]; then
            printf 'Compose tags disagree on platform-mail image: %s vs %s\n' "${MAILPIT_IMAGE}" "${tag_mailpit_image}" >&2
            exit 1
        fi
        MAILPIT_IMAGE="${tag_mailpit_image}"
    fi
done

if [ -n "${MAILPIT_IMAGE}" ]; then
    mailpit_ref="docker.io/${MAILPIT_IMAGE}"
    printf 'Checking anonymous multi-arch platforms for %s...\n' "${mailpit_ref}"
    mailpit_images_json="$(docker buildx imagetools inspect --format '{{json .Image}}' "${mailpit_ref}")"
    python3 - "${mailpit_images_json}" "${mailpit_ref}" <<'PY'
import json
import sys

images = json.loads(sys.argv[1])
ref = sys.argv[2]

for required in ("linux/amd64", "linux/arm64"):
    entry = images.get(required)
    if entry is None and required == "linux/arm64":
        entry = images.get("linux/arm64/v8")
    if entry is None:
        raise SystemExit(f"Missing platform {required} in {ref}; found: {sorted(images.keys())}")
PY
fi

printf 'Anonymous verification succeeded for all 5 DockerHub artifacts.\n'
