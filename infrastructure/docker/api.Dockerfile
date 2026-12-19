# ScaleOn OS API image — build from the repository root:
#   docker build -f infrastructure/docker/api.Dockerfile -t scaleon/api .
FROM node:24-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.33.2 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/types/package.json packages/types/
COPY packages/shared/package.json packages/shared/
COPY packages/validation/package.json packages/validation/
COPY packages/permissions/package.json packages/permissions/
COPY packages/ui/package.json packages/ui/
COPY database/package.json database/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --ignore-scripts

FROM deps AS build
COPY . .
RUN pnpm --filter @scaleon/database generate \
  && pnpm --filter @scaleon/api... build
RUN pnpm --filter @scaleon/api --prod deploy /pruned

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build --chown=node:node /pruned /app
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
