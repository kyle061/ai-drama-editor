"""Explicit PCM fixtures verify transport, not supplier voice quality."""
import asyncio,io,json,math,struct,wave
import httpx,pytest
from app.gateway import GatewayError,GatewayRequest,ModelGateway

def audio_fixture():
    data=io.BytesIO()
    with wave.open(data,'wb') as wav:
        wav.setnchannels(1);wav.setsampwidth(2);wav.setframerate(16000)
        wav.writeframes(b''.join(struct.pack('<h',int(12000*math.sin(2*math.pi*440*n/16000))) for n in range(8000)))
    return data.getvalue()
def request(**changes):
    value={'action':'production','toolId':'generate_voice','toolInput':{'text':'明确测试文本','voice':'fixture_voice','speed':1.0},'provider':{'id':'fixture','kind':'compatible','baseUrl':'http://127.0.0.1:3796/v1','model':'fixture-speech','timeoutMs':1000,'enabled':True,'supportsSpeech':True},'permissions':{'text':True,'audio':False,'frames':False,'video':False},'key':'fixture-secret'}
    value.update(changes);return GatewayRequest.model_validate(value)
async def authorized(req,kind):assert kind=='text' and req.toolId=='generate_voice'
def test_real_wave_bytes_and_explicit_voice_speed_through_sole_gateway():
    calls=[];audio=audio_fixture()
    def supplier(req):
        calls.append(req)
        assert req.url.path=='/v1/audio/speech'
        assert json.loads(req.content)=={'model':'fixture-speech','input':'明确测试文本','voice':'fixture_voice','speed':1.0,'response_format':'wav'}
        return httpx.Response(200,content=audio,headers={'Content-Type':'audio/wav'})
    response=asyncio.run(ModelGateway(httpx.MockTransport(supplier),authorizer=authorized).execute(request()))
    assert response.body==audio and response.headers['x-auto-studio-model']=='fixture-speech' and len(calls)==1
@pytest.mark.parametrize('condition',['capability','permission','budget','invalid_input'])
def test_policy_and_invalid_input_never_send(condition):
    calls=[];req=request()
    async def check(req,kind):
        if condition=='budget':raise GatewayError('budget_unknown','budget blocked',409)
    if condition=='capability':req.provider.supportsSpeech=False
    if condition=='permission':req.permissions.text=False
    if condition=='invalid_input':req.toolInput['voice']='unsupported whitespace!'
    gateway=ModelGateway(httpx.MockTransport(lambda req:calls.append(req)),authorizer=check)
    with pytest.raises(GatewayError):asyncio.run(gateway.execute(req))
    assert calls==[]
@pytest.mark.parametrize('kind',['error','json','oversized','timeout'])
def test_invalid_audio_and_failure_never_retry_or_relay_secrets(kind,monkeypatch):
    calls=[]
    if kind=='oversized':monkeypatch.setattr('app.speech.MAX_AUDIO',100)
    def supplier(req):
        calls.append(req)
        if kind=='timeout':raise httpx.ReadTimeout('fixture timeout')
        if kind=='error':return httpx.Response(429,text='fixture-secret and private input')
        if kind=='json':return httpx.Response(200,json={'unexpected':'not audio'})
        return httpx.Response(200,content=audio_fixture())
    with pytest.raises(GatewayError) as error:
        asyncio.run(ModelGateway(httpx.MockTransport(supplier),authorizer=authorized).execute(request()))
    assert len(calls)==1 and 'fixture-secret' not in str(error.value)
def test_cancel_does_not_retry():
    async def run():
        started=asyncio.Event();calls=[]
        async def supplier(req):
            calls.append(req);started.set();await asyncio.Future()
        gateway=ModelGateway(httpx.MockTransport(supplier),authorizer=authorized)
        task=asyncio.create_task(gateway.execute(request()));await started.wait();task.cancel()
        with pytest.raises(asyncio.CancelledError):await task
        assert len(calls)==1
    asyncio.run(run())
