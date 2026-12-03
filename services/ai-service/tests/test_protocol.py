import json
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.protocol import validate_edl, deserialize_edl, serialize_edl
ROOT = Path(__file__).resolve().parents[3]
CASES = json.loads((ROOT / 'packages/edl/fixtures/cases.json').read_text())
@pytest.mark.parametrize('case', CASES, ids=lambda c:c['name'])
def test_shared_fixtures(case):
    if case['valid']:
        doc = validate_edl(case['document'])
        assert deserialize_edl(serialize_edl(doc)) == doc
    else:
        with pytest.raises(Exception):
            validate_edl(case['document'])
def test_http_contract():
    with TestClient(app) as client:
        assert client.get('/api/v1/health').json()['aiWorkflows'] == ['timestamped-transcription']
        assert client.post('/api/v1/edl/validate',json=CASES[0]['document']).json()['valid'] is True
        assert client.post('/api/v1/edl/validate',json={}).status_code == 422
        assert client.post('/api/v1/edl/validate',content=b'x'*(2*1024*1024+1)).status_code == 413
