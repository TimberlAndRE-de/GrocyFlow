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
FROM debian:13.8-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0 AS pg-tools
# renovate: datasource=deb depName=postgresql-client-18
ARG PG_CLIENT_VERSION=18.7-1.pgdg13+5
# renovate: datasource=deb depName=libpq5
ARG LIBPQ_VERSION=18.7-1.pgdg13+2
# renovate: datasource=deb depName=postgresql-client-common
ARG PG_COMMON_VERSION=297.pgdg13+1
# renovate: datasource=deb-security depName=libc6
ARG GLIBC_VERSION=2.41-12+deb13u6
# renovate: datasource=deb-security depName=libzstd1
ARG ZSTD_VERSION=1.5.7+dfsg-1+deb13u1
COPY docker/ACCC4CF8.asc /usr/share/keyrings/postgresql.asc
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
    && echo 'deb [signed-by=/usr/share/keyrings/postgresql.asc] https://apt.postgresql.org/pub/repos/apt trixie-pgdg main' > /etc/apt/sources.list.d/pgdg.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates libstdc++6 libatomic1 passwd login.defs libc6="$GLIBC_VERSION" libc-bin="$GLIBC_VERSION" libzstd1="$ZSTD_VERSION" libpq5="$LIBPQ_VERSION" postgresql-client-common="$PG_COMMON_VERSION" postgresql-client-18="$PG_CLIENT_VERSION" \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' passwd)" ge '1:4.17.5-0+deb13u1' \
    && dpkg --compare-versions "$(dpkg-query -W -f='${Version}' login.defs)" ge '1:4.17.5-0+deb13u1' \
    && dpkg-query -W -f='${binary:Package}\t${db:Status-Status}\n' > /tmp/gf-package-state \
    && awk '$1 ~ /^postgresql-18(:|$)/ && $2 == "installed" {bad=1} END {exit bad}' /tmp/gf-package-state \
    && rm /tmp/gf-package-state \
    && find /usr/lib/postgresql/18/bin -maxdepth 1 -type f ! -name pg_dump ! -name pg_restore ! -name psql -delete \
    && find /usr/bin -maxdepth 1 -type l -lname '*postgresql-common/pg_wrapper' ! -name pg_dump ! -name pg_restore ! -name psql -delete \
    && rm -rf /var/lib/apt/lists/* \
    && rm -f /usr/bin/su /usr/sbin/runuser /usr/bin/setpriv
COPY --from=operator-node /usr/local/bin/node /usr/local/bin/node
RUN groupadd -g 1000 node && useradd -u 1000 -g node node \
    && mkdir -p /data/images && chown node:node /data/images && chmod 700 /data/images \
    && rm -f /usr/bin/newgrp /usr/bin/sg /usr/bin/chfn /usr/bin/chsh \
    && find /usr/bin /usr/sbin -type f -perm /6000 -delete
ENV PATH="/usr/lib/postgresql/18/bin:${PATH}"
FROM pg-tools AS operator
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY ops ./ops
COPY scripts/db-migrate.mts ./scripts/db-migrate.mts
COPY db ./db
COPY data ./data
COPY src/lib/server/database ./src/lib/server/database
COPY src/lib/server/identity.ts ./src/lib/server/identity.ts
COPY src/lib/server/mail-key.ts ./src/lib/server/mail-key.ts
COPY src/lib/server/activity-context.ts ./src/lib/server/activity-context.ts
COPY src/lib/backup-schedule.ts ./src/lib/backup-schedule.ts
COPY src/lib/backup-window.ts ./src/lib/backup-window.ts
COPY src/lib/household-day.ts ./src/lib/household-day.ts
USER node
ENTRYPOINT ["node", "ops/operator.mts"]

FROM operator AS identity-test
COPY src/lib ./src/lib
COPY tests/standalone/identity-recovery.mts ./tests/standalone/identity-recovery.mts
ENTRYPOINT ["node", "tests/standalone/identity-recovery.mts"]

FROM pg-tools AS runtime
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
