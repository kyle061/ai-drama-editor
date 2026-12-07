"""Real audio preparation, timestamped ASR and resumable chunk cache.

No editable project is stored here. Only the operator-confirmed Go command
result may become the timeline; failed requests never silently retry.
"""
from __future__ import annotations
import asyncio
from bisect import bisect_left
import hashlib
import json
import math
import os
import re
from pathlib import Path
import tempfile
import unicodedata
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


def owned_motion_media(root: Path, request: GatewayRequest) -> tuple[Path, Path]:
    from .gateway import GatewayError
    unavailable = GatewayError("media_path", "转写只能使用当前工作区已登记的音视频素材")
    directory = root / "motion-workspace"
    registry = directory / "assets.json"
    if directory.resolve() != directory or registry.is_symlink() or not registry.is_file() or registry.stat().st_size > 16 * 1024 * 1024:
        raise unavailable
    try:
        records = json.loads(registry.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise unavailable from error
    if not isinstance(records, list):
        raise unavailable
    matches = [item for item in records if isinstance(item, dict) and item.get("id") == request.assetId]
    if len(matches) != 1:
        raise unavailable
    record = matches[0]
    if record.get("missing") or record.get("kind") not in {"video", "audio"} or not request.motionSourceHash or record.get("sha256") != request.motionSourceHash:
        raise unavailable
    local = record.get("localPath")
    if not isinstance(local, str) or local != request.mediaPath:
        raise unavailable
    original = Path(local)
    if not original.is_absolute() or original.is_symlink():
        raise unavailable
    file = original.resolve()
    if record.get("mode") == "copy":
        name = record.get("storedName")
        if not isinstance(name, str) or Path(name).name != name or file != directory / "media" / name:
            raise unavailable
    elif record.get("mode") != "linked":
        raise unavailable
    if not file.is_file() or not 0 < file.stat().st_size <= 1024**3:
        raise unavailable
    return directory, file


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


def checked_words(data: dict, limit: float) -> list[dict]:
    rows = data.get("words")
    if not isinstance(rows, list) or len(rows) > 12000:
        return []
    result = []
    for row in rows:
        if not isinstance(row, dict):
            return []
        text, start, end = row.get("word"), row.get("start"), row.get("end")
        if not isinstance(text, str) or not 1 <= len(text.strip()) <= 100:
            return []
        if any(type(at) not in (int, float) or not math.isfinite(at) for at in (start, end)):
            return []
        if not 0 <= start < end <= limit + .1:
            return []
        first, last = round(start * 1000), min(round(end * 1000), round(limit * 1000))
        if last <= first or (result and first < result[-1]["endMs"]):
            return []
        result.append({"text": text, "startMs": first, "endMs": last})
    return result


def checked_segments(data: dict, limit: float, include_words: bool = False) -> list[dict]:
    from .gateway import GatewayError
    if not isinstance(data, dict):
        raise GatewayError("speech_timestamps", "转写服务未返回有效对象")
    rows = data.get("segments")
    if not isinstance(rows, list) or len(rows) > 5000:
        raise GatewayError("speech_timestamps", "转写模型未返回分段时间戳，请选择支持 verbose_json 的语音模型")
    result = []
    words = checked_words(data, limit) if include_words else []
    starts = [word["startMs"] for word in words]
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
            segment = {"startMs": start_ms, "endMs": end_ms, "text": row["text"].strip()}
            if include_words:
                if words:
                    first, last = bisect_left(starts, start_ms), bisect_left(starts, end_ms)
                    inside = words[first:last]
                else:
                    inside = checked_words(row, limit)
                inside = [word for word in inside if start_ms <= word["startMs"] and word["endMs"] <= end_ms]
                if 0 < len(inside) <= 200:
                    segment["words"] = inside
            result.append(segment)
    return result


def readable_motion_segments(segment: dict) -> list[dict]:
    """Lay out long captions on real word boundaries while preserving the transcript."""
    text = segment["text"]
    words = segment.get("words", [])
    max_ms, max_columns = 6000, 48
    columns = [0]
    for character in text:
        columns.append(columns[-1] + (2 if unicodedata.east_asian_width(character) in {"F", "W"} else 1))
    if len(words) < 2 or (segment["endMs"] - segment["startMs"] <= max_ms and columns[-1] <= max_columns):
        return [segment]

    def separators(value: str) -> bool:
        return all(c.isspace() or unicodedata.category(c).startswith("P") for c in value)

    starts = []
    cursor = 0
    for word in words:
        spoken = word["text"].strip()
        at = text.find(spoken, cursor)
        if at < 0 or not separators(text[cursor:at]):
            return [segment]
        starts.append(at)
        cursor = at + len(spoken)
    if not separators(text[cursor:]):
        return [segment]
    # Leading punctuation belongs to the first cue and inter-word punctuation to the preceding cue.
    starts[0] = 0
    starts.append(len(text))

    result = []
    first = 0
    while first < len(words):
        last = first
        preferred = first
        while last < len(words):
            end = words[last]["endMs"]
            width = columns[starts[last + 1]] - columns[starts[first]]
            duration = end - words[first]["startMs"]
            if last > first and (width > max_columns or duration > max_ms):
                if preferred > first:
                    last = preferred
                break
            token = text[starts[last]:starts[last + 1]].rstrip()
            punctuation = token.rstrip('”’」』】）")').endswith(("。", "？", "！", ".", "?", "!", "…"))
            last += 1
            pause = words[last]["startMs"] - end if last < len(words) else 0
            if punctuation or pause >= 500:
                break
            if (duration >= 1800 or width >= 18) and (
                pause >= 300 or token.endswith(("，", ",", "、", "；", ";", "：", ":"))
            ):
                preferred = last

        result.append({
            "text": text[starts[first]:starts[last]].strip(),
            "startMs": words[first]["startMs"],
            "endMs": words[last - 1]["endMs"],
            "words": words[first:last],
        })
        first = last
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
    if request.toolId == "motion-transcribe":
        directory, file = owned_motion_media(root, request)
    else:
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
    if request.toolId == "motion-transcribe" and digest != request.motionSourceHash:
        raise GatewayError("media_changed", "素材内容已变化，请重新导入或关联后转写")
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
        if request.wordTimings:
            identity["wordTimings"] = True
        if request.toolId == "motion-transcribe" and request.motionTerminology:
            identity["terminology"] = request.motionTerminology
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
        shift = round(offset * 1000)
        rows = checked_segments(result, length, request.wordTimings)
        if request.toolId == "motion-transcribe":
            rows = [cue for row in rows for cue in readable_motion_segments(row)]
        for row in rows:
            segment = {**row, "startMs": row["startMs"] + shift, "endMs": row["endMs"] + shift, "language": language}
            if row.get("words"):
                segment["words"] = [{**word, "startMs": word["startMs"] + shift, "endMs": word["endMs"] + shift} for word in row["words"]]
            segments.append(segment)
        if len(segments) > 5000:
            raise GatewayError("speech_timestamps", "转写结果分段过多，请拆分素材")
    current = file.stat()
    if current.st_size != fingerprint.st_size or current.st_mtime_ns != fingerprint.st_mtime_ns:
        raise GatewayError("media_changed", "素材文件在分析期间发生变化，请重新导入后转写")
    result = {"assetId":request.assetId,"segments":segments,"languages":sorted(set(languages)),"chunks":chunks,"cachedChunks":cached,"model":request.provider.model,"sourceHash":digest}
    if request.toolId == "motion-transcribe":
        result["durationSec"] = duration
    return result
