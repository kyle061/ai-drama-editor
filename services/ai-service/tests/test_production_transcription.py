"""Real WAV/FFmpeg/cache, explicitly simulated timestamped ASR supplier."""
import asyncio
import hashlib
from pathlib import Path
import wave

import httpx
import pytest
from app.gateway import GatewayError, ModelGateway
from test_transcription import audio_request, granted


@pytest.fixture
def production_audio(audio_request):
    file = Path(audio_request.mediaPath)
    with wave.open(str(file), "wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(8000)
        audio.writeframes(b"\0\0" * 8000)
    return audio_request.model_copy(update={
        "action": "production", "toolId": "transcribe_audio",
        "toolInput": {"projectId": audio_request.projectId, "assetId": audio_request.assetId,
                      "mediaPath": str(file), "sourceHash": hashlib.sha256(file.read_bytes()).hexdigest(), "language": "zh"},
    })


def test_production_uses_audio_authorization_real_timestamps_and_cache(production_audio):
    calls, grants = [], []
    async def authorize(request, kind):
        assert request.action == "production" and request.toolId == "transcribe_audio" and kind == "audio"
        grants.append(kind)
    def supplier(request):
        calls.append(request)
        assert request.url.path == "/v1/audio/transcriptions"
        assert b"RIFF" in request.content and b"verbose_json" in request.content
        return httpx.Response(200, json={"language": "zh", "segments": [{"start": 0.125, "end": 0.875, "text": "明确标注的转写夹具"}]})
    gateway = ModelGateway(httpx.MockTransport(supplier), authorizer=authorize)
    result = asyncio.run(gateway.execute(production_audio))
    assert result["usage"] is None and result["costUSD"] is None
    assert result["result"]["segments"] == [{"startMs": 125, "endMs": 875, "text": "明确标注的转写夹具", "language": "zh"}]
    assert result["result"]["sourceHash"] == production_audio.toolInput["sourceHash"]
    repeated = asyncio.run(gateway.execute(production_audio))
    assert repeated["result"]["cachedChunks"] == 1 and len(calls) == 1 and len(grants) >= 4


@pytest.mark.parametrize("change", [{"sourceHash": "0" * 64}, {"mediaPath": "/tmp/external.wav"}, {"text": "injected"}, {"language": "invalid_language"}])
def test_invalid_source_never_sends(production_audio, change):
    calls = []
    production_audio.toolInput.update(change)
    gateway = ModelGateway(httpx.MockTransport(lambda request: calls.append(request)), authorizer=granted)
    with pytest.raises(GatewayError):
        asyncio.run(gateway.execute(production_audio))
    assert not calls


def test_authorization_or_budget_rejection_stops_before_send(production_audio):
    calls = []
    async def denied(request, kind):
        raise GatewayError("budget_unknown", "预算无法核实", 409)
    with pytest.raises(GatewayError, match="预算"):
        asyncio.run(ModelGateway(httpx.MockTransport(lambda request: calls.append(request)), authorizer=denied).execute(production_audio))
    assert not calls


@pytest.mark.parametrize("response", [{"text": "no timestamps"}, {"segments": []}, {"segments": [{"start": 0, "end": 9, "text": "outside"}]}, {"segments": [{"start": 0, "end": 0.5, "text": "字" * 2001}]}])
def test_invalid_asr_never_fabricates_or_retries(production_audio, response):
    calls = []
    def supplier(request):
        calls.append(request)
        return httpx.Response(200, json=response)
    with pytest.raises(GatewayError):
        asyncio.run(ModelGateway(httpx.MockTransport(supplier), authorizer=granted).execute(production_audio))
    assert len(calls) == 1


def test_editor_asr_reuses_real_media_pipeline_and_expected_model(production_audio):
    production_audio.toolInput.update({"editor": True, "expectedModel": production_audio.provider.model})
    calls = []
    def supplier(request):
        calls.append(request)
        return httpx.Response(200, json={"language": "zh", "segments": [{"start": 0.1, "end": 0.9, "text": "明确的对话转写夹具"}]})
    gateway = ModelGateway(httpx.MockTransport(supplier), authorizer=granted)
    first = asyncio.run(gateway.execute(production_audio))
    repeated = asyncio.run(gateway.execute(production_audio))
    assert first["result"]["segments"][0]["startMs"] == 100
    assert repeated["result"]["cachedChunks"] == 1 and len(calls) == 1
    production_audio.toolInput["expectedModel"] = "changed-model"
    with pytest.raises(GatewayError, match="模型配置已变化"):
        asyncio.run(gateway.execute(production_audio))
    assert len(calls) == 1
