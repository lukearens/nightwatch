"""Run Nightwatch on this computer only, with the full view. Not for the NAS: it treats you as home without checking.

python tools/dev.py [port]
"""
import os, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ["HOME_SUBNET"] = "192.168.1.0/24"
import uvicorn
from app.main import app

async def home(scope, receive, send):
    if scope["type"] == "http": scope = {**scope, "client": ("192.168.1.50", 1)}
    await app(scope, receive, send)

if __name__ == "__main__":
    uvicorn.run(home, host="127.0.0.1", port=int(sys.argv[1]) if len(sys.argv) > 1 else 8474, proxy_headers=False, access_log=False)
