import asyncio
import os
import re
import subprocess
import sys
import time
from collections import defaultdict
from pathlib import Path
import httpx
from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from app.ai_brain import ai_brain
from app.chat_listener import yt_chat_manager
from app.config import settings
from app.tts import get_tts_quota_status, reload_tts_clients, synthesize_speech_base64

app = FastAPI(title="Sinhala 2D AI VTuber Backend", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ConnectionManager:
    def __init__(self) -> None:
        self.channels: dict[str, set[WebSocket]] = defaultdict(set)

    async def connect(self, channel: str, websocket: WebSocket) -> None:
        await websocket.accept()
        self.channels[channel].add(websocket)

    def disconnect(self, channel: str, websocket: WebSocket) -> None:
        self.channels[channel].discard(websocket)

    async def broadcast(self, channel: str, payload: dict) -> None:
        dead: list[WebSocket] = []
        for ws in list(self.channels.get(channel, set())):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(channel, ws)


manager = ConnectionManager()
channel_volumes: dict[str, float] = {}


class SimulateChatRequest(BaseModel):
    channel: str = "demo"
    author: str = "Kasun"
    message: str
    is_event: bool = False


class StartYouTubeRequest(BaseModel):
    channel: str = "demo"
    video_id: str


class StopYouTubeRequest(BaseModel):
    channel: str = "demo"


class SaveKeysRequest(BaseModel):
    api_keys: str


class DirectSpeakRequest(BaseModel):
    channel: str = "demo"
    text: str
    emotion: str = "happy"


class VolumeRequest(BaseModel):
    channel: str = "demo"
    volume: float = 1.0


class SingPlayRequest(BaseModel):
    channel: str = "demo"
    title: str = "Song"
    audio_base64: str
    audio_mime_type: str = "audio/mpeg"


class SingStopRequest(BaseModel):
    channel: str = "demo"


async def process_and_broadcast(
    channel: str,
    author: str,
    message: str,
    is_event: bool = False,
) -> dict:
    reply = await ai_brain.generate_reply(
        channel=channel,
        author=author,
        message=message,
        is_event=is_event,
    )
    if not reply.get("should_reply"):
        return {"ok": True, "replied": False, "emotion": "neutral", "text": ""}

    audio_base64, audio_mime_type = await synthesize_speech_base64(reply["text"])
    payload = {
        "type": "speak",
        "channel": channel,
        "ai_name": settings.AI_NAME,
        "author": author,
        "question": message,
        "is_event": is_event,
        "emotion": reply["emotion"],
        "text": reply["text"],
        "audio_base64": audio_base64,
        "audio_mime_type": audio_mime_type,
        "tts_quota": get_tts_quota_status(),
    }
    await manager.broadcast(channel, payload)
    return {**payload, "replied": True}


@app.get("/health")
async def health() -> dict:
    return {
        "status": "ok",
        "ai_name": settings.AI_NAME,
        "tts_voice": settings.TTS_VOICE,
        "gemini_configured": bool(settings.GEMINI_API_KEY),
        "tts_quota": get_tts_quota_status(),
    }


@app.websocket("/ws/{channel}")
async def websocket_endpoint(websocket: WebSocket, channel: str) -> None:
    await manager.connect(channel, websocket)
    try:
        await websocket.send_json({"type": "volume", "channel": channel, "volume": channel_volumes.get(channel, 1.0)})
        while True:
            # Keep connection alive; clients can also send ping
            await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(channel, websocket)


@app.post("/api/chat/simulate")
async def simulate_chat(req: SimulateChatRequest) -> dict:
    payload = await process_and_broadcast(
        channel=req.channel,
        author=req.author,
        message=req.message,
        is_event=req.is_event,
    )
    return {
        "ok": True,
        "replied": payload.get("replied", False),
        "emotion": payload["emotion"],
        "text": payload["text"],
    }


@app.post("/api/speak/direct")
async def direct_speak(req: DirectSpeakRequest) -> dict:
    text = req.text.strip()
    if not text:
        return {"ok": False, "error": "Empty text"}
    audio_base64, audio_mime_type = await synthesize_speech_base64(text)
    payload = {
        "type": "speak",
        "channel": req.channel,
        "ai_name": settings.AI_NAME,
        "author": "",
        "question": "",
        "is_event": False,
        "emotion": req.emotion or "happy",
        "text": text,
        "audio_base64": audio_base64,
        "audio_mime_type": audio_mime_type,
        "tts_quota": get_tts_quota_status(),
    }
    await manager.broadcast(req.channel, payload)
    return {"ok": True, "text": text, "emotion": payload["emotion"]}


@app.post("/api/volume")
async def set_volume(req: VolumeRequest) -> dict:
    vol = max(0.0, min(2.0, float(req.volume)))
    channel_volumes[req.channel] = vol
    await manager.broadcast(req.channel, {"type": "volume", "channel": req.channel, "volume": vol})
    return {"ok": True, "volume": vol}


@app.post("/api/sing/play")
async def sing_play(req: SingPlayRequest) -> dict:
    if not req.audio_base64:
        return {"ok": False, "error": "Empty audio"}
    title = (req.title or "Song").strip()
    payload = {
        "type": "speak",
        "channel": req.channel,
        "ai_name": settings.AI_NAME,
        "author": "",
        "question": "",
        "is_event": False,
        "is_singing": True,
        "emotion": "excited",
        "text": f"🎵 {title}",
        "audio_base64": req.audio_base64,
        "audio_mime_type": req.audio_mime_type or "audio/mpeg",
    }
    await manager.broadcast(req.channel, payload)
    return {"ok": True, "title": title}


@app.post("/api/sing/stop")
async def sing_stop(req: SingStopRequest) -> dict:
    await manager.broadcast(req.channel, {"type": "stop_sing", "channel": req.channel})
    return {"ok": True}


UPLOADED_AVATARS_DIR = Path(__file__).resolve().parent.parent / "uploaded_avatars"


def _avatar_path_for(channel: str) -> Path:
    safe = re.sub(r"[^a-zA-Z0-9_-]", "_", channel or "demo") or "demo"
    return UPLOADED_AVATARS_DIR / f"{safe}.vrm"


@app.post("/api/avatar/upload")
async def upload_avatar(request: Request, channel: str = "demo") -> dict:
    data = await request.body()
    if not data:
        return {"ok": False, "error": "Empty file"}
    UPLOADED_AVATARS_DIR.mkdir(parents=True, exist_ok=True)
    target = _avatar_path_for(channel)
    target.write_bytes(data)
    version = int(time.time() * 1000)
    url = f"/api/avatar/file?channel={channel}&v={version}"
    await manager.broadcast(
        channel,
        {"type": "avatar_updated", "channel": channel, "url": url},
    )
    return {"ok": True, "url": url, "size": len(data)}


@app.get("/api/avatar/current")
async def current_avatar(channel: str = "demo") -> dict:
    target = _avatar_path_for(channel)
    if target.is_file():
        version = int(target.stat().st_mtime * 1000)
        return {"ok": True, "url": f"/api/avatar/file?channel={channel}&v={version}"}
    return {"ok": True, "url": None}


@app.get("/api/avatar/file")
async def get_avatar_file(channel: str = "demo") -> Response:
    target = _avatar_path_for(channel)
    if not target.is_file():
        return Response(status_code=404)
    return FileResponse(
        target,
        media_type="model/gltf-binary",
        headers={"Cache-Control": "public, max-age=604800"},
    )


@app.post("/api/youtube/start")
async def start_youtube(req: StartYouTubeRequest) -> dict:
    clean_id = await yt_chat_manager.start(
        channel=req.channel,
        video_id=req.video_id,
        on_message=lambda ch, author, msg: process_and_broadcast(ch, author, msg, False),
    )
    return {"ok": True, "channel": req.channel, "video_id": clean_id}


@app.post("/api/youtube/stop")
async def stop_youtube(req: StopYouTubeRequest) -> dict:
    await yt_chat_manager.stop(req.channel)
    return {"ok": True, "channel": req.channel}


@app.post("/api/settings/keys")
async def save_keys(req: SaveKeysRequest) -> dict:
    keys = [k.strip() for k in req.api_keys.split(",") if k.strip()]
    env_path = Path(
        os.getenv("ZUZUKI_ENV_FILE")
        or (Path(__file__).resolve().parent.parent.parent / ".env")
    )
    env_path.parent.mkdir(parents=True, exist_ok=True)
    lines: list[str] = []
    if env_path.is_file():
        lines = [
            ln
            for ln in env_path.read_text(encoding="utf-8").splitlines()
            if not ln.startswith("GEMINI_API_KEYS=") and not ln.startswith("GEMINI_API_KEY=")
        ]
    if keys:
        lines.append(f"GEMINI_API_KEY={keys[0]}")
        lines.append(f"GEMINI_API_KEYS={','.join(keys)}")
    env_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    ai_brain.reload_client(keys)
    reload_tts_clients(keys)
    return {"ok": True, "count": len(keys), "tts_quota": get_tts_quota_status()}


async def _fetch_quicktunnel_url() -> str | None:
    try:
        async with httpx.AsyncClient(timeout=1.5) as client:
            res = await client.get("http://127.0.0.1:20241/quicktunnel")
            if res.status_code == 200:
                host = res.json().get("hostname")
                if host:
                    return f"https://{host}"
    except Exception:
        pass
    return None


@app.get("/api/tunnel/url")
async def get_tunnel_url() -> dict:
    url = await _fetch_quicktunnel_url()
    return {"ok": bool(url), "url": url}


@app.post("/api/tunnel/start")
async def start_tunnel() -> dict:
    existing = await _fetch_quicktunnel_url()
    if existing:
        return {"ok": True, "url": existing}

    cf_exe = Path(__file__).resolve().parent.parent.parent / "cloudflared.exe"
    if not cf_exe.is_file():
        return {"ok": False, "url": None, "error": "cloudflared.exe not found"}

    creationflags = (
        getattr(subprocess, "CREATE_NO_WINDOW", 0)
        | getattr(subprocess, "DETACHED_PROCESS", 0)
        | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
    )
    subprocess.Popen(
        [
            str(cf_exe),
            "tunnel",
            "--no-autoupdate",
            "--protocol",
            "http2",
            "--metrics",
            "127.0.0.1:20241",
            "--url",
            "http://localhost:5173",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=creationflags,
    )
    for _ in range(16):
        await asyncio.sleep(0.5)
        url = await _fetch_quicktunnel_url()
        if url:
            return {"ok": True, "url": url}
    return {"ok": False, "url": None, "error": "Tunnel startup timed out"}


# Serve built frontend static files when running in single-container cloud or PyInstaller desktop mode
_meipass = getattr(sys, "_MEIPASS", None)
STATIC_DIR = (
    Path(_meipass) / "static"
    if _meipass and (Path(_meipass) / "static").is_dir()
    else Path(__file__).resolve().parent.parent / "static"
)
if STATIC_DIR.is_dir():
    assets_dir = STATIC_DIR / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        candidate = STATIC_DIR / full_path
        if full_path and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(STATIC_DIR / "index.html")
