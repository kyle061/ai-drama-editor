#!/usr/bin/env bash
# Check journald for consecutive access_gateway throttling or brute-force bursts.
# Usage: infra/server/check-gateway-alerts.sh [window] [webhook_url]
set -eu

WINDOW="${1:-10 minutes ago}"
WEBHOOK_URL="${2:-${GATEWAY_ALERT_WEBHOOK:-}}"
THROTTLE_THRESHOLD="${THROTTLE_THRESHOLD:-3}"
FAIL_THRESHOLD="${FAIL_THRESHOLD:-10}"

LOGS="$(journalctl -u ai-auto-studio-access --since "$WINDOW" --no-pager 2>/dev/null || true)"
THROTTLED="$(printf '%s\n' "$LOGS" | grep -c 'event=login_throttled' || true)"
FAILED="$(printf '%s\n' "$LOGS" | grep -c 'event=login_failed' || true)"

if [ "$THROTTLED" -ge "$THROTTLE_THRESHOLD" ] || [ "$FAILED" -ge "$FAIL_THRESHOLD" ]; then
  MSG="ClipForge access-gateway alert (window=$WINDOW): login_throttled=$THROTTLED login_failed=$FAILED"
  echo "$MSG" >&2
  if [ -n "$WEBHOOK_URL" ]; then
    curl -fsS -m 5 -X POST -H 'Content-Type: application/json' \
      -d "{\"text\":\"$MSG\"}" "$WEBHOOK_URL" >/dev/null
  fi
  exit 2
fi

echo "OK: login_throttled=$THROTTLED login_failed=$FAILED (window=$WINDOW)"
