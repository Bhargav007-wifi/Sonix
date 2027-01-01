import asyncio
import base64
from contextlib import asynccontextmanager
from difflib import SequenceMatcher
import hashlib
import html as html_lib
import ipaddress
import json
import logging
import os
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import time
from typing import Any, Dict, List, Optional, Tuple
import unicodedata
from urllib.parse import parse_qs, quote, urlparse

import httpx
import yt_dlp
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from starlette.background import BackgroundTask

from discord_rpc import DISCORD_RPC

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

SC_CACHE_DIR = Path("/tmp/sonix-sc-cache")
SC_CACHE_MAX_BYTES = 60 * 1024 * 1024  # 60 MB bounded cache for assembled SoundCloud fMP4/MP3 tracks


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global HTTP_CLIENT
    SC_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    HTTP_CLIENT = httpx.AsyncClient(
        follow_redirects=True,
        timeout=httpx.Timeout(20.0, read=60.0),
        limits=httpx.Limits(max_connections=40, max_keepalive_connections=20),
    )
    try:
        yield
    finally:
        DISCORD_RPC.close()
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
# Direct SoundCloud URL map for /api/resolve-url tracks (track_id -> soundcloud_url)
DIRECT_SC_URL_MAP: Dict[str, str] = {}
# video_id -> (ts, stream_target, headers, mime, resolver)
# stream_target is either an https:// URL or "file:///tmp/sonix-sc-cache/..."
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
]

COOKIE_STRATEGIES: List[Tuple[str, Optional[Dict[str, Any]], bool]] = [
    ("default_cookies", None, True),
    ("tv_cookies", {"youtube": {"player_client": ["tv"]}}, True),
]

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

NICHE_MODIFIERS: List[Tuple[str, re.Pattern]] = [
    ("slowed", re.compile(r"\bslow(?:ed)?\b", re.IGNORECASE)),
    ("reverb", re.compile(r"\breverb(?:ed)?\b", re.IGNORECASE)),
    ("sped_up", re.compile(r"\bsped\s*up\b|\bspeed\s*up\b", re.IGNORECASE)),
    ("nightcore", re.compile(r"\bnightcore\b", re.IGNORECASE)),
    ("remix", re.compile(r"\bremix\b|\bflip\b|\bedit\b", re.IGNORECASE)),
    ("instrumental", re.compile(r"\binstrumental\b|\bkaraoke\b", re.IGNORECASE)),
    ("acoustic", re.compile(r"\bacoustic\b", re.IGNORECASE)),
    ("8d", re.compile(r"\b8d\b|\bbass\s*boost(?:ed)?\b", re.IGNORECASE)),
    ("mashup", re.compile(r"\bmashup\b", re.IGNORECASE)),
    ("cover", re.compile(r"\bcover\b|\bpiano\s*version\b|\bguitar\s*version\b", re.IGNORECASE)),
]

NOISE_BRACKET_RE = re.compile(
    r"[\(\[\{][^)\]\}]*(?:official|video|audio|lyric|lyrics|visualizer|hd|4k|uhd|mv|m/v|explicit|clean|hq|full song|music video|prod\.?|directed|color coded|sub espanol|traducao|tiktok|tik tok)[^)\]\}]*[\)\]\}]",
    re.IGNORECASE,
)
PIPE_NOISE_RE = re.compile(
    r"^(?:official\s+)?(?:music\s+)?(?:video|audio|lyrics?|lyric\s+video|hd|4k|full\s+song|visualizer)$",
    re.IGNORECASE,
)
FEAT_RE = re.compile(r"[\(\[]?\b(?:feat\.?|ft\.?|featuring)\b[^)\]]*[\)\]]?", re.IGNORECASE)
APOSTROPHE_RE = re.compile(r"['’‘`´]")
NON_ALNUM_RE = re.compile(r"[^a-z0-9\s]+")
CHANNEL_NOISE_SUFFIX_RE = re.compile(
    r"\s*(?:-\s*topic|\barchive\b|\bofficial\b|\bvevo\b|\bmusic\b|\brecords\b|\brecordings\b)\s*",
    re.IGNORECASE,
)
INDIAN_LABEL_RE = re.compile(
    r"\b(?:sony\s*music\s*india|t[\s-]?series|zee\s*music|tips\s*official|yrf|saregama|dharma|eros\s*now|speed\s*records|desi\s*music\s*factory)\b",
    re.IGNORECASE,
)
GENERIC_CHANNEL_RE = re.compile(
    r"\b(?:lyrics?|7clouds|syrebralvibes|trap nation|chill nation|proximity|vevo|topic|official|music|records|entertainment|audio|vibes|tv|sounds|eclairs|bagonly)\b",
    re.IGNORECASE,
)

YOUTUBE_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"}
SOUNDCLOUD_HOSTS = {"soundcloud.com", "www.soundcloud.com", "m.soundcloud.com", "on.soundcloud.com"}
DIRECT_AUDIO_EXTS = (".mp3", ".m4a", ".wav", ".ogg", ".flac", ".aac", ".opus", ".mp4", ".webm")


class ResolveUrlRequest(BaseModel):
    url: str
    title: Optional[str] = None
    artist: Optional[str] = None


class DiscordRpcRequest(BaseModel):
    title: str = ""
    artist: str = ""
    album: str = ""
    thumbnail: str = ""
    duration: float = 0.0
    position: float = 0.0
    is_playing: bool = False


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
    """Unescape HTML entities (e.g. &#039;), fold Unicode diacritics, strip apostrophes
    without adding spaces ('don't' -> 'dont'), and normalize remaining punctuation."""
    clean = html_lib.unescape(text or "")
    clean = unicodedata.normalize("NFKD", clean).encode("ascii", "ignore").decode("ascii").lower()
    clean = APOSTROPHE_RE.sub("", clean)
    clean = re.sub(r"\breverbed\b", "reverb", clean)
    clean = NON_ALNUM_RE.sub(" ", clean)
    return " ".join(clean.split())


def _clean_artist_name(artist: str) -> str:
    """Strip YouTube channel noise like '- Topic', 'archive', 'official', 'VEVO', 'music', 'records'."""
    raw = html_lib.unescape(artist or "").strip()
    if not raw:
        return ""
    stripped = re.sub(r"\s*-\s*Topic$", "", raw, flags=re.IGNORECASE).strip()
    stripped = re.sub(r"VEVO$", "", stripped, flags=re.IGNORECASE).strip()
    cleaned = CHANNEL_NOISE_SUFFIX_RE.sub(" ", stripped)
    cleaned = " ".join(cleaned.split()).strip(" -–—")
    return cleaned or stripped


def _extract_niche_tags(text: str) -> set:
    norm = html_lib.unescape(text or "")
    return {tag for tag, pat in NICHE_MODIFIERS if pat.search(norm)}


def _strip_modifier_words(text: str) -> str:
    out = html_lib.unescape(text or "")
    out = re.sub(
        r"[\(\[\{][^)\]\}]*(?:slow(?:ed)?|reverb(?:ed)?|sped\s*up|speed\s*up|nightcore|remix|instrumental|karaoke|acoustic|8d|bass\s*boost(?:ed)?|cover|from\s+[^)\]\}]*)[^)\]\}]*[\)\]\}]",
        " ",
        out,
        flags=re.IGNORECASE,
    )
    out = re.sub(r"\b(?:slowed|reverb|reverbed|sped\s*up|speed\s*up|nightcore|remix|instrumental|karaoke|acoustic)\b", " ", out, flags=re.IGNORECASE)
    return " ".join(out.split()).strip(" -–—+|")


