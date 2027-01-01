"""Spotify-style Discord Rich Presence controller for Sonix Desktop.

Active on local desktop (Windows, or when SONIX_ENABLE_DISCORD_RPC=1).
Gracefully no-ops on Render/Linux cloud containers or when Discord isn't running.
"""

from __future__ import annotations

import logging
import os
import sys
import threading
import time
from typing import Any, Dict, Optional, Tuple

logger = logging.getLogger("sonix.discord_rpc")

DEFAULT_DISCORD_CLIENT_ID = "1588593039516106956"
PAUSE_CLEAR_DELAY_SEC = 30.0
RECONNECT_COOLDOWN_SEC = 10.0
MIN_UPDATE_INTERVAL_SEC = 1.5

try:
    from pypresence import Presence as _Presence
    try:
        from pypresence.types import ActivityType as _ActivityType
    except Exception:
        _ActivityType = None
    try:
        from pypresence.types import StatusDisplayType as _StatusDisplayType
    except Exception:
        _StatusDisplayType = None
except Exception:
    _Presence = None
    _ActivityType = None
    _StatusDisplayType = None


def _is_enabled_environment() -> bool:
    """Only enable Discord IPC on local desktop (Windows) unless explicitly forced."""
    if os.environ.get("RENDER") or os.environ.get("RAILWAY_ENVIRONMENT"):
        return False
    if os.environ.get("SONIX_DISABLE_DISCORD_RPC") == "1":
        return False
    if os.environ.get("SONIX_ENABLE_DISCORD_RPC") == "1":
        return True
    return sys.platform == "win32"


