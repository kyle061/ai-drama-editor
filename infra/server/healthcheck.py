"""Read-only HTTPS release acceptance. Credentials never leave this host's login."""
import http.cookiejar
import json
from pathlib import Path
import ssl
import urllib.error
import urllib.parse
import urllib.request


def check(revision, config=Path('/etc/ai-auto-studio')):
    access = dict(line.split(': ', 1) for line in (config / 'access.txt').read_text().splitlines() if ': ' in line)
    base = access['URL']
    context = ssl.create_default_context(cafile=str(config / 'tls.crt'))
    opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=context), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    try:
        opener.open(urllib.request.Request(base + '/api/session', headers={'X-Jingxu-Client': 'desktop-v1'}), timeout=15)
        raise RuntimeError('Session is exposed without login')
    except urllib.error.HTTPError as error:
        if error.code != 401:
            raise RuntimeError('Access gateway check failed') from None
    opener.open(urllib.request.Request(base + '/_access/login', data=urllib.parse.urlencode({'username': access['Username'], 'password': access['Password']}).encode(), headers={'Origin': base}), timeout=15).read()
    actual = json.load(opener.open(base + '/release.json', timeout=15))
    if actual.get('revision') != revision:
        raise RuntimeError('Published revision differs from this build')
    session = json.load(opener.open(urllib.request.Request(base + '/api/session', headers={'X-Jingxu-Client': 'desktop-v1'}), timeout=15))
    boot = json.load(opener.open(urllib.request.Request(base + '/api/bootstrap', headers={'Authorization': 'Bearer ' + session['token']}), timeout=15))
    if not boot.get('encryptedStorage') or not isinstance(boot.get('hasKeys'), dict):
        raise RuntimeError('Encrypted credential storage is unavailable')
    index = opener.open(base + '/', timeout=15).read()
    if b'<div id="root">' not in index:
        raise RuntimeError('Editor page is missing')
    return {'revision': revision, 'https': True, 'accessProtected': True, 'encryptedStorage': True}


if __name__ == '__main__':
    import sys
    try:
        print(json.dumps(check(sys.argv[1])))
    except Exception:
        # Never echo remote response bodies, tokens or credentials.
        print('HTTPS release health check failed', file=sys.stderr)
        raise SystemExit(1)
