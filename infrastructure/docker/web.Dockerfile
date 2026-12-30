# ScaleOs web image — build from the repository root:
#   docker build -f infrastructure/docker/web.Dockerfile -t scaleos/web .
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
COPY apps/console/package.json apps/console/
RUN pnpm install --frozen-lockfile --ignore-scripts

FROM deps AS build
COPY . .
ARG NEXT_PUBLIC_APP_NAME="ScaleOs"
ARG NEXT_PUBLIC_API_BASE_URL="/api/v1"
ENV NEXT_PUBLIC_APP_NAME=$NEXT_PUBLIC_APP_NAME
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
RUN pnpm --filter @scaleos/ui... build && pnpm --filter @scaleos/web build

FROM base AS runtime
ENV NODE_ENV=production
ENV PORT=3000
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 3000
CMD ["pnpm", "--filter", "@scaleos/web", "start"]
