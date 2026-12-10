import logging
import hmac
import os
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from jsonschema import ValidationError
from .protocol import deserialize_edl
from .gateway import router as gateway_router
from .media_pipeline import (
    align_subtitles_whisperx,
    detect_optional_engines,
    plan_voiceover_sentences,
    synthesize_voiceover_bundle,
)
app = FastAPI(title='ClipForge AI Service', version='0.2.0')
app.include_router(gateway_router)
logger = logging.getLogger('auto_studio.ai')

@app.middleware('http')
async def internal_session(request: Request, call_next):
    if request.url.path.startswith('/internal/'):
        if request.url.hostname not in {'127.0.0.1', 'localhost', '::1'} or request.headers.get('origin') or request.headers.get('sec-fetch-site') == 'cross-site':
            return JSONResponse({'code': 'origin', 'error': '拒绝非本机服务请求'}, status_code=403)
        token = os.environ.get('AUTO_STUDIO_AI_TOKEN', '')
        if not token or not hmac.compare_digest(request.headers.get('authorization', ''), 'Bearer ' + token):
            return JSONResponse({'code': 'auth', 'error': '需要本机业务服务会话'}, status_code=401)
    return await call_next(request)

@app.get('/api/v1/health')
def health():
    return {
        'service': 'ai-service',
        'status': 'ok',
        'edlVersion': '2.0.0',
        'modelGateway': 'ready',
        'aiWorkflows': ['timestamped-transcription', 'whisperx-word-alignment', 'sentence-synced-tts', 'edge-tts-voiceover'],
        'optionalEngines': detect_optional_engines(),
        'videoAnalysis': 'sampled-keyframes',
    }

@app.post('/api/v1/media/align-subtitles')
async def align_subtitles_endpoint(request: Request):
    body = await request.json()
    segments = body.get('segments')
    if not isinstance(segments, list):
        return JSONResponse({'error': 'segments must be a list'}, status_code=422)
    result = align_subtitles_whisperx(
        segments,
        glossary_terms=body.get('glossaryTerms'),
        glossary_aliases=body.get('glossaryAliases'),
        bilingual_lang=body.get('bilingualLang', 'en'),
        ai_polish=bool(body.get('aiPolish', False)),
    )
    return result

@app.post('/api/v1/media/plan-voiceover')
async def plan_voiceover_endpoint(request: Request):
    body = await request.json()
    script = str(body.get('script', '')).strip()
    if not script:
        return JSONResponse({'error': 'script is required'}, status_code=422)
    return plan_voiceover_sentences(
        script,
        voice=str(body.get('voice', 'steady-male')),
        speech_rate=float(body.get('speechRate', 1.0)),
        min_target_duration_sec=body.get('minTargetDurationSec'),
    )

@app.post('/api/v1/media/synthesize-voiceover')
async def synthesize_voiceover_endpoint(request: Request):
    body = await request.json()
    script = str(body.get('script', '')).strip()
    if not script:
        return JSONResponse({'error': 'script is required'}, status_code=422)
    return synthesize_voiceover_bundle(
        script,
        voice=str(body.get('voice', 'zh-CN-YunxiNeural')),
        speech_rate=float(body.get('speechRate', 1.0)),
        min_target_duration_sec=body.get('minTargetDurationSec'),
    )
@app.post('/api/v1/edl/validate')
async def validate(request: Request):
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > 2 * 1024 * 1024:
            return JSONResponse({'error':'EDL body exceeds limit'}, status_code=413)
    try:
        doc = deserialize_edl(data.decode('utf-8'))
        logger.info('edl_validated project=%s revision=%s',doc['project']['id'],doc['project']['revision'])
        return {'valid':True, 'edl':doc}
    except (ValueError, UnicodeError, ValidationError) as error:
        message = error.message if isinstance(error, ValidationError) else str(error)
        return JSONResponse({'error':message},status_code=422)
