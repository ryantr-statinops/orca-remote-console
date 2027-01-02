#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"

BACKEND_DIR="$REPO_ROOT/backend"
FRONTEND_DIR="$REPO_ROOT/frontend"
SYSTEMD_USER_DIR="$HOME/.config/systemd/user"
HEALTH_URL="http://127.0.0.1:8420/api/health"

log() {
  printf '[update] %s\n' "$*"
}

die() {
  printf '[update] ERROR: %s\n' "$*" >&2
  exit 1
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Required command not found: $1"
}

usage() {
  printf 'Usage: %s [tag]\n' "$0"
  printf 'Update orca-remote-console to a release tag (e.g. v0.3.0-phase3) or latest origin/main.\n'
}

main() {
  if [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
    usage
    exit 0
  fi
  if [ "$#" -gt 1 ]; then
    usage >&2
    exit 1
  fi

  local target_tag="${1:-}"

  require_cmd git
  require_cmd python3
  require_cmd npm
  require_cmd systemctl
  require_cmd curl

  log "1/4 Checking git status and fetching updates..."
  if [ -n "$(git -C "$REPO_ROOT" status --porcelain)" ]; then
    die "Git working tree is dirty. Commit or discard local changes before updating."
  fi

  git -C "$REPO_ROOT" fetch origin --tags --prune

  if [ -n "$target_tag" ]; then
    git -C "$REPO_ROOT" rev-parse -q --verify "refs/tags/$target_tag" >/dev/null 2>&1 \
      || die "Tag not found: $target_tag"
    log "Checking out tag $target_tag..."
    git -C "$REPO_ROOT" checkout --detach "refs/tags/$target_tag"
  else
    log "Fast-forwarding main to origin/main..."
    if git -C "$REPO_ROOT" show-ref --verify --quiet refs/heads/main; then
      git -C "$REPO_ROOT" checkout main
      git -C "$REPO_ROOT" merge --ff-only origin/main
    else
      git -C "$REPO_ROOT" checkout -b main origin/main
    fi
  fi

  log "2/4 Reinstalling backend and rebuilding frontend..."
  if [ ! -d "$BACKEND_DIR/.venv" ]; then
    python3 -m venv "$BACKEND_DIR/.venv"
  fi
  "$BACKEND_DIR/.venv/bin/pip" install -e "$BACKEND_DIR"

  (
    cd "$FRONTEND_DIR"
    npm ci
    npm run build
  )

  log "3/4 Syncing systemd --user units and restarting orca-remote-console.service..."
  mkdir -p "$SYSTEMD_USER_DIR"
  cp "$SCRIPT_DIR/orca-serve.service" "$SYSTEMD_USER_DIR/orca-serve.service"
  sed "s|^WorkingDirectory=.*|WorkingDirectory=$BACKEND_DIR|" \
    "$SCRIPT_DIR/orca-remote-console.service" > "$SYSTEMD_USER_DIR/orca-remote-console.service"

  systemctl --user daemon-reload
  systemctl --user restart orca-remote-console.service

  log "4/4 Polling $HEALTH_URL for 200 OK..."
  local health_body=""
  local healthy=0
  for _ in $(seq 1 30); do
    if health_body="$(curl -fsS --max-time 2 "$HEALTH_URL" 2>/dev/null)"; then
      healthy=1
      break
    fi
    sleep 1
  done

  if [ "$healthy" -ne 1 ]; then
    die "Health check failed at $HEALTH_URL after 30s. Check: systemctl --user status orca-remote-console.service"
  fi

  local rev
  rev="$(git -C "$REPO_ROOT" describe --tags --always 2>/dev/null || git -C "$REPO_ROOT" rev-parse --short HEAD)"
  log "Update complete ($rev). Health: $health_body"
  systemctl --user --no-pager --lines=0 status orca-remote-console.service || true
}

main "$@"
