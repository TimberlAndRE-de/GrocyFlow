#!/bin/sh
# Manual pre-upgrade backup. Nightly scheduling is inside the app container.
set -eu
umask 077
: "${GF_DATA_DIR:=/volume1/docker/grocyflow}"
: "${GF_PROJECT:=grocyflow}"
: "${GF_OPERATOR_IMAGE:=ghcr.io/timberlandre-de/grocyflow:0.4.0-operator}"
case "$GF_DATA_DIR" in /*) ;; *) echo 'Absolute data directory required' >&2; exit 1;; esac
case "$GF_PROJECT" in *[!a-z0-9_-]*|'') echo 'Invalid project' >&2; exit 1;; esac
exec docker run --rm --read-only --user 1000:1000 --tmpfs /tmp:size=64m \
  --network "${GF_PROJECT}_database" \
  --mount "type=bind,source=${GF_DATA_DIR}/secrets/backup.json,target=/run/secrets/operator.json,readonly" \
  --mount "type=bind,source=${GF_DATA_DIR}/images,target=/images,readonly" \
  --mount "type=bind,source=${GF_DATA_DIR}/backups,target=/backups" \
  "$GF_OPERATOR_IMAGE" backup
