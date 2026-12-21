import asyncio
import json
import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from app.gateway import GatewayError, GatewayRequest, ModelGateway
from app.main import app


def request(kind="openai", **updates):
    value = {
        "action": "text",
        "provider": {"id": "fixture", "kind": kind, "baseUrl": "http://127.0.0.1:3796/v1", "model": "fixture-model", "timeoutMs": 1000, "enabled": True},
        "permissions": {"text": True, "audio": False, "frames": False, "video": False},
        "system": "Test instruction", "input": "Test subtitle",
    }
    value.update(updates)
    return GatewayRequest.model_validate(value)


@pytest.mark.parametrize("kind,route,payload", [
    ("openai", "/v1/chat/completions", {"choices": [{"message": {"content": "fixture reply"}}], "usage": {"prompt_tokens": 4, "completion_tokens": 2}}),
    ("anthropic", "/v1/messages", {"content": [{"type": "text", "text": "fixture reply"}]}),
    ("gemini", "/v1/models/fixture-model:generateContent", {"candidates": [{"content": {"parts": [{"text": "fixture reply"}]}}]}),
])
def test_real_supplier_protocol_adapters(kind, route, payload):
    calls = []
    def supplier(req):
        calls.append(req)
        assert req.url.path == route
        assert req.method == "POST"
        assert "Test subtitle" in req.content.decode()
        return httpx.Response(200, json=payload)
    gateway = ModelGateway(httpx.MockTransport(supplier))
    result = asyncio.run(gateway.execute(request(kind)))
    assert result["text"] == "fixture reply"
    assert len(calls) == 1
    if kind == "openai":
        assert result["usage"] == {"prompt_tokens": 4, "completion_tokens": 2}


@pytest.mark.parametrize("base,expected", [
    ("https://example.com", "https://example.com/v1/audio/transcriptions"),
    ("https://example.com/v1", "https://example.com/v1/audio/transcriptions"),
    ("https://example.com/v1/", "https://example.com/v1/audio/transcriptions"),
    ("https://example.com/custom/v1", "https://example.com/custom/v1/audio/transcriptions"),
    ("https://example.com/v1/chat/completions", "https://example.com/v1/audio/transcriptions"),
    ("https://example.com/v1/audio/transcriptions", "https://example.com/v1/audio/transcriptions"),
])
def test_transcription_url_normalization_does_not_duplicate_v1(base, expected):
    calls = []
    def supplier(req):
        calls.append(req)
        assert req.method == "POST"
        assert req.headers["authorization"] == "Bearer fixture-secret"
        assert b'name="model"' in req.content and b'fixture-model' in req.content
        assert b'name="response_format"' in req.content and b'verbose_json' in req.content
        assert b'name="file"' in req.content and b'RIFF' in req.content
        return httpx.Response(200, json={"segments": []})
    message = request(action="transcribe", key="fixture-secret")
    message.provider.baseUrl = base
    asyncio.run(ModelGateway(httpx.MockTransport(supplier)).speech_chunk(message, b"RIFFfixture"))
    assert calls[0].url == expected


def test_explicit_transcription_endpoint_is_used_verbatim():
    calls = []
    def supplier(req):
        calls.append(req)
        return httpx.Response(200, json={"segments": []})
    message = request(action="transcribe", key="fixture-secret")
    message.provider.baseUrl = "https://example.com/custom"
    message.provider.transcriptionEndpoint = "https://example.com/asr/transcribe"
    asyncio.run(ModelGateway(httpx.MockTransport(supplier)).speech_chunk(message, b"audio"))
    assert calls[0].url == "https://example.com/asr/transcribe"


def test_explicit_remote_http_transcription_endpoint_is_rejected_before_send():
    message = request(action="transcribe", key="fixture-secret")
    message.provider.transcriptionEndpoint = "http://remote.example.com/asr/transcribe"
    with pytest.raises(GatewayError, match="有效的语音转写接口地址"):
        asyncio.run(ModelGateway(httpx.MockTransport(lambda req: httpx.Response(200, json={"segments": []}))).speech_chunk(message, b"audio"))


def test_denied_scope_never_contacts_supplier_and_grant_can_be_reused():
    calls = []
    def supplier(req):
        calls.append(req)
        return httpx.Response(200, json={"choices": [{"message": {"content": "fixture reply"}}]})
    gateway = ModelGateway(httpx.MockTransport(supplier))
    message = request(permissions={"text": False, "audio": True, "frames": True, "video": False})
    with pytest.raises(GatewayError, match="允许"):
        asyncio.run(gateway.execute(message))
    assert calls == []
    message.permissions.text = True
    asyncio.run(gateway.execute(message))
    asyncio.run(gateway.execute(message))
    assert len(calls) == 2
    message.permissions.text = False
    with pytest.raises(GatewayError):
        asyncio.run(gateway.execute(message))
    assert len(calls) == 2


def test_editor_assistant_rechecks_live_budget_before_text_send():
    calls = []
    checks = []
    def supplier(req):
        calls.append(req)
        return httpx.Response(200, json={"choices": [{"message": {"content": "fixture reply"}}]})
    async def deny(req, kind):
        checks.append((req.toolId, kind))
        raise GatewayError("budget_unknown", "预算上限无法核实", 409)
    gateway = ModelGateway(httpx.MockTransport(supplier), authorizer=deny)
    with pytest.raises(GatewayError, match="预算"):
        asyncio.run(gateway.execute(request(toolId="editor-assist")))
    assert checks == [("editor-assist", "text")] and calls == []


