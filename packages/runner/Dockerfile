# Chek runner. Build from the repository root:  docker build -f packages/runner/Dockerfile .
FROM node:22-slim
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH NODE_ENV=production
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/runner/package.json packages/runner/
RUN pnpm install --frozen-lockfile --filter @chek/runner... --prod=false
COPY packages/core packages/core
COPY packages/runner packages/runner
COPY fixtures fixtures
WORKDIR /app/packages/runner
# State and the runner's own key live on a mounted volume so they survive redeploys.
ENV STATE_FILE=/data/runner-state.json PORT=8080
EXPOSE 8080
CMD ["pnpm", "start"]
