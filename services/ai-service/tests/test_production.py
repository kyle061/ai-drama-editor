import asyncio,json
import httpx,pytest
from app.gateway import ModelGateway,GatewayRequest,GatewayError

SCRIPT={'title':'测试脚本','summary':'测试摘要','narration':'测试口播。','segments':[{'id':'s1','text':'测试口播。','visual':'测试图文画面','durationMs':10000}]}
STORYBOARD={'summary':'测试分镜','shots':[{'segmentId':'s1','description':'测试画面','narration':'测试口播。','durationMs':10000}]}
def request(tool='generate_script',**updates):
    data={'action':'production','toolId':tool,'toolInput':{'article':'明确用于测试的文章内容。','goal':'生成可制作的脚本','targetSeconds':10,'dependencies':{}},'provider':{'id':'fixture','kind':'openai','baseUrl':'http://127.0.0.1:3796/v1','model':'fixture-model','timeoutMs':1000,'enabled':True},'permissions':{'text':True,'audio':False,'frames':False,'video':False}}
    data.update(updates);return GatewayRequest.model_validate(data)
async def authorized(req,kind):assert kind=='text'
def test_planning_reuses_gateway_and_preserves_context_usage():
    calls=[]
    def supplier(req):
        calls.append(req)
        value=SCRIPT if len(calls)==1 else STORYBOARD
        assert req.url.path=='/v1/chat/completions'
        return httpx.Response(200,json={'choices':[{'message':{'content':json.dumps(value)}}],'usage':{'prompt_tokens':42,'completion_tokens':21}})
    gateway=ModelGateway(httpx.MockTransport(supplier),authorizer=authorized)
    script=asyncio.run(gateway.execute(request()))
    req=request('generate_storyboard');req.toolInput['dependencies']={'script':script}
    board=asyncio.run(gateway.execute(req))
    assert board['result']==STORYBOARD and script['usage']=={'inputTokens':42,'outputTokens':21}
    assert board['costUSD'] is None and len(calls)==2
    assert '测试口播' in calls[1].content.decode()

def test_revocation_and_unknown_tool_never_send():
    calls=[]
    async def denied(req,kind):raise GatewayError('data_scope','授权撤销',403)
    gateway=ModelGateway(httpx.MockTransport(lambda req:calls.append(req)),authorizer=denied)
    with pytest.raises(GatewayError,match='授权撤销'):asyncio.run(gateway.execute(request()))
    with pytest.raises(GatewayError,match='未登记'):asyncio.run(gateway.execute(request('run_shell')))
    assert not calls

def test_invalid_result_keeps_usage_receipt_without_retry():
    calls=[]
    def supplier(req):
        calls.append(req);return httpx.Response(200,json={'choices':[{'message':{'content':'{"title":"incomplete"}'}}],'usage':{'prompt_tokens':12,'completion_tokens':3}})
    gateway=ModelGateway(httpx.MockTransport(supplier),authorizer=authorized)
    with pytest.raises(GatewayError) as failure:asyncio.run(gateway.execute(request()))
    assert failure.value.receipt['usage']['inputTokens']==12 and len(calls)==1

def test_storyboard_cannot_change_saved_script_or_invent_missing_shots():
    bad={**STORYBOARD,'shots':[{**STORYBOARD['shots'][0],'narration':'被模型意外改写'}]}
    gateway=ModelGateway(httpx.MockTransport(lambda req:httpx.Response(200,json={'choices':[{'message':{'content':json.dumps(bad)}}]})),authorizer=authorized)
    req=request('generate_storyboard');req.toolInput['dependencies']={'script':{'result':SCRIPT}}
    with pytest.raises(GatewayError,match='对应关系'):asyncio.run(gateway.execute(req))