def _parse_track_metadata(raw_title: str, raw_artist: str) -> Dict[str, Any]:
    title = html_lib.unescape(raw_title or "").strip()
    uploader = html_lib.unescape(raw_artist or "").strip()
    is_music_video = bool(re.search(r"\b(?:official\s+)?(?:music\s+)?video\b|\bmv\b|\bm/v\b", title, re.IGNORECASE))
    niche_tags = _extract_niche_tags(title)

    pipe_segments: List[str] = []
    if "|" in title:
        raw_parts = [p.strip() for p in title.split("|") if p.strip()]
        title = raw_parts[0]
        pipe_segments = [p for p in raw_parts[1:] if not PIPE_NOISE_RE.match(p)]

    cleaned_title = NOISE_BRACKET_RE.sub(" ", title)
    cleaned_title = re.sub(r"\s+", " ", cleaned_title).strip(" -–—")

    cleaned_uploader = _clean_artist_name(uploader)
    is_indian_label = bool(INDIAN_LABEL_RE.search(uploader))

    parsed_artist = ""
    song_title = cleaned_title
    artist_from_title = False
    is_bollywood_format = False

    for sep in (" - ", " – ", " — "):
        if sep in cleaned_title:
            left, right = cleaned_title.split(sep, 1)
            left, right = left.strip(), right.strip()
            if left and right:
                norm_left = _norm_text(left)
                norm_right = _norm_text(right)
                norm_up = _norm_text(cleaned_uploader)
                if is_indian_label or len(pipe_segments) >= 2:
                    song_title = left
                    parsed_artist = ""
                    is_bollywood_format = True
                elif norm_up and not GENERIC_CHANNEL_RE.search(uploader) and (norm_right == norm_up or norm_up in norm_right) and norm_left != norm_up:
                    song_title = left
                    parsed_artist = _clean_artist_name(right)
                    artist_from_title = True
                else:
                    parsed_artist = _clean_artist_name(left)
                    song_title = right
                    artist_from_title = True
                break

    if not parsed_artist and not is_bollywood_format:
        parsed_artist = cleaned_uploader

    feat_match = FEAT_RE.search(song_title)
    feat_artists = feat_match.group(0) if feat_match else ""
    song_title = FEAT_RE.sub(" ", song_title).strip(" -–—()[]")
    song_title = re.sub(r"\s+", " ", song_title).strip()

    base_title = _strip_modifier_words(song_title) or song_title
    raw_context = " ".join(x for x in (raw_title, raw_artist, " ".join(pipe_segments), feat_artists) if x)
    first_artist_word = parsed_artist.split()[0] if parsed_artist else ""

    return {
        "song_title": song_title,
        "base_title": base_title,
        "artist": parsed_artist,
        "first_artist_word": first_artist_word,
        "uploader": cleaned_uploader,
        "raw_uploader": uploader,
        "artist_from_title": artist_from_title,
        "is_bollywood": is_bollywood_format,
        "pipe_hints": " ".join(pipe_segments),
        "raw_context": raw_context,
        "is_music_video": is_music_video,
        "niche_tags": niche_tags,
    }


def _string_similarity(a: str, b: str) -> float:
    na, nb = _norm_text(a), _norm_text(b)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    seq = SequenceMatcher(None, na, nb).ratio()
    ta, tb = set(na.split()), set(nb.split())
    tok = len(ta & tb) / max(len(ta), len(tb))
    return max(seq, tok)


def _artist_match_score(target_artist: str, cand_artist_names: List[str], cand_all_artists_str: str) -> float:
    nt = _norm_text(target_artist)
    if not nt:
        return 0.0
    best = 0.0
    for name in cand_artist_names:
        nn = _norm_text(_clean_artist_name(name))
        nn_raw = _norm_text(name)
        for cand_n in (nn, nn_raw):
            if not cand_n:
                continue
            if nt == cand_n:
                return 1.0
            if nt.replace(" ", "") == cand_n.replace(" ", ""):
                return 0.98
            if len(nt) >= 4 and (f" {nt} " in f" {cand_n} " or f" {cand_n} " in f" {nt} "):
                best = max(best, 0.92)
            seq = SequenceMatcher(None, nt, cand_n).ratio()
            if seq > best:
                best = seq
    na = _norm_text(cand_all_artists_str)
    if nt in na.split() or (len(nt) >= 4 and f" {nt} " in f" {na} "):
        best = max(best, 0.95)
    elif len(nt.replace(" ", "")) >= 5 and nt.replace(" ", "") in na.replace(" ", ""):
        best = max(best, 0.92)
    return best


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
            return html_lib.unescape(str(data.get("title") or "")), html_lib.unescape(str(data.get("author_name") or ""))
    except Exception:
        pass
    return "", ""


async def _get_track_meta(
    video_id: str,
    title: Optional[str],
    artist: Optional[str],
    duration: Optional[int],
) -> Tuple[str, str, int]:
    meta = TRACK_META_CACHE.get(video_id) or {}
    raw_title = html_lib.unescape((title or meta.get("title") or "").strip())
    raw_artist = html_lib.unescape((artist or meta.get("artist") or "").strip())
    target_dur = duration if (duration is not None and duration > 0) else int(meta.get("duration") or 0)

    if not raw_title and not video_id.startswith("sc_"):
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
    return raw_title, raw_artist, target_dur


async def _fetch_saavn_candidates(client: httpx.AsyncClient, query: str) -> List[Dict[str, Any]]:
    normalized: List[Dict[str, Any]] = []

    try:
        resp = await client.get(
            "https://jiosavan-api-with-playlist.vercel.app/api/search/songs",
            params={"query": query, "limit": "12"},
            headers={"User-Agent": YT_DESKTOP_UA, "Accept": "application/json"},
            timeout=6.0,
        )
        if resp.status_code == 200:
            data = resp.json()
            for item in (data.get("data") or {}).get("results") or []:
                if not isinstance(item, dict):
                    continue
                dl_list = item.get("downloadUrl") or []
                urls: List[str] = []
                for dl in reversed(dl_list):
                    if isinstance(dl, dict) and dl.get("url"):
                        u = str(dl["url"])
                        if u.startswith("http"):
                            urls.append(u)
                if not urls:
                    continue
                artists_obj = item.get("artists") or {}
                artist_names: List[str] = []
                for key in ("primary", "featured", "all"):
                    for a in artists_obj.get(key) or []:
                        if isinstance(a, dict) and a.get("name"):
                            artist_names.append(html_lib.unescape(str(a["name"])))
                normalized.append({
                    "title": html_lib.unescape(str(item.get("name") or "")),
                    "artist_names": list(dict.fromkeys(artist_names)),
                    "all_artist_str": " ".join(artist_names),
                    "duration": int(item.get("duration") or 0),
                    "urls": list(dict.fromkeys(urls)),
                })
    except Exception as exc:
        logger.warning("JioSaavn mirror search failed for '%s': %s", query, exc)

    if normalized:
        return normalized

    if _DES_CIPHER is None:
        return []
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
                "n": "12",
                "q": query,
            },
            headers={"User-Agent": YT_DESKTOP_UA, "Accept": "application/json"},
            timeout=6.0,
        )
        if resp.status_code != 200:
            return []
        payload = resp.json()
    except Exception as exc:
        logger.warning("Direct JioSaavn search failed for '%s': %s", query, exc)
        return []

    for item in payload.get("results") or []:
        if not isinstance(item, dict):
            continue
        more = item.get("more_info") or {}
        enc_url = str(more.get("encrypted_media_url") or "")
        if not enc_url:
            continue
        is_320 = str(more.get("320kbps", "")).lower() == "true"
        urls = _decrypt_saavn_urls(enc_url, is_320)
        if not urls:
            continue
        artist_names = []
        artist_map = more.get("artistMap") or {}
        for key in ("primary_artists", "featured_artists", "artists"):
            for a in artist_map.get(key) or []:
                if isinstance(a, dict) and a.get("name"):
                    artist_names.append(html_lib.unescape(str(a["name"])))
        all_artist_str = html_lib.unescape(
            " ".join(artist_names + [str(item.get("subtitle") or ""), str(more.get("music") or "")])
        )
        normalized.append({
            "title": html_lib.unescape(str(item.get("title") or "")),
            "artist_names": list(dict.fromkeys(artist_names)),
            "all_artist_str": all_artist_str,
            "duration": int(more.get("duration") or 0),
            "urls": urls,
        })

    return normalized


