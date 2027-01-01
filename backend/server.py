import asyncio
from contextlib import asynccontextmanager
import json
import logging
import os
import subprocess
import tempfile
import time
from typing import Any, Dict, List, Optional, Tuple

import httpx
import yt_dlp
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from starlette.background import BackgroundTask

logging.basicConfig(level=logging.INFO, format="[Sonix] %(levelname)s %(message)s")
logger = logging.getLogger("sonix")

HTTP_CLIENT: Optional[httpx.AsyncClient] = None
YT_DESKTOP_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/131.0.0.0 Safari/537.36"
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global HTTP_CLIENT
    HTTP_CLIENT = httpx.AsyncClient(
        follow_redirects=True,
        timeout=httpx.Timeout(20.0, read=60.0),
        limits=httpx.Limits(max_connections=40, max_keepalive_connections=20),
    )
    try:
        yield
    finally:
        await HTTP_CLIENT.aclose()
        HTTP_CLIENT = None


app = FastAPI(title="Sonix Cloud API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Range", "Accept-Ranges", "Content-Length", "Content-Type"],
)

SEARCH_CACHE: Dict[str, Tuple[float, List[Dict[str, Any]]]] = {}
STREAM_CACHE: Dict[str, Tuple[float, str, Dict[str, str], str]] = {}
INFLIGHT_RESOLVES: Dict[str, asyncio.Task] = {}
EXTRACT_SEM = asyncio.Semaphore(1)

SEARCH_TTL = 900
STREAM_TTL = 3600  # 1 hour max so googlevideo.com signed URLs never go stale

COOKIE_FILE: Optional[str] = None
_env_cookies = os.environ.get("YT_COOKIES", "").strip()
if _env_cookies:
    if "\\n" in _env_cookies and "\n" not in _env_cookies:
        _env_cookies = _env_cookies.replace("\\n", "\n")
    _tf = tempfile.NamedTemporaryFile(mode="w", suffix=".txt", delete=False, encoding="utf-8", newline="\n")
    _tf.write(_env_cookies.replace("\r\n", "\n"))
    _tf.close()
    COOKIE_FILE = _tf.name

# (label, extractor_args, use_cookies)
COOKIE_STRATEGIES: List[Tuple[str, Optional[Dict[str, Any]], bool]] = [
    ("default", None, True),
    ("tv", {"youtube": {"player_client": ["tv"]}}, True),
    ("web_safari", {"youtube": {"player_client": ["web_safari"]}}, True),
    ("mweb", {"youtube": {"player_client": ["mweb"]}}, True),
    ("web_creator", {"youtube": {"player_client": ["web_creator"]}}, True),
]

ANON_STRATEGIES: List[Tuple[str, Optional[Dict[str, Any]], bool]] = [
    ("android_vr_anon", {"youtube": {"player_client": ["android_vr"]}}, False),
    ("tv_simply_anon", {"youtube": {"player_client": ["tv_simply"]}}, False),
    ("tv_downgraded_anon", {"youtube": {"player_client": ["tv_downgraded"]}}, False),
    ("web_embedded_anon", {"youtube": {"player_client": ["web_embedded"]}}, False),
    ("web_safari_anon", {"youtube": {"player_client": ["web_safari"]}}, False),
    ("tv_anon", {"youtube": {"player_client": ["tv"]}}, False),
    ("mweb_anon", {"youtube": {"player_client": ["mweb"]}}, False),
]

# Strongly prefer direct non-m3u8 m4a/mp4 (AAC) first so iOS Safari plays reliably
DIRECT_AUDIO_FMT = (
    "bestaudio[protocol^=http][protocol!=m3u8_native][ext=m4a][acodec^=mp4a]/"
    "bestaudio[protocol^=http][protocol!=m3u8_native][ext=m4a]/"
    "bestaudio[protocol^=http][protocol!=m3u8_native][ext=mp4]/"
    "best[protocol^=http][protocol!=m3u8_native][ext=mp4]/"
    "bestaudio[protocol^=http][protocol!=m3u8_native][ext=webm]/"
    "bestaudio[protocol^=http][protocol!=m3u8_native]/"
    "best[protocol^=http][protocol!=m3u8_native]/"
    "bestaudio/best"
)

