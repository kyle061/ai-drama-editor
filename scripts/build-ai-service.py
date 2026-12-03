"""Package only the FastAPI worker; Electron owns the application window."""
import os
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
tools = root / ".tools"
work = tools / "ai-build"
work.mkdir(parents=True, exist_ok=True)
environment = {**os.environ, "PYINSTALLER_CONFIG_DIR": str(tools / "pyinstaller"), "PYTHONPYCACHEPREFIX": str(tools / "pycache")}
command = [sys.executable, "-m", "PyInstaller", "--noconfirm", "--onedir", "--name", "auto-studio-ai", "--distpath", str(tools / "ai-service"), "--workpath", str(work), "--specpath", str(work), "--paths", str(root / "services/ai-service"), "--collect-submodules", "uvicorn", "--exclude-module", "PySide6", "--exclude-module", "PyQt6", "--exclude-module", "tkinter", str(root / "services/ai-service/run.py")]
separator = ";" if sys.platform == "win32" else ":"
command[3:3] = ["--add-data", str(root / "packages/edl/schema/edl.schema.json") + separator + "schema"]
subprocess.run(command, cwd=root, env=environment, check=True)
