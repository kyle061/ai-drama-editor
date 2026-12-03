"""Integration-test process client for the Go editor migration, not an app UI."""
from __future__ import annotations
import json
import os
import platform
import queue
import secrets
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any, Optional
import httpx


def source_root() -> Path:
    return Path(__file__).resolve().parents[3]


def resources() -> Path:
    return Path(getattr(sys, "_MEIPASS", source_root()))


def default_workspace() -> Path:
    # Preserve the former desktop data location. Never rename user projects.
    if sys.platform == "darwin":
        base = Path.home() / "Library/Application Support/jingxu"
    elif sys.platform == "win32":
        base = Path(os.environ.get("APPDATA", str(Path.home()))) / "jingxu"
    else:
        base = Path(os.environ.get("XDG_CONFIG_HOME", str(Path.home() / ".config"))) / "jingxu"
    return base / "workspace"


class Sidecar:
    def __init__(self, command: list[str], environment: dict[str, str]):
        self.process = subprocess.Popen(command, env={**os.environ, **environment}, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
        lines: queue.Queue[str] = queue.Queue()
        def consume():
            for line in self.process.stdout:
                lines.put(line)
            lines.put("")
        threading.Thread(target=consume, daemon=True).start()
        try:
            line = lines.get(timeout=20)
            ready = json.loads(line)
            if ready.get("event") != "ready" or not ready.get("url", "").startswith("http://127.0.0.1:"):
                raise RuntimeError("本机服务未能就绪")
            self.url = ready["url"]
        except Exception as error:
            self.close()
            raise RuntimeError("本机服务启动失败，请检查安装包与本地文件权限") from error

    def close(self):
        if self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=5)


class Runtime:
    def __init__(self, directory: Optional[str] = None):
        self.directory = Path(directory).resolve() if directory else default_workspace()
        self.token = secrets.token_hex(32)
        self.ai_token = secrets.token_hex(32)
        self.ai: Optional[Sidecar] = None
        self.keys: dict[str, str] = {}
        self._ai_lock = threading.Lock()
        root = source_root()
        suffix = ".exe" if sys.platform == "win32" else ""
        frozen = bool(getattr(sys, "frozen", False))
        backend = resources() / "backend" / ("auto-studio-backend" + suffix) if frozen else root / ".tools/backend" / ("auto-studio-backend" + suffix)
        ffmpeg = resources() / "media" / ("ffmpeg" + suffix) if frozen else root / "node_modules/ffmpeg-static" / ("ffmpeg" + suffix)
        ffprobe = resources() / "media" / ("ffprobe" + suffix) if frozen else root / "node_modules/ffprobe-static/bin" / ("darwin" if sys.platform == "darwin" else "win32" if sys.platform == "win32" else "linux") / ("arm64" if platform.machine().lower() in ("arm64", "aarch64") else "x64") / ("ffprobe" + suffix)
        if not backend.is_file():
            raise RuntimeError("缺少 Go 业务服务，请运行 Python 原生构建脚本")
        environment = {"JINGXU_DATA_DIR": str(self.directory), "AUTO_STUDIO_BACKEND_ADDR": "127.0.0.1:0", "AUTO_STUDIO_BACKEND_TOKEN": self.token, "AUTO_STUDIO_GO_EDITOR": "1"}
        if ffmpeg.is_file():
            environment["AUTO_STUDIO_FFMPEG"] = str(ffmpeg)
        if ffprobe.is_file():
            environment["AUTO_STUDIO_FFPROBE"] = str(ffprobe)
        self.backend = Sidecar([str(backend)], environment)
        self.client = httpx.Client(timeout=180, trust_env=False, follow_redirects=False)

    def api(self, route: str, data: Any = None):
        response = self.client.request("GET" if data is None else "POST", self.backend.url + "/api/v1" + route, headers={"Authorization": "Bearer " + self.token}, json=data)
        try:
            value = response.json()
        except ValueError as error:
            raise RuntimeError("业务服务返回了无效响应") from error
        if not response.is_success:
            raise RuntimeError(value.get("error", "业务操作失败"))
        return value

    def prepare(self, project_id: str, action: str, data: Any = None):
        return self.api("/projects/" + project_id + "/" + action, {} if data is None else data)

    def confirm(self, preview: dict):
        return self.prepare(preview["projectId"], "confirm-operation", {"previewId": preview["id"]})

    def operation(self, project_id: str, action: str, data: Any = None):
        preview = self.prepare(project_id, action, data)
        try:
            return self.confirm(preview)
        except Exception:
            # Never replay or prepare a second command after an uncertain reply.
            raise

    def edit(self, project_id: str, label: str, commands: list[dict]):
        return self.operation(project_id, "edit", {"label": label, "commands": commands})

    def model_request(self, provider_id: str, action: str, **values):
        settings = self.api("/settings")
        provider = next((p for p in settings["providers"] if p["id"] == provider_id and p["enabled"]), None)
        if provider is None:
            raise RuntimeError("请先选择并启用 AI 服务")
        scope = settings["dataScope"]
        grants = scope.get("providerPermissions")
        permission = grants.get(provider_id, {}) if grants is not None else {
            key: provider_id in scope["authorizedProviderIds"] and scope["allow" + key.title()]
            for key in ("text", "audio", "frames", "video")
        }
        permission = {kind: permission.get(kind) is True for kind in ("text", "audio", "frames", "video")}
        if action in ("text", "submit-video"):
            self.api("/permissions/check", {"providerId": provider_id, "kind": "text"})
        if action == "submit-video":
            self.api("/permissions/check", {"providerId": provider_id, "kind": "video"})
        with self._ai_lock:
            if self.ai is None:
                packaged = os.environ.get("AUTO_STUDIO_TEST_AI_BINARY")
                command = [packaged] if packaged else [sys.executable, str(source_root() / "services/ai-service/run.py")]
                self.ai = Sidecar(command, {"AUTO_STUDIO_AI_TOKEN": self.ai_token, "AUTO_STUDIO_AI_PORT": "0"})
        response = self.client.post(self.ai.url + "/internal/gateway", headers={"Authorization": "Bearer " + self.ai_token}, json={"action": action, "provider": provider, "permissions": permission, "key": self.keys.get(provider_id, ""), **values})
        result = response.json()
        if not response.is_success:
            raise RuntimeError(result.get("error", "模型请求失败，任务已停止"))
        return result

    def close(self):
        if self.ai is not None:
            self.ai.close()
        self.backend.close()
        self.client.close()
        self.keys.clear()
