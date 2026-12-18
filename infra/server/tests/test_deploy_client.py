"""Transport retries must never replay a potentially submitted deployment."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class TransportTests(unittest.TestCase):
    def run_client(self, failures=0, deploy_exit=0):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            script = root / 'ssh'
            script.write_text('#!' + sys.executable + '''
import json,os,pathlib,sys
log=pathlib.Path(os.environ['FIXTURE_LOG'])
calls=json.loads(log.read_text()) if log.exists() else []
calls.append(sys.argv[1:]);log.write_text(json.dumps(calls))
if '-MNf' in sys.argv:
    attempts=sum('-MNf' in args for args in calls)
    raise SystemExit(255 if attempts<=int(os.environ['FIXTURE_FAILURES']) else 0)
if any(arg.startswith('deploy ') for arg in sys.argv):
    pathlib.Path(os.environ['FIXTURE_PAYLOAD']).write_bytes(sys.stdin.buffer.read())
    raise SystemExit(int(os.environ['FIXTURE_DEPLOY_EXIT']))
''')
            script.chmod(0o700)
            for name, body in [('sleep', 'exit 0'), ('sha256sum', "echo '" + 'b' * 64 + "  fixture'")]:
                file = root / name
                file.write_text('#!/bin/sh\n' + body + '\n')
                file.chmod(0o700)
            archive = root / 'archive'
            archive.write_bytes(b'explicit transport fixture')
            result = subprocess.run(['sh', str(Path(__file__).parents[1] / 'deploy-client.sh'), str(archive)], env={
                **os.environ, 'PATH': str(root) + os.pathsep + os.environ['PATH'],
                'DEPLOY_SSH_KEY': 'explicit-key-fixture', 'DEPLOY_KNOWN_HOSTS': 'explicit-host-fixture',
                'DEPLOY_HOST': 'fixture.example', 'GITHUB_SHA': 'a' * 40,
                'FIXTURE_LOG': str(root / 'calls'), 'FIXTURE_PAYLOAD': str(root / 'payload'),
                'FIXTURE_FAILURES': str(failures), 'FIXTURE_DEPLOY_EXIT': str(deploy_exit),
            }, capture_output=True, text=True, timeout=10)
            calls = json.loads((root / 'calls').read_text())
            payload = (root / 'payload').read_bytes() if (root / 'payload').exists() else None
            return result, calls, payload

    def test_pre_submission_failures_retry_connection_only(self):
        result, calls, payload = self.run_client(failures=2)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(sum('-MNf' in args for args in calls), 3)
        self.assertEqual(sum(any(arg.startswith('deploy ') for arg in args) for args in calls), 1)
        self.assertEqual(payload, b'explicit transport fixture')
        for args in calls:
            self.assertIn('StrictHostKeyChecking=yes', args)
            self.assertIn('BatchMode=yes', args)
        self.assertFalse(any(arg.startswith('deploy ') for args in calls if '-MNf' in args for arg in args))

    def test_exhausted_connection_never_submits(self):
        result, calls, payload = self.run_client(failures=3)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(len(calls), 3)
        self.assertIsNone(payload)

    def test_unknown_submission_result_never_replays(self):
        result, calls, payload = self.run_client(deploy_exit=255)
        self.assertEqual(result.returncode, 255)
        self.assertEqual(len(calls), 2)
        self.assertEqual(payload, b'explicit transport fixture')


if __name__ == '__main__':
    unittest.main()
