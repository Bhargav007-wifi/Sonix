// Mobile-only bridge: routes /api/* and /audio/* to your cloud server + fixes Android/iOS safe-area overlap
(function initSonixMobileBridge() {
  if (typeof window === "undefined" || (window as any).__sonixMobileBridge) return;
  (window as any).__sonixMobileBridge = true;

  // Desktop Sonix.exe runs on 127.0.0.1:8765 — leave it completely untouched
  const isDesktop =
    (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost") &&
    window.location.port === "8765";
  if (isDesktop) return;

  const SERVER_KEY = "sonix_cloud_server_url_v1";
  const DEFAULT_SERVER = "https://sonix-g5c2.onrender.com";

  const getServer = () => (localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER).replace(/\/+$/, "");

  const rewriteUrl = (url: string) => {
    const base = getServer();
    if (!base || !url) return url;
    const origin = window.location.origin;
    const rel = url.startsWith(origin + "/") ? url.slice(origin.length) : url;
    if (/^\/(api|audio|stream|search|health|library)\b/.test(rel)) {
      return base + rel;
    }
    return url;
  };

  // Rewrite fetch() calls (handles both relative paths and full Capacitor origin URLs)
  const origFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === "string") {
      return origFetch(rewriteUrl(input), init);
    }
    if (input instanceof Request) {
      const next = rewriteUrl(input.url);
      if (next !== input.url) return origFetch(new Request(next, input), init);
    }
    return origFetch(input, init);
  };

  // Rewrite <audio> src assignments
  try {
    const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "src");
    if (desc && desc.set && desc.get) {
      Object.defineProperty(HTMLMediaElement.prototype, "src", {
        configurable: true,
        get() { return desc.get!.call(this); },
        set(val: string) { desc.set!.call(this, rewriteUrl(val)); },
      });
    }
  } catch {}

  // Safe-area CSS: pushes top floating pills & header cleanly below the status bar/notch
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
    #sonix-srv-btn,
    #sonix-pl-btn,
    [data-sonix-top-pill="1"] {
      top: calc(var(--sx-safe-top) + 8px) !important;
      padding: 5px 10px !important;
      font-size: 11px !important;
    }
    #sonix-pl-btn { right: 102px !important; }
    #sonix-srv-btn { right: 204px !important; }
    #sonix-pl-drawer,
    #sonix-theme-panel {
      top: calc(var(--sx-safe-top) + 48px) !important;
      bottom: calc(var(--sx-safe-bottom) + 16px) !important;
    }
  `;
  document.head.appendChild(style);

  // Tag the floating Theme pill so it moves down with Server & Playlists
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

  // Mobile-only Server button (fallback if you ever change servers later)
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