async def _resolve_jiosaavn(
    video_id: str,
    raw_title: str,
    raw_artist: str,
    target_dur: int,
) -> Optional[Tuple[str, Dict[str, str], str, str]]:
    """STRICT 3-gate JioSaavn resolver:
    1. Title similarity >= 0.85 (apostrophes & HTML entities normalized)
    2. Artist match >= 0.75 (never match on title alone!)
    3. Duration within +-12s (or +-75s only for explicit Official Music Videos with >=0.92 title & >=0.90 artist)
    """
    client = HTTP_CLIENT
    if client is None or not raw_title:
        return None

    parsed = _parse_track_metadata(raw_title, raw_artist)
    song_title = parsed["song_title"]
    base_title = parsed["base_title"]
    target_artist = parsed["artist"]
    first_artist_word = parsed["first_artist_word"]
    is_music_video = parsed["is_music_video"]
    is_bollywood = parsed["is_bollywood"]
    req_niche: set = parsed["niche_tags"]
    norm_raw_context = _norm_text(parsed["raw_context"])

    if not song_title:
        return None

    norm_song_q = _norm_text(song_title)
    queries: List[str] = []
    if target_artist:
        queries.append(f"{song_title} {target_artist}")
        if first_artist_word and first_artist_word.lower() != target_artist.lower():
            queries.append(f"{norm_song_q} {first_artist_word}")
        elif base_title.lower() != song_title.lower():
            queries.append(f"{base_title} {target_artist}")
    elif is_bollywood and parsed["pipe_hints"]:
        hint_words = " ".join(parsed["pipe_hints"].split()[:5])
        queries.append(f"{song_title} {hint_words}")
        queries.append(song_title)
    else:
        queries.append(song_title)
    queries = list(dict.fromkeys(q.strip() for q in queries if q.strip()))

    best_score = 0.0
    best_cand: Optional[Dict[str, Any]] = None

    for query in queries[:2]:
        candidates_list = await _fetch_saavn_candidates(client, query)
        for cand in candidates_list:
            cand_title_raw = html_lib.unescape(cand["title"])
            cand_title_no_from = re.sub(r"\s*\(From\s+[^)]+\)", "", cand_title_raw, flags=re.IGNORECASE).strip()
            cand_niche = _extract_niche_tags(cand_title_no_from)

            if req_niche:
                if not (req_niche & cand_niche):
                    continue
                if "slowed" in req_niche and "slowed" not in cand_niche:
                    continue
                if "sped_up" in req_niche and "sped_up" not in cand_niche:
                    continue
                if "remix" in req_niche and "remix" not in cand_niche:
                    continue
                if "instrumental" in req_niche and "instrumental" not in cand_niche:
                    continue
            else:
                if cand_niche & {"slowed", "reverb", "sped_up", "nightcore", "remix", "instrumental", "8d", "mashup", "cover"}:
                    continue
                if re.search(r"\b(?:tribute|lullaby|ringtone|piano|guitar|lo-?fi|karaoke|ambient)\b", cand_title_raw, re.IGNORECASE):
                    continue

            cand_base_title = _strip_modifier_words(cand_title_no_from) or cand_title_no_from
            title_sim = max(
                _string_similarity(song_title, cand_title_no_from),
                _string_similarity(base_title, cand_base_title),
            )
            if title_sim < 0.85:
                continue

            artist_names: List[str] = cand["artist_names"]
            all_artist_str: str = cand["all_artist_str"]

            artist_sim = 0.0
            if is_bollywood and not target_artist:
                for aname in artist_names:
                    na = _norm_text(aname)
                    if len(na) >= 4 and na in norm_raw_context:
                        artist_sim = 1.0
                        break
            elif target_artist:
                artist_sim = _artist_match_score(target_artist, artist_names, all_artist_str)

            if artist_sim < 0.75:
                continue

            cand_dur = int(cand["duration"] or 0)
            dur_diff = abs(target_dur - cand_dur) if (target_dur > 0 and cand_dur > 0) else 0
            if target_dur > 0 and cand_dur > 0:
                if dur_diff <= 12:
                    pass
                elif is_music_video and dur_diff <= 75 and title_sim >= 0.92 and artist_sim >= 0.90:
                    pass
                else:
                    continue

            score = (title_sim * 0.55) + (artist_sim * 0.45) - (min(dur_diff, 30) * 0.002)
            if score > best_score:
                best_score = score
                best_cand = cand

        if best_cand and best_score >= 0.92:
            break

    if not best_cand:
        logger.info("JioSaavn strict reject for %s (title='%s', artist='%s', dur=%ds)", video_id, song_title, target_artist, target_dur)
        return None

    for cand_url in best_cand["urls"]:
        try:
            probe = await client.head(cand_url, headers={"User-Agent": YT_DESKTOP_UA}, timeout=5.0)
            if probe.status_code in (200, 206):
                quality = "320kbps" if "_320.mp4" in cand_url else ("160kbps" if "_160.mp4" in cand_url else "96kbps")
                logger.info(
                    "Resolved %s via jiosaavn:%s (score=%.2f, matched='%s', dur=%ss)",
                    video_id,
                    quality,
                    best_score,
                    best_cand["title"],
                    best_cand["duration"],
                )
                return cand_url, {"User-Agent": YT_DESKTOP_UA}, "audio/mp4", f"jiosaavn:{quality}"
        except Exception:
            continue

    return None


def _prune_sc_cache() -> None:
    try:
        files = sorted(SC_CACHE_DIR.glob("*"), key=lambda p: p.stat().st_mtime)
        total = sum(p.stat().st_size for p in files if p.is_file())
        while total > SC_CACHE_MAX_BYTES and files:
            oldest = files.pop(0)
            if oldest.is_file():
                total -= oldest.stat().st_size
                oldest.unlink(missing_ok=True)
    except Exception:
        pass


