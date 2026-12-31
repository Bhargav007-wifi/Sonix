# Sonix — Project Architecture & Ownership Context

Workspace: `D:\Antigravity\pulse-player`
Repository: `https://github.com/Bhargav007-wifi/Sonix` (`main` branch)

## Architecture Overview

### 1. Live Render Backend (`backend/`)
- **Live URL:** `https://sonix-g5c2.onrender.com`
- **Runtime:** Docker (`backend/Dockerfile`) on Render free tier (`0.1 CPU`), Python 3.11 + FastAPI + Uvicorn + **Deno** (`/usr/local/bin/deno`) + `yt-dlp[default]` + `yt-dlp-ejs` + `httpx`.
- **Auth / Cookies:** Loads Netscape cookies from the `YT_COOKIES` environment variable into a temp cookie file (`COOKIE_FILE`).
- **Fast Search (`_fast_yt_search`):** Fetches `https://www.youtube.com/results?search_query=...` over the shared pooled `httpx.AsyncClient` (`lifespan`) with `CONSENT=YES+...` cookie and desktop `User-Agent`, parses `ytInitialData` via `json.JSONDecoder().raw_decode`, and extracts `videoRenderer` items (`id`, `title`, `artist`, `duration`, `cover`). Falls back to `yt-dlp` `extract_flat` only when direct parsing returns empty. Uses 15-minute `SEARCH_CACHE` (`SEARCH_TTL = 900`).
- **Audio Extraction & Streaming:**
  - Serialized with `EXTRACT_SEM = asyncio.Semaphore(1)` and deduplicated via `INFLIGHT_RESOLVES` (no background prefetching, preventing CPU starvation on 0.1 CPU).
  - `yt-dlp` options: `check_formats: False`, `socket_timeout: 15`, `cachedir: "/tmp/yt-dlp-cache"`, `remote_components: ["ejs:github"]`.
  - Client waterfall: `default` → `tv` → `mweb` → `web_creator` → `android_vr_anon`, preferring direct non-m3u8 `m4a`/`mp4` audio.
  - Streams via `206 Partial Content` HTTP Range proxy (`chunk_size=16384`) with CORS `*` and exposed `Content-Range`, `Accept-Ranges`, `Content-Length`, `Content-Type` headers.
- **Endpoints:** `/`, `/health`, `/api/health`, `/library`, `/api/library`, `/api/tracks`, `/search`, `/api/search`, `/api/stream/{video_id}`, `/stream/{video_id}`, `/audio/{video_id}`, `/api/debug/{video_id}`.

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
  - PWA assets: `frontend/public/manifest.json`, `apple-touch-icon.png`, `icon-512.png`, `pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png`, and iOS standalone meta tags in `frontend/index.html`.

### 3. Desktop App (`backend/desktop.py`)
- PyWebView + FastAPI desktop bundle (`Sonix.exe`) serving `frontend/dist` at `http://127.0.0.1:8765`.

### 4. Automated Deployment (GitHub Actions + Render)
- **Backend:** Render auto-deploys `backend/` on every push to `main`.
- **iPhone PWA (GitHub Pages):** `.github/workflows/deploy-pwa.yml` builds `frontend/` with `VITE_BASE=/Sonix/` on push to `main` and deploys to `https://bhargav007-wifi.github.io/Sonix/`.
- **Android APK (GitHub Release):** `.github/workflows/build-android.yml` runs on `ubuntu-latest` (Node 24 + Java 21 + Android SDK), builds `frontend/`, runs `npx cap add/sync android`, compiles `Sonix-Android.apk` via Gradle, and publishes to the rolling `latest` release: `https://github.com/Bhargav007-wifi/Sonix/releases/download/latest/Sonix-Android.apk`.

## Hard Rules (NEVER BREAK)
1. **Desktop `Sonix.exe` bypass:** Never touch or break the `127.0.0.1:8765` / `localhost:8765` early-return guard in `frontend/src/mobileApi.ts`, and keep default Vite `base` as `'/'` when `VITE_BASE` is unset.
2. **Backend playback stack:** Never remove Deno, `yt-dlp[default]`, `yt-dlp-ejs`, `YT_COOKIES` Netscape cookie loading, CORS `*`, or `206 Partial Content` Range proxying in `backend/`.
3. **0.1 CPU stability:** Never re-add background track prefetching on Render; keep `EXTRACT_SEM = asyncio.Semaphore(1)` and `INFLIGHT_RESOLVES`.
4. **60 FPS mobile UI:** Keep UI clean, uncluttered, and lightweight (no heavy WebGL/fragment shaders).
5. **Pre-push checks:** Always run `python -m py_compile backend/server.py`, `npm run lint`, and `npm run build` in `frontend/` before committing and pushing.
