#!/usr/bin/env bash
# Starts the containerized platform for the execution browser test and keeps it up until
# Playwright stops it. It runs as its own Compose project with its own database and
# instance id, so the developer's data and experiments are never touched.

set -Eeuo pipefail

SCRIPT_DIRECTORY="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPOSITORY_ROOT="$(cd -- "${SCRIPT_DIRECTORY}/.." && pwd)"
PROJECT="infracture-e2e"
BACKEND_URL="http://127.0.0.1:8080"

log() {
  printf '[execution-test] %s\n' "$1"
}

fail() {
  printf '[execution-test] Error: %s\n' "$1" >&2
  exit 1
}

# Disposable values: the database is removed with the project at the end.
export INFRACTURE_INSTANCE_ID="e2e"
export INFRACTURE_ADMIN_USERNAME="e2e_admin"
export INFRACTURE_ADMIN_EMAIL="e2e.admin@example.test"
export INFRACTURE_ADMIN_DISPLAY_NAME="Test admin"
export INFRACTURE_ADMIN_PASSWORD="A disposable e2e admin password 2026!"
export INFRACTURE_EXAMPLES="load"
export INFRACTURE_EXAMPLES_PASSWORD="A disposable e2e example password 2026!"
# Override any real SMTP settings from the developer's .env so tests always use the disposable Mailpit service.
export INFRACTURE_MAIL_HOST="platform-mail"
export INFRACTURE_MAIL_PORT="1025"
export INFRACTURE_MAIL_ENCRYPTION="none"
export INFRACTURE_MAIL_USERNAME=""
export INFRACTURE_MAIL_PASSWORD=""
export INFRACTURE_MAIL_FROM="no-reply@infracture.local"
export INFRACTURE_MAIL_FROM_NAME="Infracture"
export INFRACTURE_MAIL_UI_PORT="${INFRACTURE_MAIL_UI_PORT:-18026}"

COMPOSE=(docker compose -p "${PROJECT}" --project-directory "${REPOSITORY_ROOT}"
  -f "${REPOSITORY_ROOT}/compose.yaml" --profile app)

cleanup() {
  trap - EXIT INT TERM
  set +e
  log "Removing the ${PROJECT} project, its database and any experiment left by label"
  "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1
  for kind in container network volume; do
    ids="$(docker "${kind}" ls -q $([[ "${kind}" == container ]] && echo --all) \
      --filter "label=io.infracture.instance=${INFRACTURE_INSTANCE_ID}")"
    [[ -n "${ids}" ]] && docker "${kind}" rm -f ${ids} >/dev/null 2>&1
  done
}

trap cleanup EXIT
trap 'exit 130' INT TERM

command -v docker >/dev/null 2>&1 || fail "Docker is required."
docker info >/dev/null 2>&1 || fail "Docker is not running."
if curl --silent --output /dev/null --connect-timeout 1 "${BACKEND_URL}"; then
  fail "Port 8080 is already serving another process. Stop the development backend first."
fi

# Everything is downloaded here, so a slow or failed download never counts as the start of an experiment.
# The output goes to stderr, the only one that Playwright shows.
retry() {
  local output
  for _ in 1 2 3; do
    output="$("$@" 2>&1)" && return
    printf '[execution-test] Failed: %s\n%s\n' "$*" "$(tail -n 40 <<<"${output}")" >&2
    sleep 5
  done
  return 1
}

pull() {
  docker image inspect "$1" >/dev/null 2>&1 || retry docker pull --quiet "$1"
}

log "Building the images and pulling the ones of the experiments"
builds=(load-generator load-balancer)
jobs=()
# CI builds the two images that use Maven once and loads them on each machine.
if [[ "${INFRACTURE_E2E_IMAGES:-}" != prebuilt ]]; then
  builds+=(demo-app)
  retry "${COMPOSE[@]}" build &
  jobs+=($!)
fi
retry "${COMPOSE[@]}" pull --quiet --policy missing --ignore-buildable &
jobs+=($!)
for image in "${builds[@]}"; do
  retry docker build -t "infracture/${image}:0.1.0" "${REPOSITORY_ROOT}/${image}" &
  jobs+=($!)
done
while read -r image; do
  pull "${image}" &
  jobs+=($!)
done < <(grep -rhoE '"((postgres|redis|rabbitmq):[^"]+|ghcr\.io/shopify/toxiproxy:[^"]+)@sha256:[0-9a-f]+"' \
  "${REPOSITORY_ROOT}/backend/src/main/java" | tr -d '"'; echo "busybox:1.37")
for job in "${jobs[@]}"; do
  wait "${job}" || fail "An image of the experiment test is missing."
done

log "Starting PostgreSQL, the image storage, docker-proxy and the backend in containers"
"${COMPOSE[@]}" up -d --wait

log "Platform ready at ${BACKEND_URL}"
# Playwright sends SIGTERM when the tests end; the trap then removes everything.
while true; do
  sleep 1
done
