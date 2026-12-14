FROM node:24-alpine AS build

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/server/package.json ./apps/server/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY apps/worker/package.json ./apps/worker/package.json
COPY examples/typescript/package.json ./examples/typescript/package.json
COPY packages/alerts/package.json ./packages/alerts/package.json
COPY packages/cli/package.json ./packages/cli/package.json
COPY packages/contracts/package.json ./packages/contracts/package.json
COPY packages/evaluators/package.json ./packages/evaluators/package.json
COPY packages/metrics/package.json ./packages/metrics/package.json
COPY packages/sdk-typescript/package.json ./packages/sdk-typescript/package.json

RUN pnpm install --frozen-lockfile

COPY . .

RUN pnpm build

FROM build AS server

ENV NODE_ENV=production
WORKDIR /app

USER node
EXPOSE 4318

CMD ["node", "apps/server/dist/main.js"]

FROM build AS worker

ENV NODE_ENV=production
WORKDIR /app

USER node

CMD ["node", "apps/worker/dist/main.js"]

FROM nginx:alpine AS web

COPY infra/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html

EXPOSE 8080

