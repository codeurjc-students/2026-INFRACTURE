#!/bin/sh
# Fixed entrypoint for Infracture Load Balancer containers: writes the Infracture-generated
# HAProxy configuration into /tmp (tmpfs) and execs HAProxy as PID 1.
set -eu

if [ -z "${HAPROXY_CONFIG:-}" ]; then
  echo "HAPROXY_CONFIG is required" >&2
  exit 1
fi

CONFIG_FILE="/tmp/haproxy.cfg"
printf '%s\n' "$HAPROXY_CONFIG" > "$CONFIG_FILE"
exec haproxy -db -f "$CONFIG_FILE"
