"""Desktop AI sidecar entrypoint; no Node server or local model runtime."""
import json
import os
import socket
import uvicorn
from app.main import app

if __name__ == "__main__":
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    listener.bind(("127.0.0.1", int(os.environ.get("AUTO_STUDIO_AI_PORT", "0"))))
    listener.listen(128)
    print(json.dumps({"event": "ready", "url": "http://127.0.0.1:" + str(listener.getsockname()[1])}), flush=True)
    uvicorn.Server(uvicorn.Config(app, log_level="warning", access_log=False)).run(sockets=[listener])
