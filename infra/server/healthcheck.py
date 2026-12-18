"""Read-only HTTPS release acceptance for the configured access mode."""
import http.cookiejar
import json
from pathlib import Path
import ssl
import urllib.error
import urllib.parse
import urllib.request


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def open_session(config=Path('/etc/ai-auto-studio')):
    settings = dict(line.split('=', 1) for line in (config / 'access.env').read_text().splitlines()
                    if '=' in line and not line.lstrip().startswith('#'))
    base = settings['AUTO_STUDIO_PUBLIC_ORIGIN']
    mode = settings.get('AUTO_STUDIO_ACCESS_MODE') or 'password'
    if mode not in ('password', 'anonymous'):
        raise RuntimeError('Invalid access mode')
    context = ssl.create_default_context(cafile=str(config / 'tls.crt'))
    opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=context), urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    session_request = urllib.request.Request(base + '/api/session', headers={'X-Jingxu-Client': 'desktop-v1'})
    if mode == 'password':
        try:
            opener.open(session_request, timeout=15).close()
            raise RuntimeError('Session is exposed without login')
        except urllib.error.HTTPError as error:
            if error.code != 401:
                raise RuntimeError('Access gateway check failed') from None
        access = dict(line.split(': ', 1) for line in (config / 'access.txt').read_text().splitlines() if ': ' in line)
        opener.open(urllib.request.Request(base + '/_access/login', data=urllib.parse.urlencode({'username': access['Username'], 'password': access['Password']}).encode(), headers={'Origin': base}), timeout=15).close()
    else:
        direct = urllib.request.build_opener(urllib.request.HTTPSHandler(context=context), NoRedirect())
        with direct.open(base + '/', timeout=15) as response:
            if b'<div id="root">' not in response.read():
                raise RuntimeError('Direct editor page is missing')
        try:
            direct.open(base + '/_access/login', timeout=15).close()
            raise RuntimeError('Legacy login did not redirect')
        except urllib.error.HTTPError as error:
            if error.code != 303 or error.headers.get('Location') != '/':
                raise RuntimeError('Legacy login redirect check failed') from None
    with opener.open(session_request, timeout=15) as response:
        session = json.load(response)
    return base, opener, session, mode


def check(revision, config=Path('/etc/ai-auto-studio')):
    base, opener, session, mode = open_session(config)
    actual = json.load(opener.open(base + '/release.json', timeout=15))
    if actual.get('revision') != revision:
        raise RuntimeError('Published revision differs from this build')
    boot = json.load(opener.open(urllib.request.Request(base + '/api/bootstrap', headers={'Authorization': 'Bearer ' + session['token']}), timeout=15))
    if not boot.get('encryptedStorage') or not isinstance(boot.get('hasKeys'), dict):
        raise RuntimeError('Encrypted credential storage is unavailable')
    index = opener.open(base + '/', timeout=15).read()
    if b'<div id="root">' not in index:
        raise RuntimeError('Editor page is missing')
    return {'revision': revision, 'https': True, 'accessProtected': mode == 'password', 'accessMode': mode, 'encryptedStorage': True}


if __name__ == '__main__':
    import sys
    try:
        print(json.dumps(check(sys.argv[1])))
    except Exception:
        # Never echo remote response bodies, tokens or credentials.
        print('HTTPS release health check failed', file=sys.stderr)
        raise SystemExit(1)
