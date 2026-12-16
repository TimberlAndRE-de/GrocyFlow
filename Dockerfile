FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS dependencies
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
FROM dependencies AS build
ARG GF_BUILD_COMMIT=unavailable
ENV GF_BUILD_COMMIT=$GF_BUILD_COMMIT
COPY src ./src
COPY static ./static
COPY data ./data
COPY ops ./ops
COPY db ./db
COPY scripts/db-migrate.mts ./scripts/db-migrate.mts
COPY vite.config.ts tsconfig.json ./
RUN npm run check && npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS operator-node
FROM postgres:18@sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328 AS postgres-upstream
FROM postgres-upstream AS pg-tools
# App/operator need only client tools, never the upstream root entrypoint/gosu.
RUN apt-get update && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends passwd login.defs \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' passwd)" ge '1:4.17.5-0+deb13u1' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' login.defs)" ge '1:4.17.5-0+deb13u1' \
    && rm -rf /var/lib/apt/lists/* \
    && rm -f /usr/local/bin/gosu /usr/local/bin/docker-entrypoint.sh /usr/local/bin/docker-enforce-initdb.sh /usr/local/bin/docker-ensure-initdb.sh
FROM pg-tools AS database
# Run upstream initialization directly as postgres: no privilege-switch helper needed.
COPY --from=postgres-upstream /usr/local/bin/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chown -R postgres:postgres /var/lib/postgresql /var/run/postgresql
USER postgres
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["postgres"]
FROM pg-tools AS operator
COPY --from=operator-node /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY ops ./ops
COPY scripts/db-migrate.mts ./scripts/db-migrate.mts
COPY db ./db
COPY data ./data
COPY src/lib/server/database ./src/lib/server/database
COPY src/lib/backup-schedule.ts ./src/lib/backup-schedule.ts
COPY src/lib/backup-window.ts ./src/lib/backup-window.ts
COPY src/lib/household-day.ts ./src/lib/household-day.ts
ENTRYPOINT ["node", "ops/operator.mts"]

FROM pg-tools AS runtime
COPY --from=operator-node /usr/local/bin/node /usr/local/bin/node
RUN groupadd -g 1000 node && useradd -u 1000 -g node node
ENTRYPOINT []
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
RUN mkdir -p /data/images && chown node:node /data/images && chmod 700 /data/images
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /app/build ./build
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/package.json ./package.json
COPY --chown=node:node LICENSE THIRD_PARTY_NOTICES.md ./
COPY --chown=node:node ops/start.mjs ops/health.mjs ops/shared.mts ops/backup.mts ops/backup-status.mts ops/backup-worker.mts ops/scheduler.mts ./ops/
COPY --chown=node:node src/lib/server/database/schema.ts ./src/lib/server/database/schema.ts
COPY --chown=node:node src/lib/backup-schedule.ts ./src/lib/backup-schedule.ts
COPY --chown=node:node src/lib/backup-window.ts ./src/lib/backup-window.ts
USER node
EXPOSE 3000
CMD ["node", "ops/start.mjs"]
