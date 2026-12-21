"""The sole supplier adapter. No project state or editing authority lives here."""
from __future__ import annotations

from typing import Annotated, Any, Literal, Optional
from urllib.parse import quote, urlsplit

import os
import asyncio
import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, StreamingResponse, Response
from pydantic import BaseModel, ConfigDict, Field, SecretStr, StrictBool, StringConstraints


class GatewayError(Exception):
    def __init__(self, code: str, message: str, status: int = 400):
        self.code, self.message, self.status = code, message, status
        super().__init__(message)


def _supplier_response_error(status: int, content_type: str, body: str) -> Optional[GatewayError]:
    sample = body.lstrip().lower()
    if ("text/html" in content_type.lower() or "<!doctype html" in sample or "<html" in sample):
        return GatewayError(
            "provider_response",
            f"服务返回 {status}：HTML 响应，请检查 API 地址是否包含 /v1",
            status if status >= 400 else 502,
        )
    if "codex official clients" in sample or "forbidden_error" in sample:
        return GatewayError(
            "provider_client_restricted",
            "仅允许 Codex 官方客户端，请联系服务管理员检查账号、分组或服务配置",
            403,
        )
    return None


def normalized_base_url(value: str) -> str:
    """Return an OpenAI-compatible API root without duplicating /v1 paths."""
    try:
        parsed = urlsplit(value.strip())
        _ = parsed.port
    except ValueError as error:
        raise GatewayError("base_url", "请填写有效的 AI 服务地址") from error
    if not parsed.scheme or not parsed.netloc:
        raise GatewayError("base_url", "请填写有效的 AI 服务地址")
    path = parsed.path.rstrip("/")
    for suffix in ("/chat/completions", "/audio/transcriptions"):
        if path.lower().endswith(suffix):
            path = path[: -len(suffix)].rstrip("/")
            break
    if not path:
        path = "/v1"
    return parsed._replace(path=path, query="", fragment="").geturl().rstrip("/") + "/"


def complete_text(data: dict, kind: str) -> str:
    """Normalize completed visible text; never use reasoning or partial output."""
    try:
        if kind == "anthropic":
            finish = data.get("stop_reason")
            parts = data["content"]
            text = "".join(p["text"] for p in parts if p.get("type") == "text")
        elif kind == "gemini":
            candidate = data["candidates"][0]
            finish = candidate.get("finishReason")
            text = "".join(p.get("text", "") for p in candidate["content"]["parts"] if not p.get("thought", False))
        else:
            choice = data["choices"][0]
            finish = choice.get("finish_reason")
            message = choice["message"]
            if message.get("refusal"):
                raise GatewayError("model_refusal", "模型拒绝了本次请求，请调整目标后由操作者重试；工程未修改")
            text = message["content"]
            if isinstance(text, list):
                text = "".join(p.get("text", "") for p in text if isinstance(p, dict) and p.get("type") in {"text", "output_text"})
        if finish in {"length", "max_tokens", "MAX_TOKENS"}:
            raise GatewayError("incomplete_response", "模型返回被输出长度限制截断，未应用任何编辑。请缩小素材范围或调整模型配置后手动重试")
        if finish in {"content_filter", "SAFETY", "RECITATION", "tool_calls", "function_call", "tool_use"}:
            raise GatewayError("incomplete_response", "模型未完成可用的文字方案，未应用任何编辑。请检查服务或调整目标后手动重试")
    except (KeyError, IndexError, TypeError, AttributeError) as error:
        raise GatewayError("empty_response", "模型没有返回有效文字") from error
    if not isinstance(text, str) or not text.strip():
        raise GatewayError("empty_response", "模型没有返回有效文字")
    if len(text) > 1500000:
        raise GatewayError("bad_response", "模型返回过大，请缩小任务范围后重试；工程未修改")
    return text


