# syntax=docker/dockerfile:1@sha256:4edf897a3ffa55b89f906fc8cc78afdb3f1834cc9c7083565e611a8a7d5fe99e
# The two production images (plan P8.2), built by CI from the repository root, never on a
# development machine (which has no Docker):
#   docker build -f tools/infra/Dockerfile --target gateway -t vcoa-gateway .
#   docker build -f tools/infra/Dockerfile --target worker  -t vcoa-worker  .
# The apps run from their TypeScript sources under Node's type stripping, as `pnpm start` does;
# only the console and the verifier are built, by Vite. The verifier's build hash is printed, so a
# deployment can be checked against the published one (spec 9.4).
#
# Base images are pinned by digest as well as tag: a tag can be moved by whoever controls it, a
# digest cannot (docs/security.md). To update one, read the multi-platform index digest of the new
# tag from the registry, as tools/infra/README.md says, and change both here.

ARG NODE_IMAGE=node:24.12.0-bookworm-slim@sha256:7326fb2dbdce998edd72140946851be64ef4a643e8715e138ca467e8e9d92c99

FROM ${NODE_IMAGE} AS base
ENV CI=true PNPM_HOME=/pnpm
RUN corepack enable
WORKDIR /app

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @vcoa/verifier --filter @vcoa/console build \
  && node -e "console.log('verifier build hash', require('./apps/verifier/dist/build.json').hash)"
RUN pnpm prune --prod

FROM base AS runtime
COPY --from=build --chown=node:node /app /app
USER node
ENV NODE_ENV=production

FROM runtime AS gateway
EXPOSE 8787
CMD ["node", "--conditions=source", "apps/gateway/src/main.ts"]

FROM runtime AS worker
CMD ["node", "--conditions=source", "apps/worker/src/main.ts"]
