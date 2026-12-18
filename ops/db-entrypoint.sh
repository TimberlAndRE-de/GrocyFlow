#!/bin/sh
# Mounted read-only into the unmodified official image; never repairs a cluster.
set -eu
test "$(id -u):$(id -g)" = '999:999' || { echo 'DB requires UID/GID 999:999' >&2; exit 1; }
minor=$(postgres --version | sed -n 's/^postgres (PostgreSQL) 18\.\([0-9][0-9]*\).*/\1/p')
minimum=${GF_DATABASE_MIN_MINOR:-7}
case "$minimum:$minor" in *[!0-9:]*|:*|*:) echo 'Invalid PG18 version floor' >&2; exit 1 ;; esac
test "$minimum" -ge 7 && test "$minor" -ge "$minimum" || { echo 'PostgreSQL minor downgrade refused' >&2; exit 1; }
PGDATA=${PGDATA:-/var/lib/postgresql/18/docker}
export PGDATA
case "$PGDATA" in /var/lib/postgresql/18/docker) ;; *) echo 'Unexpected PGDATA' >&2; exit 1 ;; esac
case "${GF_DATABASE_MODE:-existing}" in
  existing)
    test -s "$PGDATA/PG_VERSION" && test "$(cat "$PGDATA/PG_VERSION")" = 18 || {
      echo 'Existing PG18 cluster required; refusing initialization' >&2; exit 1;
    }
    ;;
  initialize)
    test -z "$(find /var/lib/postgresql -name PG_VERSION -print)" || { echo 'Initialization requires an empty target' >&2; exit 1; }
    test ! -e "$PGDATA/PG_VERSION" || { echo 'Initialization requires an empty target' >&2; exit 1; }
    if test -d "$PGDATA" && test -n "$(ls -A "$PGDATA")"; then
      echo 'Initialization requires an empty target' >&2; exit 1
    fi
    ;;
  *) echo 'Unknown database mode' >&2; exit 1 ;;
esac
exec /usr/local/bin/docker-entrypoint.sh "$@"
