// Routes /api/* and /audio/* requests to your cloud server when running on Android/iOS
(function initSonixMobileBridge() {
  if (typeof window === "undefined" || (window as any).__sonixMobileBridge) return;
  (window as any).__sonixMobileBridge = true;

  // Desktop Sonix.exe runs on 127.0.0.1:8765 — leave it completely untouched
  const isDesktop =
    (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost") &&
    window.location.port === "8765";
  if (isDesktop) return;

  const SERVER_KEY = "sonix_cloud_server_url_v1";
  // Once we deploy your free cloud backend next, paste its URL here as the default:
  const DEFAULT_SERVER = "";

  const getServer = () => (localStorage.getItem(SERVER_KEY) || DEFAULT_SERVER).replace(/\/+$/, "");

  const rewriteUrl = (url: string) => {
    const base = getServer();
    if (!base || !url) return url;
    if (/^\/(api|audio|stream|search|health|library)\b/.test(url)) {
      return base + url;
    }
    return url;
  };

  // Rewrite fetch() calls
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

  // Mobile-only Server button so you can set/change your server URL anytime
  const btn = document.createElement("button");
  btn.id = "sonix-srv-btn";
  btn.textContent = "⚙️ Server";
  btn.style.cssText =
    "position:fixed;top:14px;right:214px;z-index:9999;background:rgba(15,10,26,0.78);color:#fff;border:1px solid rgba(255,255,255,0.18);border-radius:9999px;padding:6px 10px;font-size:12px;font-weight:600;cursor:pointer;backdrop-filter:blur(12px);";
  btn.addEventListener("click", () => {
    const next = prompt("Enter your Sonix Server URL (e.g. https://sonix-api.onrender.com):", getServer());
    if (next !== null) {
      localStorage.setItem(SERVER_KEY, next.trim().replace(/\/+$/, ""));
      window.location.reload();
    }
  });
  document.addEventListener("DOMContentLoaded", () => document.body.appendChild(btn));
  if (document.readyState !== "loading") document.body.appendChild(btn);
})();
