FROM docker.io/library/node:24-bookworm-slim@sha256:be8204d4bd327363357f532187b752ff62759c31bedf98e9e18fc08c9cbd605c
ARG APP
ADD app.tgz /opt/
RUN case "$APP" in \
      gateway) state=.agent-gateway-server; bin=gateway ;; \
      daemon) state=.agent-gateway; bin=agent-gateway-daemon ;; \
      *) exit 1 ;; \
    esac && install -d -m 0700 -o node -g node "/home/node/$state" \
    && ln -s /opt/package/dist/index.mjs "/usr/local/bin/$bin"
USER node
ENTRYPOINT ["node", "/opt/package/dist/index.mjs"]
