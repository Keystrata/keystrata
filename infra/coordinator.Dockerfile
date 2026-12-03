# STATUS: untested (no Docker engine on the dev machine yet)
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile && pnpm turbo run build --filter=@wi/coordinator...

FROM node:22-alpine
WORKDIR /app
COPY --from=build /app /app
USER node
WORKDIR /app/apps/coordinator
CMD ["node", "dist/main.js"]