BOT_CHECK_MARKERS = (
    "sign in to confirm",
    "not a bot",
    "please sign in",
    "login required",
    "cookies are no longer valid",
)


class _YdlCaptureLogger:
    def __init__(self) -> None:
        self.messages: List[str] = []

    def debug(self, _msg: str) -> None:
        pass

    def warning(self, msg: str) -> None:
        if msg:
            self.messages.append(f"WARN: {msg[:200]}")

    def error(self, msg: str) -> None:
        if msg:
            self.messages.append(f"ERR: {msg[:240]}")


def _is_auth_or_bot_error(text: str) -> bool:
    low = text.lower()
    return any(marker in low for marker in BOT_CHECK_MARKERS)


def _base_ydl_opts(
    extra_args: Optional[Dict[str, Any]] = None,
    use_cookies: bool = True,
    capture_logger: Optional[_YdlCaptureLogger] = None,
) -> Dict[str, Any]:
    opts: Dict[str, Any] = {
        "quiet": True,
        "no_warnings": False if capture_logger else True,
        "noplaylist": True,
        "skip_download": True,
        "check_formats": False,
        "socket_timeout": 15,
        "cachedir": "/tmp/yt-dlp-cache",
        "remote_components": ["ejs:github"],
    }
    if capture_logger is not None:
        opts["logger"] = capture_logger
    if use_cookies and COOKIE_FILE:
        opts["cookiefile"] = COOKIE_FILE
    if extra_args:
        opts["extractor_args"] = extra_args
    return opts


def _pick_best_direct_format(info: Dict[str, Any]) -> Tuple[Optional[str], Dict[str, str], str]:
    stream_url = info.get("url")
    headers = dict(info.get("http_headers") or {})
    ext = (info.get("ext") or "m4a").lower()
    proto = (info.get("protocol") or "").lower()
    acodec = (info.get("acodec") or "").lower()

    # If yt-dlp picked a non-m4a/mp4 or m3u8 stream, check if a direct m4a/mp4 audio format exists
    needs_better = (
        not stream_url
        or "m3u8" in proto
        or ext not in ("m4a", "mp4")
        or (acodec and not acodec.startswith("mp4a") and ext != "m4a")
    )
    if needs_better:
        fmts = [
            f for f in (info.get("formats") or [])
            if f.get("url")
            and f.get("acodec") not in (None, "none")
            and "m3u8" not in (f.get("protocol") or "").lower()
        ]
        if fmts:
            fmts.sort(
                key=lambda f: (
                    (f.get("ext") or "").lower() in ("m4a", "mp4"),
                    "mp4a" in (f.get("acodec") or "").lower(),
                    f.get("vcodec") in (None, "none"),
                    f.get("abr") or f.get("tbr") or 0,
                ),
                reverse=True,
            )
            best = fmts[0]
            stream_url = best["url"]
            headers = dict(best.get("http_headers") or headers)
            ext = (best.get("ext") or "m4a").lower()

    mime = {
        "m4a": "audio/mp4",
        "mp4": "audio/mp4",
        "webm": "audio/webm",
        "ogg": "audio/ogg",
        "mp3": "audio/mpeg",
    }.get(ext, "audio/mp4")
    return stream_url, headers, mime


def _extract_audio_sync(video_id: str) -> Tuple[str, Dict[str, str], str, str]:
    url = f"https://www.youtube.com/watch?v={video_id}"
    errors: List[str] = []
    cookie_bot_failures = 0

    strategies: List[Tuple[str, Optional[Dict[str, Any]], bool]] = []
    if COOKIE_FILE:
        strategies.extend(COOKIE_STRATEGIES)
    strategies.extend(ANON_STRATEGIES)

    for label, extractor_args, use_cookies in strategies:
        # Short-circuit remaining cookie clients if the first two already hit YouTube's bot/login wall
        if use_cookies and cookie_bot_failures >= 2:
            continue

        cap = _YdlCaptureLogger()
        opts = _base_ydl_opts(extractor_args, use_cookies=use_cookies, capture_logger=cap)
        opts["format"] = DIRECT_AUDIO_FMT
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(url, download=False)
            if not info:
                errors.append(f"{label}: empty info")
                continue

            stream_url, headers, mime = _pick_best_direct_format(info)
            if stream_url:
                logger.info("Resolved %s via %s (%s)", video_id, label, mime)
                return stream_url, headers, mime, label
            errors.append(f"{label}: no audio url")
        except Exception as exc:
            err_msg = str(exc).strip()
            if use_cookies and _is_auth_or_bot_error(err_msg):
                cookie_bot_failures += 1
            stderr_tail = " ; ".join(cap.messages[-2:]) if cap.messages else ""
            logger.warning("yt-dlp %s failed for %s: %s %s", label, video_id, err_msg[:220], stderr_tail[:220])
            errors.append(f"{label}: {err_msg[:180]}")

    summary = " | ".join(errors)
    if COOKIE_FILE and cookie_bot_failures >= 2:
        raise RuntimeError(f"YT_COOKIES_EXPIRED: YouTube rejected current YT_COOKIES ({summary})")
    raise RuntimeError(summary)