async def _assemble_hls_to_file(video_id: str, m3u8_url: str, headers: Dict[str, str], ext: str) -> Optional[Tuple[Path, str]]:
    client = HTTP_CLIENT
    if client is None:
        return None
    try:
        resp = await client.get(m3u8_url, headers=headers, timeout=10.0)
        if resp.status_code != 200 or "#EXTM3U" not in resp.text:
            return None

        init_url: Optional[str] = None
        seg_urls: List[str] = []
        for line in resp.text.splitlines():
            s = line.strip()
            if not s:
                continue
            if s.startswith("#EXT-X-MAP:"):
                m = re.search(r'URI="([^"]+)"', s)
                if m:
                    init_url = m.group(1)
            elif not s.startswith("#"):
                seg_urls.append(s)

        if not seg_urls or len(seg_urls) > 120:
            return None

        all_urls = ([init_url] if init_url else []) + seg_urls
        sem = asyncio.Semaphore(8)

        async def _fetch_part(u: str) -> bytes:
            async with sem:
                r = await client.get(u, headers=headers, timeout=15.0)
                if r.status_code != 200:
                    raise RuntimeError(f"HLS segment HTTP {r.status_code}")
                return r.content

        parts = await asyncio.gather(*(_fetch_part(u) for u in all_urls))
        SC_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        out_ext = "m4a" if (init_url or ext in ("m4a", "mp4", "aac")) else "mp3"
        mime = "audio/mp4" if out_ext == "m4a" else "audio/mpeg"
        out_path = SC_CACHE_DIR / f"{re.sub(r'[^A-Za-z0-9_-]', '_', video_id)}.{out_ext}"
        tmp_path = out_path.with_suffix(f".{out_ext}.tmp")
        with open(tmp_path, "wb") as fp:
            for chunk in parts:
                fp.write(chunk)
        tmp_path.replace(out_path)
        _prune_sc_cache()
        return out_path, mime
    except Exception as exc:
        logger.warning("SoundCloud HLS assembly failed for %s: %s", video_id, exc)
        return None


def _extract_sc_url_formats_sync(sc_url: str, allow_preview: bool = False) -> Optional[Tuple[str, Dict[str, str], str, bool, bool]]:
    """Extract best format from a specific SoundCloud track URL.
    Returns (url, headers, ext, is_hls, is_preview)."""
    full_opts: Dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "check_formats": False,
        "socket_timeout": 15,
        "cachedir": "/tmp/yt-dlp-cache",
    }
    try:
        with yt_dlp.YoutubeDL(full_opts) as ydl:
            full = ydl.extract_info(sc_url, download=False)
        if not full:
            return None
        all_fmts = [f for f in (full.get("formats") or []) if f.get("url")]
        non_preview = [f for f in all_fmts if "preview" not in (f.get("format_id") or "").lower()]

        for pool, is_prev in ((non_preview, False), (all_fmts if allow_preview else [], True)):
            if not pool:
                continue
            prog = [
                f for f in pool
                if (f.get("protocol") or "").lower().startswith("http")
                and "m3u8" not in (f.get("protocol") or "").lower()
                and (f.get("ext") or "").lower() in ("mp3", "m4a", "mp4")
            ]
            if prog:
                prog.sort(key=lambda f: ((f.get("ext") in ("m4a", "mp4")), f.get("abr") or 0), reverse=True)
                best = prog[0]
                ext = (best.get("ext") or "mp3").lower()
                headers = dict(best.get("http_headers") or full.get("http_headers") or {})
                return best["url"], headers, ext, False, is_prev

            hls = [
                f for f in pool
                if "m3u8" in (f.get("protocol") or "").lower()
                and (f.get("ext") or "").lower() in ("m4a", "mp4", "mp3", "aac")
            ]
            if hls:
                hls.sort(key=lambda f: ((f.get("ext") in ("m4a", "mp4")), f.get("abr") or 0), reverse=True)
                best = hls[0]
                ext = (best.get("ext") or "m4a").lower()
                headers = dict(best.get("http_headers") or full.get("http_headers") or {})
                return best["url"], headers, ext, True, is_prev
    except Exception as exc:
        logger.warning("SoundCloud direct extract failed for %s: %s", sc_url, exc)
    return None


def _sc_search_and_pick_sync(
    raw_title: str,
    raw_artist: str,
    target_dur: int,
    allow_exact_preview: bool = False,
) -> Optional[Tuple[str, Dict[str, str], str, bool, bool]]:
    """Search SoundCloud via scsearch8 with dual queries ('{title} {artist}' and '{title}')
    so full-length fan/underground uploads are found even when official Go+ uploads are 30s previews."""
    parsed = _parse_track_metadata(raw_title, raw_artist)
    song_title = parsed["song_title"]
    base_title = parsed["base_title"]
    target_artist = parsed["artist"]
    first_artist_word = parsed["first_artist_word"]
    req_niche: set = parsed["niche_tags"]

    if not song_title:
        return None

    mod_words = " ".join(
        w for tag, w in (
            ("slowed", "slowed"),
            ("reverb", "reverb"),
            ("sped_up", "sped up"),
            ("nightcore", "nightcore"),
            ("remix", "remix"),
            ("instrumental", "instrumental"),
            ("acoustic", "acoustic"),
        )
        if tag in req_niche
    )

    norm_base = _norm_text(base_title)
    sc_queries: List[str] = []
    if target_artist and not GENERIC_CHANNEL_RE.search(parsed["raw_uploader"] or target_artist):
        sc_queries.append(f"{norm_base} {first_artist_word or target_artist} {mod_words}".strip())
    elif target_artist:
        sc_queries.append(f"{norm_base} {target_artist} {mod_words}".strip())
    sc_queries.append(f"{norm_base} {mod_words}".strip())
    sc_queries = list(dict.fromkeys(q for q in sc_queries if q))

    flat_opts: Dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "extract_flat": True,
        "skip_download": True,
        "socket_timeout": 12,
        "cachedir": "/tmp/yt-dlp-cache",
    }

    norm_artist = _norm_text(target_artist) if target_artist else ""
    full_scored: List[Tuple[float, Dict[str, Any]]] = []
    preview_scored: List[Tuple[float, Dict[str, Any]]] = []
    seen_urls = set()

    for sc_query in sc_queries[:2]:
        try:
            with yt_dlp.YoutubeDL(flat_opts) as ydl:
                info = ydl.extract_info(f"scsearch8:{sc_query}", download=False)
            entries = (info or {}).get("entries") or []
        except Exception as exc:
            logger.warning("SoundCloud scsearch failed for '%s': %s", sc_query, exc)
            continue

        for entry in entries:
            if not isinstance(entry, dict) or not entry.get("url") or entry["url"] in seen_urls:
                continue
            seen_urls.add(entry["url"])
            etitle = html_lib.unescape(str(entry.get("title") or ""))
            euploader = html_lib.unescape(str(entry.get("uploader") or ""))
            edur = float(entry.get("duration") or 0)
            eniche = _extract_niche_tags(etitle)
            combined_norm = _norm_text(f"{etitle} {euploader}")

            if req_niche:
                if "slowed" in req_niche and "slowed" not in eniche:
                    continue
                if "sped_up" in req_niche and "sped_up" not in eniche:
                    continue
                if "nightcore" in req_niche and "nightcore" not in eniche:
                    continue
                if "instrumental" in req_niche and "instrumental" not in eniche:
                    continue
                if "remix" in req_niche and "remix" not in eniche:
                    continue
                if "remix" not in req_niche and "remix" in eniche:
                    continue
            else:
                if eniche & {"slowed", "reverb", "sped_up", "nightcore", "remix", "instrumental", "cover", "8d", "mashup"}:
                    continue

            sc_clean_title = _strip_modifier_words(etitle)
            sc_clean_no_artist = (
                re.sub(re.escape(target_artist), " ", sc_clean_title, flags=re.IGNORECASE).strip(" -–—|")
                if target_artist
                else sc_clean_title
            )
            title_sim = max(
                _string_similarity(base_title, sc_clean_title),
                _string_similarity(base_title, sc_clean_no_artist),
                _string_similarity(song_title, etitle),
            )
            bt_words = [w for w in _norm_text(base_title).split() if len(w) > 1]
            et_words = _norm_text(etitle).split()
            if bt_words and all(w in et_words for w in bt_words):
                title_sim = max(title_sim, 0.88)

            if title_sim < 0.78:
                continue

            artist_sim = 0.75
            if norm_artist:
                artist_sim = _artist_match_score(target_artist, [euploader, etitle], combined_norm)
                if artist_sim < 0.72 and norm_artist.replace(" ", "") not in combined_norm.replace(" ", ""):
                    continue
                artist_sim = max(artist_sim, 0.90)

            is_preview_len = edur > 0 and edur <= 35.0 and (target_dur == 0 or target_dur >= 55)
            if is_preview_len:
                if title_sim >= 0.90 and artist_sim >= 0.85:
                    preview_scored.append((title_sim * 0.55 + artist_sim * 0.45, entry))
                continue

            dur_bonus = 0.0
            if target_dur > 0 and edur > 0:
                diff = abs(target_dur - edur)
                max_diff = 45 if req_niche else 25
                if diff > max_diff:
                    continue
                dur_bonus = 0.15 if diff <= 12 else 0.05

            niche_bonus = 0.10 if (req_niche and req_niche.issubset(eniche)) else 0.0
            score = (title_sim * 0.55) + (artist_sim * 0.35) + dur_bonus + niche_bonus
            full_scored.append((score, entry))

        # Stop after first query if we already found a high-confidence full-length SoundCloud match
        if full_scored and max(s for s, _ in full_scored) >= 0.92:
            break

    full_scored.sort(key=lambda x: x[0], reverse=True)
    for score, entry in full_scored[:3]:
        picked = _extract_sc_url_formats_sync(entry["url"], allow_preview=False)
        if picked:
            logger.info("SoundCloud full match: '%s' (score=%.2f)", entry.get("title"), score)
            return picked

    if allow_exact_preview and preview_scored:
        preview_scored.sort(key=lambda x: x[0], reverse=True)
        for score, entry in preview_scored[:2]:
            picked = _extract_sc_url_formats_sync(entry["url"], allow_preview=True)
            if picked:
                logger.info("SoundCloud exact preview fallback: '%s' (score=%.2f)", entry.get("title"), score)
                return picked

    return None


