# Sonix — Project Architecture & Ownership Context

Workspace: `D:\Antigravity\pulse-player`
Repository: `https://github.com/Bhargav007-wifi/Sonix` (`main` branch)

## Architecture Overview

### 1. Live Render Backend (`backend/`)
- **Live URL:** `https://sonix-g5c2.onrender.com`
- **Runtime:** Docker (`backend/Dockerfile`) on Render free tier (`0.1 CPU`), Python 3.11 + FastAPI + Uvicorn + **Deno** (`/usr/local/bin/deno`) + **`bgutil-ytdlp-pot-provider`** (Deno PO-token HTTP server on `127.0.0.1:4416`) + `yt-dlp[default]` + `yt-dlp-ejs` + `pycryptodome` + `httpx`.
- **Fast Search (`_fast_yt_search`):** Fetches `https://www.youtube.com/results?search_query=...` over the shared pooled `httpx.AsyncClient` (`lifespan`) with `CONSENT=YES+...` cookie and desktop `User-Agent`, parses `ytInitialData` via `json.JSONDecoder().raw_decode`, and extracts `videoRenderer` items (`id`, `title`, `artist`, `duration`, `cover`). Falls back to `yt-dlp` `extract_flat` only when direct parsing returns empty. Uses 15-minute `SEARCH_CACHE` (`SEARCH_TTL = 900`).
- **Cookie-Free Multi-Tier Audio Resolution & Streaming:**
  - **Resolver #1 (`_resolve_jiosaavn`):** Uses `html.unescape()`, apostrophe stripping (`don't` → `dont`), and channel-noise removal (`- Topic`, `archive`, `official`, `VEVO`), enforces strict 3-gate matching (title ≥ 0.85, artist ≥ 0.75 — never title-only, duration ±12s / ±75s for Official Music Videos, strict niche-modifier parity), queries the Mumbai-region JioSaavn API with direct `jiosaavn.com` DES-ECB fallback, and proxies 320kbps `audio/mp4` with `HTTP 206` Range support.
  - **Resolver #2 (`_resolve_soundcloud`):** Cookie-free `yt-dlp scsearch8` (dual `"{title} {artist}"` + `"{title}"` queries) preferring full-length progressive `mp3`/`m4a` or assembled SoundCloud VOD fMP4/MP3 files in `/tmp/sonix-sc-cache` with exact `HTTP 206` byte ranges (`audio/mp4` / `audio/mpeg`), plus exact-match SoundCloud preview fallback as a last resort if YouTube is blocked.
  - **Resolver #3 (`_resolve_audius`):** Cookie-free Audius (`discoveryprovider.audius.co`) fallback with strict title/artist/duration scoring.
  - **Resolver #4 (`yt-dlp` + `bgutil-ytdlp-pot-provider`):** Cookie-free PO-token YouTube fallback backed by the local Deno `bgutil` server on `127.0.0.1:4416` (optionally falling back to `YT_COOKIES`), serialized with `EXTRACT_SEM = asyncio.Semaphore(1)`.
  - Streams via `206 Partial Content` HTTP Range proxy (`chunk_size=16384`) with CORS `*`, `X-Sonix-Resolver` header, and exposed `Content-Range`, `Accept-Ranges`, `Content-Length`, `Content-Type` headers.
- **Endpoints:** `/`, `/health`, `/api/health`, `/library`, `/api/library`, `/api/tracks`, `/search`, `/api/search`, `POST /api/resolve-url` (SSRF-validated YouTube/SoundCloud/direct audio resolver), `POST /api/discord-rpc` (Spotify-style Discord Rich Presence via `backend/discord_rpc.py` + `pypresence>=4.6.2`, active on local Windows desktop, graceful no-op on Render/Linux), `/api/stream/{video_id}`, `/stream/{video_id}`, `/audio/{video_id}`, `/api/debug/{video_id}`.
- **Custom Songs & Playlists:**
  - `+ Add Song`: `AddSongModal.tsx` + IndexedDB (`sonix_custom_tracks` in `customTracksDb.ts`) + ID3v2/filename metadata reader (`audioMetadata.ts`).
  - **Single Global Audio Engine (`PlayerContext.tsx` + `useAudioPlayer.ts`):** Only ONE `<audio>` element across Library, Search, My Uploads, Queue, and Playlists, with one global Spacebar shortcut and Discord Rich Presence reporting (`discordRpc.ts`: local desktop `/api/discord-rpc` via `pypresence` + Android native `DiscordRpcPlugin` via local Capacitor plugin `frontend/plugins/capacitor-discord-rpc` using Discord Social SDK 1.11 unauthenticated direct RPC, App ID `1588593039516106956`, `discord_partner_sdk.aar` gitignored and fetched in CI from `Bhargav007-wifi/sonix-discord-sdk` via `secrets.DISCORD_SDK_TOKEN`).
  - **Spotify-Style Sidebar Playlists (`Sidebar.tsx`, `PlaylistView.tsx`, `AddToPlaylistModal.tsx`, `playlistsStore.ts`):** Native playlists directly under `YOUR PLAYLISTS` in the left sidebar (and mobile `Playlists` tab), migrating legacy `sonix_playlists_v1` data cleanly.

