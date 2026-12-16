#!/bin/sh
# Disposable fixture only. No real Docker or NAS connection.
set -eu
root=$(mktemp -d)
trap 'rm -rf "$root"' 0
cat > "$root/helpers.sh" <<'GF_HELPERS'
__GF_STATUS_HELPERS__
GF_HELPERS
cat > "$root/docker" <<'GF_DOCKER'
#!/bin/sh
docker() {
case "$1" in
  compose) printf 'Simulated Compose v2.20.1 ps failure\n' >&2; exit 19 ;;
  ps)
    case "$MODE" in
      list_error) exit 7 ;;
      missing) exit 0 ;;
      multiple|mixed) printf 'abc\ndef\n' ;;
      *) printf 'abc\n' ;;
    esac ;;
  inspect)
    case "$MODE" in
      inspect_error) exit 8 ;;
      running) printf 'running:true:false\n' ;;
      paused) printf 'paused:true:false\n' ;;
      restarting) printf 'restarting:true:true\n' ;;
      dead) printf 'dead:false:false\n' ;;
      unknown) printf '<no value>\n' ;;
      created) printf 'created:false:false\n' ;;
      mixed) case "$4" in abc) printf 'exited:false:false\n' ;; *) printf 'running:true:false\n' ;; esac ;;
      *) printf 'exited:false:false\n' ;;
    esac ;;
  *) exit 99 ;;
esac
}
GF_DOCKER
COMPOSE_PROJECT_NAME=synthetic_fixture
export COMPOSE_PROJECT_NAME
cat > "$root/procedure.sh" <<'GF_CHILD'
set -eu
. "$DOCKER_STUB"
. "$HELPERS"
case "$ACTION" in
  service) gf_assert_service_stopped app-m5 ;;
  stack) gf_assert_stack_stopped ;;
  legacy) docker compose ps --status running -q app-m5 ;;
esac
printf 'procedure-complete\n'
GF_CHILD
HELPERS="$root/helpers.sh"
DOCKER_STUB="$root/docker"
export HELPERS DOCKER_STUB MODE ACTION
# The interactive parent deliberately has no errexit/nounset. The procedure does.
set +e
set +u
for MODE in stopped created; do
  ACTION=service
  sh "$root/procedure.sh" > "$root/output" 2>&1
  result=$?
  test "$result" -eq 0 || exit 1
  grep -q procedure-complete "$root/output" || exit 1
done
for MODE in running paused restarting dead unknown inspect_error list_error missing multiple; do
  ACTION=service
  sh "$root/procedure.sh" > "$root/output" 2>&1
  result=$?
  test "$result" -ne 0 || exit 1
  if grep -q procedure-complete "$root/output"; then exit 1; fi
done
MODE=mixed
ACTION=stack
sh "$root/procedure.sh" > "$root/output" 2>&1
result=$?
test "$result" -ne 0 || exit 1
MODE=missing
sh "$root/procedure.sh" > "$root/output" 2>&1
test "$?" -eq 0 || exit 1
ACTION=legacy
sh "$root/procedure.sh" > "$root/output" 2>&1
result=$?
test "$result" -eq 19 || exit 1
if grep -q procedure-complete "$root/output"; then exit 1; fi
printf 'parent-session-alive; all unsafe states stopped; Compose ps exit reproduced\n'
