"""Production ASR reuses the existing timestamped transcription and chunk cache."""
import asyncio
import json
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .transcription import content_hash, transcribe


class TranscriptionInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    projectId: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,100}$")
    assetId: str = Field(pattern=r"^[a-zA-Z0-9_-]{1,100}$")
    mediaPath: str = Field(min_length=1, max_length=10000)
    sourceHash: str = Field(pattern=r"^[a-f0-9]{64}$")
    editor: bool = False
    wordTimings: bool = False
    expectedModel: str = Field(default="", max_length=200)
    language: str = Field(max_length=12, pattern=r"^(?:[a-z]{2,3}(?:-[a-z]{2,8})?)?$")


async def execute(gateway, request):
    from .gateway import GatewayError
    from .transcription import owned_project
    import os

    try:
        value = TranscriptionInput.model_validate(request.toolInput)
    except ValidationError as error:
        raise GatewayError("tool_input", "转写工具输入无效", 422) from error
    if request.provider.kind not in {"openai", "compatible", "local"} or not request.provider.model.strip():
        raise GatewayError("speech_provider", "请选择支持 verbose_json 时间戳的音频转写服务与模型", 422)
    if value.editor and (not value.expectedModel or value.expectedModel != request.provider.model):
        raise GatewayError("model_changed", "ASR模型配置已变化，请核对后手动重试", 409)
    if not value.editor and value.expectedModel:
        raise GatewayError("tool_input", "配音转写不接受额外模型快照", 422)
    await gateway.authorize_live(request, "audio")
    configured = os.environ.get("AUTO_STUDIO_MEDIA_ROOT", "")
    if not configured:
        raise GatewayError("media_path", "缺少素材工作区")
    directory = owned_project(Path(configured).resolve(), value.projectId)
    file = Path(value.mediaPath)
    try:
        if not file.is_absolute() or file.resolve() != file or not file.is_relative_to(directory) or not file.is_file() or not 44 <= file.stat().st_size <= (1024**3 if value.editor else 16 * 1024 * 1024):
            raise GatewayError("media_path", "转写只能使用工程内的常规媒体副本")
        if await asyncio.to_thread(content_hash, file) != value.sourceHash:
            raise GatewayError("media_changed", "配音副本摘要已变化，已停止转写")
        # Preserve production action/toolId so EVERY live authorization checks
        # the ASR budget as well as audio grants, including cache hits.
        result = await transcribe(gateway, request.model_copy(update={
            "projectId": value.projectId, "assetId": value.assetId,
            "mediaPath": str(file), "language": value.language, "wordTimings": value.wordTimings,
        }))
        if result["sourceHash"] != value.sourceHash or await asyncio.to_thread(content_hash, file) != value.sourceHash:
            raise GatewayError("media_changed", "配音副本在转写期间发生变化，未发布字幕")
    except OSError as error:
        raise GatewayError("media_io", "无法读取配音副本，转写已停止") from error
    if (not value.editor and result["chunks"] != 1) or not 1 <= len(result["segments"]) <= (5000 if value.editor else 500) or any(len(s["text"]) > 2000 for s in result["segments"]):
        raise GatewayError("speech_timestamps", "未获得可用的配音时间戳字幕，或结果超过500句/每句2000字；请检查转写模型，不会编造时间戳", 422)
    output = {"result": result, "providerId": request.provider.id, "model": request.provider.model, "usage": None, "costUSD": None}
    if len(json.dumps(output, ensure_ascii=False).encode()) > 60000:
        raise GatewayError("speech_size", "字幕结果超过60KB，请拆分素材；已完成的识别分段缓存保留", 422)
    return output