async def _do_resolve(video_id: str) -> Tuple[str, Dict[str, str], str]:
    async with EXTRACT_SEM:
        stream_url, headers, mime, _label = await asyncio.to_thread(_extract_audio_sync, video_id)
        STREAM_CACHE[video_id] = (time.time(), stream_url, headers, mime)
        return stream_url, headers, mime


async def resolve_audio(video_id: str, force_refresh: bool = False) -> Tuple[str, Dict[str, str], str]:
    now = time.time()
    cached = STREAM_CACHE.get(video_id)
    if cached and not force_refresh and (now - cached[0]) < STREAM_TTL:
        return cached[1], cached[2], cached[3]

    if force_refresh:
        STREAM_CACHE.pop(video_id, None)

    task = INFLIGHT_RESOLVES.get(video_id)
    if task is None or task.done():
        task = asyncio.create_task(_do_resolve(video_id))
        INFLIGHT_RESOLVES[video_id] = task

    try:
        return await asyncio.shield(task)
    finally:
        if task.done() and INFLIGHT_RESOLVES.get(video_id) is task:
            INFLIGHT_RESOLVES.pop(video_id, None)


def _extract_yt_text(obj: Any) -> str:
    if not isinstance(obj, dict):
        return ""
    simple = obj.get("simpleText")
    if isinstance(simple, str):
        return simple.strip()
    runs = obj.get("runs")
    if isinstance(runs, list):
        return "".join(str(r.get("text", "")) for r in runs if isinstance(r, dict)).strip()
    return ""


def _parse_duration_text(text: str) -> int:
    if not text:
        return 0
    parts = [p.strip() for p in text.split(":")]
    if not parts or not all(p.isdigit() for p in parts):
        return 0
    total = 0
    for p in parts:
        total = total * 60 + int(p)
    return total