def test_failure_is_redacted_without_retry_or_fallback():
    calls = []
    def supplier(req):
        calls.append(req)
        return httpx.Response(429, text="test-only-secret quota exceeded")
    gateway = ModelGateway(httpx.MockTransport(supplier))
    with pytest.raises(GatewayError) as error:
        asyncio.run(gateway.execute(request(key="test-only-secret")))
    assert len(calls) == 1
    assert "test-only-secret" not in str(error.value)
    assert "429" in str(error.value)


@pytest.mark.parametrize("url", ["http://example.invalid/v1", "file:///tmp/key", "https://user:password@example.invalid/v1", "https://example.invalid/v1?key=secret"])
def test_invalid_destination_is_rejected_before_request(url):
    message = request()
    message.provider.baseUrl = url
    with pytest.raises(GatewayError):
        asyncio.run(ModelGateway().execute(message))


def test_video_requires_text_and_video_grants_and_idempotency():
    calls = []
    def supplier(req):
        calls.append(req)
        assert req.url.path == "/v1/videos"
        assert req.headers["idempotency-key"] == "fixture-operation-1"
        assert "multipart/form-data" in req.headers["content-type"]
        assert b"fixture prompt" in req.content
        return httpx.Response(200, json={"id": "fixture-remote", "status": "queued"})
    gateway = ModelGateway(httpx.MockTransport(supplier))
    message = request("video", action="submit-video", prompt="fixture prompt", idempotencyKey="fixture-operation-1")
    with pytest.raises(GatewayError):
        asyncio.run(gateway.execute(message))
    assert not calls
    message.permissions.video = True
    assert asyncio.run(gateway.execute(message))["id"] == "fixture-remote"
    assert len(calls) == 1


def test_model_listing_uses_actual_supplier_response():
    gateway = ModelGateway(httpx.MockTransport(lambda req: httpx.Response(200, json={"data": [{"id": "authorized-fixture-model"}]})))
    assert asyncio.run(gateway.execute(request(action="models"))) == {"models": ["authorized-fixture-model"]}


def test_gateway_route_requires_internal_session(monkeypatch):
    monkeypatch.setenv("AUTO_STUDIO_AI_TOKEN", "test-only-session")
    with TestClient(app, base_url="http://127.0.0.1:3793") as client:
        assert client.post("/internal/gateway", json=json.loads(request().model_dump_json())).status_code == 401
    monkeypatch.delenv("AUTO_STUDIO_AI_TOKEN")
    with TestClient(app, base_url="http://127.0.0.1:3793") as client:
        assert client.post("/internal/gateway", json=json.loads(request().model_dump_json()), headers={"Authorization": "Bearer test-only-session"}).status_code == 401


@pytest.mark.parametrize("headers", [
    {"Host": "remote.invalid:3793"},
    {"Origin": "http://127.0.0.1:3789"},
    {"Sec-Fetch-Site": "cross-site"},
])
def test_gateway_rejects_browser_and_nonlocal_sources_before_parsing(monkeypatch, headers):
    monkeypatch.setenv("AUTO_STUDIO_AI_TOKEN", "test-only-session")
    with TestClient(app, base_url="http://127.0.0.1:3793") as client:
        response = client.post("/internal/gateway", json={"key": "test-secret-not-to-echo"}, headers={"Authorization": "Bearer test-only-session", **headers})
        assert response.status_code == 403
        assert "test-secret-not-to-echo" not in response.text


def test_gateway_checks_session_before_validating_sensitive_body(monkeypatch):
    monkeypatch.setenv("AUTO_STUDIO_AI_TOKEN", "test-only-session")
    with TestClient(app, base_url="http://127.0.0.1:3793") as client:
        response = client.post("/internal/gateway", json={"key": "test-secret-not-to-echo"})
        assert response.status_code == 401
        assert "test-secret-not-to-echo" not in response.text


def test_malformed_model_list_is_reported_without_retry():
    calls = []
    def supplier(req):
        calls.append(req)
        return httpx.Response(200, json={"models": {"unexpected": "shape"}})
    gateway = ModelGateway(httpx.MockTransport(supplier))
    with pytest.raises(GatewayError, match="模型列表"):
        asyncio.run(gateway.execute(request(action="models")))
    assert len(calls) == 1


def test_missing_or_non_boolean_grant_is_rejected():
    with pytest.raises(ValidationError):
        request(permissions={"text": True})
    with pytest.raises(ValidationError):
        request(permissions={"text": "true", "audio": False, "frames": False, "video": False})


@pytest.mark.parametrize("kind,payload", [
    ("openai", {"choices":[{"finish_reason":"length","message":{"content":"{incomplete"}}]}),
    ("anthropic", {"stop_reason":"max_tokens","content":[{"type":"text","text":"partial"}]}),
    ("gemini", {"candidates":[{"finishReason":"MAX_TOKENS","content":{"parts":[{"text":"partial"}]}}]}),
])
def test_truncated_text_is_not_a_completed_plan_and_never_retried(kind,payload):
    calls=[]
    def supplier(req):
        calls.append(req)
        return httpx.Response(200,json=payload)
    with pytest.raises(GatewayError) as error:
        asyncio.run(ModelGateway(httpx.MockTransport(supplier)).execute(request(kind)))
    assert error.value.code=="incomplete_response"
    assert "截断" in str(error.value) and len(calls)==1


def test_complete_visible_content_blocks_ignore_reasoning():
    payload={"choices":[{"finish_reason":"stop","message":{"content":[{"type":"reasoning","text":"hidden"},{"type":"text","text":"complete "},{"type":"text","text":"plan"}]}}]}
    result=asyncio.run(ModelGateway(httpx.MockTransport(lambda req:httpx.Response(200,json=payload))).execute(request()))
    assert result['text']=='complete plan'
