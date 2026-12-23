# Local image only (never push: the optional overlay pack in mobile-assets is not redistributable).
# Built by deploy/k8s/redeploy.sh from a prepared context (local/k8s/context): bundled relay + proxy and the static client.
FROM oven/bun:1.4.3-debian
WORKDIR /app
COPY relay.js proxy.js ./
COPY www ./www
COPY mobile-assets ./mobile-assets
ARG REVISION=unknown
LABEL org.opencontainers.image.revision=$REVISION org.opencontainers.image.title=2010scape-ts-client
USER bun
CMD ["bun", "proxy.js"]
