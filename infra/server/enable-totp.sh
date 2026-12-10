#!/usr/bin/env bash
# Enable RFC 6238 TOTP 2FA on the access gateway and store the secret in access.env (0600 root:root).
# Usage: sudo infra/server/enable-totp.sh
set -eu

if [ "$(id -u)" -ne 0 ]; then
  echo 'run as root' >&2
  exit 1
fi

python3 - <<'PY'
import base64, pathlib, secrets, urllib.parse

root = pathlib.Path('/etc/ai-auto-studio')
env = root / 'access.env'
if not env.exists():
    raise SystemExit('access.env is missing; run install.sh first')

secret = base64.b32encode(secrets.token_bytes(20)).decode('ascii').rstrip('=')
kept = [
    line for line in env.read_text().splitlines()
    if not line.startswith('AUTO_STUDIO_ACCESS_TOTP_SECRET=')
]
kept.append('AUTO_STUDIO_ACCESS_TOTP_SECRET=' + secret)
env.write_text('\n'.join(kept) + '\n')
env.chmod(0o600)

user = next((line.split('=', 1)[1] for line in kept if line.startswith('AUTO_STUDIO_ACCESS_USER=')), 'studio')
uri = f'otpauth://totp/ClipForge:{urllib.parse.quote(user)}?secret={secret}&issuer=ClipForge&algorithm=SHA1&digits=6&period=30'
out = root / 'totp.txt'
out.write_text('ClipForge TOTP 2FA\nSecret: ' + secret + '\nURI: ' + uri + '\n')
out.chmod(0o600)
print('TOTP enabled; scan URI from ' + str(out) + ' and delete totp.txt afterwards')
PY

systemctl restart ai-auto-studio-access
echo 'access gateway restarted with TOTP 2FA enabled'
