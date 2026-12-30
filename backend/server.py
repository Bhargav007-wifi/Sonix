import os
import time
import requests
import yt_dlp
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

app = FastAPI(title="Sonix Cloud API")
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
        url = info.get("url")
        if not url and info.get("requested_formats"):
            url = info["requested_formats"][0].get("url")
        return url
    except Exception:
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
        url = extract_url(video_id, clients)
        if not url:
            continue
        resp = requests.get(url, headers=req_headers, stream=True, timeout=20)
        if resp.status_code in (200, 206):
            STREAM_CACHE[video_id] = (url, time.time())
            return resp
        resp.close()
    raise HTTPException(status_code=502, detail="Upstream audio stream failed")

def proxy_audio(video_id: str, request: Request) -> StreamingResponse:
    headers = {"User-Agent": "Mozilla/5.0"}
    if "range" in request.headers:
        headers["Range"] = request.headers["range"]
    upstream = open_upstream(video_id, headers)
    resp_headers = {"Accept-Ranges": "bytes", "Access-Control-Allow-Origin": "*"}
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

@app.get("/")
@app.get("/health")
@app.get("/api/health")
def health():
    return {"ok": True, "app": "Sonix Cloud API"}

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
    ydl_opts = {"quiet": True, "no_warnings": True, "extract_flat": True, "skip_download": True}
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(f"ytsearch{limit}:{q}", download=False)
    entries = info.get("entries") or []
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