async def _fast_yt_search(q: str, limit: int) -> List[Dict[str, Any]]:
    client = HTTP_CLIENT
    if client is None:
        return []
    try:
        resp = await client.get(
            "https://www.youtube.com/results",
            params={"search_query": q},
            headers={
                "User-Agent": YT_DESKTOP_UA,
                "Accept-Language": "en-US,en;q=0.9",
                "Cookie": "CONSENT=YES+cb.20210328-17-p0.en+FX+678; SOCS=CAI",
            },
            timeout=8.0,
        )
        if resp.status_code != 200 or not resp.text:
            return []
        html = resp.text
    except Exception:
        return []

    data: Any = None
    decoder = json.JSONDecoder()
    for marker in (
        "var ytInitialData = ",
        'window["ytInitialData"] = ',
        "ytInitialData = ",
    ):
        pos = html.find(marker)
        if pos != -1:
            brace = html.find("{", pos + len(marker))
            if brace != -1:
                try:
                    data, _ = decoder.raw_decode(html, brace)
                    break
                except Exception:
                    continue

    if not isinstance(data, dict):
        return []

    results: List[Dict[str, Any]] = []
    seen_ids = set()
    root = data.get("contents") if isinstance(data.get("contents"), dict) else data
    stack: List[Any] = [root]

    while stack and len(results) < limit:
        node = stack.pop()
        if isinstance(node, dict):
            vr = node.get("videoRenderer")
            if isinstance(vr, dict):
                vid = vr.get("videoId")
                if isinstance(vid, str) and vid and vid not in seen_ids:
                    seen_ids.add(vid)
                    title = _extract_yt_text(vr.get("title")) or "Untitled"
                    artist = (
                        _extract_yt_text(vr.get("ownerText"))
                        or _extract_yt_text(vr.get("longBylineText"))
                        or _extract_yt_text(vr.get("shortBylineText"))
                        or "Unknown"
                    )
                    length_text = _extract_yt_text(vr.get("lengthText"))
                    if not length_text:
                        for overlay in vr.get("thumbnailOverlays") or []:
                            if isinstance(overlay, dict) and isinstance(overlay.get("thumbnailOverlayTimeStatusRenderer"), dict):
                                length_text = _extract_yt_text(overlay["thumbnailOverlayTimeStatusRenderer"].get("text"))
                                if length_text:
                                    break
                    duration = _parse_duration_text(length_text)

                    thumbs = (vr.get("thumbnail") or {}).get("thumbnails") or []
                    cover = ""
                    if thumbs and isinstance(thumbs[-1], dict):
                        cover = str(thumbs[-1].get("url") or "")
                    if cover.startswith("//"):
                        cover = "https:" + cover
                    if not cover:
                        cover = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"

                    results.append({
                        "id": vid,
                        "title": title,
                        "artist": artist,
                        "duration": duration,
                        "cover": cover,
                    })
                continue

            values = list(node.values())
            for v in reversed(values):
                if isinstance(v, (dict, list)):
                    stack.append(v)
        elif isinstance(node, list):
            for item in reversed(node):
                if isinstance(item, (dict, list)):
                    stack.append(item)

    return results


async def _close_upstream(resp: httpx.Response) -> None:
    await resp.aclose()


async def proxy_audio(video_id: str, request: Request) -> StreamingResponse:
    last_err = "unknown error"
    client = HTTP_CLIENT
    if client is None:
        raise HTTPException(status_code=503, detail="HTTP client not initialized")

    method = "HEAD" if request.method.upper() == "HEAD" else "GET"

    for attempt in range(2):
        try:
            stream_url, ydl_headers, default_mime = await resolve_audio(video_id, force_refresh=(attempt == 1))
        except Exception as exc:
            last_err = f"extract failed: {exc}"
            break

        upstream_headers = {
            "User-Agent": ydl_headers.get("User-Agent", YT_DESKTOP_UA),
            "Accept": "*/*",
            "Accept-Encoding": "identity",
        }
        if ydl_headers.get("Referer"):
            upstream_headers["Referer"] = ydl_headers["Referer"]
        if request.headers.get("range"):
            upstream_headers["Range"] = request.headers["range"]

        try:
            req = client.build_request(method, stream_url, headers=upstream_headers)
            resp = await client.send(req, stream=True)
        except Exception as exc:
            last_err = f"upstream connect failed: {exc}"
            logger.warning("Upstream connect failed for %s (attempt %d): %s", video_id, attempt + 1, exc)
            STREAM_CACHE.pop(video_id, None)
            continue

        # Auto-heal expired/rejected googlevideo.com URLs (403/404/410 or any >=400)
        if resp.status_code >= 400:
            code = resp.status_code
            await _close_upstream(resp)
            last_err = f"upstream HTTP {code}"
            logger.warning("Upstream returned HTTP %d for %s (attempt %d), evicting cache & retrying", code, video_id, attempt + 1)
            STREAM_CACHE.pop(video_id, None)
            continue

        out_headers: Dict[str, str] = {
            "Accept-Ranges": "bytes",
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length, Content-Type",
        }
        for h in ("content-length", "content-range"):
            if h in resp.headers:
                out_headers[h.title()] = resp.headers[h]

        raw_ct = (resp.headers.get("content-type") or "").split(";")[0].strip().lower()
        if raw_ct.startswith("audio/"):
            content_type = raw_ct
        elif raw_ct == "video/mp4" and default_mime == "audio/mp4":
            content_type = "audio/mp4"
        elif raw_ct.startswith("video/"):
            content_type = raw_ct
        else:
            content_type = default_mime

        async def _empty_body():
            if False:
                yield b""

        return StreamingResponse(
            _empty_body() if method == "HEAD" else resp.aiter_bytes(chunk_size=16384),
            status_code=resp.status_code,
            headers=out_headers,
            media_type=content_type,
            background=BackgroundTask(_close_upstream, resp),
        )

    logger.error("Audio stream failed for %s: %s", video_id, last_err[:320])
    raise HTTPException(status_code=502, detail=f"Upstream audio stream failed: {last_err}")


