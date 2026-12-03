#!/bin/sh
# CI transport only. The server's pinned forced command owns deployment policy.
set -eu
: "${DEPLOY_SSH_KEY:?Missing deployment key}"
: "${DEPLOY_KNOWN_HOSTS:?Missing pinned host key}"
: "${DEPLOY_HOST:?Missing deployment host}"
: "${GITHUB_SHA:?Missing source revision}"
archive=${1:-.tools/server-release/release.tar.gz}
case "$GITHUB_SHA" in *[!a-f0-9]*|'') echo 'Invalid revision' >&2; exit 1;; esac
test "${#GITHUB_SHA}" -eq 40
case "$DEPLOY_HOST" in *[!a-zA-Z0-9.-]*|'') echo 'Invalid host' >&2; exit 1;; esac
deploy_temp=$(mktemp -d)
cleanup() {
  if test -S "$deploy_temp/control"; then
    ssh -S "$deploy_temp/control" -O exit "root@$DEPLOY_HOST" >/dev/null 2>&1 || :
  fi
  rm -rf "$deploy_temp"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
chmod 0700 "$deploy_temp"
printf '%s\n' "$DEPLOY_SSH_KEY" > "$deploy_temp/key"
printf '%s\n' "$DEPLOY_KNOWN_HOSTS" > "$deploy_temp/known_hosts"
chmod 0600 "$deploy_temp/key" "$deploy_temp/known_hosts"
unset DEPLOY_SSH_KEY DEPLOY_KNOWN_HOSTS
digest=$(sha256sum "$archive")
digest=${digest%% *}
# Establish an authenticated transport without executing a remote command.
# MaxStartups/network handshake failures may be retried here only. Once the
# deployment command is sent, its status may be unknown: never replay it.
connect() {
  ssh -i "$deploy_temp/key" -o IdentitiesOnly=yes -o BatchMode=yes \
    -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$deploy_temp/known_hosts" \
    -o ConnectTimeout=20 -o ServerAliveInterval=30 -o ServerAliveCountMax=4 \
    -o ControlPath="$deploy_temp/control" -o ControlPersist=60 -MNf \
    "root@$DEPLOY_HOST"
}
attempt=1
until connect; do
  if test "$attempt" -ge 3; then
    echo 'SSH transport unavailable; deployment was not submitted.' >&2
    exit 1
  fi
  echo 'SSH connection failed before deployment; retrying transport.' >&2
  sleep "$((attempt * 5))"
  attempt=$((attempt + 1))
done
ssh -S "$deploy_temp/control" -i "$deploy_temp/key" \
  -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes \
  -o UserKnownHostsFile="$deploy_temp/known_hosts" \
  -o ConnectTimeout=20 -o ServerAliveInterval=30 -o ServerAliveCountMax=4 \
  "root@$DEPLOY_HOST" "deploy $GITHUB_SHA $digest" < "$archive"