async def _resolve_soundcloud(
    video_id: str,
    raw_title: str,
    raw_artist: str,
    target_dur: int,
    allow_exact_preview: bool = False,
) -> Optional[Tuple[str, Dict[str, str], str, str]]:
    # Direct SoundCloud track added via POST /api/resolve-url
    direct_sc = DIRECT_SC_URL_MAP.get(video_id)
    if direct_sc:
        picked = await asyncio.to_thread(_extract_sc_url_formats_sync, direct_sc, True)
    else:
        if not raw_title:
            return None
        picked = await asyncio.to_thread(_sc_search_and_pick_sync, raw_title, raw_artist, target_dur, allow_exact_preview)

    if not picked:
        return None
    url, headers, ext, is_hls, is_preview = picked
    tag = "preview" if is_preview else ("hls" if is_hls else "progressive")
    if not is_hls:
        mime = "audio/mp4" if ext in ("m4a", "mp4") else "audio/mpeg"
        return url, headers, mime, f"soundcloud:{tag}-{ext}"

    assembled = await _assemble_hls_to_file(video_id, url, headers, ext)
    if not assembled:
        return None
    out_path, mime = assembled
    return f"file://{out_path}", {}, mime, f"soundcloud:{tag}-{out_path.suffix.lstrip('.')}"


async def _resolve_audius(
    video_id: str,
    raw_title: str,
    raw_artist: str,
    target_dur: int,
) -> Optional[Tuple[str, Dict[str, str], str, str]]:
    """Cookie-free Audius fallback for underground/electronic/TikTok tracks (strict title+artist+duration)."""
    client = HTTP_CLIENT
    if client is None or not raw_title:
        return None

    parsed = _parse_track_metadata(raw_title, raw_artist)
    song_title = parsed["song_title"]
    base_title = parsed["base_title"]
    target_artist = parsed["artist"]
    req_niche: set = parsed["niche_tags"]

    if not song_title or not target_artist:
        return None

    query = f"{_norm_text(song_title)} {parsed['first_artist_word'] or target_artist}".strip()
    try:
        resp = await client.get(
            "https://discoveryprovider.audius.co/v1/tracks/search",
            params={"query": query, "app_name": "sonix"},
            headers={"User-Agent": YT_DESKTOP_UA, "Accept": "application/json"},
            timeout=6.0,
        )
        if resp.status_code != 200:
            return None
        items = resp.json().get("data") or []
    except Exception as exc:
        logger.warning("Audius search failed for '%s': %s", query, exc)
        return None

    best_score = 0.0
    best_id: Optional[str] = None
    best_title = ""

    for item in items[:10]:
        if not isinstance(item, dict) or not item.get("id") or not item.get("is_streamable", True):
            continue
        ctitle = html_lib.unescape(str(item.get("title") or ""))
        user = item.get("user") or {}
        cuser = html_lib.unescape(str(user.get("name") or ""))
        chandle = html_lib.unescape(str(user.get("handle") or ""))
        cdur = int(item.get("duration") or 0)
        cniche = _extract_niche_tags(ctitle)

        if req_niche:
            if not (req_niche & cniche):
                continue
        elif cniche & {"slowed", "reverb", "sped_up", "nightcore", "remix", "instrumental", "cover", "8d", "mashup"}:
            continue

        title_sim = max(
            _string_similarity(song_title, ctitle),
            _string_similarity(base_title, _strip_modifier_words(ctitle)),
        )
        if title_sim < 0.85:
            continue

        artist_sim = _artist_match_score(target_artist, [cuser, chandle, ctitle], f"{cuser} {chandle} {ctitle}")
        if artist_sim < 0.75:
            continue

        if target_dur > 0 and cdur > 0 and abs(target_dur - cdur) > 15:
            continue

        score = title_sim * 0.55 + artist_sim * 0.45
        if score > best_score:
            best_score = score
            best_id = str(item["id"])
            best_title = ctitle

    if not best_id:
        return None

    stream_url = f"https://discoveryprovider.audius.co/v1/tracks/{best_id}/stream?app_name=sonix"
    try:
        probe = await client.head(stream_url, headers={"User-Agent": YT_DESKTOP_UA}, timeout=6.0)
        if probe.status_code in (200, 206, 302, 307):
            final_url = str(probe.url) if probe.status_code in (200, 206) else stream_url
            logger.info("Resolved %s via audius (score=%.2f, matched='%s')", video_id, best_score, best_title)
            return final_url, {"User-Agent": YT_DESKTOP_UA}, "audio/mpeg", "audius:stream"
    except Exception:
        pass
    return None


