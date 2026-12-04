#!/bin/sh
# Build a Linux/amd64 release without copying desktop media, keys or toolchains.
set -eu
cd "$(dirname "$0")/../.."
npm run build
mkdir -p .tools/server-release/bin
GOOS=linux GOARCH=amd64 CGO_ENABLED=0 node scripts/go.mjs build -trimpath -o "$PWD/.tools/server-release/bin/auto-studio-backend" ./cmd/server
GOOS=linux GOARCH=amd64 CGO_ENABLED=0 node scripts/go.mjs build -trimpath -o "$PWD/.tools/server-release/bin/auto-studio-access" ./cmd/access-gateway
python3 - <<'PY'
import json, os, pathlib, subprocess, tarfile
root = pathlib.Path.cwd()
output = root / '.tools/server-release'
revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
changes = subprocess.check_output(['git', 'status', '--porcelain'], text=True).strip()
if os.environ.get('GITHUB_ACTIONS') == 'true':
    expected = os.environ.get('GITHUB_SHA')
    if revision != expected:
        raise SystemExit(f'Cannot package HEAD {revision}: expected GitHub revision {expected}')
    if changes:
        raise SystemExit(f'Cannot publish a server archive from a modified checkout:\n{changes}')
elif changes:
    revision += '+worktree'
(output / 'REVISION').write_text(revision + '\n')
(root / 'dist/ui/release.json').write_text(json.dumps({'revision': revision}) + '\n')
with tarfile.open(output / 'release.tar.gz', 'w:gz') as archive:
    def add(source, target=None):
        archive.add(source, arcname=target or str(source.relative_to(root)), filter=lambda info: None if '__pycache__' in info.name or info.name.endswith('.pyc') else info)
    for name in ['package.json', 'package-lock.json', 'dist', 'infra/server',
                 'packages/edl/package.json', 'packages/edl/dist', 'packages/edl/schema',
                 'services/ai-service/app', 'services/ai-service/run.py', 'services/ai-service/requirements.txt']:
        add(root / name)
    for pattern in ['apps/*/package.json', 'packages/*/package.json']:
        for file in root.glob(pattern):
            if str(file.relative_to(root)) != 'packages/edl/package.json':
                add(file)
    add(output / 'bin', 'bin')
    add(output / 'REVISION', 'REVISION')
print(output / 'release.tar.gz')
PY
