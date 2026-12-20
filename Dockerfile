# syntax=docker/dockerfile:1

# --- Build ------------------------------------------------------------------
FROM node:26-alpine AS build
RUN npm install -g pnpm@11 && pnpm --version
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile
COPY apps apps
RUN pnpm -r build \
 && pnpm deploy --filter @caretaker-platform/server --prod --legacy /out \
 && cp -r apps/server/dist /out/dist \
 && cp -r apps/server/drizzle /out/drizzle \
 && cp -r apps/web/dist /out/web

# --- Run --------------------------------------------------------------------
FROM node:26-alpine
ENV NODE_ENV=production \
    PORT=8080 \
    WEB_DIR=/app/web
WORKDIR /app
COPY --from=build /out /app
USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
CMD ["node", "dist/index.js"]