async def _resolve_itunes(
    video_id: str,
    raw_title: str,
    raw_artist: str,
    target_dur: int,
) -> Tuple[Optional[Tuple[str, Dict[str, str], str, str]], str]:
    """Strict cookie-free Apple/iTunes 256kbps AAC M4A fallback for tracks absent from
    JioSaavn/Audius and DRM-locked on SoundCloud US (e.g. underground DistroKid releases)."""
    client = HTTP_CLIENT
    if client is None or not raw_title:
        return None, "no_client_or_title"

    parsed = _parse_track_metadata(raw_title, raw_artist)
    song_title = parsed["song_title"]
    base_title = parsed["base_title"]
    target_artist = parsed["artist"]
    first_artist_word = parsed["first_artist_word"]
    is_music_video = parsed["is_music_video"]
    req_niche: set = parsed["niche_tags"]

    if not song_title or not target_artist:
        return None, f"no_meta(t={song_title!r},a={target_artist!r})"

    norm_song = _norm_text(song_title)
    queries = list(
        dict.fromkeys(
            q.strip()
            for q in (
                f"{norm_song} {first_artist_word or target_artist}",
                f"{norm_song} {target_artist}",
            )
            if q.strip()
        )
    )

    best_score = 0.0
    best_url = ""
    best_title = ""
    diag_parts: List[str] = []

    for query in queries[:2]:
        try:
            resp = await client.get(
                "https://itunes.apple.com/search",
                params={"media": "music", "entity": "song", "country": "US", "limit": "10", "term": query},
                headers={"User-Agent": YT_DESKTOP_UA, "Accept": "*/*"},
                timeout=8.0,
            )
            if resp.status_code != 200:
                diag_parts.append(f"http_{resp.status_code}")
                continue
            items = resp.json().get("results") or []
            diag_parts.append(f"n={len(items)}")
        except Exception as exc:
            logger.warning("iTunes search failed for '%s': %s", query, exc)
            diag_parts.append(f"err={str(exc)[:60]}")
            continue

        for item in items:
            if not isinstance(item, dict):
                continue
            preview_url = str(item.get("previewUrl") or "").strip()
            if not preview_url.startswith("http"):
                continue

            ctitle = html_lib.unescape(str(item.get("trackName") or ""))
            cartist_raw = html_lib.unescape(str(item.get("artistName") or ""))
            cdur = int(round((item.get("trackTimeMillis") or 0) / 1000.0))
            cniche = _extract_niche_tags(ctitle)

            if req_niche:
                if not (req_niche & cniche):
                    continue
                if "slowed" in req_niche and "slowed" not in cniche:
                    continue
                if "sped_up" in req_niche and "sped_up" not in cniche:
                    continue
                if "remix" in req_niche and "remix" not in cniche:
                    continue
                if "instrumental" in req_niche and "instrumental" not in cniche:
                    continue
            else:
                if cniche & {"slowed", "reverb", "sped_up", "nightcore", "remix", "instrumental", "cover", "8d", "mashup"}:
                    continue

            title_sim = max(
                _string_similarity(song_title, ctitle),
                _string_similarity(base_title, _strip_modifier_words(ctitle)),
            )
            if title_sim < 0.85:
                continue

            artist_parts = [p.strip() for p in re.split(r"[,&]|\band\b", cartist_raw, flags=re.IGNORECASE) if p.strip()]
            artist_sim = _artist_match_score(target_artist, artist_parts + [cartist_raw], cartist_raw)
            if artist_sim < 0.75:
                continue

            dur_diff = abs(target_dur - cdur) if (target_dur > 0 and cdur > 0) else 0
            if target_dur > 0 and cdur > 0:
                if dur_diff <= 15:
                    pass
                elif is_music_video and dur_diff <= 75 and title_sim >= 0.92 and artist_sim >= 0.90:
                    pass
                else:
                    continue

            score = (title_sim * 0.55) + (artist_sim * 0.45) - (min(dur_diff, 30) * 0.002)
            if score > best_score:
                best_score = score
                best_url = preview_url
                best_title = f"{ctitle} - {cartist_raw}"

        if best_url and best_score >= 0.92:
            break

    if not best_url:
        return None, ",".join(diag_parts) or "no_match"

    logger.info("Resolved %s via itunes:aac-m4a (score=%.2f, matched='%s')", video_id, best_score, best_title)
    return (best_url, {"User-Agent": YT_DESKTOP_UA}, "audio/mp4", "itunes:aac-m4a"), "ok"


async def _resolve_deezer(
    video_id: str,
    raw_title: str,
    raw_artist: str,
    target_dur: int,
) -> Tuple[Optional[Tuple[str, Dict[str, str], str, str]], str]:
    """Strict cookie-free Deezer fallback (US-region Render egress has full Deezer catalog)."""
    client = HTTP_CLIENT
    if client is None or not raw_title:
        return None, "no_client_or_title"

    parsed = _parse_track_metadata(raw_title, raw_artist)
    song_title = parsed["song_title"]
    base_title = parsed["base_title"]
    target_artist = parsed["artist"]
    first_artist_word = parsed["first_artist_word"]
    is_music_video = parsed["is_music_video"]
    req_niche: set = parsed["niche_tags"]

    if not song_title or not target_artist:
        return None, "no_meta"

    queries = list(
        dict.fromkeys(
            q.strip()
            for q in (
                f"{song_title} {first_artist_word or target_artist}",
                f"{_norm_text(song_title)} {first_artist_word or target_artist}",
            )
            if q.strip()
        )
    )

    best_score = 0.0
    best_url = ""
    best_title = ""
    diag_parts: List[str] = []

    for query in queries[:2]:
        try:
            resp = await client.get(
                "https://api.deezer.com/search",
                params={"q": query, "limit": "10"},
                headers={"User-Agent": YT_DESKTOP_UA, "Accept": "application/json"},
                timeout=6.0,
            )
            if resp.status_code != 200:
                diag_parts.append(f"http_{resp.status_code}")
                continue
            items = resp.json().get("data") or []
            diag_parts.append(f"n={len(items)}")
        except Exception as exc:
            diag_parts.append(f"err={str(exc)[:60]}")
            continue

        for item in items:
            if not isinstance(item, dict):
                continue
            preview_url = str(item.get("preview") or "").strip()
            if not preview_url.startswith("http"):
                continue

            ctitle = html_lib.unescape(str(item.get("title") or ""))
            cartist_obj = item.get("artist") or {}
            cartist_raw = html_lib.unescape(str(cartist_obj.get("name") or ""))
            cdur = int(item.get("duration") or 0)
            cniche = _extract_niche_tags(ctitle)

            if req_niche:
                if not (req_niche & cniche):
                    continue
                if "slowed" in req_niche and "slowed" not in cniche:
                    continue
                if "sped_up" in req_niche and "sped_up" not in cniche:
                    continue
                if "remix" in req_niche and "remix" not in cniche:
                    continue
                if "instrumental" in req_niche and "instrumental" not in cniche:
                    continue
            else:
                if cniche & {"slowed", "reverb", "sped_up", "nightcore", "remix", "instrumental", "cover", "8d", "mashup"}:
                    continue

            title_sim = max(
                _string_similarity(song_title, ctitle),
                _string_similarity(base_title, _strip_modifier_words(ctitle)),
            )
            if title_sim < 0.85:
                continue

            artist_parts = [p.strip() for p in re.split(r"[,&]|\band\b", cartist_raw, flags=re.IGNORECASE) if p.strip()]
            artist_sim = _artist_match_score(target_artist, artist_parts + [cartist_raw], cartist_raw)
            if artist_sim < 0.75:
                continue

            dur_diff = abs(target_dur - cdur) if (target_dur > 0 and cdur > 0) else 0
            if target_dur > 0 and cdur > 0:
                if dur_diff <= 15:
                    pass
                elif is_music_video and dur_diff <= 75 and title_sim >= 0.92 and artist_sim >= 0.90:
                    pass
                else:
                    continue

            score = (title_sim * 0.55) + (artist_sim * 0.45) - (min(dur_diff, 30) * 0.002)
            if score > best_score:
                best_score = score
                best_url = preview_url
                best_title = f"{ctitle} - {cartist_raw}"

        if best_url and best_score >= 0.92:
            break

    if not best_url:
        return None, ",".join(diag_parts) or "no_match"

    logger.info("Resolved %s via deezer:mp3 (score=%.2f, matched='%s')", video_id, best_score, best_title)
    return (best_url, {"User-Agent": YT_DESKTOP_UA}, "audio/mpeg", "deezer:mp3"), "ok"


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


