"""OpenAI-compatible speech via the sole Gateway; no filesystem authority."""
from urllib.parse import quote
import httpx
from fastapi.responses import Response
from pydantic import BaseModel,ConfigDict,Field,ValidationError

MAX_AUDIO = 16 * 1024 * 1024
class SpeechInput(BaseModel):
    model_config=ConfigDict(extra='forbid',strict=True)
    text:str=Field(min_length=1,max_length=3000)
    voice:str=Field(pattern=r'^[a-zA-Z0-9_.:-]{1,100}$')
    speed:float=Field(ge=0.25,le=4)

async def synthesize(gateway, request):
    from .gateway import GatewayError
    try:
        value=SpeechInput.model_validate(request.toolInput)
        if not value.text.strip():raise ValueError('empty text')
    except (ValueError,ValidationError) as error:
        raise GatewayError('tool_input','请输入不超过3000字的配音正文、服务方支持的音色ID及0.25～4倍语速',422) from error
    if request.provider.kind not in {'openai','compatible','local'} or not request.provider.supportsSpeech:
        raise GatewayError('speech_capability','请配置并启用支持 audio/speech 的语音合成服务',422)
    if not request.provider.model.strip():
        raise GatewayError('model','请选择服务方支持的语音合成模型',422)
    await gateway.authorize_live(request,'text')
    base,headers=gateway.connection(request)
    try:
        async with httpx.AsyncClient(transport=gateway.transport,timeout=request.provider.timeoutMs/1000,follow_redirects=False,trust_env=False) as client:
            async with client.stream('POST',base+'audio/speech',headers=headers,json={'model':request.provider.model,'input':value.text,'voice':value.voice,'speed':value.speed,'response_format':'wav'}) as response:
                if not response.is_success:
                    # Do not relay supplier bodies: they may contain input or credentials.
                    raise GatewayError('provider_error',f'配音服务返回 {response.status_code}；任务已暂停，不会自动重试')
                length=response.headers.get('content-length','')
                if length.isdigit() and int(length)>MAX_AUDIO:
                    raise GatewayError('speech_size','配音结果超过16MB，已停止接收')
                audio=bytearray()
                async for chunk in response.aiter_bytes():
                    if len(audio)+len(chunk)>MAX_AUDIO:raise GatewayError('speech_size','配音结果超过16MB，已停止接收')
                    audio.extend(chunk)
                if len(audio)<44 or audio[:4]!=b'RIFF' or audio[8:12]!=b'WAVE':
                    raise GatewayError('speech_format','服务未返回有效WAV音频；任务已暂停，请检查语音模型与格式')
                return Response(bytes(audio),media_type='audio/wav',headers={'X-Auto-Studio-Model':quote(request.provider.model,safe=''),'X-Auto-Studio-Provider':request.provider.id})
    except httpx.TimeoutException as error:
        raise GatewayError('provider_timeout','配音请求超时，远程结果未知；请检查服务后手动决定是否重试') from error
    except httpx.HTTPError as error:
        raise GatewayError('provider_network','配音连接中断，远程结果未知；不会自动重发') from error