class DiscordRPCManager:
    def __init__(self) -> None:
        self._enabled = _is_enabled_environment() and (_Presence is not None)
        self._client_id = (os.environ.get("DISCORD_CLIENT_ID") or DEFAULT_DISCORD_CLIENT_ID).strip()
        self._lock = threading.Lock()
        self._rpc: Any = None
        self._connected = False
        self._last_connect_attempt = 0.0
        self._last_sent_ts = 0.0
        self._last_sig: Optional[Tuple[Any, ...]] = None
        self._last_pos_anchor: Tuple[float, float] = (0.0, 0.0)  # (wall_ts, pos_sec)
        self._pending_payload: Optional[Dict[str, Any]] = None
        self._pause_clear_timer: Optional[threading.Timer] = None
        self._worker_event = threading.Event()
        self._stopped = False

        if self._enabled:
            self._thread = threading.Thread(target=self._worker_loop, name="sonix-discord-rpc", daemon=True)
            self._thread.start()
        else:
            self._thread = None

    @property
    def enabled(self) -> bool:
        return self._enabled

    def update(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        if not self._enabled:
            return {"ok": True, "active": False, "reason": "disabled_or_cloud"}

        now = time.time()
        title = str(payload.get("title") or "").strip()
        artist = str(payload.get("artist") or "").strip()
        album = str(payload.get("album") or "").strip()
        thumbnail = str(payload.get("thumbnail") or "").strip()
        duration = float(payload.get("duration") or 0.0)
        position = float(payload.get("position") or 0.0)
        is_playing = bool(payload.get("is_playing", False))

        if not title:
            return {"ok": True, "active": False, "reason": "empty_title"}

        sig = (title, artist, thumbnail, is_playing, int(round(duration)))
        with self._lock:
            is_same_state = self._last_sig == sig
            if is_same_state and is_playing:
                anchor_ts, anchor_pos = self._last_pos_anchor
                expected_pos = anchor_pos + max(0.0, now - anchor_ts)
                # Only bypass dedupe if user visibly seeked (>= 3s jump)
                if abs(position - expected_pos) < 3.0:
                    return {"ok": True, "active": self._connected, "throttled": True}
            elif is_same_state and not is_playing:
                return {"ok": True, "active": self._connected, "throttled": True}

            self._pending_payload = {
                "title": title,
                "artist": artist,
                "album": album,
                "thumbnail": thumbnail,
                "duration": duration,
                "position": position,
                "is_playing": is_playing,
                "received_at": now,
                "sig": sig,
            }
            self._worker_event.set()
            return {"ok": True, "active": self._connected, "queued": True}

    def clear(self) -> None:
        if not self._enabled:
            return
        with self._lock:
            self._cancel_pause_timer_locked()
            self._pending_payload = {"_clear": True}
            self._last_sig = None
            self._worker_event.set()

    def close(self) -> None:
        self._stopped = True
        with self._lock:
            self._cancel_pause_timer_locked()
        self._worker_event.set()
        try:
            if self._rpc is not None:
                try:
                    self._rpc.clear()
                except Exception:
                    pass
                try:
                    self._rpc.close()
                except Exception:
                    pass
        except Exception:
            pass
        self._rpc = None
        self._connected = False

    def _cancel_pause_timer_locked(self) -> None:
        if self._pause_clear_timer is not None:
            try:
                self._pause_clear_timer.cancel()
            except Exception:
                pass
            self._pause_clear_timer = None

    def _ensure_connected(self) -> bool:
        if self._connected and self._rpc is not None:
            return True
        now = time.time()
        if (now - self._last_connect_attempt) < RECONNECT_COOLDOWN_SEC:
            return False
        self._last_connect_attempt = now
        try:
            rpc = _Presence(self._client_id)
            rpc.connect()
            self._rpc = rpc
            self._connected = True
            logger.info("Connected to Discord Rich Presence (client_id=%s)", self._client_id)
            return True
        except Exception:
            self._rpc = None
            self._connected = False
            return False

    def _reset_connection(self) -> None:
        try:
            if self._rpc is not None:
                self._rpc.close()
        except Exception:
            pass
        self._rpc = None
        self._connected = False

    def _schedule_pause_clear(self) -> None:
        with self._lock:
            self._cancel_pause_timer_locked()

            def _do_clear() -> None:
                with self._lock:
                    if self._last_sig and self._last_sig[3] is False:
                        self._pending_payload = {"_clear": True}
                        self._worker_event.set()

            timer = threading.Timer(PAUSE_CLEAR_DELAY_SEC, _do_clear)
            timer.daemon = True
            timer.start()
            self._pause_clear_timer = timer

    def _send_rpc_update(self, data: Dict[str, Any]) -> None:
        if not self._ensure_connected():
            return

        if data.get("_clear"):
            try:
                self._rpc.clear()
            except Exception:
                self._reset_connection()
            return

        title = data["title"][:128]
        artist = data["artist"] or "Unknown Artist"
        state = f"by {artist}"[:128]
        thumbnail = data["thumbnail"]
        large_image = thumbnail if thumbnail.startswith(("http://", "https://")) else "sonix_logo"
        duration = float(data["duration"] or 0.0)
        position = float(data["position"] or 0.0)
        is_playing = bool(data["is_playing"])

        kwargs: Dict[str, Any] = {
            "details": title,
            "state": state,
            "large_image": large_image,
            "large_text": "Sonix Music Player",
        }

        if _ActivityType is not None and hasattr(_ActivityType, "LISTENING"):
            kwargs["activity_type"] = _ActivityType.LISTENING
        if _StatusDisplayType is not None and hasattr(_StatusDisplayType, "DETAILS"):
            kwargs["status_display_type"] = _StatusDisplayType.DETAILS

        now = time.time()
        if is_playing:
            with self._lock:
                self._cancel_pause_timer_locked()
            if duration > 0:
                pos = max(0.0, min(position, duration))
                kwargs["start"] = int(now - pos)
                kwargs["end"] = int(now + max(1.0, duration - pos))
        else:
            kwargs["small_image"] = "sonix_logo"
            kwargs["small_text"] = "Paused"

        try:
            self._rpc.update(**kwargs)
        except TypeError:
            # Fallback if installed pypresence doesn't accept status_display_type or activity_type
            kwargs.pop("status_display_type", None)
            try:
                self._rpc.update(**kwargs)
            except Exception:
                self._reset_connection()
                return
        except Exception:
            self._reset_connection()
            return

        with self._lock:
            self._last_sent_ts = time.time()
            self._last_sig = data["sig"]
            self._last_pos_anchor = (now, position)

        if not is_playing:
            self._schedule_pause_clear()

    def _worker_loop(self) -> None:
        while not self._stopped:
            self._worker_event.wait(timeout=2.0)
            self._worker_event.clear()
            if self._stopped:
                break

            with self._lock:
                payload = self._pending_payload
                self._pending_payload = None
                since_last = time.time() - self._last_sent_ts

            if not payload:
                continue

            if since_last < MIN_UPDATE_INTERVAL_SEC:
                time.sleep(MIN_UPDATE_INTERVAL_SEC - since_last)
                # Grab the freshest payload if a newer one arrived while coalescing
                with self._lock:
                    if self._pending_payload is not None:
                        payload = self._pending_payload
                        self._pending_payload = None

            self._send_rpc_update(payload)


DISCORD_RPC = DiscordRPCManager()
