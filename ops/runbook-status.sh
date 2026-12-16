# POSIX sh. Read-only Docker state checks; no Compose ps flags required.
gf_service_container() {
  case "${1-}" in app-m5|db-m5) ;; *) printf 'Unbekannter Dienst\n' >&2; return 1 ;; esac
  gf_ids=$(docker ps --all --quiet \
    --filter "label=com.docker.compose.project=${COMPOSE_PROJECT_NAME:?}" \
    --filter "label=com.docker.compose.service=$1") || {
      printf 'Containerliste konnte nicht gelesen werden\n' >&2; return 1;
    }
  set -- $gf_ids
  if [ "$#" -ne 1 ]; then
    printf 'Genau ein vorhandener Dienstcontainer wird erwartet\n' >&2; return 1
  fi
  case "$1" in ''|*[!a-f0-9]*) printf 'Ungueltige Container-ID\n' >&2; return 1 ;; esac
  printf '%s\n' "$1"
}
gf_assert_container_stopped() {
  gf_state=$(docker inspect --format '{{.State.Status}}:{{.State.Running}}:{{.State.Restarting}}' "$1") || {
    printf 'Containerzustand konnte nicht gelesen werden\n' >&2; return 1;
  }
  case "$gf_state" in
    created:false:false|exited:false:false) return 0 ;;
    *) printf 'Container ist nicht nachweislich gestoppt\n' >&2; return 1 ;;
  esac
}
gf_assert_service_stopped() {
  gf_id=$(gf_service_container "$1") || return 1
  gf_assert_container_stopped "$gf_id"
}
gf_assert_stack_stopped() {
  gf_ids=$(docker ps --all --quiet \
    --filter "label=com.docker.compose.project=${COMPOSE_PROJECT_NAME:?}") || {
      printf 'Containerliste konnte nicht gelesen werden\n' >&2; return 1;
    }
  # Empty is valid only for a complete recovery with no existing containers.
  for gf_id in $gf_ids; do
    case "$gf_id" in *[!a-f0-9]*) printf 'Ungueltige Container-ID\n' >&2; return 1 ;; esac
    gf_assert_container_stopped "$gf_id" || return 1
  done
}
