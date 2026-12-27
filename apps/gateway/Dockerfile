FROM node:24.21.0-bookworm-slim@sha256:51b1100cc2a83d370c6a60952e3f2989c8a43159d0e38586e090f3b3326efefd AS runtime
RUN set -eu; mkdir -p /runtime/usr/local/bin; cp -L /usr/local/bin/node /runtime/usr/local/bin/node; \
    ldd /usr/local/bin/node > /libraries; \
    ! grep -q 'not found' /libraries; \
    awk '/=> \/|^\s*\// { for (i=1;i<=NF;i++) if ($i ~ /^\//) print $i }' /libraries > /paths; \
    test -s /paths; \
    while read -r library; do mkdir -p "/runtime$(dirname "$library")"; cp -L "$library" "/runtime$library"; done < /paths; \
    mkdir -p /runtime/lib64; cp -L /lib64/ld-linux-x86-64.so.2 /runtime/lib64/ld-linux-x86-64.so.2
FROM scratch
COPY --from=runtime /runtime/ /
COPY index.mjs /app/index.mjs
ENV PATH=/usr/local/bin
WORKDIR /app
USER 65532:65532
RUN ["/usr/local/bin/node", "--version"]
LABEL org.opencontainers.image.revision="__REVISION__"
ENTRYPOINT ["/usr/local/bin/node", "/app/index.mjs"]
