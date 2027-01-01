import os
import sys
import time
import ctypes
import socket
import threading
import requests
import uvicorn
import webview
import yt_dlp
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from discord_rpc import DISCORD_RPC

IS_FROZEN = getattr(sys, "frozen", False)

if sys.stdout is None:
    try:
        sys.stdout = open(os.path.join(os.path.dirname(sys.executable), "sonix.log"), "a", encoding="utf-8", buffering=1)
    except Exception:
        sys.stdout = open(os.devnull, "w")
if sys.stderr is None:
    sys.stderr = sys.stdout

PORT = 8765

if IS_FROZEN:
    WEB_DIR = os.path.join(sys._MEIPASS, "web")
    ICON_PATH = os.path.join(sys._MEIPASS, "sonix.ico")
else:
    WEB_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "frontend", "dist"))
    ICON_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), "sonix.ico"))

app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

SEARCH_CACHE: dict[str, list[dict]] = {}
STREAM_CACHE: dict[str, tuple[str, float]] = {}
STREAM_TTL = 3600
CLIENT_STRATEGIES = [None, ["web_safari"], ["tv"], ["web_embedded"]]

def extract_url(video_id: str, clients: list[str] | None = None) -> str | None:
    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "format": "bestaudio[ext=m4a]/bestaudio",
        "noplaylist": True,
        "skip_download": True,
    }
    if clients:
        ydl_opts["extractor_args"] = {"youtube": {"player_client": clients}}

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(f"https://www.youtube.com/watch?v={video_id}", download=False)
        direct_url = info.get("url")
        if not direct_url and info.get("requested_formats"):
            direct_url = info["requested_formats"][0].get("url")
        return direct_url
    except Exception as e:
        print(f"[Sonix] extract error ({clients}): {e}", flush=True)
        return None

def open_upstream(video_id: str, req_headers: dict) -> requests.Response:
    now = time.time()
    cached = STREAM_CACHE.get(video_id)
    if cached and (now - cached[1]) < STREAM_TTL:
        resp = requests.get(cached[0], headers=req_headers, stream=True, timeout=20)
        if resp.status_code in (200, 206):
            return resp
        resp.close()
        STREAM_CACHE.pop(video_id, None)

    for clients in CLIENT_STRATEGIES:
        direct_url = extract_url(video_id, clients)
        if not direct_url:
            continue
        resp = requests.get(direct_url, headers=req_headers, stream=True, timeout=20)
        if resp.status_code in (200, 206):
            STREAM_CACHE[video_id] = (direct_url, time.time())
            return resp
        print(f"[Sonix] {clients or 'default'} returned {resp.status_code}, trying next...", flush=True)
        resp.close()

    raise HTTPException(status_code=502, detail="Upstream audio stream failed")

def proxy_audio(video_id: str, request: Request) -> StreamingResponse:
    headers = {"User-Agent": "Mozilla/5.0"}
    if "range" in request.headers:
        headers["Range"] = request.headers["range"]

    upstream = open_upstream(video_id, headers)

    resp_headers = {
        "Accept-Ranges": "bytes",
        "Access-Control-Allow-Origin": "*",
    }
    for h in ("Content-Length", "Content-Range", "Content-Type"):
        if h in upstream.headers:
            resp_headers[h] = upstream.headers[h]

    def iter_chunks():
        try:
            for chunk in upstream.iter_content(chunk_size=65536):
                if chunk:
                    yield chunk
        finally:
            upstream.close()

    return StreamingResponse(
        iter_chunks(),
        status_code=upstream.status_code,
        headers=resp_headers,
        media_type=upstream.headers.get("Content-Type", "audio/mp4"),
    )

class DiscordRpcRequest(BaseModel):
    title: str = ""
    artist: str = ""
    album: str = ""
    thumbnail: str = ""
    duration: float = 0.0
    position: float = 0.0
    is_playing: bool = False


@app.get("/health")
@app.get("/api/health")
def health():
    return {"ok": True}


@app.post("/discord-rpc")
@app.post("/api/discord-rpc")
def discord_rpc_update(body: DiscordRpcRequest):
    return DISCORD_RPC.update(body.model_dump())

