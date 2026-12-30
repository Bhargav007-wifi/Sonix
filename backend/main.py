import json
import subprocess
import time
import requests
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

SEARCH_CACHE: dict[str, list[dict]] = {}
STREAM_CACHE: dict[str, tuple[str, float]] = {}
STREAM_TTL = 3600  # 1 hour cache so seeking doesn't re-run yt-dlp

def resolve_stream_url(video_id: str) -> str:
    now = time.time()
    cached = STREAM_CACHE.get(video_id)
    if cached and (now - cached[1]) < STREAM_TTL:
        return cached[0]

    url = f"https://www.youtube.com/watch?v={video_id}"
    cmd = [
        "yt-dlp",
        "-f", "bestaudio[ext=m4a]/bestaudio",
        "--no-playlist",
        "-g",
        url,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=25)
    lines = [ln.strip() for ln in proc.stdout.splitlines() if ln.strip()]
    if proc.returncode != 0 or not lines:
        raise HTTPException(status_code=404, detail="Stream not found")

    direct_url = lines[0]
    STREAM_CACHE[video_id] = (direct_url, now)
    return direct_url

def proxy_audio(video_id: str, request: Request) -> StreamingResponse:
    direct_url = resolve_stream_url(video_id)
    headers = {"User-Agent": "Mozilla/5.0"}
    if "range" in request.headers:
        headers["Range"] = request.headers["range"]

    upstream = requests.get(direct_url, headers=headers, stream=True, timeout=20)
    if upstream.status_code not in (200, 206):
        upstream.close()
        STREAM_CACHE.pop(video_id, None)
        raise HTTPException(status_code=502, detail="Upstream audio stream failed")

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

@app.get("/health")
@app.get("/api/health")
def health():
    return {"ok": True}

@app.get("/search")
@app.get("/api/search")
def search(q: str, limit: int = 8):
    key = f"{q.strip().lower()}::{limit}"
    if key in SEARCH_CACHE:
        return {"tracks": SEARCH_CACHE[key], "cached": True}

    cmd = [
        "yt-dlp",
        "--dump-json",
        "--flat-playlist",
        "--no-warnings",
        f"ytsearch{limit}:{q}",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=25)
    if proc.returncode != 0:
        raise HTTPException(status_code=500, detail=proc.stderr.strip() or "Search failed")

    tracks = []
    for line in proc.stdout.splitlines():
        if not line.strip():
            continue
        item = json.loads(line)
        thumbs = item.get("thumbnails") or []
        tracks.append({
            "id": item.get("id"),
            "title": item.get("title"),
            "artist": item.get("uploader") or item.get("channel") or "Unknown",
            "duration": item.get("duration") or 0,
            "cover": thumbs[-1].get("url", "") if thumbs else "",
        })

    SEARCH_CACHE[key] = tracks
    return {"tracks": tracks, "cached": False}

@app.get("/audio/{video_id}")
def audio_endpoint(video_id: str, request: Request):
    return proxy_audio(video_id, request)

@app.get("/stream/{video_id}")
@app.get("/api/stream/{video_id}")
def stream_endpoint(video_id: str, request: Request):
    # If requested directly by an <audio> element, stream bytes immediately
    if request.headers.get("sec-fetch-dest") == "audio" or "range" in request.headers:
        return proxy_audio(video_id, request)

    # Otherwise return JSON pointing to our local audio proxy
    resolve_stream_url(video_id)
    base = str(request.base_url).rstrip("/")
    audio_url = f"{base}/audio/{video_id}"
    return {"url": audio_url, "streamUrl": audio_url, "audioUrl": audio_url}
