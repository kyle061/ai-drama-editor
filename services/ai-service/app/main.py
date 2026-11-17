import logging
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from jsonschema import ValidationError
from .protocol import deserialize_edl
app = FastAPI(title='AI Auto Studio AI Service', version='0.1.0')
logger = logging.getLogger('auto_studio.ai')
@app.get('/api/v1/health')
def health():
    return {'service':'ai-service', 'status':'ok', 'edlVersion':'2.0.0', 'aiWorkflows':'not-implemented'}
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
