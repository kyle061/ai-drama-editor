#!/usr/bin/env python3
"""Pinned SSH forced-command receiver; never executes uploaded deployment scripts."""
import fcntl
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import time

ROOT = Path('/opt/ai-auto-studio')
DATA = Path('/var/lib/ai-auto-studio')
CONFIG = Path('/etc/ai-auto-studio')
LOG = Path('/var/log/ai-auto-studio')
LOCK = Path('/run/lock/ai-auto-studio-deploy.lock')
BUILD_USER = 'auto-studio-build'
SERVICES = ['ai-auto-studio', 'ai-auto-studio-access']
MAX_ARCHIVE = 256 << 20
MAX_EXPANDED = 1 << 30


def parse_command(command):
    match = re.fullmatch(r'deploy ([a-f0-9]{40}) ([a-f0-9]{64})', command)
    if not match:
        raise ValueError('Only the release deployment protocol is allowed')
    return match.groups()


def receive(stream, target, expected):
    digest, size = hashlib.sha256(), 0
    with target.open('xb') as output:
        while True:
            chunk = stream.read(1 << 20)
            if not chunk:
                break
            size += len(chunk)
            if size > MAX_ARCHIVE:
                raise ValueError('Release archive exceeds limit')
            digest.update(chunk)
            output.write(chunk)
        output.flush()
        os.fsync(output.fileno())
    if digest.hexdigest() != expected:
        raise ValueError('Release archive digest mismatch')


def extract(archive, destination, revision):
    names, total, count = set(), 0, 0
    allowed = {'package.json', 'package-lock.json', 'REVISION', 'dist', 'infra', 'packages', 'apps', 'services', 'bin'}
    with tarfile.open(archive, 'r:gz') as bundle:
        for item in bundle:
            name = PurePosixPath(item.name)
            count += 1
            normalized = str(name)
            if count > 20000 or name.is_absolute() or '..' in name.parts or '\\' in item.name or not name.parts or name.parts[0] not in allowed or normalized in names or not (item.isdir() or item.isfile()):
                raise ValueError('Unsafe release archive entry')
            names.add(normalized)
            total += item.size
            if total > MAX_EXPANDED or item.size > MAX_ARCHIVE:
                raise ValueError('Expanded release exceeds limit')
            target = destination.joinpath(*name.parts)
            if item.isdir():
                target.mkdir(parents=True, exist_ok=True)
                target.chmod(0o755)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                source = bundle.extractfile(item)
                with target.open('xb') as output:
                    shutil.copyfileobj(source, output)
                target.chmod(0o755 if item.mode & 0o111 else 0o644)
    if (destination / 'REVISION').read_text().strip() != revision:
        raise ValueError('Archive revision mismatch')
    for file in ['bin/auto-studio-backend', 'bin/auto-studio-access', 'dist/ui/index.html', 'dist/server/server/main.js', 'package-lock.json', 'services/ai-service/requirements.txt']:
        if not (destination / file).is_file():
            raise ValueError('Required release file is missing')
    if json.loads((destination / 'dist/ui/release.json').read_text()).get('revision') != revision:
        raise ValueError('UI revision mismatch')


def preflight():
    files = list((DATA / 'production/tasks').glob('*.json')) + list((DATA / 'projects').glob('*/project.json'))
    for file in files:
        if file.is_symlink() or file.stat().st_size > 32 << 20:
            raise ValueError('Unusable task or project record')
        value = json.loads(file.read_text())
        states = [value.get('state')] + [job.get('state') for job in value.get('jobs', [])]
        if any(state in {'queued', 'running'} for state in states):
            raise ValueError('An active task is running; retry deployment after it finishes')


def manifest():
    files = [DATA / 'settings.json', DATA / 'secrets/providers.enc.json']
    files += list((DATA / 'projects').glob('*/project.json'))
    files += [CONFIG / name for name in ['credentials.key', 'access.env', 'access.txt', 'tls.key', 'tls.crt']]
    result = {}
    for file in files:
        if file.exists():
            if file.is_symlink() or not file.is_file():
                raise ValueError('Critical data is not a regular file')
            result[str(file)] = hashlib.sha256(file.read_bytes()).hexdigest()
    return result


