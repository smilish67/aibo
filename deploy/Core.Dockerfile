FROM node:22-bookworm-slim AS shell
WORKDIR /aibo
COPY .gitignore .gitattributes .dockerignore .prettierrc.json AGENTS.md LICENSE NOTICE.md README.md compose.yaml package.json package-lock.json tsconfig.json ./
COPY .agents/skills/apple-design .agents/skills/apple-design
COPY LICENSES LICENSES
COPY deploy deploy
COPY scripts scripts
COPY tests tests
COPY docs docs
COPY packages packages
COPY apps apps
RUN npm ci --ignore-scripts --no-fund --no-audit \
    && npm run build --if-present -w @aibo/canvas-bridge \
    && npm run build --if-present -w @aibo/desktop -w @aibo/mobile \
    && mkdir -p apps/desktop/dist apps/mobile/dist

FROM node:24-bookworm-slim
WORKDIR /aibo
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/browsers
COPY package.json package-lock.json ./
COPY apps/core/package.json apps/core/
COPY packages/protocol/package.json packages/protocol/
COPY packages/adapters/package.json packages/adapters/
COPY packages/words/package.json packages/words/
RUN npm ci --omit=dev --workspace=@aibo/core --workspace=@aibo/protocol --workspace=@aibo/adapters --workspace=@aibo/words --no-fund --no-audit && npm cache clean --force
RUN node_modules/.bin/playwright install --with-deps --only-shell chromium \
    && find /var/lib/apt/lists -type f -delete
COPY apps/core apps/core
COPY packages/protocol packages/protocol
COPY packages/adapters packages/adapters
COPY packages/words packages/words
COPY --from=shell /aibo/apps/desktop/dist apps/desktop/dist
COPY --from=shell /aibo/apps/mobile/dist apps/mobile/dist
RUN mkdir -p /data/characters /data/arcadia && chown -R node:node /data
USER node
CMD ["node", "--import", "tsx", "apps/core/src/main.ts"]
