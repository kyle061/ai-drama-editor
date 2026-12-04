"""Actual FFmpeg frame extraction with explicitly simulated model responses."""
import asyncio
import base64
import hashlib
import json
from pathlib import Path
import subprocess
import sys

import httpx
import pytest
from app.gateway import GatewayError, ModelGateway
from test_editor_planning import request

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "scripts"))
from backend import media_binary

@pytest.fixture
def vision(tmp_path,monkeypatch):
    root=tmp_path/'workspace';directory=root/'projects/prj_test';directory.mkdir(parents=True)
    video=directory/'explicit-real-media-fixture.mp4'
    ffmpeg=str(media_binary('ffmpeg'))
    subprocess.run([ffmpeg,'-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=10','-t','1','-pix_fmt','yuv420p',str(video)],check=True)
    monkeypatch.setenv('AUTO_STUDIO_MEDIA_ROOT',str(root));monkeypatch.setenv('AUTO_STUDIO_FFMPEG',ffmpeg)
    value=request();value.permissions.frames=True
    value.toolInput.update(conversation=True,projectId='prj_test',frames=[{'assetId':'asset','mediaPath':str(video),'sourceHash':hashlib.sha256(video.read_bytes()).hexdigest(),'sourceMs':500.0}])
    return value

@pytest.mark.parametrize('kind',['openai','anthropic','gemini'])
def test_actual_frame_enters_only_gateway_adapter_with_traceable_evidence(vision,kind):
    vision.provider.kind=kind;calls=[];checks=[]
    def supplier(req):
        calls.append(req);body=json.loads(req.content)
        serialized=json.dumps(body)
        assert '500.0ms' in serialized and str(Path(vision.toolInput['frames'][0]['mediaPath']).parent) not in serialized
        if kind=='anthropic':
            frame=body['messages'][0]['content'][2]['source']['data']
            response={'content':[{'type':'text','text':'{"message":"Explicit vision fixture","proposal":null}'}]}
        elif kind=='gemini':
            frame=body['contents'][0]['parts'][2]['inlineData']['data']
            response={'candidates':[{'content':{'parts':[{'text':'{"message":"Explicit vision fixture","proposal":null}'}]}}]}
        else:
            frame=body['messages'][1]['content'][2]['image_url']['url'].split(',',1)[1]
            response={'choices':[{'message':{'content':'{"message":"Explicit vision fixture","proposal":null}'}}]}
        image=base64.b64decode(frame);assert image.startswith(b'\xff\xd8')
        checks.append(hashlib.sha256(image).hexdigest())
        return httpx.Response(200,json=response)
    async def granted(req,scope): assert scope in {'text','frames'}
    result=asyncio.run(ModelGateway(httpx.MockTransport(supplier),authorizer=granted).execute(vision))
    assert len(calls)==1 and result['evidence']=={'frames':[{'assetId':'asset','sourceMs':500.0,'sha256':checks[0]}],'sampled':True,'audioAnalyzed':False}
    assert result['costUSD'] is None

@pytest.mark.parametrize('failure',['grant','hash','path','budget','symlink'])
def test_unauthorized_or_changed_frames_never_reach_supplier(vision,tmp_path,failure):
    calls=[]
    if failure=='grant': vision.permissions.frames=False
    if failure=='hash': vision.toolInput['frames'][0]['sourceHash']='a'*64
    if failure=='path': vision.toolInput['frames'][0]['mediaPath']=str(tmp_path/'outside.mp4')
    if failure=='symlink':
        original=Path(vision.toolInput['frames'][0]['mediaPath']);link=original.parent/'link.mp4';link.symlink_to(original)
        vision.toolInput['frames'][0]['mediaPath']=str(link)
    async def granted(req,scope):
        if failure=='budget': raise GatewayError('budget_unknown','Explicit budget denial',409)
    gateway=ModelGateway(httpx.MockTransport(lambda req:calls.append(req)),authorizer=granted)
    with pytest.raises(GatewayError): asyncio.run(gateway.execute(vision))
    assert calls==[]