def select_release(release, environment):
    envfile = CONFIG / 'editor.env'
    info = envfile.stat()
    fd, name = tempfile.mkstemp(prefix='.deploy-', dir=CONFIG)
    try:
        os.fchmod(fd, info.st_mode & 0o777)
        os.fchown(fd, info.st_uid, info.st_gid)
        with os.fdopen(fd, 'wb') as output:
            output.write(environment)
            output.flush()
            os.fsync(output.fileno())
        os.replace(name, envfile)
    finally:
        Path(name).unlink(missing_ok=True)
    link = ROOT / 'current.next'
    link.unlink(missing_ok=True)
    link.symlink_to(release)
    os.replace(link, ROOT / 'current')


def execute(args, cwd=None, log=None, timeout=900, step=None):
    try:
        subprocess.run(args, cwd=cwd, check=True, stdout=log, stderr=log, timeout=timeout)
    except subprocess.CalledProcessError as error:
        if step:
            error.deploy_step = step
        raise


def prune_release_caches(releases, protected=(), keep=1):
    """Strictly bound release disk usage: keep only active/protected releases + `keep` rollback versions.
    Never touches user data (/var/lib/ai-auto-studio) or config (/etc/ai-auto-studio).
    """
    protected_resolved = set()
    for path in protected:
        if path is not None:
            try:
                protected_resolved.add(Path(path).resolve())
            except OSError:
                pass
    current_link = ROOT / 'current'
    if current_link.exists():
        try:
            protected_resolved.add(current_link.resolve(strict=True))
        except OSError:
            pass
    if not releases.is_dir():
        return
    completed = []
    for entry in releases.iterdir():
        if entry.is_symlink() or not entry.is_dir():
            continue
        if entry.name.startswith('.github-upload-'):
            continue
        resolved = entry.resolve()
        if resolved in protected_resolved:
            continue
        try:
            mtime = entry.stat().st_mtime
        except OSError:
            mtime = 0
        # Always remove .npm-cache from non-active releases (after reading mtime so directory mtime isn't clobbered).
        shutil.rmtree(entry / '.npm-cache', ignore_errors=True)
        # Remove orphaned failed/incomplete releases immediately.
        if entry.name.startswith('github-') and not (entry / '.github-deploy.json').is_file():
            shutil.rmtree(entry, ignore_errors=True)
            continue
        completed.append((mtime, entry))
    completed.sort(key=lambda item: item[0], reverse=True)
    for _, old_release in completed[keep:]:
        for rebuildable in ('node_modules', '.venv', '.npm-cache'):
            shutil.rmtree(old_release / rebuildable, ignore_errors=True)
        # Fully remove obsolete github-* release directories beyond the rollback window
        # so binaries and dist bundles never grow unboundedly.
        if old_release.name.startswith('github-'):
            shutil.rmtree(old_release, ignore_errors=True)


