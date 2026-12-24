FROM node:22-slim AS base
WORKDIR /app

# Install dependencies
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci

# Copy source
COPY tsconfig.json ./
COPY shared/ shared/
COPY server/ server/
COPY client/ client/

# Build shared JavaScript, server, and client assets in dependency order
RUN npm run build

# Production stage
FROM node:22-slim
WORKDIR /app

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
# Production does not need the root development-only Husky prepare hook.
RUN npm ci --omit=dev --ignore-scripts --workspace server --workspace shared

COPY --from=base /app/shared/dist/ shared/dist/
COPY --from=base /app/server/dist/ server/dist/
COPY --from=base /app/client/dist/ client/dist/

ENV NODE_ENV=production
ENV TENSHU_PORT=3001
EXPOSE 3001

CMD ["node", "server/dist/index.js"]