def _extract_youtube_sync(video_id: str) -> Tuple[str, Dict[str, str], str, str]:
    url = f"https://www.youtube.com/watch?v={video_id}"
    errors: List[str] = []
    anon_bot_failures = 0
    cookie_bot_failures = 0

    strategies: List[Tuple[str, Optional[Dict[str, Any]], bool]] = list(ANON_STRATEGIES)
    if COOKIE_FILE:
        strategies.extend(COOKIE_STRATEGIES)

    for label, extractor_args, use_cookies in strategies:
        if not use_cookies and anon_bot_failures >= 2:
            continue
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
            if _is_auth_or_bot_error(err_msg):
                if use_cookies:
                    cookie_bot_failures += 1
                else:
                    anon_bot_failures += 1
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
    # Direct SoundCloud URL resolved via /api/resolve-url
    if video_id in DIRECT_SC_URL_MAP:
        sc = await _resolve_soundcloud(video_id, title or "", artist or "", duration or 0, allow_exact_preview=True)
        if sc is not None:
            stream_target, headers, mime, resolver = sc
            STREAM_CACHE[video_id] = (time.time(), stream_target, headers, mime, resolver)
            return stream_target, headers, mime, resolver
        raise RuntimeError("SoundCloud direct track extraction failed")

    raw_title, raw_artist, target_dur = await _get_track_meta(video_id, title, artist, duration)

    # 1. Primary: Strict JioSaavn 320kbps M4A (zero cookies, strict title+artist+duration)
    saavn = await _resolve_jiosaavn(video_id, raw_title, raw_artist, target_dur)
    if saavn is not None:
        stream_target, headers, mime, resolver = saavn
        STREAM_CACHE[video_id] = (time.time(), stream_target, headers, mime, resolver)
        return stream_target, headers, mime, resolver

    # 2. Fallback #2: SoundCloud full-length (yt-dlp scsearch8, dual queries, fMP4/MP3 Range support)
    sc = await _resolve_soundcloud(video_id, raw_title, raw_artist, target_dur, allow_exact_preview=False)
    if sc is not None:
        stream_target, headers, mime, resolver = sc
        STREAM_CACHE[video_id] = (time.time(), stream_target, headers, mime, resolver)
        return stream_target, headers, mime, resolver

    # 3. Fallback #3: Audius (free, cookie-free underground/electronic catalog)
    audius = await _resolve_audius(video_id, raw_title, raw_artist, target_dur)
    if audius is not None:
        stream_target, headers, mime, resolver = audius
        STREAM_CACHE[video_id] = (time.time(), stream_target, headers, mime, resolver)
        return stream_target, headers, mime, resolver

    # 4. Fallback #4: YouTube (yt-dlp + bgutil Deno PO token provider, serialized)
    yt_err = ""
    async with EXTRACT_SEM:
        try:
            stream_url, headers, mime, resolver = await asyncio.to_thread(_extract_youtube_sync, video_id)
            STREAM_CACHE[video_id] = (time.time(), stream_url, headers, mime, resolver)
            return stream_url, headers, mime, resolver
        except Exception as exc:
            yt_err = str(exc)[:220]

    # 5. Last-resort cookie-free fallbacks when YouTube is bot-gated and SoundCloud is Go+ DRM:
    #    5a. Apple/iTunes 256kbps AAC M4A (strict title+artist+duration, zero DRM/geo issues)
    itunes, itunes_diag = await _resolve_itunes(video_id, raw_title, raw_artist, target_dur)
    if itunes is not None:
        stream_target, headers, mime, resolver = itunes
        STREAM_CACHE[video_id] = (time.time(), stream_target, headers, mime, resolver)
        return stream_target, headers, mime, resolver

    #    5b. Deezer US-region catalog fallback
    deezer, deezer_diag = await _resolve_deezer(video_id, raw_title, raw_artist, target_dur)
    if deezer is not None:
        stream_target, headers, mime, resolver = deezer
        STREAM_CACHE[video_id] = (time.time(), stream_target, headers, mime, resolver)
        return stream_target, headers, mime, resolver

    #    5c. SoundCloud exact-match preview (works in non-Go+ regions)
    sc_prev = await _resolve_soundcloud(video_id, raw_title, raw_artist, target_dur, allow_exact_preview=True)
    if sc_prev is not None:
        stream_target, headers, mime, resolver = sc_prev
        STREAM_CACHE[video_id] = (time.time(), stream_target, headers, mime, resolver)
        return stream_target, headers, mime, resolver

    raise RuntimeError(
        f"All resolvers failed (JioSaavn miss, SoundCloud miss, Audius miss, "
        f"iTunes:{itunes_diag}, Deezer:{deezer_diag}, YouTube: {yt_err})"
    )


async def resolve_audio(
    video_id: str,
    force_refresh: bool = False,
    title: Optional[str] = None,
    artist: Optional[str] = None,
    duration: Optional[int] = None,
) -> Tuple[str, Dict[str, str], str, str]:
    if title or artist:
        existing = TRACK_META_CACHE.get(video_id) or {}
        TRACK_META_CACHE[video_id] = {
            "title": html_lib.unescape(title or existing.get("title") or ""),
            "artist": html_lib.unescape(artist or existing.get("artist") or ""),
            "duration": duration if (duration is not None and duration > 0) else existing.get("duration", 0),
        }

    now = time.time()
    cached = STREAM_CACHE.get(video_id)
    if cached and not force_refresh and (now - cached[0]) < STREAM_TTL:
        target = cached[1]
        if not target.startswith("file://") or Path(target[7:]).is_file():
            return cached[1], cached[2], cached[3], cached[4]
        STREAM_CACHE.pop(video_id, None)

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


def _validate_public_http_url(raw_url: str) -> Tuple[str, str, str]:
    """Strict SSRF guard: only allow public http/https URLs (no loopback/private/link-local/metadata IPs).
    Returns (cleaned_url, lowercase_host, path)."""
    cleaned = (raw_url or "").strip()
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(status_code=400, detail="Only valid http:// or https:// URLs are allowed.")
    host = parsed.hostname.lower().rstrip(".")
    if host in ("localhost", "ip6-localhost") or host.endswith((".local", ".internal", ".localhost")):
        raise HTTPException(status_code=400, detail="Private or local hosts are not permitted.")

    # Reject literal private/loopback/link-local IPs
    try:
        ip_obj = ipaddress.ip_address(host)
        if not ip_obj.is_global:
            raise HTTPException(status_code=400, detail="Private IP addresses are not permitted.")
    except ValueError:
        # Domain name — verify DNS doesn't resolve to private/loopback/link-local space
        try:
            infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80), proto=socket.IPPROTO_TCP)
            for info in infos:
                addr = info[4][0]
                ip_obj = ipaddress.ip_address(addr)
                if not ip_obj.is_global:
                    raise HTTPException(status_code=400, detail="Target host resolves to a non-public IP address.")
        except HTTPException:
            raise
        except Exception:
            raise HTTPException(status_code=400, detail="Could not resolve hostname.")

    return cleaned, host, parsed.path or ""


def _extract_youtube_id(url: str, host: str, path: str) -> Optional[str]:
    parsed = urlparse(url)
    if host == "youtu.be":
        vid = path.strip("/").split("/")[0]
        return vid if re.match(r"^[A-Za-z0-9_-]{11}$", vid) else None
    qs = parse_qs(parsed.query)
    if "v" in qs and qs["v"]:
        vid = qs["v"][0]
        if re.match(r"^[A-Za-z0-9_-]{11}$", vid):
            return vid
    m = re.match(r"^/(?:shorts|embed|live)/([A-Za-z0-9_-]{11})", path)
    if m:
        return m.group(1)
    return None


