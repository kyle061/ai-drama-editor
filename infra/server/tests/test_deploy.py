"""Deployment policy tests use temporary data; no server or model is contacted."""
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('studio_deploy', Path(__file__).parents[1] / 'deploy.py')
deploy = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deploy)
SHA = 'a' * 40
DIGEST = 'b' * 64


class DeploymentTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name).resolve()
        for name in ['ROOT', 'DATA', 'CONFIG', 'LOG']:
            value = self.base / name.lower()
            value.mkdir()
            p = patch.object(deploy, name, value)
            p.start()
            self.addCleanup(p.stop)
        self.releases = deploy.ROOT / 'releases'
        self.releases.mkdir()
        self.old = self.releases / 'old'
        self.new = self.releases / 'new'
        self.old.mkdir()
        self.new.mkdir()
        (deploy.ROOT / 'current').symlink_to(self.old)
        self.environment = b'UNCHANGED=yes\nAUTO_STUDIO_BACKEND_BINARY=old\n'
        (deploy.CONFIG / 'editor.env').write_bytes(self.environment)
        (deploy.CONFIG / 'credentials.key').write_bytes(b'test-fixture-master')
        (deploy.DATA / 'settings.json').write_text('{"budget":null}')

    def archive(self, entries):
        file = self.base / 'archive.tar.gz'
        with tarfile.open(file, 'w:gz') as archive:
            for name, data, kind in entries:
                info = tarfile.TarInfo(name)
                info.type = kind
                info.size = len(data) if kind == tarfile.REGTYPE else 0
                info.linkname = '/etc/passwd' if kind == tarfile.SYMTYPE else ''
                archive.addfile(info, io.BytesIO(data) if kind == tarfile.REGTYPE else None)
        return file

    def entries(self):
        return [(name, data, tarfile.REGTYPE) for name, data in {
            'REVISION': SHA.encode(), 'bin/auto-studio-backend': b'fixture',
            'bin/auto-studio-access': b'fixture', 'dist/ui/index.html': b'<html>',
            'dist/server/server/main.js': b'fixture', 'package-lock.json': b'{}',
            'services/ai-service/requirements.txt': b'',
            'dist/ui/release.json': json.dumps({'revision': SHA}).encode(),
        }.items()]

    def test_only_exact_deployment_command(self):
        self.assertEqual(deploy.parse_command('deploy ' + SHA + ' ' + DIGEST), (SHA, DIGEST))
        for command in ['', 'sh', 'deploy ' + SHA + ' ' + DIGEST + '; id',
                        'deploy ' + SHA + ' ' + DIGEST + '\n', 'deploy ../x ' + DIGEST]:
            with self.subTest(command=command), self.assertRaises(ValueError):
                deploy.parse_command(command)

    def test_invalid_command_cannot_execute(self):
        with patch.dict('os.environ', {'SSH_ORIGINAL_COMMAND': 'sh'}), patch.object(deploy, 'execute') as run:
            with self.assertRaises(ValueError):
                deploy.main()
            run.assert_not_called()

    def test_archive_digest_and_size(self):
        data = b'fixture archive'
        deploy.receive(io.BytesIO(data), self.base / 'received', hashlib.sha256(data).hexdigest())
        with self.assertRaisesRegex(ValueError, 'digest'):
            deploy.receive(io.BytesIO(data), self.base / 'wrong', DIGEST)
        with patch.object(deploy, 'MAX_ARCHIVE', 3), self.assertRaisesRegex(ValueError, 'limit'):
            deploy.receive(io.BytesIO(data), self.base / 'large', DIGEST)

    def test_valid_archive(self):
        deploy.extract(self.archive(self.entries()), self.new, SHA)
        self.assertEqual((self.new / 'REVISION').read_text(), SHA)

    def test_unsafe_paths_links_duplicates_and_special_files(self):
        for name, kind in [('../escape', tarfile.REGTYPE), ('/tmp/escape', tarfile.REGTYPE),
                           ('dist/../escape', tarfile.REGTYPE), ('dist\\escape', tarfile.REGTYPE),
                           ('secrets/key', tarfile.REGTYPE), ('dist/link', tarfile.SYMTYPE),
                           ('dist/hard', tarfile.LNKTYPE), ('dist/device', tarfile.CHRTYPE),
                           ('dist/pipe', tarfile.FIFOTYPE)]:
            with self.subTest(name=name, kind=kind), self.assertRaises(ValueError):
                deploy.extract(self.archive([(name, b'x', kind)]), self.new, SHA)
        with self.assertRaises(ValueError):
            deploy.extract(self.archive([('dist/same', b'x', tarfile.REGTYPE),
                                         ('dist/./same', b'y', tarfile.REGTYPE)]), self.new, SHA)

    def test_revision_and_expanded_limits(self):
        with self.assertRaisesRegex(ValueError, 'revision'):
            deploy.extract(self.archive(self.entries()), self.new, 'c' * 40)
        with patch.object(deploy, 'MAX_EXPANDED', 2), self.assertRaisesRegex(ValueError, 'limit'):
            deploy.extract(self.archive(self.entries()), self.base / 'expanded', SHA)

    def test_active_tasks_and_export_block_deployment(self):
        tasks = deploy.DATA / 'production/tasks'
        tasks.mkdir(parents=True)
        record = tasks / 'task.json'
        for state in ['running', 'queued']:
            record.write_text(json.dumps({'state': state}))
            with self.assertRaisesRegex(ValueError, 'active task'):
                deploy.preflight()
        record.write_text('{"state":"waiting_approval"}')
        project = deploy.DATA / 'projects/fixture'
        project.mkdir(parents=True)
        (project / 'project.json').write_text('{"jobs":[{"state":"running"}]}')
        with self.assertRaises(ValueError):
            deploy.preflight()
        (project / 'project.json').write_text('{"jobs":[{"state":"completed"}]}')
        deploy.preflight()

    def test_success_preserves_data_and_environment(self):
        before = deploy.manifest()
        with patch.object(deploy, 'execute') as run:
            result = deploy.publish(self.new, SHA, DIGEST, None, lambda revision: {'revision': revision})
        self.assertEqual((deploy.ROOT / 'current').resolve(), self.new)
        self.assertIn(b'UNCHANGED=yes', (deploy.CONFIG / 'editor.env').read_bytes())
        self.assertIn(str(self.new).encode(), (deploy.CONFIG / 'editor.env').read_bytes())
        self.assertEqual(before, deploy.manifest())
        self.assertEqual(result['revision'], SHA)
        self.assertTrue((self.new / '.github-deploy.json').is_file())
        self.assertEqual(run.call_args_list[0].args[0], ['systemctl', 'restart', *deploy.SERVICES])

    def test_failed_health_restores_release_and_environment(self):
        with patch.object(deploy, 'execute'), patch.object(deploy.time, 'sleep'), self.assertRaises(RuntimeError):
            deploy.publish(self.new, SHA, DIGEST, None, lambda _: (_ for _ in ()).throw(RuntimeError('fixture failure')))
        self.assertEqual((deploy.ROOT / 'current').resolve(), self.old)
        self.assertEqual((deploy.CONFIG / 'editor.env').read_bytes(), self.environment)
        self.assertFalse((self.new / '.github-deploy.json').exists())

    def test_partial_switch_failure_restores_environment(self):
        real_select = deploy.select_release
        def partial(release, environment):
            if release == self.new:
                (deploy.CONFIG / 'editor.env').write_bytes(environment)
                raise OSError('fixture symlink failure')
            real_select(release, environment)
        with patch.object(deploy, 'select_release', side_effect=partial), patch.object(deploy, 'execute'), self.assertRaises(OSError):
            deploy.publish(self.new, SHA, DIGEST, None, lambda _: {})
        self.assertEqual((deploy.CONFIG / 'editor.env').read_bytes(), self.environment)
        self.assertEqual((deploy.ROOT / 'current').resolve(), self.old)

    def test_changed_data_rolls_back_software_without_reverting_user_data(self):
        def health(_):
            (deploy.DATA / 'settings.json').write_text('{"budget":10}')
            return {'revision': SHA}
        with patch.object(deploy, 'execute'), self.assertRaisesRegex(ValueError, 'changed'):
            deploy.publish(self.new, SHA, DIGEST, None, health)
        self.assertEqual((deploy.ROOT / 'current').resolve(), self.old)
        self.assertEqual((deploy.DATA / 'settings.json').read_text(), '{"budget":10}')

    def test_dependency_installs_use_unprivileged_account_without_hooks(self):
        (self.new / '.npm-cache').mkdir()
        (self.new / '.npm-cache/entry').write_text('cache')
        with patch.object(deploy, 'execute') as run:
            deploy.prepare(self.new, None)
        commands = [c.args[0] for c in run.call_args_list]
        self.assertEqual(commands[0], ['chown', '-R', 'auto-studio-build:auto-studio-build', str(self.new)])
        self.assertIn('--ignore-scripts', commands[1])
        self.assertIn('PATH=' + str(deploy.ROOT / 'runtime/node/bin') + ':/usr/bin:/bin', commands[1])
        for command in commands[1:-1]:
            self.assertEqual(command[:4], ['runuser', '-u', 'auto-studio-build', '--'])
        self.assertEqual(commands[-1], ['chown', '-R', 'root:root', str(self.new)])
        self.assertFalse((self.new / '.npm-cache').exists())

    def test_prune_release_caches_keeps_active_and_recent_releases(self):
        import os
        (self.old / 'node_modules').mkdir()
        (self.old / '.venv').mkdir()
        # Orphaned failed release without .github-deploy.json is removed immediately.
        failed = self.releases / 'github-failed-0'
        failed.mkdir()
        (failed / 'node_modules').mkdir()
        # Completed historical releases: only `keep=1` newest is retained beyond protected.
        stale = []
        for index in range(3):
            rel = self.releases / f'github-hist-{index}'
            rel.mkdir()
            (rel / 'node_modules').mkdir()
            (rel / '.venv').mkdir()
            (rel / '.npm-cache').mkdir()
            (rel / '.github-deploy.json').write_text('{}')
            ts = 1_700_000_000 + index * 100
            os.utime(rel, (ts, ts))
            stale.append(rel)
        deploy.prune_release_caches(self.releases, protected=(self.new,), keep=1)
        # Current release (self.old) is untouched.
        self.assertTrue((self.old / 'node_modules').is_dir())
        self.assertTrue((self.old / '.venv').is_dir())
        # Failed incomplete release is completely removed.
        self.assertFalse(failed.exists())
        # Most recent completed historical release keeps node_modules/.venv, loses .npm-cache.
        self.assertTrue((stale[2] / 'node_modules').is_dir())
        self.assertTrue((stale[2] / '.venv').is_dir())
        self.assertFalse((stale[2] / '.npm-cache').exists())
        # Older historical github-* releases are completely removed so disk never grows unboundedly.
        for rel in stale[:2]:
            self.assertFalse(rel.exists())
        # User data is never touched.
        self.assertEqual((deploy.DATA / 'settings.json').read_text(), '{"budget":null}')

    def test_format_error_reports_step_and_returncode_safely(self):
        import subprocess
        err = subprocess.CalledProcessError(28, ['secret-cmd', '--token=xyz'])
        err.deploy_step = 'npm-ci'
        msg = deploy.format_error(err)
        self.assertEqual(msg, 'CalledProcessError(step=npm-ci, returncode=28)')
        self.assertNotIn('secret-cmd', msg)
        self.assertNotIn('xyz', msg)


if __name__ == '__main__':
    unittest.main()
