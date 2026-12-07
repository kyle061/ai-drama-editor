"""Saved editor planning: reuse Go context and the single ModelGateway."""
from pydantic import BaseModel, ConfigDict, Field, ValidationError


class FrameInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    assetId: str = Field(min_length=1, max_length=128)
    mediaPath: str = Field(min_length=1, max_length=10000)
    sourceHash: str = Field(pattern=r"^[a-f0-9]{64}$")
    sourceMs: float = Field(ge=0, allow_inf_nan=False)


class EditContext(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    system: str = Field(min_length=1, max_length=100000)
    context: str = Field(min_length=1, max_length=1000000)
    expectedModel: str = Field(min_length=1, max_length=200)
    conversation: bool = False
    projectId: str = Field(default="", max_length=128)
    frames: list[FrameInput] = Field(default_factory=list, max_length=8)


async def inspect_frames(gateway, request, value, *, suffixes=None, max_bytes=1024**3):
    """Bounded actual source frames, never a model-generated description fixture."""
    import asyncio
    import base64
    import hashlib
    import os
    from pathlib import Path
    from .gateway import GatewayError, GatewayImage
    from .transcription import owned_project, content_hash, media_command

    images, evidence = [], []
    if not value.frames:
        return images, evidence
    await gateway.authorize_live(request, "text")
    await gateway.authorize_live(request, "frames")
    configured = os.environ.get("AUTO_STUDIO_MEDIA_ROOT", "")
    if not configured:
        raise GatewayError("media_path", "缺少本机素材工作区")
    directory = owned_project(Path(configured).resolve(), value.projectId)
    checked = {}
    try:
        for frame in value.frames:
            original = Path(frame.mediaPath)
            file = original.resolve()
            if not original.is_absolute() or original != file or not file.is_relative_to(directory) or not file.is_file() or file.stat().st_size > max_bytes or (suffixes is not None and file.suffix.lower() not in suffixes):
                raise GatewayError("media_path", "画面分析只能读取当前工程的常规素材副本")
            if file not in checked:
                checked[file] = await asyncio.to_thread(content_hash, file)
            if checked[file] != frame.sourceHash:
                raise GatewayError("media_changed", "分析素材摘要已变化，请核对后重新开始")
            data = await media_command("ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error",
                "-protocol_whitelist", "file,pipe", "-ss", str(frame.sourceMs / 1000), "-i", str(file),
                "-frames:v", "1", "-vf", "scale=960:960:force_original_aspect_ratio=decrease",
                "-q:v", "4", "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1")
            if not data.startswith(b"\xff\xd8") or not data.endswith(b"\xff\xd9") or len(data) > 500000:
                raise GatewayError("frame_output", "无法取得有效关键帧，未发送模型")
            digest = hashlib.sha256(data).hexdigest()
            images.append(GatewayImage(data=base64.b64encode(data).decode("ascii"), label=f"素材 {frame.assetId}，源时间 {frame.sourceMs}ms；仅为抽样画面，未发送音频"))
            evidence.append({"assetId":frame.assetId, "sourceMs":frame.sourceMs, "sha256":digest})
        for file, digest in checked.items():
            if await asyncio.to_thread(content_hash, file) != digest:
                raise GatewayError("media_changed", "素材在抽帧期间变化，未发送模型")
    except OSError as error:
        raise GatewayError("media_io", "无法读取画面素材，请检查磁盘和文件权限") from error
    return images, evidence


async def execute(gateway, request):
    from .gateway import GatewayError
    from .production import usage_record
    try:
        value = EditContext.model_validate(request.toolInput)
    except ValidationError as error:
        raise GatewayError("tool_input", "剪辑上下文格式无效", 422) from error
    if request.provider.model != value.expectedModel:
        raise GatewayError("model_changed", "模型配置已变化，请核对后手动重试", 409)
    if (value.frames or value.projectId) and not value.conversation:
        raise GatewayError("tool_input", "仅对话分析可附加关键帧", 422)
    await gateway.authorize_live(request, "text")
    images, frames = await inspect_frames(gateway, request, value)
    result = await gateway.execute(request.model_copy(update={
        "action": "text", "toolId": "editor-assist",
        "system": value.system, "input": value.context, "images": images,
    }))
    reply = result["text"]
    if not reply.strip() or len(reply) > 60000:
        failure = GatewayError("tool_output", "剪辑方案为空或超过60000字符", 422)
        failure.receipt = {"providerId": request.provider.id, "model": request.provider.model,
                           "usage": usage_record(result.get("usage")), "costUSD": None,
                           "resultValidation": "failed"}
        raise failure
    receipt = {"result": {"reply": reply}, "providerId": request.provider.id,
               "model": request.provider.model, "usage": usage_record(result.get("usage")), "costUSD": None}
    if value.conversation:
        receipt["evidence"] = {"frames":frames, "sampled":bool(frames), "audioAnalyzed":False}
    return receipt