@app.post("/resolve-url")
@app.post("/api/resolve-url")
async def resolve_url_endpoint(body: ResolveUrlRequest):
    cleaned_url, host, path = _validate_public_http_url(body.url)
    custom_title = (body.title or "").strip()
    custom_artist = (body.artist or "").strip()

    # 1. YouTube URL
    if host in YOUTUBE_HOSTS:
        vid = _extract_youtube_id(cleaned_url, host, path)
        if not vid:
            raise HTTPException(status_code=400, detail="Could not extract YouTube video ID from URL.")
        oe_title, oe_artist = await _fetch_oembed_meta(vid)
        title = custom_title or oe_title or f"YouTube Track ({vid})"
        artist = custom_artist or _clean_artist_name(oe_artist) or "YouTube"
        duration = 0
        thumbnail = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
        TRACK_META_CACHE[vid] = {"title": title, "artist": artist, "duration": duration}
        qs = f"title={quote(title)}&artist={quote(artist)}"
        return {
            "id": vid,
            "title": title,
            "artist": artist,
            "thumbnail": thumbnail,
            "duration": duration,
            "source_url": cleaned_url,
            "stream_url": f"/api/stream/{vid}?{qs}",
            "kind": "youtube",
        }

    # 2. SoundCloud URL
    if host in SOUNDCLOUD_HOSTS:
        def _resolve_sc_meta() -> Dict[str, Any]:
            opts: Dict[str, Any] = {
                "quiet": True,
                "no_warnings": True,
                "skip_download": True,
                "check_formats": False,
                "socket_timeout": 15,
                "cachedir": "/tmp/yt-dlp-cache",
            }
            with yt_dlp.YoutubeDL(opts) as ydl:
                return ydl.extract_info(cleaned_url, download=False) or {}

        try:
            info = await asyncio.to_thread(_resolve_sc_meta)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Could not resolve SoundCloud link: {str(exc)[:140]}")

        sc_id = str(info.get("id") or hashlib.sha1(cleaned_url.encode()).hexdigest()[:12])
        track_id = f"sc_{sc_id}"
        title = custom_title or html_lib.unescape(str(info.get("title") or "SoundCloud Track"))
        artist = custom_artist or html_lib.unescape(str(info.get("uploader") or "SoundCloud"))
        duration = int(info.get("duration") or 0)
        thumbnail = str(info.get("thumbnail") or "")
        canonical_sc = str(info.get("webpage_url") or cleaned_url)
        DIRECT_SC_URL_MAP[track_id] = canonical_sc
        TRACK_META_CACHE[track_id] = {"title": title, "artist": artist, "duration": duration}
        qs = f"title={quote(title)}&artist={quote(artist)}&duration={duration}"
        return {
            "id": track_id,
            "title": title,
            "artist": artist,
            "thumbnail": thumbnail,
            "duration": duration,
            "source_url": canonical_sc,
            "stream_url": f"/api/stream/{track_id}?{qs}",
            "kind": "soundcloud",
        }

    # 3. Direct audio URL (.mp3 / .m4a / .wav / .ogg / .flac / .aac / Content-Type: audio/*)
    is_audio_ext = path.lower().endswith(DIRECT_AUDIO_EXTS)
    is_audio_mime = False
    if not is_audio_ext and HTTP_CLIENT is not None:
        try:
            probe = await HTTP_CLIENT.head(cleaned_url, headers={"User-Agent": YT_DESKTOP_UA}, timeout=6.0)
            ct = (probe.headers.get("content-type") or "").lower()
            is_audio_mime = ct.startswith("audio/")
        except Exception:
            is_audio_mime = False

    if not (is_audio_ext or is_audio_mime):
        raise HTTPException(
            status_code=400,
            detail="Unsupported URL. Paste a YouTube link, SoundCloud link, or direct audio file URL (.mp3, .m4a, .wav, .ogg, .flac).",
        )

    filename = Path(path).stem or "Custom Audio"
    parsed_name = re.sub(r"[_%20]+", " ", filename).strip()
    track_id = f"url_{hashlib.sha1(cleaned_url.encode()).hexdigest()[:12]}"
    title = custom_title or parsed_name
    artist = custom_artist or "Direct Audio"
    return {
        "id": track_id,
        "title": title,
        "artist": artist,
        "thumbnail": "",
        "duration": 0,
        "source_url": cleaned_url,
        "stream_url": cleaned_url,
        "kind": "direct",
    }


def _extract_yt_text(obj: Any) -> str:
    if not isinstance(obj, dict):
        return ""
    simple = obj.get("simpleText")
    if isinstance(simple, str):
        return html_lib.unescape(simple.strip())
    runs = obj.get("runs")
    if isinstance(runs, list):
        return html_lib.unescape("".join(str(r.get("text", "")) for r in runs if isinstance(r, dict)).strip())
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


def _serve_local_file_range(file_path: Path, request: Request, content_type: str, resolver: str) -> StreamingResponse:
    file_size = file_path.stat().st_size
    method = "HEAD" if request.method.upper() == "HEAD" else "GET"
    range_header = request.headers.get("range")

    start = 0
    end = file_size - 1
    status_code = 200

    if range_header and range_header.lower().startswith("bytes="):
        spec = range_header[6:].split(",")[0].strip()
        if "-" in spec:
            s_str, e_str = spec.split("-", 1)
            if s_str.strip().isdigit():
                start = int(s_str.strip())
                end = int(e_str.strip()) if e_str.strip().isdigit() else (file_size - 1)
            elif e_str.strip().isdigit():
                suffix = int(e_str.strip())
                start = max(0, file_size - suffix)
                end = file_size - 1
            start = max(0, min(start, file_size - 1))
            end = max(start, min(end, file_size - 1))
            status_code = 206

    length = (end - start) + 1
    headers: Dict[str, str] = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
        "Content-Length": str(length),
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length, Content-Type, X-Sonix-Resolver",
        "X-Sonix-Resolver": resolver,
    }
    if status_code == 206:
        headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"

    def _iter_file():
        if method == "HEAD":
            return
        with open(file_path, "rb") as fp:
            fp.seek(start)
            remaining = length
            while remaining > 0:
                chunk = fp.read(min(16384, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk

    return StreamingResponse(
        _iter_file(),
        status_code=status_code,
        headers=headers,
        media_type=content_type,
    )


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
            stream_target, ydl_headers, default_mime, resolver = await resolve_audio(
                video_id,
                force_refresh=(attempt == 1),
                title=title,
                artist=artist,
                duration=duration,
            )
        except Exception as exc:
            last_err = f"extract failed: {exc}"
            break

        if stream_target.startswith("file://"):
            local_path = Path(stream_target[7:])
            if local_path.is_file() and local_path.stat().st_size > 0:
                return _serve_local_file_range(local_path, request, default_mime, resolver)
            STREAM_CACHE.pop(video_id, None)
            last_err = "assembled audio file missing"
            continue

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
            req = client.build_request(method, stream_target, headers=upstream_headers)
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
        if raw_ct in ("audio/x-m4p", "audio/x-m4a", "audio/m4a"):
            content_type = "audio/mp4"
        elif raw_ct.startswith("audio/"):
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


@app.post("/discord-rpc")
@app.post("/api/discord-rpc")
def discord_rpc_update(body: DiscordRpcRequest):
    return DISCORD_RPC.update(body.model_dump())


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
                    "title": html_lib.unescape(item.get("title") or "Untitled"),
                    "artist": html_lib.unescape(item.get("uploader") or item.get("channel") or "Unknown"),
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
        stream_target, _, mime, resolver = await resolve_audio(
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
            "url_prefix": stream_target[:90],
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
