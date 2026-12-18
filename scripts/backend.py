"""Build and verify Go/Python services without using Node for business logic."""
import argparse
import os
import platform
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TOOLS = ROOT / ".tools"
ENV = {**os.environ, "GOCACHE": str(TOOLS / "go-cache"), "GOMODCACHE": str(TOOLS / "go-mod"), "PYTHONPYCACHEPREFIX": str(TOOLS / "pycache"), "PYINSTALLER_CONFIG_DIR": str(TOOLS / "pyinstaller")}


def go(*arguments):
    suffix = ".exe" if sys.platform == "win32" else ""
    local = TOOLS / "go/bin" / ("go" + suffix)
    executable = str(local) if local.exists() else shutil.which("go")
    if not executable:
        raise RuntimeError("请安装 Go 1.23 或更高版本")
    subprocess.run([executable, *arguments], cwd=ROOT / "services/backend", env=ENV, check=True)


def build_backend():
    suffix = ".exe" if sys.platform == "win32" else ""
    output = TOOLS / "backend" / ("auto-studio-backend" + suffix)
    output.parent.mkdir(parents=True, exist_ok=True)
    go("build", "-trimpath", "-o", str(output), "./cmd/server")
    return output


def media_binary(name):
    suffix = ".exe" if sys.platform == "win32" else ""
    configured = os.environ.get("AUTO_STUDIO_" + name.upper())
    if configured and Path(configured).is_file():
        return Path(configured)
    # Reuse already installed official media binaries during migration. They
    # are standalone executables; Go executes them without a Node media service.
    if name == "ffmpeg":
        candidate = ROOT / "node_modules/ffmpeg-static" / (name + suffix)
    else:
        system = "darwin" if sys.platform == "darwin" else "win32" if sys.platform == "win32" else "linux"
        arch = "arm64" if platform.machine().lower() in ("arm64", "aarch64") else "x64"
        candidate = ROOT / "node_modules/ffprobe-static/bin" / system / arch / (name + suffix)
    if candidate.is_file():
        return candidate
    installed = shutil.which(name)
    if installed:
        return Path(installed)
    raise RuntimeError(f"缺少 {name}，请安装 FFmpeg 或设置 AUTO_STUDIO_{name.upper()}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", nargs="?", default="backend", choices=["backend", "test"])
    arguments = parser.parse_args()
    try:
        if arguments.action == "backend":
            build_backend()
        elif arguments.action == "test":
            build_backend()
            go("test", "./...")
            subprocess.run([sys.executable, "-m", "pytest", "-c", "services/ai-service/pytest.ini", "services/ai-service/tests"], cwd=ROOT, env=ENV, check=True)
    except (RuntimeError, subprocess.CalledProcessError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
