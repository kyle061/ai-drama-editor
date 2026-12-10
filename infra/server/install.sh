#!/bin/sh
# Run as root from an unpacked release under /opt/ai-auto-studio/releases/.
# Requires a verified Node 22.22+ runtime at /opt/ai-auto-studio/runtime/node.
set -eu
release_dir=$(pwd -P)
case "$release_dir" in /opt/ai-auto-studio/releases/*) ;; *) echo 'Invalid release directory' >&2; exit 1;; esac
: "${AUTO_STUDIO_DEPLOY_IP:?Set the server IP for the HTTPS certificate}"
export PATH="/opt/ai-auto-studio/runtime/node/bin:$PATH"
node --input-type=module -e 'const [major,minor]=process.versions.node.split(".").map(Number); if (major<22 || major===22 && minor<22) process.exit(1)'
test -x bin/auto-studio-backend
test -x bin/auto-studio-access
test -f dist/ui/index.html
test -f dist/server/server/main.js
getent passwd auto-studio >/dev/null || useradd --system --home-dir /var/lib/ai-auto-studio --shell /usr/sbin/nologin auto-studio
install -d -o auto-studio -g auto-studio -m 0700 /var/lib/ai-auto-studio
install -d -o root -g auto-studio -m 0750 /etc/ai-auto-studio
# No lifecycle scripts: Electron and bundled platform media binaries are not
# used by the Linux server. The coordinator uses system FFmpeg/FFprobe.
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
python3 -m venv .venv
.venv/bin/python -m pip install --disable-pip-version-check -r services/ai-service/requirements.txt
cat > /etc/ai-auto-studio/editor.env <<EOF
NODE_ENV=production
PORT=3789
JINGXU_DATA_DIR=/var/lib/ai-auto-studio
AUTO_STUDIO_GO_EDITOR=0
AUTO_STUDIO_BACKEND_BINARY=$release_dir/bin/auto-studio-backend
AUTO_STUDIO_FFMPEG=/usr/bin/ffmpeg
AUTO_STUDIO_FFPROBE=/usr/bin/ffprobe
PYTHONDONTWRITEBYTECODE=1
AUTO_STUDIO_CREDENTIAL_KEY=/etc/ai-auto-studio/credentials.key
EOF
python3 - <<'PY'
import base64, hashlib, os, pathlib, secrets
ip = os.environ['AUTO_STUDIO_DEPLOY_IP']
assert all(c in '0123456789.' for c in ip)
root = pathlib.Path('/etc/ai-auto-studio')
master = root / 'credentials.key'
if not master.exists():
    descriptor = os.open(master, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, 'wb') as output:
        output.write(secrets.token_bytes(32))
env = root / 'access.env'
if env.exists():
    assert 'AUTO_STUDIO_PUBLIC_ORIGIN=https://' + ip + '\n' in env.read_text(), 'Existing origin differs; migrate explicitly'
else:
    password = secrets.token_urlsafe(24)
    salt = secrets.token_bytes(16)
    iterations = 600000
    derived = hashlib.pbkdf2_hmac('sha256', password.encode(), salt, iterations)
    encode = lambda raw: base64.urlsafe_b64encode(raw).decode().rstrip('=')
    verifier = 'pbkdf2-sha256$%d$%s$%s' % (iterations, encode(salt), encode(derived))
    env.write_text('AUTO_STUDIO_PUBLIC_ORIGIN=https://' + ip + '\n'
                   'AUTO_STUDIO_ACCESS_USER=studio\n'
                   'AUTO_STUDIO_ACCESS_PASSWORD_PBKDF2=' + verifier + '\n'
                   'AUTO_STUDIO_TLS_CERT=/etc/ai-auto-studio/tls.crt\n'
                   'AUTO_STUDIO_TLS_KEY=/etc/ai-auto-studio/tls.key\n')
    access = root / 'access.txt'
    access.write_text('AI Auto Studio\nURL: https://' + ip + '\nUsername: studio\nPassword: ' + password + '\n')
    access.chmod(0o600)
PY
if [ ! -f /etc/ai-auto-studio/tls.key ]; then
  openssl req -x509 -newkey rsa:3072 -sha256 -nodes -days 397 \
    -keyout /etc/ai-auto-studio/tls.key -out /etc/ai-auto-studio/tls.crt \
    -subj "/CN=$AUTO_STUDIO_DEPLOY_IP" \
    -addext "subjectAltName=IP:$AUTO_STUDIO_DEPLOY_IP" \
    -addext "basicConstraints=critical,CA:FALSE" \
    -addext "keyUsage=critical,digitalSignature,keyEncipherment" \
    -addext "extendedKeyUsage=serverAuth" 2>/dev/null
fi
# Environment files are read by systemd as root before privileges drop, so the
# application user never needs access to them.
chown root:root /etc/ai-auto-studio/editor.env /etc/ai-auto-studio/access.env
chmod 0600 /etc/ai-auto-studio/editor.env /etc/ai-auto-studio/access.env
chown root:auto-studio /etc/ai-auto-studio/tls.key /etc/ai-auto-studio/tls.crt /etc/ai-auto-studio/credentials.key
chmod 0640 /etc/ai-auto-studio/tls.key /etc/ai-auto-studio/tls.crt /etc/ai-auto-studio/credentials.key
install -m 0644 infra/server/ai-auto-studio.service infra/server/ai-auto-studio-access.service /etc/systemd/system/
previous=$(readlink /opt/ai-auto-studio/current || true)
select_release() {
  ln -sfn "$1" /opt/ai-auto-studio/current.next
  mv -Tf /opt/ai-auto-studio/current.next /opt/ai-auto-studio/current
}
select_release "$release_dir"
systemctl daemon-reload
systemctl enable ai-auto-studio ai-auto-studio-access
systemctl restart ai-auto-studio ai-auto-studio-access
ready=false
for attempt in 1 2 3 4 5 6 7 8 9 10; do
  if systemctl is-active --quiet ai-auto-studio ai-auto-studio-access && curl --silent --fail -H 'X-Jingxu-Client: desktop-v1' http://127.0.0.1:3789/api/session > /dev/null && curl --silent --fail --cacert /etc/ai-auto-studio/tls.crt --resolve "$AUTO_STUDIO_DEPLOY_IP:443:127.0.0.1" "https://$AUTO_STUDIO_DEPLOY_IP/_access/login" > /dev/null; then
    ready=true; break
  fi
  sleep 2
done
if [ "$ready" != true ]; then
  if [ -n "$previous" ]; then
    select_release "$previous"
    # The binary path follows the selected release as well.
    sed -i "s|^AUTO_STUDIO_BACKEND_BINARY=.*|AUTO_STUDIO_BACKEND_BINARY=$previous/bin/auto-studio-backend|" /etc/ai-auto-studio/editor.env
    systemctl restart ai-auto-studio ai-auto-studio-access
  fi
  echo 'Deployment health check failed; inspect systemd logs' >&2
  exit 1
fi
echo 'Services started. Access credentials: /etc/ai-auto-studio/access.txt (root only)'
