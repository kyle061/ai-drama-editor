"""GPT images via the sole Gateway; generate one PNG and never fetch supplier URLs."""
import base64
import binascii
import json
from urllib.parse import quote

import httpx
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError

MAX_IMAGE = 16 * 1024 * 1024
MAX_RESPONSE = 24 * 1024 * 1024


class ImageInput(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)
    prompt: str = Field(min_length=1, max_length=8000)


async def generate(gateway, request):
    from .gateway import GatewayError
    from .production import usage_record
    try:
        value = ImageInput.model_validate(request.toolInput)
        if not value.prompt.strip():
            raise ValueError('empty prompt')
    except (ValueError, ValidationError) as error:
        raise GatewayError('tool_input', '请输入1～8000字图像描述', 422) from error
    provider = request.provider
    if provider.kind not in {'openai', 'compatible', 'local'} or not provider.supportsImageGeneration:
        raise GatewayError('image_capability', '请在AI设置启用支持GPT图像生成协议的服务', 422)
    await gateway.authorize_live(request, 'text')
    # Always select from the bound key's current models; text model IDs must
    # never be guessed into image endpoints or silently replace chat settings.
    listing = await gateway.execute(request.model_copy(update={'action': 'models'}))
    names = listing['models']
    selected = provider.imageModel.strip()
    if selected:
        if selected not in names or not selected.startswith('gpt-image-'):
            raise GatewayError('image_model', '指定GPT图像模型未出现在此Key的可用列表中；未发送生成请求', 422)
    else:
        selected = next((name for name in ['gpt-image-2.5', 'gpt-image-2'] if name in names), '')
        if not selected:
            selected = next((name for name in names if name.startswith('gpt-image-')), '')
        if not selected:
            raise GatewayError('image_model', '此Key的模型列表没有可用GPT图像模型；请在服务方开通后重试，未发送生成请求', 422)
    # Revocation or a budget change during model discovery applies to the POST.
    await gateway.authorize_live(request, 'text')
    base, headers = gateway.connection(request)
    try:
        async with httpx.AsyncClient(transport=gateway.transport, timeout=provider.timeoutMs/1000,
                                     follow_redirects=False, trust_env=False) as client:
            async with client.stream('POST', base+'images/generations', headers=headers,
                                     json={'model': selected, 'prompt': value.prompt, 'n': 1,
                                           'size': '1024x1024', 'output_format': 'png'}) as response:
                if not response.is_success:
                    raise GatewayError('provider_error', f'图像服务返回 {response.status_code}；任务已暂停，不会自动重试')
                raw = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(raw)+len(chunk) > MAX_RESPONSE:
                        raise GatewayError('image_size', '图像响应过大，已停止接收')
                    raw.extend(chunk)
                data = json.loads(raw)
                rows = data.get('data') if isinstance(data, dict) else None
                if not isinstance(rows, list) or len(rows) != 1 or not isinstance(rows[0], dict):
                    raise ValueError('one image required')
                encoded = rows[0].get('b64_json')
                if not isinstance(encoded, str) or len(encoded) > (MAX_IMAGE+2)//3*4:
                    raise ValueError('inline image required')
                image = base64.b64decode(encoded, validate=True)
                if len(image) > MAX_IMAGE or not image.startswith(b'\x89PNG\r\n\x1a\n'):
                    raise ValueError('PNG required')
                usage = usage_record(data.get('usage')) if isinstance(data.get('usage'), dict) else None
                return Response(image, media_type='image/png', headers={
                    'X-Auto-Studio-Model': quote(selected, safe=''),
                    'X-Auto-Studio-Provider': provider.id,
                    'X-Auto-Studio-Usage': quote(json.dumps(usage, separators=(',', ':')), safe=''),
                })
    except httpx.TimeoutException as error:
        raise GatewayError('provider_timeout', '图像请求超时，远程结果未知；请检查后手动决定是否重试') from error
    except httpx.HTTPError as error:
        raise GatewayError('provider_network', '图像连接中断，远程结果未知；不会自动重发') from error
    except (ValueError, TypeError, binascii.Error) as error:
        raise GatewayError('image_format', '服务未返回单张有效内嵌PNG图像；不下载不受信任的外部URL，任务已暂停', 422) from error