def prepare(release, log):
    # Dependency/build hooks cannot read the production workspace or /etc keys.
    execute(['chown', '-R', BUILD_USER + ':' + BUILD_USER, str(release)], log=log, step='chown-build')
    try:
        runtime = ROOT / 'runtime/node/bin'
        prefix = ['runuser', '-u', BUILD_USER, '--', 'env', 'PATH=' + str(runtime) + ':/usr/bin:/bin']
        execute(prefix + [str(runtime / 'node'), str(runtime / 'npm'), 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--cache', str(release / '.npm-cache')], release, log, step='npm-ci')
        execute(prefix + ['python3', '-m', 'venv', '.venv'], release, log, step='python-venv')
        execute(prefix + [str(release / '.venv/bin/python'), '-m', 'pip', 'install', '--no-cache-dir', '--disable-pip-version-check', '-r', 'services/ai-service/requirements.txt'], release, log, step='pip-install')
    finally:
        execute(['chown', '-R', 'root:root', str(release)], log=log, step='chown-root')
        shutil.rmtree(release / '.npm-cache', ignore_errors=True)


def publish(release, revision, digest, log, health):
    previous = (ROOT / 'current').resolve(strict=True)
    if previous.parent != ROOT / 'releases':
        raise ValueError('Current release does not belong to this installation')
    environment = (CONFIG / 'editor.env').read_bytes()
    # Keep the existing user, origin, key location and runtime settings.
    changed, count = re.subn(rb'(?m)^AUTO_STUDIO_BACKEND_BINARY=.*$', ('AUTO_STUDIO_BACKEND_BINARY=' + str(release / 'bin/auto-studio-backend')).encode(), environment)
    if count != 1:
        raise ValueError('Missing backend environment setting')
    preflight()
    before = manifest()
    switching = False
    try:
        # select_release changes two paths; rollback also covers partial failure.
        switching = True
        select_release(release, changed)
        execute(['systemctl', 'restart', *SERVICES], log=log, timeout=60, step='systemctl-restart')
        result = None
        for attempt in range(10):
            try:
                execute(['systemctl', 'is-active', '--quiet', *SERVICES], log=log, timeout=10, step='systemctl-is-active')
                result = health(revision)
                break
            except Exception:
                if attempt == 9:
                    raise
                time.sleep(1)
        if before != manifest():
            raise ValueError('Critical project or credential data changed during deployment')
        (release / '.github-deploy.json').write_text(json.dumps({'revision': revision, 'sha256': digest, 'health': result}))
        prune_release_caches(ROOT / 'releases', protected=(release, previous), keep=0)
        return {**result, 'criticalFilesPreserved': len(before)}
    except BaseException:
        if switching:
            select_release(previous, environment)
            execute(['systemctl', 'restart', *SERVICES], log=log, timeout=60, step='systemctl-rollback')
        raise


def format_error(error):
    if isinstance(error, ValueError):
        return str(error)
    if isinstance(error, subprocess.CalledProcessError):
        step = getattr(error, 'deploy_step', None)
        if step:
            return f'CalledProcessError(step={step}, returncode={error.returncode})'
        return f'CalledProcessError(returncode={error.returncode})'
    return type(error).__name__


def main():
    revision, digest = parse_command(os.environ.get('SSH_ORIGINAL_COMMAND', ''))
    if os.geteuid() != 0:
        raise RuntimeError('Deployment receiver must use its provisioned account')
    def interrupted(signum, frame):
        raise RuntimeError('Deployment interrupted')
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGHUP, interrupted)
    LOCK.parent.mkdir(exist_ok=True)
    with LOCK.open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        preflight()
        releases = ROOT / 'releases'
        LOG.mkdir(mode=0o700, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='.github-upload-', dir=releases) as staging:
            archive = Path(staging) / 'release.tar.gz'
            receive(sys.stdin.buffer, archive, digest)
            release = releases / ('github-' + revision + '-' + str(time.time_ns()))
            release.mkdir(mode=0o755)
            published = False
            try:
                extract(archive, release, revision)
                prune_release_caches(releases, protected=(release,), keep=0)
                with (LOG / (revision + '.log')).open('a') as log:
                    prepare(release, log)
                    # Only this pinned receiver and pinned healthcheck run as root.
                    from healthcheck import check
                    result = publish(release, revision, digest, log, check)
                published = True
                print(json.dumps(result))
            finally:
                if not published:
                    current_target = None
                    if (ROOT / 'current').exists():
                        try:
                            current_target = (ROOT / 'current').resolve(strict=True)
                        except OSError:
                            current_target = None
                    if current_target != release.resolve():
                        shutil.rmtree(release, ignore_errors=True)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print('Deployment failed: ' + format_error(error) + '; existing data is never rolled back', file=sys.stderr)
        raise SystemExit(1)
