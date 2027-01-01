import asyncio
import base64
from contextlib import asynccontextmanager
from difflib import SequenceMatcher
import html as html_lib
import json
import logging
import os
import re
import subprocess
import tempfile
import time
from typing import Any, Dict, List, Optional, Tuple
import unicodedata

import httpx
import yt_dlp
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from starlette.background import BackgroundTask

try:
    from Crypto.Cipher import DES as _DES_CIPHER
except Exception:
    _DES_CIPHER = None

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
    expose_headers=["Content-Range", "Accept-Ranges", "Content-Length", "Content-Type", "X-Sonix-Resolver"],
)

# Caches
SEARCH_CACHE: Dict[str, Tuple[float, List[Dict[str, Any]]]] = {}
TRACK_META_CACHE: Dict[str, Dict[str, Any]] = {}
# video_id -> (ts, stream_url, headers, mime, resolver)
STREAM_CACHE: Dict[str, Tuple[float, str, Dict[str, str], str, str]] = {}
INFLIGHT_RESOLVES: Dict[str, asyncio.Task] = {}
EXTRACT_SEM = asyncio.Semaphore(1)

SEARCH_TTL = 900
STREAM_TTL = 3600  # 1 hour max so signed upstream URLs stay fresh

COOKIE_FILE: Optional[str] = None
_env_cookies = os.environ.get("YT_COOKIES", "").strip()
if _env_cookies:
    if "\\n" in _env_cookies and "\n" not in _env_cookies:
        _env_cookies = _env_cookies.replace("\\n", "\n")
    _tf = tempfile.NamedTemporaryFile(mode="w", suffix=".txt", delete=False, encoding="utf-8", newline="\n")
    _tf.write(_env_cookies.replace("\r\n", "\n"))
    _tf.close()
    COOKIE_FILE = _tf.name

# Cookie-free PO-token-enabled yt-dlp clients (bgutil server on 127.0.0.1:4416 supplies PO tokens)
ANON_STRATEGIES: List[Tuple[str, Optional[Dict[str, Any]], bool]] = [
    ("mweb_pot", {"youtube": {"player_client": ["mweb"]}}, False),
    ("web_safari_pot", {"youtube": {"player_client": ["web_safari"]}}, False),
    ("default_pot", None, False),
    ("android_vr_anon", {"youtube": {"player_client": ["android_vr"]}}, False),
    ("tv_anon", {"youtube": {"player_client": ["tv"]}}, False),
    ("web_embedded_anon", {"youtube": {"player_client": ["web_embedded"]}}, False),
]

