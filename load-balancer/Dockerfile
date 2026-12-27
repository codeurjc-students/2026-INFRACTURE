# HAProxy image with a fixed entrypoint that writes the Infracture-generated configuration
# to /tmp/haproxy.cfg (writable tmpfs on a read-only root) and runs as the non-root haproxy user.
FROM haproxy:3.2.29-alpine@sha256:b0277d2d1dd31051fc74fe5f81b3ed1c9df10046b43a5ec3cf7eb3ce1e7a7d62
USER root
COPY run.sh /run.sh
RUN chmod 755 /run.sh
USER haproxy
ENTRYPOINT ["/run.sh"]