def test_revocation_after_frame_extraction_rechecked_before_send(vision):
    calls=[];checks=[]
    async def revoked(req,scope):
        checks.append(scope)
        if len(checks)>3: raise GatewayError('data_scope','Explicit late revocation',403)
    with pytest.raises(GatewayError,match='revocation'):
        asyncio.run(ModelGateway(httpx.MockTransport(lambda req:calls.append(req)),authorizer=revoked).execute(vision))
    assert not calls


@pytest.fixture
def article_images(tmp_path, monkeypatch):
    root = tmp_path / "workspace"
    project = root / "projects" / "prj_test"
    project.mkdir(parents=True)
    ffmpeg = str(media_binary("ffmpeg"))
    path = project / "shot.png"
    subprocess.run([
        ffmpeg, "-v", "error", "-f", "lavfi", "-i", "color=blue:s=64x64",
        "-frames:v", "1", str(path),
    ], check=True)
    monkeypatch.setenv("AUTO_STUDIO_MEDIA_ROOT", str(root))
    monkeypatch.setenv("AUTO_STUDIO_FFMPEG", ffmpeg)
    value = request(
        toolId="match_article_images",
        toolInput={
            "projectId": "prj_test",
            "shots": [{"segmentId": "blue", "description": "Blue", "narration": "Blue background"}],
            "frames": [{
                "assetId": "available", "mediaPath": str(path),
                "sourceHash": hashlib.sha256(path.read_bytes()).hexdigest(), "sourceMs": 0,
            }],
        },
    )
    value.permissions.frames = True
    return value


@pytest.mark.parametrize("asset_id", ["available", "invented"])
def test_article_selection_validates_actual_image_references(article_images, asset_id):
    calls = []
    def supplier(req):
        payload = json.loads(req.content)
        content = payload["messages"][1]["content"]
        assert article_images.toolInput["frames"][0]["mediaPath"] not in json.dumps(payload)
        image = base64.b64decode(content[2]["image_url"]["url"].split(",", 1)[1])
        assert image.startswith(b"\xff\xd8") and image.endswith(b"\xff\xd9")
        calls.append(hashlib.sha256(image).hexdigest())
        match = {"matches": [{"segmentId": "blue", "assetId": asset_id, "reason": "Blue background"}]}
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(match)}}]})

    async def allowed(_request, kind):
        assert kind in {"text", "frames"}

    model = ModelGateway(httpx.MockTransport(supplier), authorizer=allowed)
    if asset_id == "invented":
        with pytest.raises(GatewayError, match="选图结果") as result:
            asyncio.run(model.execute(article_images))
        assert result.value.receipt["resultValidation"] == "failed"
    else:
        result = asyncio.run(model.execute(article_images))
        assert result["result"]["matches"][0]["assetId"] == asset_id
        assert result["evidence"]["frames"] == [{"assetId": asset_id, "sourceMs": 0, "sha256": calls[0]}]
        assert result["costUSD"] is None
    assert len(calls) == 1


@pytest.mark.parametrize("denial", ["data_scope", "budget_unknown", "media_changed"])
def test_article_matching_never_sends_denied_or_modified_images(article_images, denial):
    calls = []
    if denial == "data_scope":
        article_images.permissions.frames = False
    elif denial == "media_changed":
        article_images.toolInput["frames"][0]["sourceHash"] = "0" * 64

    async def authorize(_request, kind):
        if denial == "budget_unknown" and kind == "frames":
            raise GatewayError("budget_unknown", "Explicit denied budget", 409)

    model = ModelGateway(httpx.MockTransport(lambda req: calls.append(req)), authorizer=authorize)
    with pytest.raises(GatewayError) as result:
        asyncio.run(model.execute(article_images))
    assert result.value.code == denial
    assert not calls
