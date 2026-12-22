FROM node:24-slim AS base
RUN npm install -g pnpm@10.17.1
WORKDIR /app

FROM base AS dev
CMD ["pnpm", "--filter", "dopafit-backend", "dev"]

FROM base AS build-deps
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY backend/package.json backend/package.json
COPY mobile/package.json mobile/package.json
RUN pnpm install --frozen-lockfile

FROM build-deps AS backend-build
COPY backend backend
COPY contracts contracts
RUN pnpm --filter dopafit-backend build

# One image serves the API and the Expo Web/PWA export, so the app is same-origin
# with its API. The Web Push public key is the only value baked into the client
# bundle; it must match DOPAFIT_VAPID_PUBLIC_KEY in the backend environment, or the
# push service refuses every subscription. No secret ever enters this stage.
FROM base AS expo-build
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY mobile/package.json mobile/package.json
RUN pnpm install --frozen-lockfile --filter dopafit-mobile...
COPY contracts contracts
COPY mobile mobile
ARG EXPO_PUBLIC_VAPID_PUBLIC_KEY=""
RUN EXPO_NO_DOTENV=1 CI=1 pnpm --filter dopafit-mobile codegen --check && \
    EXPO_NO_DOTENV=1 CI=1 EXPO_PUBLIC_VAPID_PUBLIC_KEY="$EXPO_PUBLIC_VAPID_PUBLIC_KEY" \
    pnpm --filter dopafit-mobile export:web

FROM base AS prod-deps
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY backend/package.json backend/package.json
COPY mobile/package.json mobile/package.json
RUN pnpm install --prod --frozen-lockfile --filter dopafit-backend

FROM node:24-slim AS prod
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=prod-deps /app/backend/node_modules ./backend/node_modules
COPY --from=backend-build /app/backend/dist ./backend/dist
COPY --from=backend-build /app/backend/package.json ./backend/package.json
COPY --from=backend-build /app/backend/drizzle ./backend/drizzle
COPY --from=expo-build /app/mobile/dist ./public
USER node
EXPOSE 8000
CMD ["node", "backend/dist/server.js"]