@app.get("/library")
@app.get("/api/library")
@app.get("/api/tracks")
def empty_library():
    return {"tracks": []}

@app.get("/search")
@app.get("/api/search")
def search(q: str, limit: int = 8):
    key = f"{q.strip().lower()}::{limit}"
    if key in SEARCH_CACHE:
        return {"tracks": SEARCH_CACHE[key], "cached": True}

    ydl_opts = {
        "quiet": True,
        "no_warnings": True,
        "extract_flat": True,
        "skip_download": True,
    }
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(f"ytsearch{limit}:{q}", download=False)
        entries = info.get("entries") or []
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    tracks = []
    for item in entries:
        if not item:
            continue
        thumbs = item.get("thumbnails") or []
        cover = thumbs[-1].get("url", "") if thumbs else (item.get("thumbnail") or "")
        tracks.append({
            "id": item.get("id"),
            "title": item.get("title"),
            "artist": item.get("uploader") or item.get("channel") or "Unknown",
            "duration": item.get("duration") or 0,
            "cover": cover,
        })

    SEARCH_CACHE[key] = tracks
    return {"tracks": tracks, "cached": False}

@app.get("/audio/{video_id}")
def audio_endpoint(video_id: str, request: Request):
    return proxy_audio(video_id, request)

@app.get("/stream/{video_id}")
@app.get("/api/stream/{video_id}")
def stream_endpoint(video_id: str, request: Request):
    accept = request.headers.get("accept", "")
    if "application/json" in accept and "range" not in request.headers:
        base = str(request.base_url).rstrip("/")
        audio_url = f"{base}/audio/{video_id}"
        return {"url": audio_url, "streamUrl": audio_url, "audioUrl": audio_url}
    return proxy_audio(video_id, request)

app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")

def start_server():
    kwargs = {"log_config": None} if IS_FROZEN else {}
    config = uvicorn.Config(app, host="127.0.0.1", port=PORT, **kwargs)
    server = uvicorn.Server(config)
    server.run()

def wait_for_server():
    for _ in range(50):
        try:
            with socket.create_connection(("127.0.0.1", PORT), timeout=0.2):
                return
        except OSError:
            time.sleep(0.1)

def apply_icon_safely():
    if sys.platform != "win32" or not os.path.exists(ICON_PATH):
        return
    try:
        user32 = ctypes.windll.user32
        WM_SETICON = 0x0080
        ICON_SMALL = 0
        ICON_BIG = 1
        IMAGE_ICON = 1
        LR_LOADFROMFILE = 0x0010
        SMTO_ABORTIFHUNG = 0x0002

        hicon_big = user32.LoadImageW(None, ICON_PATH, IMAGE_ICON, 256, 256, LR_LOADFROMFILE)
        hicon_small = user32.LoadImageW(None, ICON_PATH, IMAGE_ICON, 32, 32, LR_LOADFROMFILE)
        if not hicon_big:
            return

        for delay in (0.5, 1.5):
            time.sleep(delay)
            hwnd = user32.FindWindowW(None, "Sonix")
            if hwnd:
                res = ctypes.c_ulong()
                user32.SendMessageTimeoutW(hwnd, WM_SETICON, ICON_BIG, hicon_big, SMTO_ABORTIFHUNG, 300, ctypes.byref(res))
                user32.SendMessageTimeoutW(hwnd, WM_SETICON, ICON_SMALL, hicon_small or hicon_big, SMTO_ABORTIFHUNG, 300, ctypes.byref(res))
    except Exception as e:
        print(f"[Sonix] icon error: {e}", flush=True)

if __name__ == "__main__":
    if sys.platform == "win32":
        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("com.sonix.musicplayer")
        except Exception:
            pass

    threading.Thread(target=start_server, daemon=True).start()
    wait_for_server()
    webview.create_window("Sonix", f"http://127.0.0.1:{PORT}", width=1280, height=800, background_color="#07040e")
    webview.start(apply_icon_safely)
    DISCORD_RPC.close()
    os._exit(0)
