#!/usr/bin/env bash
# Bind a real domain with Let's Encrypt ACME so HSTS and trusted TLS work without browser warnings.
# Usage: sudo DOMAIN=studio.example.com EMAIL=ops@example.com infra/server/enable-domain-acme.sh
set -eu

if [ "$(id -u)" -ne 0 ]; then
  echo 'run as root' >&2
  exit 1
fi

DOMAIN="${DOMAIN:-}"
EMAIL="${EMAIL:-}"
if [ -z "$DOMAIN" ] || [ -z "$EMAIL" ]; then
  echo 'Usage: sudo DOMAIN=studio.example.com EMAIL=ops@example.com infra/server/enable-domain-acme.sh' >&2
  exit 1
fi

if ! command -v certbot >/dev/null 2>&1; then
  echo 'certbot is required; install certbot first (e.g. apt-get install -y certbot)' >&2
  exit 1
fi

systemctl stop ai-auto-studio-access || true
certbot certonly --standalone --non-interactive --agree-tos \
  --email "$EMAIL" -d "$DOMAIN" \
  --deploy-hook "systemctl restart ai-auto-studio-access"

python3 - "$DOMAIN" <<'PY'
import pathlib, sys

domain = sys.argv[1].strip().lower()
env = pathlib.Path('/etc/ai-auto-studio/access.env')
if not env.exists():
    raise SystemExit('access.env is missing; run install.sh first')

cert = f'/etc/letsencrypt/live/{domain}/fullchain.pem'
key = f'/etc/letsencrypt/live/{domain}/privkey.pem'
kept = [
    line for line in env.read_text().splitlines()
    if not line.startswith(('AUTO_STUDIO_PUBLIC_ORIGIN=', 'AUTO_STUDIO_TLS_CERT=', 'AUTO_STUDIO_TLS_KEY='))
]
kept.extend([
    f'AUTO_STUDIO_PUBLIC_ORIGIN=https://{domain}',
    f'AUTO_STUDIO_TLS_CERT={cert}',
    f'AUTO_STUDIO_TLS_KEY={key}',
])
env.write_text('\n'.join(kept) + '\n')
env.chmod(0o600)
print(f'access.env updated for https://{domain}')
PY

systemctl start ai-auto-studio-access
echo "domain TLS active: https://$DOMAIN"
