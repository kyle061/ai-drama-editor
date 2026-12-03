"""Real audio preparation, timestamped ASR and resumable chunk cache.

No editable project is stored here. Only the operator-confirmed Go command
result may become the timeline; failed requests never silently retry.
"""
from __future__ import annotations
import asyncio
import hashlib
import json
import math
import os
import re
from pathlib import Path
import tempfile
from typing import TYPE_CHECKING
if TYPE_CHECKING:
    from .gateway import ModelGateway, GatewayRequest


def owned_project(root: Path, identifier: str) -> Path:
    from .gateway import GatewayError
    if not identifier or any(c not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-" for c in identifier):
        raise GatewayError("media_path", "无效的工程标识")
    directory = root / "projects" / identifier
    if not directory.is_dir() or directory.resolve() != directory:
        raise GatewayError("media_path", "工程目录不可用")
    return directory


def content_hash(file: Path) -> str:
    digest = hashlib.sha256()
    with file.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


async def media_command(name: str, *args: str) -> bytes:
    from .gateway import GatewayError
    binary = os.environ.get("AUTO_STUDIO_" + name.upper(), name)
    try:
        process = await asyncio.create_subprocess_exec(binary, *args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
    except OSError as error:
        raise GatewayError("media_binary", "无法启动音频处理工具，请检查应用安装") from error
    try:
        stdout, stderr = await asyncio.wait_for(process.communicate(), timeout=120)
        if process.returncode:
            raise GatewayError("media_failed", "音频处理失败：" + stderr.decode("utf-8", errors="replace")[-400:])
        return stdout
    except asyncio.TimeoutError as error:
        raise GatewayError("media_timeout", "本地音频处理超时，任务已停止") from error
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()


def checked_segments(data: dict, limit: float) -> list[dict]:
    from .gateway import GatewayError
    if not isinstance(data, dict):
        raise GatewayError("speech_timestamps", "转写服务未返回有效对象")
    rows = data.get("segments")
    if not isinstance(rows, list) or len(rows) > 5000:
        raise GatewayError("speech_timestamps", "转写模型未返回分段时间戳，请选择支持 verbose_json 的语音模型")
    result = []
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("text"), str):
            raise GatewayError("speech_timestamps", "转写服务返回了无效字幕段")
        start, end = row.get("start"), row.get("end")
        if isinstance(start, bool) or isinstance(end, bool) or not isinstance(start, (int,float)) or not isinstance(end, (int,float)) or not math.isfinite(start) or not math.isfinite(end) or start < 0 or end <= start or end > limit + 0.1:
            raise GatewayError("speech_timestamps", "转写时间戳超出音频范围")
        start_ms, end_ms = round(start * 1000), min(round(end * 1000), round(limit * 1000))
        if end_ms <= start_ms or len(row["text"]) > 20000:
            raise GatewayError("speech_timestamps", "转写分段过短或文字过长")
        if row["text"].strip():
            result.append({"startMs": start_ms, "endMs": end_ms, "text": row["text"].strip()})
    return result


def checked_language(data: dict, requested: str) -> str:
    from .gateway import GatewayError
    language = data.get("language") or requested or "und"
    if isinstance(language,str):
        language = language.lower().strip()
        language = {"chinese":"zh","english":"en","japanese":"ja","korean":"ko","spanish":"es","french":"fr","german":"de","italian":"it","portuguese":"pt","russian":"ru","arabic":"ar","hindi":"hi","thai":"th","vietnamese":"vi","turkish":"tr","dutch":"nl","indonesian":"id","cantonese":"yue"}.get(language,language)
    if not isinstance(language,str) or not re.fullmatch(r"[a-z]{2,3}(?:-[a-z]{2,8})?",language) or len(language)>12:
        raise GatewayError("speech_language", "转写服务返回无效语言")
    return language


async def transcribe(gateway: ModelGateway, request: GatewayRequest) -> dict:
    from .gateway import GatewayError
    try:
        return await _transcribe(gateway, request)
    except OSError as error:
        raise GatewayError("media_io", "无法读取素材或保存分析缓存，转写已停止，请检查磁盘和文件权限") from error
    except (ValueError, TypeError) as error:
        raise GatewayError("media_response", "音频分析返回无效数据，转写已停止") from error


async def _transcribe(gateway: ModelGateway, request: GatewayRequest) -> dict:
    from .gateway import GatewayError
    configured = os.environ.get("AUTO_STUDIO_MEDIA_ROOT", "")
    if not configured:
        raise GatewayError("media_path", "缺少本机素材工作区")
    root = Path(configured).resolve()
    directory = owned_project(root, request.projectId)
    file = Path(request.mediaPath).resolve()
    if not file.is_relative_to(directory) or not file.is_file() or file.stat().st_size > 1024**3:
        raise GatewayError("media_path", "转写只能使用当前工程的本机媒体副本")
    fingerprint = file.stat()
    await gateway.authorize_live(request, "audio")
    info = json.loads(await media_command("ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", str(file)))
    try:
        duration = float(info["format"]["duration"])
    except (KeyError, TypeError, ValueError) as error:
        raise GatewayError("audio_duration", "无法读取音频时长") from error
    if not math.isfinite(duration) or duration <= 0 or not any(s.get("codec_type") == "audio" for s in info.get("streams", [])):
        raise GatewayError("no_audio", "素材没有可识别的音轨")
    digest = await asyncio.to_thread(content_hash, file)
    cache = directory / ".analysis" / "transcripts"
    if not cache.resolve().is_relative_to(directory):
        raise GatewayError("media_path", "分析缓存目录越出工程范围")
    cache.mkdir(parents=True, exist_ok=True)
    segments, languages, cached = [], [], 0
    chunks = math.ceil(duration / 300)
    if chunks>60:
        raise GatewayError("audio_duration", "单次转写最多 5 小时，请拆分素材后处理")
    for index in range(chunks):
        # Re-read current Go authority before EVERY chunk, even a cache hit.
        await gateway.authorize_live(request, "audio")
        offset, length = index * 300, min(300, duration - index * 300)
        identity = {"version":1,"hash":digest,"provider":request.provider.id,"kind":request.provider.kind,"base":request.provider.baseUrl,"model":request.provider.model,"language":request.language,"offset":offset,"length":length}
        key = hashlib.sha256(json.dumps(identity,sort_keys=True).encode()).hexdigest()
        target = cache / (key + ".json")
        result = None
        if target.is_file() and not target.is_symlink():
            try:
                previous = json.loads(target.read_text(encoding="utf-8"))
                if isinstance(previous,dict) and previous.get("identity") == identity:
                    checked_segments(previous["response"],length)
                    checked_language(previous["response"],request.language)
                    result = previous["response"]
                    cached += 1
            except (OSError, ValueError, KeyError, GatewayError):
                result = None
        if result is None:
            try:
                with tempfile.TemporaryDirectory(prefix="asr-",dir=cache) as temporary:
                    audio = Path(temporary) / "audio.wav"
                    await media_command("ffmpeg","-hide_banner","-loglevel","error","-y","-ss",str(offset),"-i",str(file),"-t",str(length),"-vn","-ac","1","-ar","16000","-c:a","pcm_s16le",str(audio))
                    await gateway.authorize_live(request, "audio")
                    result = await gateway.speech_chunk(request, audio.read_bytes())
                    checked_segments(result,length)
                    checked_language(result,request.language)
                    current = file.stat()
                    if current.st_size != fingerprint.st_size or current.st_mtime_ns != fingerprint.st_mtime_ns:
                        raise GatewayError("media_changed", "素材文件在分析期间发生变化，请重新导入后转写")
                with tempfile.NamedTemporaryFile(mode="w",encoding="utf-8",dir=cache,delete=False) as output:
                    temporary_name = output.name
                    json.dump({"identity":identity,"response":result},output,ensure_ascii=False)
                try:
                    os.replace(temporary_name,target)
                finally:
                    Path(temporary_name).unlink(missing_ok=True)
            except GatewayError as error:
                raise GatewayError(error.code, f"语音转写第 {index+1}/{chunks} 段停止：{error.message}。已完成分段保留，由操作者选择重试或更换模型",error.status) from error
        language = checked_language(result,request.language)
        languages.append(language)
        segments.extend({**row,"startMs":row["startMs"]+round(offset*1000),"endMs":row["endMs"]+round(offset*1000),"language":language} for row in checked_segments(result,length))
        if len(segments) > 5000:
            raise GatewayError("speech_timestamps", "转写结果分段过多，请拆分素材")
    current = file.stat()
    if current.st_size != fingerprint.st_size or current.st_mtime_ns != fingerprint.st_mtime_ns:
        raise GatewayError("media_changed", "素材文件在分析期间发生变化，请重新导入后转写")
    return {"assetId":request.assetId,"segments":segments,"languages":sorted(set(languages)),"chunks":chunks,"cachedChunks":cached,"model":request.provider.model,"sourceHash":digest}
