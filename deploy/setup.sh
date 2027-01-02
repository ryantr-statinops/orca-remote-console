#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"

BACKEND_DIR="$REPO_ROOT/backend"
FRONTEND_DIR="$REPO_ROOT/frontend"
ENV_DIR="$HOME/.config/orca-remote-console"
ENV_FILE="$ENV_DIR/env"
SYSTEMD_USER_DIR="$HOME/.config/systemd/user"

log() {
  printf '[setup] %s\n' "$*"
}

warn() {
  printf '[setup] WARNING: %s\n' "$*" >&2
}

die() {
  printf '[setup] ERROR: %s\n' "$*" >&2
  exit 1
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "Required command not found: $1"
}

main() {
  require_cmd python3
  require_cmd npm
  require_cmd systemctl
  require_cmd ss
  require_cmd tailscale

  log "1/5 Setting up backend virtualenv and building frontend..."
  if [ ! -d "$BACKEND_DIR/.venv" ]; then
    python3 -m venv "$BACKEND_DIR/.venv"
  fi
  "$BACKEND_DIR/.venv/bin/pip" install -e "$BACKEND_DIR"

  (
    cd "$FRONTEND_DIR"
    npm ci
    npm run build
  )

  log "2/5 Configuring $ENV_FILE..."
  mkdir -p "$ENV_DIR"
  chmod 700 "$ENV_DIR"

  local existing_token=""
  if [ -f "$ENV_FILE" ]; then
    existing_token="$(grep -E '^CONSOLE_TOKEN=' "$ENV_FILE" | tail -n1 | cut -d= -f2- | tr -d "\"'" || true)"
  fi

  local console_token="$existing_token"
  if [ -z "$console_token" ]; then
    console_token="$(python3 -c 'import secrets; print(secrets.token_hex(32))')"
  fi

  if [ ! -f "$ENV_FILE" ]; then
    (
      umask 077
      cat > "$ENV_FILE" <<EOF
# orca-remote-console environment configuration
CONSOLE_HOST=127.0.0.1
CONSOLE_PORT=8420
CONSOLE_TOKEN=$console_token

# Comma-separated systemd units to monitor (defaults: tailscaled,docker,postgresql)
WATCHED_SERVICES=tailscaled,docker,postgresql

# Alert notifier port (INotifier): NoOpNotifier is active by default (in-app PWA alerts only).
# Optional external notifier adapters can be configured here when enabled.
# NOTIFIER_BACKEND=NoOpNotifier
EOF
    )
    log "Created $ENV_FILE with generated CONSOLE_TOKEN."
  elif [ -z "$existing_token" ]; then
    if grep -qE '^CONSOLE_TOKEN=' "$ENV_FILE"; then
      sed -i "s|^CONSOLE_TOKEN=.*|CONSOLE_TOKEN=$console_token|" "$ENV_FILE"
    else
      printf '\nCONSOLE_TOKEN=%s\n' "$console_token" >> "$ENV_FILE"
    fi
    log "Added CONSOLE_TOKEN to existing $ENV_FILE."
  else
    log "Preserved existing CONSOLE_TOKEN in $ENV_FILE."
  fi
  chmod 600 "$ENV_FILE"

  log "3/5 Enabling user linger and installing systemd --user units..."
  if ! loginctl enable-linger "$USER" 2>/dev/null; then
    warn "Could not enable linger automatically. Run: sudo loginctl enable-linger $USER"
  fi

  if pgrep -x "orca" >/dev/null 2>&1 || pgrep -f "orca-desktop" >/dev/null 2>&1; then
    warn "Orca Desktop appears to be running. orca-serve.service will exit with code 3 (RestartPreventExitStatus=3) until Orca Desktop is closed."
  fi

  mkdir -p "$SYSTEMD_USER_DIR"
  cp "$SCRIPT_DIR/orca-serve.service" "$SYSTEMD_USER_DIR/orca-serve.service"
  sed "s|^WorkingDirectory=.*|WorkingDirectory=$BACKEND_DIR|" \
    "$SCRIPT_DIR/orca-remote-console.service" > "$SYSTEMD_USER_DIR/orca-remote-console.service"

  systemctl --user daemon-reload
  if ! systemctl --user enable --now orca-serve.service; then
    warn "orca-serve.service failed to start (if Orca Desktop is running, exit code 3 is expected)."
  fi
  systemctl --user enable --now orca-remote-console.service

  log "4/5 Configuring tailscale serve..."
  if ! tailscale serve --bg http://127.0.0.1:8420; then
    die "tailscale serve failed. If operator permissions are missing, run: sudo tailscale set --operator=$USER"
  fi

  log "5/5 Verifying 127.0.0.1:8420 loopback-only bind and generating QR..."
  local listening=""
  for _ in $(seq 1 20); do
    listening="$(ss -tlnH 'sport = :8420' 2>/dev/null || true)"
    if [ -n "$listening" ]; then
      break
    fi
    sleep 0.5
  done

  if [ -z "$listening" ]; then
    die "Backend is not listening on port 8420. Check: systemctl --user status orca-remote-console.service"
  fi

  if printf '%s\n' "$listening" | grep -qE '(0\.0\.0\.0:8420|\*:8420|\[::\]:8420)'; then
    die "Unsafe non-loopback bind detected on port 8420: $listening"
  fi

  if ! printf '%s\n' "$listening" | grep -qE '(127\.0\.0\.1:8420|\[::1\]:8420)'; then
    die "Expected loopback bind on 127.0.0.1:8420, got: $listening"
  fi

  local ts_dns=""
  ts_dns="$(tailscale status --json 2>/dev/null | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("Self",{}).get("DNSName","").rstrip("."))' 2>/dev/null || true)"
  if [ -z "$ts_dns" ]; then
    ts_dns="<laptop>.<tailnet>.ts.net"
    warn "Could not detect Tailscale MagicDNS name; replace placeholder in URL below."
  fi

  local onboarding_url="https://${ts_dns}/#token=${console_token}"
  printf '\nOnboarding URL: %s\n\n' "$onboarding_url"

  if command -v qrencode >/dev/null 2>&1; then
    qrencode -t ANSIUTF8 "$onboarding_url"
  elif "$BACKEND_DIR/.venv/bin/python" -c "import qrcode" >/dev/null 2>&1; then
    "$BACKEND_DIR/.venv/bin/python" - "$onboarding_url" <<'PY'
import sys
import qrcode

qr = qrcode.QRCode(border=1)
qr.add_data(sys.argv[1])
qr.make(fit=True)
qr.print_ascii(invert=True)
PY
  else
    warn "Neither 'qrencode' nor Python 'qrcode' is installed; skipping terminal QR rendering (install with: sudo apt install qrencode)."
  fi
}

main "$@"
