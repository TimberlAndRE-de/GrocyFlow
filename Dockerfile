FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY src ./src
COPY static ./static
COPY vite.config.ts tsconfig.json ./
RUN npm run check && npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-alpine AS runtime
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /app/build ./build
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --chown=node:node LICENSE THIRD_PARTY_NOTICES.md ./
COPY --chown=node:node src/lib/server/journal.ts ./ops/journal.ts
COPY --chown=node:node src/lib/v03.ts ./v03.ts
COPY --chown=node:node scripts/recover-operation.mjs ./scripts/recover-operation.mjs
USER node
EXPOSE 3000
CMD ["node", "build"]