class Provider(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str = Field(pattern=r"^[a-z0-9_-]+$", max_length=100)
    kind: Literal["openai", "anthropic", "gemini", "deepseek", "compatible", "video", "local"]
    baseUrl: str = Field(max_length=2000)
    model: str = Field(default="", max_length=200)
    timeoutMs: int = Field(ge=1000, le=300000)
    enabled: StrictBool
    supportsSpeech: StrictBool = False
    supportsImageGeneration: StrictBool = False
    imageModel: str = Field(default="", max_length=200)
    transcriptionEndpoint: str = Field(default="", max_length=2000)


class Grant(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: StrictBool
    audio: StrictBool
    frames: StrictBool
    video: StrictBool


class GatewayImage(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    data: str = Field(min_length=1, max_length=700000)
    label: str = Field(min_length=1, max_length=400)


class GatewayRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["models", "text", "submit-video", "query-video", "video-content", "transcribe", "production"]
    # Tool names and schemas are checked by both Go registry and Python workflow.
    toolId: str = Field(default="", max_length=100)
    toolInput: dict[str, Any] = Field(default_factory=dict)
    provider: Provider
    permissions: Grant
    key: SecretStr = SecretStr("")
    system: str = Field(default="", max_length=100000)
    input: str = Field(default="", max_length=1500000)
    prompt: str = Field(default="", max_length=100000)
    seconds: int = Field(default=6, ge=1, le=120)
    size: Literal["720x1280", "1280x720"] = "720x1280"
    mediaPath: str = Field(default="", max_length=10000)
    projectId: str = Field(default="", max_length=128)
    assetId: str = Field(default="", max_length=128)
    language: str = Field(default="", max_length=12, pattern=r"^[a-z-]*$")
    wordTimings: bool = False
    motionTerminology: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]] = Field(default_factory=list, max_length=100)
    motionSourceHash: str = Field(default="", pattern=r"^(?:[a-f0-9]{64})?$")
    remoteId: str = Field(default="", max_length=1000)
    idempotencyKey: str = Field(default="", max_length=200)
    images: list[GatewayImage] = Field(default_factory=list, max_length=8)


class ModelGateway:
    def __init__(self, transport: Optional[httpx.AsyncBaseTransport] = None, authorizer=None):
        self.transport = transport
        self.authorizer = authorizer

    async def authorize_live(self, request: GatewayRequest, kind: str):
        self.authorize(request, kind)
        if self.authorizer:
            await self.authorizer(request, kind)
            return
        base, token = os.environ.get("AUTO_STUDIO_PERMISSION_URL", ""), os.environ.get("AUTO_STUDIO_PERMISSION_TOKEN", "")
        if not base.startswith("http://127.0.0.1:") or not token:
            raise GatewayError("data_scope", "缺少 Go 当前授权，已停止发送内容")
        async with httpx.AsyncClient(timeout=5,follow_redirects=False,trust_env=False) as client:
            try:
                check = {"providerId":request.provider.id,"kind":kind}
                if kind == "frames" or request.images:
                    check["operation"] = "analyze-video"
                elif request.action == "production":
                    check["operation"] = {"generate_voice":"generate-voice", "generate_image":"generate-image", "transcribe_audio":"transcribe-audio"}.get(request.toolId,"production-planning")
                elif request.toolId in {"editor-assist", "motion-transcribe"}:
                    check["operation"] = "transcribe-audio" if kind == "audio" else "production-planning"
                response = await client.post(base + "/api/v1/permissions/check",headers={"Authorization":"Bearer "+token},json=check)
                if response.status_code != 200:
                    if response.status_code == 409:
                        try:
                            failure = response.json()
                        except ValueError:
                            failure = {}
                        if isinstance(failure, dict) and failure.get("code") == "budget_unknown":
                            raise GatewayError("budget_unknown", "已设置预算上限，但模型价格未知，无法核实本次调用是否超额；任务已暂停，未发送模型请求。", 409)
                    if response.status_code == 403:
                        try:
                            failure = response.json()
                        except ValueError:
                            failure = {}
                        if isinstance(failure, dict) and failure.get("code") == "speech_capability":
                            raise GatewayError("speech_capability", "此服务尚未授权语音合成能力，请检查配音服务设置", 403)
                        if isinstance(failure, dict) and failure.get("code") == "image_capability":
                            raise GatewayError("image_capability", "此服务尚未启用图像生成能力，请检查图像服务设置", 403)
                    raise GatewayError("data_scope", "此服务的内容授权已撤销或不可用，请检查 AI 设置",403)
            except httpx.HTTPError as error:
                raise GatewayError("data_scope", "无法核实 Go 当前授权，已停止发送内容") from error

    async def speech_chunk(self, request: GatewayRequest, audio: bytes) -> dict:
        base, headers = self.connection(request)
        fields = {"model":request.provider.model,"response_format":"verbose_json","timestamp_granularities[]":["segment","word"] if request.wordTimings else "segment"}
        if request.language:
            fields["language"] = request.language
        if request.toolId == "motion-transcribe" and request.motionTerminology:
            fields["prompt"] = "、".join(request.motionTerminology)
        try:
            async with httpx.AsyncClient(transport=self.transport,timeout=request.provider.timeoutMs/1000,follow_redirects=False,trust_env=False) as client:
                response = await client.post(self.transcription_endpoint(request, base),headers=headers,data=fields,files={"file":("audio.wav",audio,"audio/wav")})
                if not response.is_success:
                    # A confirmed plain-text missing route is distinct from a
                    # model_not_found JSON response at a working ASR endpoint.
                    if response.status_code == 404 and response.text.strip().lower() == "404 page not found":
                        raise GatewayError("speech_endpoint_unavailable", "当前服务的语音转写接口不可用（HTTP 404），本次转写已停止；请核对服务地址及转写接口支持后手动重试，无需重复绑定已保存的 Key")
                    message=response.text[:500]
                    secret=request.key.get_secret_value()
                    if secret: message=message.replace(secret,"[redacted]")
                    raise GatewayError("provider_error",f"服务返回 {response.status_code}：{message}")
                value=response.json()
                if not isinstance(value,dict): raise GatewayError("bad_response","转写服务未返回有效对象")
                return value
        except httpx.TimeoutException as error:
            raise GatewayError("provider_timeout","转写请求超时，请核实服务状态后由操作者处理") from error
        except httpx.HTTPError as error:
            raise GatewayError("provider_network","无法连接转写服务，任务已停止") from error
        except ValueError as error:
            raise GatewayError("bad_response","转写服务返回无效 JSON") from error

    def connection(self, request: GatewayRequest) -> tuple[str, dict[str, str]]:
        provider = request.provider
        if not provider.enabled:
            raise GatewayError("provider", "请先启用 AI 服务")
        try:
            url = urlsplit(provider.baseUrl)
            _ = url.port
        except ValueError as error:
            raise GatewayError("base_url", "请填写有效的 AI 服务地址") from error
        local = url.hostname in {"localhost", "127.0.0.1", "::1"}
        if not url.hostname or url.username or url.password or url.query or url.fragment or (url.scheme != "https" and not (url.scheme == "http" and local)):
            raise GatewayError("base_url", "在线服务请使用 HTTPS，本地服务可使用 HTTP")
        key = request.key.get_secret_value()
        if not key and not local:
            raise GatewayError("key", "请填写并保存 API Key")
        if provider.kind == "anthropic":
            headers = {"x-api-key": key, "anthropic-version": "2023-06-01"}
        elif provider.kind == "gemini":
            headers = {"x-goog-api-key": key}
        else:
            headers = {"Authorization": "Bearer " + (key or "local")}
        return normalized_base_url(provider.baseUrl), headers

    def transcription_endpoint(self, request: GatewayRequest, base: str | None = None) -> str:
        explicit = request.provider.transcriptionEndpoint.strip()
        if explicit:
            try:
                endpoint = urlsplit(explicit)
                _ = endpoint.port
            except ValueError as error:
                raise GatewayError("base_url", "请填写有效的语音转写接口地址") from error
            local = endpoint.hostname in {"localhost", "127.0.0.1", "::1"}
            if (
                not endpoint.hostname
                or endpoint.username
                or endpoint.password
                or endpoint.query
                or endpoint.fragment
                or (endpoint.scheme != "https" and not (endpoint.scheme == "http" and local))
            ):
                raise GatewayError("base_url", "请填写有效的语音转写接口地址")
            return explicit.rstrip("/")
        return (base or normalized_base_url(request.provider.baseUrl)).rstrip("/") + "/audio/transcriptions"

    def authorize(self, request: GatewayRequest, kind: str) -> None:
        if not getattr(request.permissions, kind, False):
            label = {"text": "文字", "audio": "音频", "frames": "视频关键帧", "video": "视频生成请求"}[kind]
            raise GatewayError("data_scope", "请在 AI 设置中允许此服务接收" + label, 403)

    async def execute(self, request: GatewayRequest) -> Any:
        if request.action == "production":
            from .production import execute
            return await execute(self,request)
        base, headers = self.connection(request)
        provider = request.provider
        if request.action in {"text", "submit-video"}:
            self.authorize(request, "text")
            if not provider.model.strip():
                raise GatewayError("model", "尚未选择模型，请选择模型并保存")
        if request.action == "text" and provider.kind == "video":
            raise GatewayError("provider", "文字任务需要选择文字模型服务")
        if request.action == "text" and request.toolId == "editor-assist":
            await self.authorize_live(request, "text")
        if request.images:
            if request.action != "text" or request.toolId not in {"editor-assist", "match_article_images"}:
                raise GatewayError("image_input", "图片输入仅用于已授权的编辑器画面分析和文章选图")
            await self.authorize_live(request, "text")
            await self.authorize_live(request, "frames")
            import base64
            import binascii
            for frame in request.images:
                try:
                    image = base64.b64decode(frame.data, validate=True)
                except (ValueError, binascii.Error) as error:
                    raise GatewayError("image_input", "关键帧编码无效") from error
                if not image.startswith(b"\xff\xd8") or not image.endswith(b"\xff\xd9"):
                    raise GatewayError("image_input", "关键帧必须是实际JPEG")
        if request.action == "transcribe":
            self.authorize(request, "audio")
            if provider.kind not in {"openai", "compatible", "local"}:
                raise GatewayError("speech_provider", "请选择支持 OpenAI 音频转写协议的服务")
            if not provider.model.strip():
                raise GatewayError("model", "请选择支持时间戳的语音转写模型")
            from .transcription import transcribe
            return await transcribe(self,request)
        route, method, payload, files = "models", "GET", None, None
        if request.action == "text":
            method = "POST"
            if provider.kind == "anthropic":
                route = "messages"
                payload = {"model": provider.model, "max_tokens": 4096, "system": request.system, "messages": [{"role": "user", "content": request.input}]}
                if request.images:
                    payload["messages"][0]["content"] = [{"type":"text", "text":request.input}] + [part for image in request.images for part in [{"type":"text", "text":image.label}, {"type":"image", "source":{"type":"base64", "media_type":"image/jpeg", "data":image.data}}]]
            elif provider.kind == "gemini":
                route = "models/" + quote(provider.model, safe="") + ":generateContent"
                payload = {"systemInstruction": {"parts": [{"text": request.system}]}, "contents": [{"role": "user", "parts": [{"text": request.input}]}]}
                if request.images:
                    payload["contents"][0]["parts"] += [part for image in request.images for part in [{"text":image.label}, {"inlineData":{"mimeType":"image/jpeg", "data":image.data}}]]
            else:
                route = "chat/completions"
                payload = {"model": provider.model, "messages": [{"role": "system", "content": request.system}, {"role": "user", "content": request.input}], "temperature": 0.3}
                if request.images:
                    payload["messages"][1]["content"] = [{"type":"text", "text":request.input}] + [part for image in request.images for part in [{"type":"text", "text":image.label}, {"type":"image_url", "image_url":{"url":"data:image/jpeg;base64," + image.data}}]]
        elif request.action == "submit-video":
            self.authorize(request, "video")
            if provider.kind != "video":
                raise GatewayError("video_provider", "请选择独立的视频生成服务")
            if not request.idempotencyKey:
                raise GatewayError("input", "视频提交缺少幂等标识")
            route, method = "videos", "POST"
            headers["Idempotency-Key"] = request.idempotencyKey
            files = {name: (None, value) for name, value in {"model": provider.model, "prompt": request.prompt, "seconds": str(request.seconds), "size": request.size}.items()}
        elif request.action in {"query-video", "video-content"}:
            if provider.kind != "video" or not request.remoteId:
                raise GatewayError("input", "无效的视频生成任务")
            route = "videos/" + quote(request.remoteId, safe="")
            if request.action == "video-content":
                route += "/content"

        client = httpx.AsyncClient(transport=self.transport, timeout=provider.timeoutMs / 1000, follow_redirects=False, trust_env=False)
        response: Optional[httpx.Response] = None
        try:
            upstream = client.build_request(method, base + route, headers=headers, json=payload, files=files)
            response = await client.send(upstream, stream=request.action == "video-content")
            if not response.is_success:
                await response.aread()
                supplier_error = _supplier_response_error(
                    response.status_code,
                    response.headers.get("content-type", ""),
                    response.text,
                )
                if supplier_error:
                    raise supplier_error
                message = response.text[:500]
                key = request.key.get_secret_value()
                if key:
                    message = message.replace(key, "[redacted]")
                raise GatewayError("provider_error", f"服务返回 {response.status_code}：{message}")
            if request.action == "video-content":
                async def content():
                    try:
                        async for chunk in response.aiter_bytes():
                            yield chunk
                    finally:
                        await response.aclose()
                        await client.aclose()
                return StreamingResponse(content(), media_type=response.headers.get("content-type", "application/octet-stream"))
            await response.aread()
            supplier_error = _supplier_response_error(
                response.status_code,
                response.headers.get("content-type", ""),
                response.text,
            )
            if supplier_error:
                raise supplier_error
            data = response.json()
            if not isinstance(data, dict):
                raise GatewayError("bad_response", "服务没有返回有效对象")
            if request.action == "models":
                if isinstance(data.get("data"), list):
                    names = [row["id"] for row in data["data"] if isinstance(row, dict) and isinstance(row.get("id"), str)]
                else:
                    models = data.get("models", [])
                    if not isinstance(models, list):
                        raise GatewayError("bad_response", "服务返回了无效模型列表")
                    names = [row["name"].removeprefix("models/") for row in models if isinstance(row, dict) and isinstance(row.get("name"), str)]
                return {"models": names[:200]}
            if request.action == "text":
                try:
                    text = complete_text(data, provider.kind)
                except GatewayError as error:
                    from .production import usage_record
                    error.receipt = {"providerId": provider.id, "model": provider.model,
                                     "usage": usage_record(data.get("usage", data.get("usageMetadata"))),
                                     "costUSD": None, "resultValidation": "failed"}
                    raise
                return {"text": text, "usage": data.get("usage", data.get("usageMetadata"))}
            if not isinstance(data.get("id"), str) or not isinstance(data.get("status"), str):
                raise GatewayError("bad_response", "视频服务返回缺少任务标识或状态")
            return data
        except httpx.TimeoutException as error:
            raise GatewayError("provider_timeout", "模型请求超时，任务已停止；请核实远程状态后由操作者选择处理") from error
        except httpx.HTTPError as error:
            raise GatewayError("provider_network", "无法连接模型服务，任务已停止，请检查地址或网络") from error
        except ValueError as error:
            raise GatewayError("bad_response", "模型服务返回了无效 JSON") from error
        finally:
            if request.action != "video-content" or response is None or not response.is_success:
                if response is not None:
                    await response.aclose()
                await client.aclose()


router = APIRouter()
gateway = ModelGateway()


@router.post("/internal/gateway")
async def execute(request: GatewayRequest, connection: Request):
    task = asyncio.create_task(gateway.execute(request))
    try:
        while not task.done():
            await asyncio.wait({task}, timeout=0.25)
            if not task.done() and await connection.is_disconnected():
                task.cancel()
                await asyncio.gather(task,return_exceptions=True)
                return Response(status_code=499)
        return await task
    except GatewayError as error:
        return JSONResponse({"code": error.code, "error": error.message, **({"receipt":error.receipt} if hasattr(error,'receipt') else {})}, status_code=error.status)
    finally:
        if not task.done():
            task.cancel()
            await asyncio.gather(task,return_exceptions=True)
