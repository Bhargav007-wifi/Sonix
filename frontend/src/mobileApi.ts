// Mobile-only bridge: routes all backend & audio calls to Render + unlocks Web Audio + safe-area fix
(function initSonixMobileBridge() {
  if (typeof window === "undefined" || (window as any).__sonixMobileBridge) return;
  (window as any).__sonixMobileBridge = true;

  // Desktop Sonix.exe runs on 127.0.0.1:8765 — leave it untouched
  const isDesktop =
    (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost") &&
    window.location.port === "8765";
  if (isDesktop) return;

  const SERVER_KEY = "sonix_cloud_server_url_v1";
  const DEFAULT_SERVER = "https://sonix-g5c2.onrender.com";
  const BACKEND_PATH_RE = /^\/(api|audio|stream|play|proxy|track|search|health|library|download)\b/i;

  const getServer = () => (localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER).replace(/\/+$/, "");
  (window as any).__sonixGetServer = getServer;

  const rewriteUrl = (raw: string): string => {
    const base = getServer();
    if (!base || !raw) return raw;
    const url = String(raw);

    const localMatch = url.match(/^(?:https?|capacitor):\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/.*)$/i);
    if (localMatch && BACKEND_PATH_RE.test(localMatch[3])) {
      return base + localMatch[3];
    }
    if (BACKEND_PATH_RE.test(url)) {
      return base + url;
    }
    return url;
  };

  // 1. Rewrite fetch()
  const origFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === "string") return origFetch(rewriteUrl(input), init);
    if (input instanceof URL) return origFetch(rewriteUrl(input.toString()), init);
    if (input instanceof Request) {
      const next = rewriteUrl(input.url);
      if (next !== input.url) return origFetch(new Request(next, input), init);
    }
    return origFetch(input, init);
  };

  // 2. Rewrite XMLHttpRequest
  try {
    const origOpen = XMLHttpRequest.prototype.open;
    (XMLHttpRequest.prototype as any).open = function (method: string, url: string | URL, ...rest: any[]) {
      const next = rewriteUrl(typeof url === "string" ? url : url.toString());
      return origOpen.call(this, method, next, ...(rest as [any, any, any]));
    };
  } catch {}

  // 3. Rewrite <audio> / <source> .src AND setAttribute("src", ...)
  const patchSrcProp = (proto: any) => {
    try {
      const desc = Object.getOwnPropertyDescriptor(proto, "src");
      if (desc && desc.set && desc.get) {
        Object.defineProperty(proto, "src", {
          configurable: true,
          get() { return desc.get!.call(this); },
          set(val: string) {
            const next = rewriteUrl(val);
            if (this instanceof HTMLMediaElement && next.startsWith(getServer()) && !this.crossOrigin) {
              this.crossOrigin = "anonymous";
            }
            desc.set!.call(this, next);
          },
        });
      }
    } catch {}
  };
  patchSrcProp(HTMLMediaElement.prototype);
  patchSrcProp(HTMLSourceElement.prototype);

  try {
    const origSetAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name: string, value: string) {
      if (name.toLowerCase() === "src" && (this instanceof HTMLMediaElement || this instanceof HTMLSourceElement)) {
        const next = rewriteUrl(value);
        if (this instanceof HTMLMediaElement && next.startsWith(getServer()) && !this.crossOrigin) {
          this.crossOrigin = "anonymous";
        }
        return origSetAttr.call(this, name, next);
      }
      return origSetAttr.call(this, name, value);
    };
  } catch {}

  // 4. Auto-unlock Web AudioContext on any tap (prevents Android WebView silent playback)
  try {
    const contexts: AudioContext[] = [];
    const OrigAC = (window as any).AudioContext || (window as any).webkitAudioContext;
    if (OrigAC) {
      const WrappedAC = function (this: any, ...args: any[]) {
        const ctx = new OrigAC(...args);
        contexts.push(ctx);
        return ctx;
      } as any;
      WrappedAC.prototype = OrigAC.prototype;
      if ((window as any).AudioContext) (window as any).AudioContext = WrappedAC;
      if ((window as any).webkitAudioContext) (window as any).webkitAudioContext = WrappedAC;
      const unlock = () => contexts.forEach((c) => { if (c.state === "suspended") c.resume().catch(() => {}); });
      window.addEventListener("touchstart", unlock, { passive: true });
      window.addEventListener("touchend", unlock, { passive: true });
      window.addEventListener("click", unlock, { passive: true });
    }
  } catch {}

  // 5. Show a brief toast if <audio> ever fails to play (no more silent failures)
  const showErr = (msg: string) => {
    let el = document.getElementById("sonix-audio-err");
    if (!el) {
      el = document.createElement("div");
      el.id = "sonix-audio-err";
      el.style.cssText =
        "position:fixed;left:12px;right:12px;bottom:86px;z-index:10000;background:rgba(190,24,93,0.92);color:#fff;padding:8px 12px;border-radius:10px;font-size:12px;font-weight:600;text-align:center;backdrop-filter:blur(8px);";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.display = "block";
    clearTimeout((el as any)._t);
    (el as any)._t = setTimeout(() => { el!.style.display = "none"; }, 5000);
  };

  window.addEventListener("error", (e) => {
    const t = e.target as any;
    if (t && t.tagName === "AUDIO") {
      const code = t.error ? t.error.code : "?";
      showErr(`Audio error (code ${code}): ${t.currentSrc || t.src || "no src"}`);
    }
  }, true);

  // Wake Render on launch
  try { origFetch(getServer() + "/health").catch(() => {}); } catch {}

  // Safe-area CSS
  const style = document.createElement("style");
  style.id = "sonix-mobile-safe-area";
  style.textContent = `
    :root {
      --sx-safe-top: var(--safe-area-inset-top, env(safe-area-inset-top, 0px));
      --sx-safe-bottom: var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px));
    }
    body {
      padding-top: calc(var(--sx-safe-top) + 46px) !important;
      padding-bottom: var(--sx-safe-bottom) !important;
    }
    #sonix-srv-btn, #sonix-pl-btn, #sonix-theme-btn, [data-sonix-top-pill="1"] {
      top: calc(var(--sx-safe-top) + 8px) !important;
      padding: 5px 10px !important;
      font-size: 11px !important;
    }
    #sonix-theme-btn { right: 12px !important; }
    #sonix-pl-btn { right: 102px !important; }
    #sonix-srv-btn { right: 204px !important; }
    #sonix-pl-drawer, #sonix-theme-panel {
      top: calc(var(--sx-safe-top) + 48px) !important;
      bottom: calc(var(--sx-safe-bottom) + 16px) !important;
    }
  `;
  document.head.appendChild(style);

  const tagTopPills = () => {
    document.querySelectorAll("button").forEach((el) => {
      if (el.id === "sonix-srv-btn" || el.id === "sonix-pl-btn") return;
      const txt = (el.textContent || "").toLowerCase();
      if (txt.includes("theme") && window.getComputedStyle(el).position === "fixed") {
        el.setAttribute("data-sonix-top-pill", "1");
        el.style.right = "12px";
      }
    });
  };

  const btn = document.createElement("button");
  btn.id = "sonix-srv-btn";
  btn.textContent = "⚙️ Server";
  btn.style.cssText =
    "position:fixed;top:calc(var(--safe-area-inset-top, env(safe-area-inset-top, 0px)) + 8px);right:204px;z-index:9999;background:rgba(15,10,26,0.78);color:#fff;border:1px solid rgba(255,255,255,0.18);border-radius:9999px;padding:5px 10px;font-size:11px;font-weight:600;cursor:pointer;backdrop-filter:blur(12px);";
  btn.addEventListener("click", () => {
    const next = prompt("Sonix Server URL:", getServer());
    if (next !== null) {
      const cleaned = next.trim().replace(/\/+$/, "");
      if (cleaned) localStorage.setItem(SERVER_KEY, cleaned);
      else localStorage.removeItem(SERVER_KEY);
      window.location.reload();
    }
  });

  const mount = () => {
    if (!document.getElementById("sonix-srv-btn")) document.body.appendChild(btn);
    tagTopPills();
    setTimeout(tagTopPills, 500);
    setTimeout(tagTopPills, 1500);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
  else mount();
})();
