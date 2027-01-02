# Production image for the ECS Fargate service behind the load balancer. It
# runs the standalone server that `output: "standalone"` in next.config.ts
# produces. CI builds, runs and scans it in .github/workflows/container-image.yml.
#
# The build reads no setting of any environment, so every environment runs the
# same image. NEXT_DEPLOYMENT_ID, the commit SHA, is its only build argument.
# Settings and secrets are runtime environment only; none enters a layer.
# medplum/manifest.json is compiled in: the server writes only to a Medplum
# project that has the definitions this image was built with.
#
# The container runs with a read-only root filesystem. The server writes only
# to the two VOLUME paths at the end of this file.

# Node 24 matches .nvmrc and CI. The digest pins the multi-platform index, and
# production runs its linux/arm64 image.
FROM node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS base
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# Continues from deps, so node_modules is not copied between stages.
FROM deps AS build
COPY . .
# Next compiles the deployment ID into the server and marks pages and asset
# URLs with it. A client that navigates from an older deployment during a
# rolling deploy gets a full reload instead of a mix of old and new assets.
# The server keeps the value from this build; a runtime NEXT_DEPLOYMENT_ID
# does not change it. Unset builds without a deployment ID.
ARG NEXT_DEPLOYMENT_ID
RUN npm run build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0
# The server needs only node. Dropping the package managers removes their
# bundled dependencies from the image and from the vulnerability scan.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg
# Application files stay root-owned, so the server cannot rewrite its own
# code. It writes only to .next/cache (the image optimizer's cache) and /tmp.
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/public ./public
COPY --from=build /app/.next/static ./.next/static
RUN mkdir -p .next/cache && chown node:node .next/cache
# The only writable paths under a read-only root filesystem. A volume starts
# with the image's contents and ownership, so node can write to both. On
# Fargate, the task definition's mountPoints must use exactly these
# containerPath values for that copy to happen.
VOLUME ["/app/.next/cache", "/tmp"]
USER node
EXPOSE 3000
# ECS reads its own container health check from the task definition, and the
# load balancer probes /api/health directly; this one serves `docker run`.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.js"]
