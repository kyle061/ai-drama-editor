import asyncio
import json
import httpx
import pytest
from app.gateway import ModelGateway, GatewayRequest, GatewayError


def request(**updates):
    value = {"action":"production", "toolId":"plan_editor_edit",
             "toolInput":{"system":"Explicit Go context fixture", "context":"Explicit clip/subtitle fixture", "expectedModel":"fixture-model"},
             "provider":{"id":"fixture","kind":"local","baseUrl":"http://127.0.0.1:3796/v1","model":"fixture-model","enabled":True,"timeoutMs":1000},
             "permissions":{"text":True,"audio":False,"frames":False,"video":False}}
    value.update(updates)
    return GatewayRequest.model_validate(value)


async def authorized(req, kind):
    assert kind == "text"


def test_saved_editor_plan_reuses_gateway_without_inventing_usage():
    calls=[]
    def supplier(req):
        calls.append(req)
        body=json.loads(req.content)
        assert body["messages"][1]["content"] == "Explicit clip/subtitle fixture"
        return httpx.Response(200,json={"choices":[{"message":{"content":"{\"keep\":[]}"}}],"usage":{"prompt_tokens":17,"completion_tokens":9}})
    gateway=ModelGateway(httpx.MockTransport(supplier),authorizer=authorized)
    value=asyncio.run(gateway.execute(request()))
    assert value["result"]["reply"] == '{"keep":[]}'  # Domain validation remains in Go.
    assert value["usage"] == {"inputTokens":17,"outputTokens":9}
    assert value["costUSD"] is None and len(calls)==1


def test_model_change_and_revoked_grant_send_nothing():
    calls=[]
    gateway=ModelGateway(httpx.MockTransport(lambda req:calls.append(req)),authorizer=authorized)
    req=request();req.toolInput["expectedModel"]="different"
    with pytest.raises(GatewayError,match="模型配置已变化"):
        asyncio.run(gateway.execute(req))
    async def denied(req,kind):
        raise GatewayError("data_scope","Explicit revoked grant",403)
    gateway.authorizer=denied
    with pytest.raises(GatewayError,match="revoked"):
        asyncio.run(gateway.execute(request()))
    assert not calls


def test_truncation_stops_without_retry():
    calls=[]
    def supplier(req):
        calls.append(req)
        return httpx.Response(200,json={"choices":[{"finish_reason":"length","message":{"content":"{\"keep\":["}}],"usage":{"prompt_tokens":13,"completion_tokens":21}})
    gateway=ModelGateway(httpx.MockTransport(supplier),authorizer=authorized)
    with pytest.raises(GatewayError,match="截断") as captured:
        asyncio.run(gateway.execute(request()))
    assert len(calls)==1
    assert captured.value.receipt["usage"] == {"inputTokens":13,"outputTokens":21}
