#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-3000}"
HOST="${HOST:-0.0.0.0}"

if [[ -z "${CLOUDFLARE_TUNNEL_TOKEN:-}" ]]; then
  echo "Missing CLOUDFLARE_TUNNEL_TOKEN."
  echo "Create a named Cloudflare Tunnel, copy its token, then run:"
  echo "  export CLOUDFLARE_TUNNEL_TOKEN=..."
  exit 1
fi

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "cloudflared is not installed."
  echo "Install it from Cloudflare Docs, then re-run this script."
  exit 1
fi

cleanup() {
  if [[ -n "${SERVER_PID:-}" ]] && kill -0 "${SERVER_PID}" 2>/dev/null; then
    kill "${SERVER_PID}" 2>/dev/null || true
  fi
}

trap cleanup EXIT INT TERM

cd "${ROOT_DIR}"
HOST="${HOST}" PORT="${PORT}" node server.mjs &
SERVER_PID=$!

echo "Local app started on http://localhost:${PORT}"
echo "Starting HTTPS Cloudflare Tunnel..."
echo

cloudflared tunnel --no-autoupdate run --token "${CLOUDFLARE_TUNNEL_TOKEN}"
