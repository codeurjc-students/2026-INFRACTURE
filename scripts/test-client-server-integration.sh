#!/usr/bin/env bash

set -Eeuo pipefail

if (( $# > 1 )) || [[ "${1:-}" != "" && "${1:-}" != "--serve" ]]; then
  printf 'Usage: %s [--serve]\n' "$0" >&2
  exit 2
fi

SCRIPT_DIRECTORY="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPOSITORY_ROOT="$(cd -- "${SCRIPT_DIRECTORY}/.." && pwd)"
BACKEND_DIRECTORY="${REPOSITORY_ROOT}/backend"
FRONTEND_DIRECTORY="${REPOSITORY_ROOT}/frontend"
BACKEND_URL="http://127.0.0.1:8081"
MAILPIT_URL="http://127.0.0.1:18025"
TEMPORARY_DIRECTORY="$(mktemp -d)"
BACKEND_LOG="${TEMPORARY_DIRECTORY}/backend.log"
JWT_SIGNING_KEY_FILE="${TEMPORARY_DIRECTORY}/jwt-signing.key"
RESTART_COOKIES_FILE="${TEMPORARY_DIRECTORY}/restart-session.json"
BACKEND_PID=""
EXAMPLES_PASSWORD="A disposable example password 2026!"

log() {
  printf '[integration-test] %s\n' "$1"
}

fail() {
  printf '[integration-test] Error: %s\n' "$1" >&2
  exit 1
}

show_backend_log() {
  printf '[integration-test] Backend log:\n' >&2
  tail -n 240 "${BACKEND_LOG}" >&2
}

cleanup() {
  local exit_code=$?

  trap - EXIT INT TERM
  set +e

  if [[ -n "${BACKEND_PID}" ]] && kill -0 "${BACKEND_PID}" >/dev/null 2>&1; then
    log "Stopping Spring Boot and its disposable PostgreSQL, storage and Mailpit containers"
    kill "${BACKEND_PID}" >/dev/null 2>&1
    wait "${BACKEND_PID}" >/dev/null 2>&1
  fi

  rm -f "${BACKEND_LOG}" "${JWT_SIGNING_KEY_FILE}" "${RESTART_COOKIES_FILE}"
  rmdir "${TEMPORARY_DIRECTORY}" 2>/dev/null

  exit "${exit_code}"
}

handle_signal() {
  exit 130
}

wait_for_backend() {
  local attempts=0
  local maximum_attempts=120

  log "Waiting for Spring Boot and Flyway at ${BACKEND_URL}"

  until curl --fail --silent --show-error \
    "${BACKEND_URL}/actuator/health/readiness" >/dev/null 2>&1; do
    if ! kill -0 "${BACKEND_PID}" >/dev/null 2>&1; then
      wait "${BACKEND_PID}" || true
      show_backend_log
      fail "Backend startup failed before becoming healthy."
    fi

    attempts=$((attempts + 1))
    if ((attempts >= maximum_attempts)); then
      show_backend_log
      fail "Backend startup exceeded ${maximum_attempts} seconds."
    fi

    sleep 1
  done
}

trap cleanup EXIT
trap handle_signal INT TERM

command -v docker >/dev/null 2>&1 || fail "Docker is required."
command -v curl >/dev/null 2>&1 || fail "curl is required."
docker info >/dev/null 2>&1 || fail "Docker is not running."
[[ -x "${BACKEND_DIRECTORY}/mvnw" ]] || fail "backend/mvnw is not executable."
[[ -x "${FRONTEND_DIRECTORY}/node_modules/.bin/vitest" ]] ||
  fail "Frontend dependencies are missing. Run npm ci in frontend first."

if curl --silent --output /dev/null --connect-timeout 1 "${BACKEND_URL}"; then
  fail "Port 8081 is already serving another process."
fi
if curl --silent --output /dev/null --connect-timeout 1 "${MAILPIT_URL}"; then
  fail "Port 18025 is already serving another process."
fi

# Each start has its own disposable database and Mailpit inbox. Settings are fixed here, never taken from .env.
start_backend() {
  log "Starting Spring Boot with Testcontainers PostgreSQL, image storage and Mailpit (examples: $1)"
  (
    cd "${BACKEND_DIRECTORY}"
    export INFRACTURE_EXAMPLES="$1"
    export INFRACTURE_EXAMPLES_PASSWORD="${EXAMPLES_PASSWORD}"
    exec ./mvnw \
      -Dspring-boot.run.main-class=es.codeurjc.infracture.TestInfractureBackendApplication \
      -Dspring-boot.run.profiles=integration-test \
      "-Dspring-boot.run.arguments=--infracture.security.jwt.signing-key-path=${JWT_SIGNING_KEY_FILE}" \
      spring-boot:test-run
  ) >"${BACKEND_LOG}" 2>&1 &
  BACKEND_PID=$!

  wait_for_backend
}

stop_backend() {
  kill "${BACKEND_PID}" >/dev/null 2>&1 || true
  wait "${BACKEND_PID}" >/dev/null 2>&1 || true
  BACKEND_PID=""
  for _ in {1..30}; do
    if ! curl --silent --output /dev/null --connect-timeout 1 "${BACKEND_URL}" &&
      ! curl --silent --output /dev/null --connect-timeout 1 "${MAILPIT_URL}"; then
      return 0
    fi
    sleep 1
  done
  fail "The backend did not release ports 8081 and 18025."
}

run_client() {
  log "Running the real frontend client (examples: $1)"
  (
    cd "${FRONTEND_DIRECTORY}"
    INFRACTURE_EXAMPLES="$1" \
      INFRACTURE_RESTART_COOKIES_FILE="${RESTART_COOKIES_FILE}" \
      npm run test:integration
  )
}

if [[ "${1:-}" == "--serve" ]]; then
  log "Building the application that the backend serves"
  (cd "${FRONTEND_DIRECTORY}" && npm run build >/dev/null)
  export INFRACTURE_STATIC_DIR="${FRONTEND_DIRECTORY}/build/client"
fi

start_backend off

if [[ "${1:-}" == "--serve" ]]; then
  log "Backend ready for browser tests at ${BACKEND_URL}"
  wait "${BACKEND_PID}"
  exit $?
fi

run_client off
stop_backend
start_backend load
run_client load
