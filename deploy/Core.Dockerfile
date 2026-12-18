FROM node:24-bookworm-slim
WORKDIR /aibo
COPY package.json package-lock.json ./
COPY apps/core/package.json apps/core/
COPY packages/protocol/package.json packages/protocol/
COPY packages/adapters/package.json packages/adapters/
RUN npm ci --omit=dev --workspace=@aibo/core --workspace=@aibo/protocol --workspace=@aibo/adapters --no-fund --no-audit && npm cache clean --force
COPY apps/core apps/core
COPY packages/protocol packages/protocol
COPY packages/adapters packages/adapters
RUN mkdir -p /data/characters /data/arcadia && chown -R node:node /data
USER node
CMD ["node", "--import", "tsx", "apps/core/src/main.ts"]
