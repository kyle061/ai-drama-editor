"""Server acceptance using a clearly labelled, actually encoded test fixture.

Run as root after install. Never calls a paid provider; credentials and session
tokens stay in memory. Leaves one labelled project for browser verification.
"""
import http.cookiejar
import json
from pathlib import Path
import ssl
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request


def main():
    access = dict(line.split(': ', 1) for line in Path('/etc/ai-auto-studio/access.txt').read_text().splitlines() if ': ' in line)
    base = access['URL']
    context = ssl.create_default_context(cafile='/etc/ai-auto-studio/tls.crt')
    cookies = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=context), urllib.request.HTTPCookieProcessor(cookies))
    # The shared app token must not be obtainable without gateway login.
    try:
        opener.open(urllib.request.Request(base+'/api/session', headers={'X-Jingxu-Client':'desktop-v1'}))
        raise AssertionError('Unprotected app session')
    except urllib.error.HTTPError as err:
        assert err.code == 401
    opener.open(urllib.request.Request(base+'/_access/login', data=urllib.parse.urlencode({'username':access['Username'], 'password':access['Password']}).encode(), headers={'Origin':base})).read()
    token = json.load(opener.open(urllib.request.Request(base+'/api/session', headers={'X-Jingxu-Client':'desktop-v1'})))['token']

    def call(route, body=None, raw=None, extra=None):
        headers = {'Authorization':'Bearer '+token}
        if body is not None or raw is not None:
            headers.update({'Origin':base, 'Content-Type':'application/octet-stream' if raw is not None else 'application/json'})
        if extra:
            headers.update(extra)
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        response = opener.open(urllib.request.Request(base+route, data=data, headers=headers), timeout=180)
        return json.load(response)

    boot = call('/api/bootstrap')
    # A bound workspace is valid too: this flow never calls or changes a model.
    assert isinstance(boot['hasKeys'], dict)
    project = call('/api/projects', {'name':'部署验收（自动生成测试样片）', 'mode':'edit', 'aspect':'16:9'})
    project_id = project['id']
    root = '/api/projects/'+project_id

    def edit(action, body):
        preview = call(root+'/'+action, body)
        assert preview['kind'] == 'operation-preview'
        return call(root+'/confirm-operation', {'previewId':preview['id']})

    with tempfile.TemporaryDirectory(prefix='auto-studio-smoke-') as temp:
        fixture = Path(temp)/'deployment-test-pattern.mp4'
        subprocess.run(['ffmpeg','-v','error','-y','-f','lavfi','-i','testsrc2=size=320x180:rate=30','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','3','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',str(fixture)], check=True)
        preview = call(root+'/upload?name=deployment-test-pattern.mp4', raw=fixture.read_bytes())
        assert preview['kind'] == 'operation-preview'
        project = call(root+'/confirm-operation', {'previewId':preview['id']})
        assert len(project['assets']) == 1 and len(project['clips']) == 1
        asset_id = project['assets'][0]['id']
        # Verify the authenticated media cookie and byte-range path.
        response = opener.open(urllib.request.Request(base+root+'/media?id='+asset_id, headers={'Range':'bytes=0-31'}))
        assert response.status == 206 and len(response.read()) == 32
        project = edit('edit', {'commands':[{'type':'split','clipId':project['clips'][0]['id'],'atMs':1500,'rightId':'smoke-right'}], 'label':'部署验收分割'})
        assert len(project['clips']) == 2
        project = edit('undo', {})
        assert len(project['clips']) == 1
        project = edit('redo', {})
        assert len(project['clips']) == 2
        # Exercise the actual App -> Go subtitle importer across the cut. An
        # unsupported VTT must not change the project or leave an owned upload.
        before = call(root)
        imports = Path(before['directory'])/'imports'
        saved_files = set(imports.iterdir())
        try:
            call(root+'/upload?name=invalid-test.vtt', raw=b'WEBVTT\n\n00:00.500 --> 00:02.500 align:start\nUnsupported placement\n')
            raise AssertionError('Unsupported VTT was accepted')
        except urllib.error.HTTPError as err:
            assert err.code in (400, 422)
        assert call(root) == before and set(imports.iterdir()) == saved_files
        subtitle = 'WEBVTT\n\nNOTE Explicit deployment test fixture\n\ncue-test\n00:00.500 --> 00:02.500\nGo VTT 导入验收\n'.encode()
        preview = call(root+'/upload?name=deployment-test.vtt', raw=subtitle)
        call(root+'/discard-operation', {'previewId':preview['id']})
        assert call(root) == before and set(imports.iterdir()) == saved_files
        preview = call(root+'/upload?name=deployment-test.vtt', raw=subtitle)
        project = call(root+'/confirm-operation', {'previewId':preview['id']})
        assert call(root+'/confirm-operation', {'previewId':preview['id']}) == project
        assert len(project['cues']) == 2
        ranges = sorted((cue['offsetInClipMs'], cue['durationMs']) for cue in project['cues'])
        assert ranges == [(0, 1000), (500, 1000)]
        assert len({cue['clipId'] for cue in project['cues']}) == 2
        assert len({cue['groupId'] for cue in project['cues']}) == 2
        project = edit('undo', {})
        assert len(project['cues']) == 0
        project = edit('redo', {})
        assert len(project['cues']) == 2
        edl = call('/api/v1/projects/'+project_id+'/edl')
        assert edl['schemaVersion'] == '2.0.0'
        image = call(root+'/export-preview', {'atMs':1000, 'subtitleMode':'burn-in'})
        assert image['image'].startswith('data:image/png;base64,')
        call(root+'/export', {'subtitleMode':'burn-in'})
        deadline = time.monotonic()+120
        while time.monotonic() < deadline:
            project = call(root)
            if any(job['state']=='failed' for job in project['jobs']):
                raise AssertionError('Export failed: '+json.dumps(project['jobs'], ensure_ascii=False))
            if not any(job['state'] in ('running','queued') for job in project['jobs']) and project['deliverables']:
                break
            time.sleep(0.5)
        else:
            raise AssertionError('Export timed out')
        deliverable = project['deliverables'][-1]
        output = Path(temp)/'verified.mp4'
        response = opener.open(base+root+'/download?id='+deliverable['id'])
        output.write_bytes(response.read())
        result = json.loads(subprocess.check_output(['ffprobe','-v','error','-show_format','-show_streams','-of','json',str(output)]))
        video = next(s for s in result['streams'] if s['codec_type']=='video')
        audio = next(s for s in result['streams'] if s['codec_type']=='audio')
        assert (video['width'],video['height'],video['codec_name'],audio['codec_name']) == (1920,1080,'h264','aac')
        assert 2.9 < float(result['format']['duration']) < 3.2
        subtitle_response = opener.open(base+root+'/srt')
        srt = subtitle_response.read().decode('utf-8-sig')
        assert 'Go VTT 导入验收' in srt and '00:00:00,500 --> 00:00:01,500' in srt and '00:00:01,500 --> 00:00:02,500' in srt
        # Phase A is a real, persistent, read-only DAG. It must stop at review
        # and leave the saved engineering timeline byte-for-byte unchanged.
        project_file = Path(project['directory'])/'project.json'
        before_workflow = project_file.read_bytes()
        overview = call('/api/production?projectId='+project_id)
        template = next(d for d in overview['templates'] if d['id']=='project-readiness' and d['version']==1)
        task = call('/api/production/tasks', {'projectId':project_id,'workflowId':template['id'],'version':template['version'],'requestId':'deployment-readiness-'+project_id})
        task_route = '/api/production/tasks/'+task['id']
        task = call(task_route+'/control', {'action':'start','revision':task['revision']})
        def wait_workflow(state):
            deadline = time.monotonic()+20
            while time.monotonic()<deadline:
                current = call(task_route)
                if current['state']==state:
                    return current
                assert current['state']!='failed', current.get('error')
                time.sleep(0.1)
            raise AssertionError('Workflow timed out: '+state)
        task = wait_workflow('waiting_approval')
        assert task['steps'][-1]['state']=='pending'
        task = call(task_route+'/control', {'action':'approve','revision':task['revision'],'nodeId':'review'})
        task = wait_workflow('succeeded')
        assert task['steps'][-1]['output']['type']=='project-readiness'
        assert len(task['approvals'])==1 and task['steps'][0]['attempts'][0]['number']==1
        assert project_file.read_bytes()==before_workflow
        task_file = Path('/var/lib/ai-auto-studio/production/tasks')/(task['id']+'.json')
        assert json.loads(task_file.read_text())['state']=='succeeded'
        print(json.dumps({'result':'PASS','projectId':project_id,'workflowTaskId':task['id'],'video':'1920x1080 H.264/AAC','duration':result['format']['duration'],'checks':['access protection','login','bootstrap without invoking AI','real video upload','range playback','preview-confirm split','invalid VTT atomic rejection','VTT discard cleanup','VTT cut mapping','confirm idempotence','subtitle undo/redo','EDL 2.0','burn-in preview','Go burn-in export','authenticated MP4/SRT download','real readiness DAG','review gate','persisted report and approval','project bytes unchanged']}, ensure_ascii=False))


if __name__ == '__main__':
    main()