# Optional cookie-authenticated clients if YT_COOKIES is provided & valid
COOKIE_STRATEGIES: List[Tuple[str, Optional[Dict[str, Any]], bool]] = [
    ("default_cookies", None, True),
    ("tv_cookies", {"youtube": {"player_client": ["tv"]}}, True),
    ("web_safari_cookies", {"youtube": {"player_client": ["web_safari"]}}, True),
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

NICHE_EDIT_KEYWORDS = (
    "slowed",
    "reverb",
    "nightcore",
    "sped up",
    "speed up",
    "8d audio",
    "bass boosted",
    "mashup",
    "type beat",
    "instrumental",
    "karaoke",
    "unreleased",
    "remix",
    "lofi flip",
    "flip",
    "cover",
    "live at",
    "acoustic version",
    "pitched",
)

NOISE_BRACKET_RE = re.compile(
    r"[\(\[\{][^)\]\}]*(?:official|video|audio|lyric|lyrics|visualizer|hd|4k|uhd|mv|m/v|explicit|clean|hq|full song|music video|prod\.?|directed|color coded|sub español|tradução)[^)\]\}]*[\)\]\}]",
    re.IGNORECASE,
)
FEAT_RE = re.compile(r"\b(?:feat\.?|ft\.?|featuring)\b.*$", re.IGNORECASE)
NON_ALNUM_RE = re.compile(r"[^a-z0-9\s]+")
GENERIC_CHANNEL_RE = re.compile(
    r"\b(?:lyrics?|7clouds|syrebralvibes|trap nation|chill nation|proximity|vevo|topic|official|music|records|entertainment|audio|vibes|tv)\b",
    re.IGNORECASE,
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


def _norm_text(text: str) -> str:
    clean = html_lib.unescape(text or "")
    clean = unicodedata.normalize("NFKD", clean).encode("ascii", "ignore").decode("ascii").lower()
    clean = NON_ALNUM_RE.sub(" ", clean)
    return " ".join(clean.split())


def _clean_yt_metadata(raw_title: str, raw_artist: str) -> Tuple[str, str, str, bool]:
    """Returns (primary_title, primary_artist, extra_artist_hints, is_music_video) and handles both
    Western 'Artist - Song' and Indian/Bollywood 'Song - Movie | Cast | Singers' YouTube titles."""
    title = html_lib.unescape(raw_title or "").strip()
    artist = html_lib.unescape(raw_artist or "").strip()
    is_music_video = bool(re.search(r"\b(?:official\s+)?(?:music\s+)?video\b|\bmv\b|\bm/v\b", title, re.IGNORECASE))

    extra_hints = ""
    if "|" in title:
        parts = [p.strip() for p in title.split("|") if p.strip()]
        title = parts[0]
        if len(parts) > 1:
            extra_hints = " ".join(parts[1:])

    cleaned_title = NOISE_BRACKET_RE.sub(" ", title)
    cleaned_title = re.sub(r"\s+", " ", cleaned_title).strip(" -–—")

    cleaned_artist = re.sub(r"\s*-\s*Topic$", "", artist, flags=re.IGNORECASE).strip()
    cleaned_artist = re.sub(r"VEVO$", "", cleaned_artist, flags=re.IGNORECASE).strip()
    norm_uploader = _norm_text(cleaned_artist)
    uploader_is_label = bool(
        not cleaned_artist
        or GENERIC_CHANNEL_RE.search(cleaned_artist)
        or re.search(r"\b(?:sony|t[\s-]?series|zee|tips|yrf|saregama|universal|warner|atlantic|republic|columbia|interscope)\b", cleaned_artist, re.IGNORECASE)
    )

    alt_title = ""
    for sep in (" - ", " – ", " — "):
        if sep in cleaned_title:
            left, right = cleaned_title.split(sep, 1)
            left, right = left.strip(), right.strip()
            if left and right:
                norm_left = _norm_text(left)
                # Case 1: Uploader matches left side ("The Weeknd - Blinding Lights" by "The Weeknd")
                if norm_uploader and not uploader_is_label and (norm_left in norm_uploader or norm_uploader in norm_left):
                    cleaned_artist = left
                    cleaned_title = right
                # Case 2: Pipe segments exist or uploader is a Bollywood/music label -> usually "Song - Movie"
                elif extra_hints or (uploader_is_label and re.search(r"\b(?:sony|t[\s-]?series|zee|tips|yrf|saregama)\b", artist, re.IGNORECASE)):
                    cleaned_title = left
                    alt_title = right
                    extra_hints = f"{right} {extra_hints}".strip()
                    if uploader_is_label:
                        cleaned_artist = ""
                else:
                    # Standard "Artist - Song", but keep left as fallback alt_title in case it was "Song - Album"
                    cleaned_artist = left
                    cleaned_title = right
                    alt_title = left
                break

    cleaned_title = FEAT_RE.sub("", cleaned_title).strip(" -–—()[]")
    cleaned_title = re.sub(r"\s+", " ", cleaned_title).strip()

    if uploader_is_label and cleaned_artist and GENERIC_CHANNEL_RE.search(cleaned_artist):
        cleaned_artist = GENERIC_CHANNEL_RE.sub("", cleaned_artist).strip(" -–—")

    # Combine alt_title + extra_hints into artist/context hints for scoring
    context_hints = " ".join(x for x in (cleaned_artist, extra_hints) if x).strip()
    return cleaned_title, cleaned_artist, alt_title, is_music_video or bool(context_hints and False)


def _token_overlap(a: str, b: str) -> float:
    ta = set(a.split())
    tb = set(b.split())
    if not ta or not tb:
        return 0.0
    inter = len(ta & tb)
    return inter / max(len(ta), len(tb))


def _decrypt_saavn_urls(enc_url: str, is_320kbps: bool) -> List[str]:
    if not enc_url or _DES_CIPHER is None:
        return []
    try:
        cipher = _DES_CIPHER.new(b"38346591", _DES_CIPHER.MODE_ECB)
        raw = cipher.decrypt(base64.b64decode(enc_url.strip()))
        pad = raw[-1]
        if 1 <= pad <= 8 and raw.endswith(bytes([pad]) * pad):
            raw = raw[:-pad]
        decoded = raw.decode("utf-8", errors="ignore").strip()
        if not decoded.startswith("http"):
            return []
        decoded = re.sub(r"^https?://[^/]+/", "https://aac.saavncdn.com/", decoded)
        candidates: List[str] = []
        if is_320kbps:
            candidates.append(re.sub(r"_(96|160|320)\.mp4$", "_320.mp4", decoded))
        candidates.append(re.sub(r"_(96|160|320)\.mp4$", "_160.mp4", decoded))
        candidates.append(decoded)
        return list(dict.fromkeys(candidates))
    except Exception as exc:
        logger.warning("JioSaavn DES decrypt failed: %s", exc)
        return []


async def _fetch_oembed_meta(video_id: str) -> Tuple[str, str]:
    client = HTTP_CLIENT
    if client is None:
        return "", ""
    try:
        resp = await client.get(
            "https://www.youtube.com/oembed",
            params={"url": f"https://www.youtube.com/watch?v={video_id}", "format": "json"},
            headers={"User-Agent": YT_DESKTOP_UA},
            timeout=5.0,
        )
        if resp.status_code == 200:
            data = resp.json()
            return str(data.get("title") or ""), str(data.get("author_name") or "")
    except Exception:
        pass
    return "", ""


async def _resolve_jiosaavn(
    video_id: str,
    title: Optional[str] = None,
    artist: Optional[str] = None,
    duration: Optional[int] = None,
) -> Optional[Tuple[str, Dict[str, str], str, str]]:
    client = HTTP_CLIENT
    if client is None or _DES_CIPHER is None:
        return None

    meta = TRACK_META_CACHE.get(video_id) or {}
    raw_title = (title or meta.get("title") or "").strip()
    raw_artist = (artist or meta.get("artist") or "").strip()
    target_dur = duration if (duration is not None and duration > 0) else int(meta.get("duration") or 0)

    if not raw_title:
        oe_title, oe_artist = await _fetch_oembed_meta(video_id)
        if oe_title:
            raw_title = oe_title
            if not raw_artist:
                raw_artist = oe_artist
            TRACK_META_CACHE[video_id] = {
                "title": raw_title,
                "artist": raw_artist,
                "duration": target_dur,
            }

    if not raw_title:
        return None

    clean_title, clean_artist, alt_title, is_music_video = _clean_yt_metadata(raw_title, raw_artist)
    if not clean_title:
        return None

    raw_low = raw_title.lower()
    requested_niche = [kw for kw in NICHE_EDIT_KEYWORDS if kw in raw_low]
    norm_raw_all = _norm_text(f"{raw_title} {raw_artist}")

    queries: List[str] = []
    if clean_artist:
        queries.append(f"{clean_title} {clean_artist}")
    if alt_title and alt_title.lower() != clean_artist.lower():
        queries.append(f"{clean_title} {alt_title}")
    queries.append(clean_title)
    queries = list(dict.fromkeys(q.strip() for q in queries if q.strip()))

    norm_target_title = _norm_text(clean_title)
    norm_target_artist = _norm_text(clean_artist)

    best_score = 0.0
    best_item: Optional[Dict[str, Any]] = None

    for q_idx, query in enumerate(queries[:2]):
        try:
            resp = await client.get(
                "https://www.jiosaavn.com/api.php",
                params={
                    "__call": "search.getResults",
                    "_format": "json",
                    "_marker": "0",
                    "api_version": "4",
                    "ctx": "web6dot0",
                    "p": "1",
                    "n": "15",
                    "q": query,
                },
                headers={
                    "User-Agent": YT_DESKTOP_UA,
                    "Accept": "application/json",
                },
                timeout=6.0,
            )
            if resp.status_code != 200:
                continue
            payload = resp.json()
        except Exception as exc:
            logger.warning("JioSaavn search failed for '%s': %s", query, exc)
            continue

        results = payload.get("results") or []
        for item in results:
            if not isinstance(item, dict):
                continue
            more = item.get("more_info") or {}
            enc_url = more.get("encrypted_media_url")
            if not enc_url:
                continue

            cand_title_raw = html_lib.unescape(str(item.get("title") or ""))
            cand_title_clean = re.sub(r"\s*\(From\s+[^)]+\)", "", cand_title_raw, flags=re.IGNORECASE).strip()
            cand_title_low = cand_title_raw.lower()

            if requested_niche and not any(kw in cand_title_low for kw in requested_niche):
                continue
            if not requested_niche and any(kw in cand_title_low for kw in ("karaoke", "instrumental", "8d", "slowed", "sped up", "ringtone", "tribute", "piano version", "lullaby")):
                continue

            norm_cand_title = _norm_text(cand_title_clean)
            title_seq = SequenceMatcher(None, norm_target_title, norm_cand_title).ratio()
            title_tok = _token_overlap(norm_target_title, norm_cand_title)
            title_sim = max(title_seq, title_tok)
            if norm_target_title and norm_cand_title and (norm_target_title in norm_cand_title or norm_cand_title in norm_target_title):
                title_sim = max(title_sim, 0.88)

            if title_sim < 0.55:
                continue

            artist_parts: List[str] = []
            artist_map = more.get("artistMap") or {}
            for key in ("primary_artists", "featured_artists", "artists"):
                for a in artist_map.get(key) or []:
                    if isinstance(a, dict) and a.get("name"):
                        artist_parts.append(str(a["name"]))
            if item.get("subtitle"):
                artist_parts.append(str(item["subtitle"]))
            if more.get("music"):
                artist_parts.append(str(more["music"]))
            if more.get("album"):
                artist_parts.append(str(more["album"]))
            norm_cand_artists = _norm_text(" ".join(artist_parts))

            artist_sim = 0.0
            if norm_target_artist:
                if norm_target_artist in norm_cand_artists:
                    artist_sim = 1.0
                else:
                    target_words = [w for w in norm_target_artist.split() if len(w) > 1]
                    if target_words:
                        hits = sum(1 for w in target_words if w in norm_cand_artists)
                        artist_sim = hits / len(target_words)
            else:
                # Match candidate primary artist/album tokens against full raw YouTube title (great for Bollywood titles)
                cand_words = [w for w in norm_cand_artists.split() if len(w) > 2]
                if cand_words and any(w in norm_raw_all for w in cand_words):
                    artist_sim = 0.92
                else:
                    artist_sim = 0.6

            cand_dur = int(more.get("duration") or 0)
            dur_bonus = 0.0
            if target_dur > 0 and cand_dur > 0:
                diff = abs(target_dur - cand_dur)
                if diff <= 15:
                    dur_bonus = 0.22
                elif diff <= 30:
                    dur_bonus = 0.12
                elif is_music_video and diff <= 80:
                    dur_bonus = 0.06
                elif diff > 100:
                    continue
                else:
                    dur_bonus = -0.14

            score = (title_sim * 0.62) + (artist_sim * 0.38) + dur_bonus
            if score > best_score:
                best_score = score
                best_item = item

        # If first query already got a very strong match, skip second query
        if best_item and best_score >= 0.90:
            break

    if not best_item or best_score < 0.70:
        logger.info("JioSaavn skipped for %s ('%s' / '%s'): best_score=%.2f", video_id, clean_title, clean_artist, best_score)
        return None

    more = best_item.get("more_info") or {}
    is_320 = str(more.get("320kbps", "")).lower() == "true"
    candidates = _decrypt_saavn_urls(str(more.get("encrypted_media_url") or ""), is_320)

    for cand_url in candidates:
        try:
            probe = await client.head(cand_url, headers={"User-Agent": YT_DESKTOP_UA}, timeout=5.0)
            if probe.status_code in (200, 206):
                quality = "320kbps" if "_320.mp4" in cand_url else ("160kbps" if "_160.mp4" in cand_url else "96kbps")
                logger.info(
                    "Resolved %s via jiosaavn:%s (score=%.2f, matched='%s')",
                    video_id,
                    quality,
                    best_score,
                    html_lib.unescape(str(best_item.get("title") or "")),
                )
                return cand_url, {"User-Agent": YT_DESKTOP_UA}, "audio/mp4", f"jiosaavn:{quality}"
        except Exception:
            continue

    return None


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

    # Try cookie-free PO-token clients first so expired YT_COOKIES never stalls extraction,
    # then optionally try cookie-authenticated clients if YT_COOKIES is configured.
    strategies: List[Tuple[str, Optional[Dict[str, Any]], bool]] = list(ANON_STRATEGIES)
    if COOKIE_FILE:
        strategies.extend(COOKIE_STRATEGIES)

    for label, extractor_args, use_cookies in strategies:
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
                logger.info("Resolved %s via yt-dlp:%s (%s)", video_id, label, mime)
                return stream_url, headers, mime, f"yt-dlp:{label}"
            errors.append(f"{label}: no audio url")
        except Exception as exc:
            err_msg = str(exc).strip()
            if use_cookies and _is_auth_or_bot_error(err_msg):
                cookie_bot_failures += 1
            stderr_tail = " ; ".join(cap.messages[-2:]) if cap.messages else ""
            logger.warning("yt-dlp %s failed for %s: %s %s", label, video_id, err_msg[:220], stderr_tail[:220])
            errors.append(f"{label}: {err_msg[:180]}")

    raise RuntimeError(" | ".join(errors))


async def _do_resolve(
    video_id: str,
    title: Optional[str] = None,
    artist: Optional[str] = None,
    duration: Optional[int] = None,
) -> Tuple[str, Dict[str, str], str, str]:
    # 1. Primary: JioSaavn 320kbps M4A (zero cookies, zero bot checks, ~0.3s)
    saavn = await _resolve_jiosaavn(video_id, title=title, artist=artist, duration=duration)
    if saavn is not None:
        stream_url, headers, mime, resolver = saavn
        STREAM_CACHE[video_id] = (time.time(), stream_url, headers, mime, resolver)
        return stream_url, headers, mime, resolver

    # 2. Fallback: Cookie-free yt-dlp + bgutil Deno PO token provider (serialized)
    async with EXTRACT_SEM:
        stream_url, headers, mime, resolver = await asyncio.to_thread(_extract_audio_sync, video_id)
        STREAM_CACHE[video_id] = (time.time(), stream_url, headers, mime, resolver)
        return stream_url, headers, mime, resolver


async def resolve_audio(
    video_id: str,
    force_refresh: bool = False,
    title: Optional[str] = None,
    artist: Optional[str] = None,
    duration: Optional[int] = None,
) -> Tuple[str, Dict[str, str], str, str]:
    # Update metadata cache whenever caller provides fresh title/artist/duration
    if title or artist:
        existing = TRACK_META_CACHE.get(video_id) or {}
        TRACK_META_CACHE[video_id] = {
            "title": title or existing.get("title") or "",
            "artist": artist or existing.get("artist") or "",
            "duration": duration if (duration is not None and duration > 0) else existing.get("duration", 0),
        }

    now = time.time()
    cached = STREAM_CACHE.get(video_id)
    if cached and not force_refresh and (now - cached[0]) < STREAM_TTL:
        return cached[1], cached[2], cached[3], cached[4]

    if force_refresh:
        STREAM_CACHE.pop(video_id, None)

    task = INFLIGHT_RESOLVES.get(video_id)
    if task is None or task.done():
        task = asyncio.create_task(_do_resolve(video_id, title=title, artist=artist, duration=duration))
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

                    track = {
                        "id": vid,
                        "title": title,
                        "artist": artist,
                        "duration": duration,
                        "cover": cover,
                    }
                    results.append(track)
                    TRACK_META_CACHE[vid] = {"title": title, "artist": artist, "duration": duration}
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


async def proxy_audio(
    video_id: str,
    request: Request,
    title: Optional[str] = None,
    artist: Optional[str] = None,
    duration: Optional[int] = None,
) -> StreamingResponse:
    last_err = "unknown error"
    client = HTTP_CLIENT
    if client is None:
        raise HTTPException(status_code=503, detail="HTTP client not initialized")

    method = "HEAD" if request.method.upper() == "HEAD" else "GET"

    for attempt in range(2):
        try:
            stream_url, ydl_headers, default_mime, resolver = await resolve_audio(
                video_id,
                force_refresh=(attempt == 1),
                title=title,
                artist=artist,
                duration=duration,
            )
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
            "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length, Content-Type, X-Sonix-Resolver",
            "X-Sonix-Resolver": resolver,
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
        for t in cached[1]:
            if t.get("id"):
                TRACK_META_CACHE[t["id"]] = {
                    "title": t.get("title") or "",
                    "artist": t.get("artist") or "",
                    "duration": t.get("duration") or 0,
                }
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
                t = {
                    "id": item.get("id"),
                    "title": item.get("title") or "Untitled",
                    "artist": item.get("uploader") or item.get("channel") or "Unknown",
                    "duration": item.get("duration") or 0,
                    "cover": cover,
                }
                result.append(t)
                TRACK_META_CACHE[t["id"]] = {
                    "title": t["title"],
                    "artist": t["artist"],
                    "duration": t["duration"],
                }
            return result

        tracks = await asyncio.to_thread(_do_search_fallback)

    if tracks:
        SEARCH_CACHE[key] = (now, tracks)

    return {"tracks": tracks, "cached": False}


@app.get("/api/debug/{video_id}")
async def debug_stream(
    video_id: str,
    title: Optional[str] = Query(None),
    artist: Optional[str] = Query(None),
    duration: Optional[int] = Query(None),
):
    try:
        deno_ver = subprocess.check_output(["deno", "--version"], text=True, timeout=5).splitlines()[0]
    except Exception as exc:
        deno_ver = f"missing ({exc})"

    bgutil_status: Any = "unreachable"
    if HTTP_CLIENT is not None:
        try:
            ping = await HTTP_CLIENT.get("http://127.0.0.1:4416/ping", timeout=2.0)
            if ping.status_code == 200:
                bgutil_status = ping.json()
            else:
                bgutil_status = f"HTTP {ping.status_code}"
        except Exception as exc:
            bgutil_status = f"down ({str(exc)[:80]})"

    t0 = time.perf_counter()
    try:
        stream_url, _, mime, resolver = await resolve_audio(
            video_id,
            title=title,
            artist=artist,
            duration=duration,
        )
        return {
            "ok": True,
            "ms": int((time.perf_counter() - t0) * 1000),
            "resolver": resolver,
            "cached": video_id in STREAM_CACHE,
            "deno": deno_ver,
            "bgutil_pot": bgutil_status,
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
            "bgutil_pot": bgutil_status,
            "yt_dlp": yt_dlp.version.__version__,
            "cookies": bool(COOKIE_FILE),
            "error": err_str,
        }


@app.api_route("/audio/{video_id}", methods=["GET", "HEAD"])
async def audio_endpoint(
    video_id: str,
    request: Request,
    title: Optional[str] = Query(None),
    artist: Optional[str] = Query(None),
    duration: Optional[int] = Query(None),
):
    return await proxy_audio(video_id, request, title=title, artist=artist, duration=duration)


@app.api_route("/stream/{video_id}", methods=["GET", "HEAD"])
@app.api_route("/api/stream/{video_id}", methods=["GET", "HEAD"])
async def stream_endpoint(
    video_id: str,
    request: Request,
    title: Optional[str] = Query(None),
    artist: Optional[str] = Query(None),
    duration: Optional[int] = Query(None),
):
    accept = request.headers.get("accept", "")
    if request.method == "GET" and "application/json" in accept and "range" not in request.headers:
        proto = request.headers.get("x-forwarded-proto") or request.url.scheme
        host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
        base = f"{proto}://{host}".rstrip("/")
        qs = request.url.query
        audio_url = f"{base}/audio/{video_id}{f'?{qs}' if qs else ''}"
        return {"url": audio_url, "streamUrl": audio_url, "audioUrl": audio_url}
    return await proxy_audio(video_id, request, title=title, artist=artist, duration=duration)