@app.get("/")
@app.get("/health")
@app.get("/api/health")
def health():
    return {"ok": True, "app": "Sonix Cloud API"}


@app.get("/library")
@app.get("/api/library")
@app.get("/api/tracks")
def library():
    return {"tracks": []}


@app.get("/search")
@app.get("/api/search")
async def search(q: str = Query(..., min_length=1), limit: int = Query(15, ge=1, le=30)):
    key = f"{q.strip().lower()}:{limit}"
    now = time.time()
    cached = SEARCH_CACHE.get(key)
    if cached and (now - cached[0]) < SEARCH_TTL:
        return {"tracks": cached[1], "cached": True}

    tracks = await _fast_yt_search(q, limit)
    if not tracks:
        def _do_search_fallback() -> List[Dict[str, Any]]:
            ydl_opts = _base_ydl_opts(use_cookies=False)
            ydl_opts["extract_flat"] = True
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                info = ydl.extract_info(f"ytsearch{limit}:{q}", download=False)
            entries = (info or {}).get("entries") or []
            result: List[Dict[str, Any]] = []
            for item in entries:
                if not item or not item.get("id"):
                    continue
                thumbs = item.get("thumbnails") or []
                cover = thumbs[-1].get("url", "") if thumbs else (item.get("thumbnail") or "")
                result.append({
                    "id": item.get("id"),
                    "title": item.get("title") or "Untitled",
                    "artist": item.get("uploader") or item.get("channel") or "Unknown",
                    "duration": item.get("duration") or 0,
                    "cover": cover,
                })
            return result

        tracks = await asyncio.to_thread(_do_search_fallback)

    if tracks:
        SEARCH_CACHE[key] = (now, tracks)

    return {"tracks": tracks, "cached": False}


@app.get("/api/debug/{video_id}")
async def debug_stream(video_id: str):
    try:
        deno_ver = subprocess.check_output(["deno", "--version"], text=True, timeout=5).splitlines()[0]
    except Exception as exc:
        deno_ver = f"missing ({exc})"
    t0 = time.perf_counter()
    try:
        stream_url, _, mime = await resolve_audio(video_id)
        return {
            "ok": True,
            "ms": int((time.perf_counter() - t0) * 1000),
            "cached": video_id in STREAM_CACHE,
            "deno": deno_ver,
            "yt_dlp": yt_dlp.version.__version__,
            "cookies": bool(COOKIE_FILE),
            "mime": mime,
            "url_prefix": stream_url[:90],
        }
    except Exception as exc:
        err_str = str(exc)
        return {
            "ok": False,
            "ms": int((time.perf_counter() - t0) * 1000),
            "deno": deno_ver,
            "yt_dlp": yt_dlp.version.__version__,
            "cookies": bool(COOKIE_FILE),
            "cookies_expired": "YT_COOKIES_EXPIRED" in err_str or _is_auth_or_bot_error(err_str),
            "error": err_str,
        }


@app.api_route("/audio/{video_id}", methods=["GET", "HEAD"])
async def audio_endpoint(video_id: str, request: Request):
    return await proxy_audio(video_id, request)


@app.api_route("/stream/{video_id}", methods=["GET", "HEAD"])
@app.api_route("/api/stream/{video_id}", methods=["GET", "HEAD"])
async def stream_endpoint(video_id: str, request: Request):
    accept = request.headers.get("accept", "")
    if request.method == "GET" and "application/json" in accept and "range" not in request.headers:
        proto = request.headers.get("x-forwarded-proto") or request.url.scheme
        host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
        base = f"{proto}://{host}".rstrip("/")
        audio_url = f"{base}/audio/{video_id}"
        return {"url": audio_url, "streamUrl": audio_url, "audioUrl": audio_url}
    return await proxy_audio(video_id, request)
