// Removes the leftover LAN Server badge from the corner without breaking React layout
(function hideLanServerWidget() {
  if (typeof window === "undefined" || (window as any).__sonixLanCleaner) return;
  (window as any).__sonixLanCleaner = true;

  const LAN_RE = /\blan\s*server\b|\bserver\s*(online|offline|connected|running)\b|\b192\.168\.\d+\.\d+|\b127\.0\.0\.1:\d+/i;
  const PROTECTED = new Set(["BODY", "HTML", "MAIN", "ASIDE", "HEADER", "NAV", "SECTION"]);

  const clean = () => {
    const all = document.querySelectorAll("#root *");
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      if (!(el instanceof HTMLElement)) continue;
      if (el.id.startsWith("sonix-") || el.closest("#sonix-pl-drawer, #sonix-theme-panel")) continue;

      const text = (el.textContent || "").trim();
      if (!text || text.length > 140 || !LAN_RE.test(text)) continue;

      let target: HTMLElement = el;
      for (let step = 0; step < 3; step++) {
        const parent = target.parentElement;
        if (!parent || parent.id === "root" || PROTECTED.has(parent.tagName)) break;
        const rect = parent.getBoundingClientRect();
        if (rect.width > 0 && rect.width <= 380 && rect.height > 0 && rect.height <= 160) {
          target = parent;
        } else {
          break;
        }
      }

      target.style.setProperty("display", "none", "important");
    }
  };

  const observer = new MutationObserver(() => clean());
  const start = () => {
    clean();
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
