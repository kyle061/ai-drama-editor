#!/usr/bin/env bash
# Rotate the access gateway password and store only a salted PBKDF2 verifier.
# Usage: sudo infra/server/rotate-password.sh
set -eu

if [ "$(id -u)" -ne 0 ]; then
  echo 'run as root' >&2
  exit 1
fi

python3 - <<'PY'
import base64, hashlib, pathlib, secrets

root = pathlib.Path('/etc/ai-auto-studio')
env = root / 'access.env'
if not env.exists():
    raise SystemExit('access.env is missing; run install.sh first')

password = secrets.token_urlsafe(24)
salt = secrets.token_bytes(16)
iterations = 600000
derived = hashlib.pbkdf2_hmac('sha256', password.encode(), salt, iterations)
encode = lambda raw: base64.urlsafe_b64encode(raw).decode().rstrip('=')
verifier = 'pbkdf2-sha256$%d$%s$%s' % (iterations, encode(salt), encode(derived))

kept = []
for line in env.read_text().splitlines():
    # Drop both the legacy digest and any previous verifier.
    if line.startswith('AUTO_STUDIO_ACCESS_PASSWORD_'):
        continue
    kept.append(line)
kept.append('AUTO_STUDIO_ACCESS_PASSWORD_PBKDF2=' + verifier)

env.write_text('\n'.join(kept) + '\n')
env.chmod(0o600)

url = next(line.split('=', 1)[1] for line in kept if line.startswith('AUTO_STUDIO_PUBLIC_ORIGIN='))
access = root / 'access.txt'
access.write_text('AI Auto Studio\nURL: ' + url + '\nUsername: studio\nPassword: ' + password + '\n')
access.chmod(0o600)
print('new password written to ' + str(access))
PY

systemctl restart ai-auto-studio-access
echo 'access gateway restarted; counters reset'