### 2. Frontend (`frontend/`)
- **Stack:** React 19 + TypeScript + Vite 8 + Tailwind CSS 4 + Capacitor 9 (`@capacitor/cli@9.2.1`, `@capacitor/android@9.2.1`) + Workbox PWA (`vite-plugin-pwa`).
- **Mobile & Web Bridge (`frontend/src/mobileApi.ts`):**
  - Bypasses completely when running on Desktop `Sonix.exe` (`127.0.0.1:8765` or `localhost:8765`).
  - On mobile/Capacitor/PWA, rewrites `fetch`, `XMLHttpRequest`, and `<audio>`/`<source>` `.src` & `setAttribute("src", ...)` across `http://`, `https://`, and `capacitor://` localhost origins and backend relative paths to `https://sonix-g5c2.onrender.com` (overridable via `localStorage` key `sonix_cloud_server_url_v1`).
  - Exposes `window.__sonixGetServer` so hosted PWAs automatically target Render.
  - Unlocks Web `AudioContext` on `touchstart`, `touchend`, and `click`.
  - Applies top/bottom safe-area CSS so `Server`, `Playlists`, and `Theme` pills remain below phone status bars / iPhone notch.
- **UX & Playback Polish:**
  - `SearchView.tsx` & `api.ts`: 450ms search debounce, `AbortController` request cancellation, 15000ms search fetch timeout, single clear button (no duplicate browser `×`).
  - `useAudioPlayer.ts`: Tracks `isBuffering` from `<audio>` `loadstart`/`waiting` → `true` and `playing`/`canplay`/`pause`/`error` → `false`, displaying a clean spinner in place of play/pause controls.
  - Subpath support: `vite.config.ts` respects `VITE_BASE` (defaults to `/` for Desktop `Sonix.exe` & Capacitor; set to `/Sonix/` for GitHub Pages).
  - PWA assets: `frontend/public/manifest.json`, `apple-touch-icon.png`, `icon-512.png`, `pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png`, early `beforeinstallprompt` capture in `frontend/index.html` + `usePWAInstall.ts` + `PWAInstallButton.tsx` (in Desktop header, Sidebar, and Mobile header), and iOS standalone meta tags in `frontend/index.html`.

### 3. Desktop App (`backend/desktop.py`)
- PyWebView + FastAPI desktop bundle (`Sonix.exe` / `Sonix-Windows.exe`) built via `backend/Sonix.spec` + `backend/requirements-desktop.txt`, serving `frontend/dist` at `http://127.0.0.1:8765`.

### 4. Automated Deployment (GitHub Actions + Render)
- **Backend:** Render auto-deploys `backend/` on every push to `main`.
- **iPhone / Windows PWA (GitHub Pages):** `.github/workflows/deploy-pwa.yml` builds `frontend/` with `VITE_BASE=/Sonix/` on push to `main` and deploys to `https://bhargav007-wifi.github.io/Sonix/`.
- **Android APK & Windows EXE (GitHub Release):** `.github/workflows/build-android.yml` runs parallel `build-android` (`ubuntu-latest`) and `build-windows` (`windows-latest`, PyInstaller + `Sonix.spec`) jobs and publishes both `Sonix-Android.apk` and `Sonix-Windows.exe` atomically to the rolling `latest` release:
  - `https://github.com/Bhargav007-wifi/Sonix/releases/download/latest/Sonix-Android.apk`
  - `https://github.com/Bhargav007-wifi/Sonix/releases/download/latest/Sonix-Windows.exe`

## Hard Rules (NEVER BREAK)
1. **Desktop `Sonix.exe` bypass:** Never touch or break the `127.0.0.1:8765` / `localhost:8765` early-return guard in `frontend/src/mobileApi.ts`, and keep default Vite `base` as `'/'` when `VITE_BASE` is unset.
2. **Backend playback stack:** Never remove Deno, `yt-dlp[default]`, `yt-dlp-ejs`, `YT_COOKIES` Netscape cookie loading, CORS `*`, or `206 Partial Content` Range proxying in `backend/`.
3. **0.1 CPU stability:** Never re-add background track prefetching on Render; keep `EXTRACT_SEM = asyncio.Semaphore(1)` and `INFLIGHT_RESOLVES`.
4. **60 FPS mobile UI:** Keep UI clean, uncluttered, and lightweight (no heavy WebGL/fragment shaders).
5. **Pre-push checks:** Always run `python -m py_compile backend/server.py`, `npm run lint`, and `npm run build` in `frontend/` before committing and pushing.
