"""Go/Python migration integration; distinct from desktop UI acceptance."""
import contextlib
import hashlib
import http.server
import json
import os
from pathlib import Path
import subprocess
import sys
import threading
import time
import pytest

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "scripts"))
from process_runtime import Runtime
from backend import media_binary


@pytest.fixture
def runtime(tmp_path):
    value = Runtime(str(tmp_path / "workspace"))
    yield value
    value.close()


def test_no_token_native_media_edit_edl_and_real_export(runtime, tmp_path):
    source = tmp_path / "explicit-native-test-fixture.mp4"
    subprocess.run([str(media_binary("ffmpeg")), "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000", "-t", "3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(source)], check=True)
    original = hashlib.sha256(source.read_bytes()).hexdigest()
    project = runtime.api("/projects", {"name": "原生闭环验证", "aspect": "16:9"})
    project_id = project["id"]
    project = runtime.operation(project_id, "import", {"path": str(source)})
    assert len(project["assets"]) == 1 and len(project["clips"]) == 1
    clip = project["clips"][0]
    cue = {"id": "native-test-cue", "groupId": "native-test-group", "clipId": clip["id"], "language": "zh", "role": "source", "text": "真实测试字幕", "offsetInClipMs": 500, "durationMs": 2000, "manualProof": True, "stale": False, "uncertain": False, "origin": "manual", "quality": "source"}
    runtime.edit(project_id, "添加字幕", [{"type": "addCue", "cue": cue}])
    preview = runtime.prepare(project_id, "edit", {"label": "分割", "commands": [{"type": "split", "clipId": clip["id"], "atMs": 1000, "rightId": "native-test-right"}]})
    assert len(runtime.api("/projects/" + project_id)["clips"]) == 1
    runtime.prepare(project_id, "discard-operation", {"previewId": preview["id"]})
    project = runtime.edit(project_id, "分割", [{"type": "split", "clipId": clip["id"], "atMs": 1000, "rightId": "native-test-right"}])
    assert len(project["clips"]) == 2 and len(project["cues"]) == 2
    assert all(c["manualProof"] for c in project["cues"])
    assert len(runtime.operation(project_id, "undo")["clips"]) == 1
    assert len(runtime.operation(project_id, "redo")["clips"]) == 2
    edl = runtime.api("/projects/" + project_id + "/edl")
    assert edl["schemaVersion"] == "2.0.0" and edl["project"]["timebase"]["ticksPerSecond"] == 35280000
    assert str(source) not in json.dumps(edl)
    assert edl["tracks"][0]["clips"][0]["timelineDuration"] == 35280000
    runtime.prepare(project_id, "export")
    for _ in range(400):
        project = runtime.api("/projects/" + project_id)
        job = project["jobs"][-1]
        if job["state"] != "running":
            break
        time.sleep(0.05)
    assert job["state"] == "completed", job
    output = Path(job["outputPath"])
    probe = json.loads(subprocess.check_output([str(media_binary("ffprobe")), "-v", "error", "-show_format", "-show_streams", "-of", "json", str(output)]))
    video = next(s for s in probe["streams"] if s["codec_type"] == "video")
    assert (video["width"], video["height"], video["codec_name"]) == (1920, 1080, "h264")
    assert abs(float(probe["format"]["duration"]) - 3) < 0.15
    assert output.with_suffix(".srt").is_file()
    assert hashlib.sha256(source.read_bytes()).hexdigest() == original
    assert not runtime.keys


def test_native_go_settings_python_gateway_and_revocation(runtime):
    calls = []
    class Supplier(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass
        def do_GET(self):
            calls.append(self.path)
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"data": [{"id": "explicit-fixture-model"}]}).encode())
        def do_POST(self):
            calls.append(self.path)
            payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            assert payload["model"] == "explicit-fixture-model"
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"choices": [{"message": {"content": "Explicit fixture translation"}}]}).encode())
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Supplier)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        settings = runtime.api("/settings")
        compatible = next(p for p in settings["providers"] if p["id"] == "compatible")
        compatible.update(baseUrl=f"http://127.0.0.1:{server.server_port}/v1", model="explicit-fixture-model")
        settings["dataScope"]["providerPermissions"] = {"compatible": {"text": True, "audio": False, "frames": False, "video": False}}
        runtime.api("/settings", settings)
        assert runtime.model_request("compatible", "models")["models"] == ["explicit-fixture-model"]
        assert runtime.model_request("compatible", "text", system="Fixture", input="字幕")["text"] == "Explicit fixture translation"
        saved = runtime.api("/settings")
        assert not saved["dataScope"]["providerPermissions"].get("openai", {}).get("text", False)
        saved["dataScope"]["providerPermissions"]["compatible"]["text"] = False
        runtime.api("/settings", saved)
        with pytest.raises(RuntimeError, match="允许"):
            runtime.model_request("compatible", "text", system="Fixture", input="不应发送")
        assert calls == ["/v1/models", "/v1/chat/completions"]
    finally:
        server.shutdown()
        server.server_close()
