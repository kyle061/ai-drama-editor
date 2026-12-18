"""Explicit PNG fixtures verify transport and policy, not real GPT image quality."""
import asyncio,base64,json
from urllib.parse import unquote
import httpx,pytest
from app.gateway import GatewayError,GatewayRequest,ModelGateway
PNG=b'\x89PNG\r\n\x1a\n'+b'explicit transport fixture; Go separately fully decodes PNG'
def request(**changes):
    value={'action':'production','toolId':'generate_image','toolInput':{'prompt':'明确测试用的画面描述'},'provider':{'id':'fixture','kind':'compatible','baseUrl':'http://127.0.0.1:3796/v1','model':'text-model-unchanged','timeoutMs':1000,'enabled':True,'supportsImageGeneration':True},'permissions':{'text':True,'audio':False,'frames':False,'video':False},'key':'fixture-secret'}
    value.update(changes);return GatewayRequest.model_validate(value)
async def authorized(req,kind):assert kind=='text' and req.toolId=='generate_image'
def supplier(req):
    if req.method=='GET':return httpx.Response(200,json={'data':[{'id':'gpt-image-2'},{'id':'gpt-image-2.5'},{'id':'text-model-unchanged'}]})
    body=json.loads(req.content);assert body=={'model':'gpt-image-2.5','prompt':'明确测试用的画面描述','size':'1024x1024','n':1,'output_format':'png'}
    return httpx.Response(200,json={'data':[{'b64_json':base64.b64encode(PNG).decode()}],'usage':{'input_tokens':12,'output_tokens':20}})
def test_authorized_model_preference_inline_png_and_real_usage():
    req=request();response=asyncio.run(ModelGateway(httpx.MockTransport(supplier),authorizer=authorized).execute(req))
    assert response.body==PNG and response.headers['x-auto-studio-model']=='gpt-image-2.5'
    assert json.loads(unquote(response.headers['x-auto-studio-usage']))=={'inputTokens':12,'outputTokens':20}
    assert req.provider.model=='text-model-unchanged'
@pytest.mark.parametrize('condition',['capability','permission','budget','invalid_input'])
def test_policy_blocks_before_supplier(condition):
    calls=[];req=request()
    async def check(req,kind):
        if condition=='budget':raise GatewayError('budget_unknown','budget blocked',409)
    if condition=='capability':req.provider.supportsImageGeneration=False
    if condition=='permission':req.permissions.text=False
    if condition=='invalid_input':req.toolInput['prompt']=' '
    with pytest.raises(GatewayError):asyncio.run(ModelGateway(httpx.MockTransport(lambda req:calls.append(req)),authorizer=check).execute(req))
    assert calls==[]
@pytest.mark.parametrize('condition',['no_images','configured_unavailable','revoked'])
def test_unavailable_or_revoked_model_never_sends_generation(condition):
    calls=[];req=request();checks=0
    if condition=='configured_unavailable':req.provider.imageModel='gpt-image-unavailable'
    async def check(req,kind):
        nonlocal checks
        checks+=1
        if condition=='revoked' and checks==2:raise GatewayError('data_scope','revoked',403)
    def send(req):
        calls.append(req)
        if condition=='no_images':return httpx.Response(200,json={'data':[{'id':'text-only'}]})
        return supplier(req)
    with pytest.raises(GatewayError):asyncio.run(ModelGateway(httpx.MockTransport(send),authorizer=check).execute(req))
    assert len(calls)==1 and calls[0].method=='GET'
@pytest.mark.parametrize('condition',['url','invalid_base64','not_png','many','error','oversize','timeout','redirect'])
def test_bad_responses_do_not_fetch_urls_retry_or_relay_secrets(condition,monkeypatch):
    calls=[]
    if condition=='oversize':monkeypatch.setattr('app.image_generation.MAX_RESPONSE',20)
    def send(req):
        calls.append(req)
        if req.method=='GET':return supplier(req)
        if condition=='timeout':raise httpx.ReadTimeout('fixture timeout')
        if condition=='error':return httpx.Response(429,text='fixture-secret and private prompt')
        if condition=='redirect':return httpx.Response(302,headers={'Location':'https://untrusted.invalid/file'})
        if condition=='url':data=[{'url':'http://169.254.169.254/private'}]
        elif condition=='invalid_base64':data=[{'b64_json':'!!!'}]
        elif condition=='not_png':data=[{'b64_json':base64.b64encode(b'not png').decode()}]
        elif condition=='many':data=[{},{}]
        else:return supplier(req)
        return httpx.Response(200,json={'data':data})
    with pytest.raises(GatewayError) as error:asyncio.run(ModelGateway(httpx.MockTransport(send),authorizer=authorized).execute(request()))
    assert len(calls)==2 and 'fixture-secret' not in str(error.value)
