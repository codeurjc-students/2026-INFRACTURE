# HAProxy image with a fixed entrypoint that writes the Infracture-generated configuration
# to /tmp/haproxy.cfg (writable tmpfs on a read-only root) and runs as the non-root haproxy user.
FROM haproxy:3.2.26-alpine@sha256:5893840576071e6217cd52ebdcc14f454c6f7a631056fa6f4e0f40d3cac4215b
USER root
COPY run.sh /run.sh
RUN chmod 755 /run.sh
USER haproxy
ENTRYPOINT ["/run.sh"]
