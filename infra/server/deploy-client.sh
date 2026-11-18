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
trap 'rm -rf "$deploy_temp"' EXIT HUP INT TERM
chmod 0700 "$deploy_temp"
printf '%s\n' "$DEPLOY_SSH_KEY" > "$deploy_temp/key"
printf '%s\n' "$DEPLOY_KNOWN_HOSTS" > "$deploy_temp/known_hosts"
chmod 0600 "$deploy_temp/key" "$deploy_temp/known_hosts"
unset DEPLOY_SSH_KEY DEPLOY_KNOWN_HOSTS
digest=$(sha256sum "$archive")
digest=${digest%% *}
ssh -i "$deploy_temp/key" -o IdentitiesOnly=yes -o BatchMode=yes \
  -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$deploy_temp/known_hosts" \
  -o ConnectTimeout=20 -o ServerAliveInterval=30 -o ServerAliveCountMax=4 \
  "root@$DEPLOY_HOST" "deploy $GITHUB_SHA $digest" < "$archive"
