// Mobile-only bridge: routes all desktop/relative backend calls to Render + fixes safe-area overlap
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

  const rewriteUrl = (raw: string): string => {
    const base = getServer();
    if (!base || !raw) return raw;
    const url = String(raw);

    // 1. Catch hardcoded desktop URLs (http://127.0.0.1:8765/..., http://localhost:8765/..., or Capacitor origin)
    const localMatch = url.match(/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/.*)$/i);
    if (localMatch) {
      const path = localMatch[3];
      if (/^\/(api|audio|stream|search|health|library)\b/i.test(path)) {
        return base + path;
      }
    }

    // 2. Catch relative backend paths (/api/..., /audio/...)
    if (/^\/(api|audio|stream|search|health|library)\b/i.test(url)) {
      return base + url;
    }

    return url;
  };

  // Rewrite fetch() calls (string, URL, and Request)
  const origFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === "string") {
      return origFetch(rewriteUrl(input), init);
    }
    if (input instanceof URL) {
      return origFetch(rewriteUrl(input.toString()), init);
    }
    if (input instanceof Request) {
      const next = rewriteUrl(input.url);
      if (next !== input.url) return origFetch(new Request(next, input), init);
    }
    return origFetch(input, init);
  };

  // Rewrite XMLHttpRequest (in case any library uses XHR instead of fetch)
  try {
    const origOpen = XMLHttpRequest.prototype.open;
    (XMLHttpRequest.prototype as any).open = function (method: string, url: string | URL, ...rest: any[]) {
      const next = rewriteUrl(typeof url === "string" ? url : url.toString());
      return origOpen.call(this, method, next, ...(rest as [any, any, any]));
    };
  } catch {}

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

  // Wake up Render automatically when the app opens
  try {
    origFetch(getServer() + "/health").catch(() => {});
  } catch {}

  // Safe-area CSS: keeps top floating pills cleanly below the status bar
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
