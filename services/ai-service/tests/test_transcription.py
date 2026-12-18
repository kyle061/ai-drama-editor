"""Real FFmpeg preparation with explicitly simulated ASR supplier responses."""
import asyncio
import hashlib
import json
import shutil
from pathlib import Path
import sys
import wave

import httpx
import pytest
from pydantic import SecretStr
from app.gateway import GatewayError, GatewayRequest, ModelGateway
from app.transcription import checked_segments, readable_motion_segments
from app.gateway import execute

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "scripts"))
from backend import media_binary


@pytest.fixture
def audio_request(tmp_path, monkeypatch):
    root = tmp_path / "workspace"
    directory = root / "projects" / "test-project"
    directory.mkdir(parents=True)
    source = directory / "explicit-test-audio.wav"
    with wave.open(str(source), "wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(8000)
        audio.writeframes(b"\0\0" * 8000 * 301)
    monkeypatch.setenv("AUTO_STUDIO_MEDIA_ROOT", str(root))
    for name in ("ffmpeg", "ffprobe"):
        monkeypatch.setenv("AUTO_STUDIO_" + name.upper(), str(media_binary(name)))
    return GatewayRequest.model_validate({
        "action": "transcribe",
        "provider": {"id":"asr-test","kind":"local","baseUrl":"http://127.0.0.1:3796/v1","model":"explicit-test-asr","timeoutMs":1000,"enabled":True},
        "permissions":{"text":False,"audio":True,"frames":False,"video":False},
        "projectId":"test-project","assetId":"test-asset","mediaPath":str(source),"language":"zh"
    })


async def granted(_request, kind):
    assert kind == "audio"


def test_registered_motion_media_returns_measured_words_with_chunk_offsets(audio_request):
    original = Path(audio_request.mediaPath)
    workspace = original.parents[2]
    motion = workspace / "motion-workspace"
    media = motion / "media"
    media.mkdir(parents=True)
    copied = media / original.name
    shutil.copyfile(original, copied)
    digest = hashlib.sha256(copied.read_bytes()).hexdigest()
    (motion / "assets.json").write_text(json.dumps([{
        "id": "motion-audio", "kind": "audio", "mode": "copy",
        "storedName": copied.name, "localPath": str(copied), "sha256": digest,
    }]), encoding="utf-8")
    request = audio_request.model_copy(update={
        "toolId": "motion-transcribe", "assetId": "motion-audio", "mediaPath": str(copied),
        "wordTimings": True, "motionSourceHash": digest, "motionTerminology": ["ClipForge", "时间线"],
    })
    calls = []

    def supplier(req):
        calls.append(req)
        assert req.content.count(b'name="timestamp_granularities[]"') == 2
        assert b"\r\nword\r\n" in req.content and b"\r\nsegment\r\n" in req.content
        assert b'name="prompt"' in req.content and "ClipForge、".encode() in req.content
        return httpx.Response(200, json={"language": "zh", "segments": [
            {"start": .1, "end": .8, "text": "打开，打开"},
        ], "words": [
            {"start": .15, "end": .3, "word": "打开"},
            {"start": .45, "end": .7, "word": "打开"},
        ]})

    gateway = ModelGateway(httpx.MockTransport(supplier), authorizer=granted)
    first = asyncio.run(gateway.execute(request))
    assert first["durationSec"] == 301
    assert first["segments"][1]["words"][1] == {"startMs": 300450, "endMs": 300700, "text": "打开"}
    repeat = asyncio.run(gateway.execute(request))
    assert repeat["cachedChunks"] == 2 and len(calls) == 2
    changed_terms = request.model_copy(update={"motionTerminology": ["ClipForge", "节拍"]})
    revised = asyncio.run(gateway.execute(changed_terms))
    assert revised["cachedChunks"] == 0 and len(calls) == 4
    assert "ClipForge、节拍".encode() in calls[-1].content
    with pytest.raises(GatewayError, match="已登记"):
        asyncio.run(gateway.execute(request.model_copy(update={"mediaPath": str(original)})))
    with copied.open("ab") as changed:
        changed.write(b"changed")
    with pytest.raises(GatewayError, match="素材内容已变化"):
        asyncio.run(gateway.execute(request))
    assert len(calls) == 4


def test_motion_splits_long_speech_at_punctuation_and_measured_word_boundaries():
    text = "上周作品的下载量已经破万了。谢谢大家的支持。Please check the opening titles before exporting this final clip."
    spoken = [
        "上周", "作品", "的", "下载量", "已经", "破万", "了", "谢谢", "大家", "的", "支持",
        "Please", "check", "the", "opening", "titles", "before", "exporting", "this", "final", "clip",
    ]
    raw_words = [
        {"word": word, "start": i * .4, "end": i * .4 + .32}
        for i, word in enumerate(spoken)
    ]
    original, = checked_segments({
        "segments": [{"text": text, "start": 0, "end": 9}],
        "words": raw_words,
    }, 9, include_words=True)
    result = readable_motion_segments(original)
    assert [cue["text"] for cue in result[:2]] == ["上周作品的下载量已经破万了。", "谢谢大家的支持。"]
    assert result[0]["endMs"] == 2720 and result[1]["startMs"] == 2800
    assert " ".join(cue["text"] for cue in result[2:]) == text[text.index("Please"):]
    assert [word for cue in result for word in cue["words"]] == original["words"]
    assert all(cue["startMs"] == cue["words"][0]["startMs"] for cue in result)
    assert all(cue["endMs"] == cue["words"][-1]["endMs"] for cue in result)
    assert all(cue["endMs"] - cue["startMs"] <= 6000 for cue in result)


def test_motion_long_caption_keeps_a_pause_after_a_short_opening_phrase():
    original, = checked_segments({
        "segments": [{"text": "先看这里，接下来核对画面并导出成片。", "start": 0, "end": 7}],
        "words": [
            {"word": "先看", "start": 0, "end": .3},
            {"word": "这里", "start": .3, "end": .8},
            {"word": "接下来", "start": 1.4, "end": 2},
            {"word": "核对画面", "start": 2, "end": 3},
            {"word": "并导出成片", "start": 3, "end": 6.8},
        ],
    }, 7, include_words=True)
    cues = readable_motion_segments(original)
    assert [(cue["text"], cue["startMs"], cue["endMs"]) for cue in cues] == [
        ("先看这里，", 0, 800), ("接下来核对画面并导出成片。", 1400, 6800),
    ]


def test_motion_retains_provider_segment_when_word_text_cannot_be_aligned():
    raw = {"segments": [{
        "text": "Please keep the entire sentence when the supplier words do not account for all of the text.",
        "start": 0, "end": 10,
        "words": [
            {"word": "Please", "start": 0, "end": .5},
            {"word": "sentence", "start": 1, "end": 1.5},
        ],
    }]}
    original, = checked_segments(raw, 10, include_words=True)
    assert readable_motion_segments(original) == [original]
    del original["words"]
    assert readable_motion_segments(original) == [original]


def test_real_wav_preparation_timestamp_offsets_and_cache_resume(audio_request):
    calls = []
    def supplier(req):
        calls.append(req)
        assert req.url.path == "/v1/audio/transcriptions"
        assert b"RIFF" in req.content and b"WAVE" in req.content
        assert b"verbose_json" in req.content and b"timestamp_granularities[]" in req.content
        assert audio_request.provider.model.encode() in req.content
        return httpx.Response(200,json={"language":"zh","segments":[{"start":0.1,"end":0.7,"text":"明确标注的模拟转写结果"}]})
    gateway = ModelGateway(httpx.MockTransport(supplier), authorizer=granted)
    result = asyncio.run(gateway.execute(audio_request))
    assert result["chunks"] == 2 and result["cachedChunks"] == 0
    assert result["segments"][1]["startMs"] == 300100
    assert result["sourceHash"] == hashlib.sha256(Path(audio_request.mediaPath).read_bytes()).hexdigest()
    repeated = asyncio.run(gateway.execute(audio_request))
    assert repeated["cachedChunks"] == 2 and len(calls) == 2
    cache = Path(audio_request.mediaPath).parent / ".analysis/transcripts"
    assert len(list(cache.glob("*.json"))) == 2
    assert not list(cache.glob("asr-*"))
    audio_request.provider.model = "another-test-asr"
    assert asyncio.run(gateway.execute(audio_request))["cachedChunks"] == 0
    assert len(calls) == 4


def test_chunk_failure_never_retries_and_operator_retry_reuses_completed_chunk(audio_request):
    calls = []
    fail = True
    def supplier(req):
        calls.append(req)
        if len(calls) == 2 and fail:
            return httpx.Response(429, text="explicit-test-secret quota exhausted")
        return httpx.Response(200,json={"language":"zh","segments":[{"start":0,"end":0.5,"text":"test fixture"}]})
    gateway = ModelGateway(httpx.MockTransport(supplier), authorizer=granted)
    audio_request.key = SecretStr("explicit-test-secret")
    with pytest.raises(GatewayError,match="2/2") as error:
        asyncio.run(gateway.execute(audio_request))
    assert "explicit-test-secret" not in str(error.value)
    assert len(calls) == 2
    fail = False
    result = asyncio.run(gateway.execute(audio_request))
    assert len(calls) == 3 and result["cachedChunks"] == 1


def test_current_authorization_revoked_between_chunks_stops_future_sends(audio_request):
    calls = []
    async def authorize(_request, _kind):
        if calls:
            raise GatewayError("data_scope", "音频授权已撤销",403)
    def supplier(req):
        calls.append(req)
        return httpx.Response(200,json={"segments":[{"start":0,"end":0.5,"text":"test"}]})
    with pytest.raises(GatewayError,match="撤销"):
        asyncio.run(ModelGateway(httpx.MockTransport(supplier),authorizer=authorize).execute(audio_request))
    assert len(calls) == 1


def test_denied_and_unverifiable_permission_never_send_audio(audio_request,monkeypatch):
    calls = []
    gateway = ModelGateway(httpx.MockTransport(lambda req: calls.append(req)))
    audio_request.permissions.audio = False
    with pytest.raises(GatewayError,match="音频"):
        asyncio.run(gateway.execute(audio_request))
    audio_request.permissions.audio = True
    monkeypatch.delenv("AUTO_STUDIO_PERMISSION_URL",raising=False)
    monkeypatch.delenv("AUTO_STUDIO_PERMISSION_TOKEN",raising=False)
    with pytest.raises(GatewayError,match="Go 当前授权"):
        asyncio.run(gateway.execute(audio_request))
    assert not calls


def test_external_media_and_cache_symlink_rejected(audio_request,tmp_path):
    gateway = ModelGateway(authorizer=granted)
    original = audio_request.mediaPath
    outside = tmp_path / "outside.wav"
    outside.write_bytes(Path(original).read_bytes())
    audio_request.mediaPath = str(outside)
    with pytest.raises(GatewayError,match="当前工程"):
        asyncio.run(gateway.execute(audio_request))
    audio_request.mediaPath = original
    external = tmp_path / "outside-cache"
    external.mkdir()
    (Path(original).parent / ".analysis").symlink_to(external,target_is_directory=True)
    with pytest.raises(GatewayError,match="缓存目录"):
        asyncio.run(gateway.execute(audio_request))
    assert list(external.iterdir()) == []


@pytest.mark.parametrize("data", [{"text":"missing timestamps"},{"segments":[{"start":0,"end":999,"text":"out of range"}]},{"segments":[{"start":True,"end":1,"text":"boolean"}]},{"segments":[{"start":0,"end":0.0001,"text":"sub-ms"}]}])
def test_never_invents_timestamps(data):
    with pytest.raises(GatewayError):
        checked_segments(data, 3)


def test_disconnected_workflow_cancels_before_next_send(audio_request,monkeypatch):
    cancelled = []
    class Connection:
        async def is_disconnected(self): return True
    class SlowGateway:
        async def execute(self,_request):
            try: await asyncio.sleep(10)
            finally: cancelled.append(True)
    monkeypatch.setattr("app.gateway.gateway",SlowGateway())
    response=asyncio.run(execute(audio_request,Connection()))
    assert response.status_code==499 and cancelled==[True]
