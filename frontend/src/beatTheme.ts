// Sonix Corner-to-Corner Liquid Flux (Exact sub-bass kick lock, zero lag)
(function initSonixTheme() {
  if (typeof window === "undefined" || (window as any).__sonixThemeLoaded) return;
  (window as any).__sonixThemeLoaded = true;

  const STORAGE_KEY = "sonix_custom_theme_v6";
  const DEFAULT_THEME = {
    color1: "#9333ea", // Purple
    color2: "#ec4899", // Pink
    blur: 60,
    sensitivity: 1.0,
  };

  let theme = { ...DEFAULT_THEME };
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) theme = { ...DEFAULT_THEME, ...JSON.parse(saved) };
  } catch {}

  const saveTheme = () => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(theme)); } catch {}
  };

  const hexToRgb = (hex: string): [number, number, number] => {
    const clean = hex.replace("#", "");
    const num = parseInt(clean.length === 3 ? clean.split("").map(c => c + c).join("") : clean, 16);
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  };

  // --- ZERO-LAG SUB-BASS AUDIO TAP (2048 FFT = 23Hz per bin) ---
  let activeAnalyser: AnalyserNode | null = null;
  let freqData: Uint8Array | null = null;
  let ownCtx: AudioContext | null = null;
  const hookedElements = new WeakSet<HTMLMediaElement>();
  const tappedNodes = new WeakSet<AudioNode>();

  const attachAnalyserToContext = (ctx: BaseAudioContext): AnalyserNode => {
    if ((ctx as any).__sonixAnalyser) return (ctx as any).__sonixAnalyser;
    const an = ctx.createAnalyser();
    an.fftSize = 2048;
    an.smoothingTimeConstant = 0.0;
    (ctx as any).__sonixAnalyser = an;
    activeAnalyser = an;
    freqData = new Uint8Array(an.frequencyBinCount);
    return an;
  };

  const origConnect: (...args: any[]) => any = AudioNode.prototype.connect as any;
  (AudioNode.prototype as any).connect = function (destination: any, ...rest: any[]) {
    try {
      if (
        destination &&
        this.context &&
        destination === this.context.destination &&
        !(this instanceof AnalyserNode) &&
        !tappedNodes.has(this)
      ) {
        tappedNodes.add(this);
        const an = attachAnalyserToContext(this.context);
        origConnect.call(this, an);
      }
    } catch {}
    return origConnect.apply(this, [destination, ...rest]);
  };

  const hookMediaElement = (el: HTMLMediaElement) => {
    if (hookedElements.has(el)) {
      if (ownCtx && ownCtx.state === "suspended") ownCtx.resume().catch(() => {});
      return;
    }
    setTimeout(() => {
      if (activeAnalyser || hookedElements.has(el)) return;
      try {
        const Ctx = window.AudioContext || (window as any).webkitAudioContext;
        if (!ownCtx) ownCtx = new Ctx();
        if (ownCtx.state === "suspended") ownCtx.resume().catch(() => {});
        const an = attachAnalyserToContext(ownCtx);
        const src = ownCtx.createMediaElementSource(el);
        origConnect.call(src, an);
        origConnect.call(an, ownCtx.destination);
        hookedElements.add(el);
      } catch {}
    }, 60);
  };

  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args: any[]) {
    hookMediaElement(this);
    return origPlay.apply(this, args as []);
  };
  document.addEventListener("play", (e) => {
    if (e.target instanceof HTMLMediaElement) hookMediaElement(e.target);
  }, true);

  // --- CANVAS & THEME UI ---
  const style = document.createElement("style");
  style.textContent = `
    html, body {
      background: #07040e !important;
      overflow-x: hidden;
    }
    #sonix-water-canvas {
      position: fixed;
      inset: 0;
      width: 100vw;
      height: 100vh;
      z-index: 50;
      pointer-events: none;
      mix-blend-mode: screen;
      will-change: filter;
    }
    #sonix-theme-btn {
      position: fixed;
      top: 14px;
      right: 16px;
      z-index: 9999;
      background: rgba(15, 10, 26, 0.78);
      color: #fff;
      border: 1px solid rgba(255, 255, 255, 0.18);
      border-radius: 9999px;
      padding: 6px 12px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      backdrop-filter: blur(12px);
    }
    #sonix-theme-btn:hover { border-color: rgba(255, 255, 255, 0.45); }
    #sonix-theme-panel {
      position: fixed;
      top: 52px;
      right: 16px;
      z-index: 9999;
      width: 248px;
      padding: 14px;
      border-radius: 14px;
      background: rgba(14, 10, 24, 0.92);
      border: 1px solid rgba(255, 255, 255, 0.15);
      backdrop-filter: blur(20px);
      color: #f4f4f5;
      font-family: system-ui, sans-serif;
      font-size: 12px;
      display: none;
      flex-direction: column;
      gap: 10px;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
    }
    #sonix-theme-panel.open { display: flex; }
    .sonix-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .sonix-presets { display: flex; gap: 6px; flex-wrap: wrap; }
    .sonix-preset {
      width: 24px; height: 24px; border-radius: 9999px; cursor: pointer;
      border: 2px solid rgba(255,255,255,0.28);
    }
    #sx-meter-wrap {
      width: 100%; height: 6px; border-radius: 9999px;
      background: rgba(255,255,255,0.1); overflow: hidden;
    }
    #sx-meter-bar {
      height: 100%; width: 0%; border-radius: 9999px;
      background: linear-gradient(90deg, #9333ea, #ec4899);
    }
  `;
  document.head.appendChild(style);

  const canvas = document.createElement("canvas");
  canvas.id = "sonix-water-canvas";
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d")!;

  const resize = () => {
    canvas.width = Math.max(320, Math.floor(window.innerWidth * 0.35));
    canvas.height = Math.max(180, Math.floor(window.innerHeight * 0.35));
  };
  resize();
  window.addEventListener("resize", resize);

  const btn = document.createElement("button");
  btn.id = "sonix-theme-btn";
  btn.textContent = "🎨 Theme";

  const panel = document.createElement("div");
  panel.id = "sonix-theme-panel";
  panel.innerHTML = `
    <div class="sonix-row">
      <span style="font-weight:700;font-size:13px;">Sonix Water Flux</span>
      <span id="sx-beat-dot" style="width:9px;height:9px;border-radius:9999px;background:#52525b;"></span>
    </div>
    <div id="sx-meter-wrap"><div id="sx-meter-bar"></div></div>
    <div class="sonix-row">
      <label>Color 1</label>
      <input id="sx-c1" type="color" value="${theme.color1}" />
    </div>
    <div class="sonix-row">
      <label>Color 2</label>
      <input id="sx-c2" type="color" value="${theme.color2}" />
    </div>
    <div class="sonix-row">
      <label>Blur</label>
      <input id="sx-blur" type="range" min="25" max="110" value="${theme.blur}" style="width:120px;" />
    </div>
    <div class="sonix-row">
      <label>Beat React</label>
      <input id="sx-sens" type="range" min="0" max="2" step="0.1" value="${theme.sensitivity}" style="width:120px;" />
    </div>
    <div class="sonix-presets" id="sx-presets"></div>
  `;
  document.body.append(btn, panel);
  btn.addEventListener("click", () => {
    document.getElementById("sonix-pl-drawer")?.classList.remove("open");
    panel.classList.toggle("open");
  });

  const beatDot = panel.querySelector("#sx-beat-dot") as HTMLSpanElement;
  const meterBar = panel.querySelector("#sx-meter-bar") as HTMLDivElement;
  const c1Input = panel.querySelector("#sx-c1") as HTMLInputElement;
  const c2Input = panel.querySelector("#sx-c2") as HTMLInputElement;
  const blurInput = panel.querySelector("#sx-blur") as HTMLInputElement;
  const sensInput = panel.querySelector("#sx-sens") as HTMLInputElement;
  const presetsBox = panel.querySelector("#sx-presets") as HTMLDivElement;

  const PRESETS = [
    ["#9333ea", "#ec4899"], // Purple & Pink (Default)
    ["#ef4444", "#f97316"], // Crimson & Orange
    ["#3b82f6", "#06b6d4"], // Electric Blue & Cyan
    ["#10b981", "#84cc16"], // Emerald & Lime
    ["#f43f5e", "#a855f7"], // Rose & Violet
  ];

  PRESETS.forEach(([p1, p2]) => {
    const dot = document.createElement("button");
    dot.className = "sonix-preset";
    dot.style.background = `linear-gradient(135deg, ${p1}, ${p2})`;
    dot.addEventListener("click", () => {
      theme.color1 = p1; theme.color2 = p2;
      c1Input.value = p1; c2Input.value = p2;
      meterBar.style.background = `linear-gradient(90deg, ${p1}, ${p2})`;
      saveTheme();
    });
    presetsBox.appendChild(dot);
  });

  c1Input.addEventListener("input", () => { theme.color1 = c1Input.value; saveTheme(); });
  c2Input.addEventListener("input", () => { theme.color2 = c2Input.value; saveTheme(); });
  blurInput.addEventListener("input", () => { theme.blur = Number(blurInput.value); saveTheme(); });
  sensInput.addEventListener("input", () => { theme.sensitivity = Number(sensInput.value); saveTheme(); });

  // --- 8 FLUID CURRENTS COVERING ALL 4 CORNERS + FULL SCREEN ---
  const currents = [
    { bx: 0.08, by: 0.08, ax: 0.24, ay: 0.22, fx: 0.42, fy: 0.35, px: 0.0, py: 0.8, r: 0.52, useC2: false },
    { bx: 0.92, by: 0.08, ax: 0.24, ay: 0.22, fx: 0.37, fy: 0.46, px: 1.7, py: 2.3, r: 0.52, useC2: true  },
    { bx: 0.08, by: 0.92, ax: 0.24, ay: 0.22, fx: 0.45, fy: 0.33, px: 3.1, py: 1.1, r: 0.52, useC2: true  },
    { bx: 0.92, by: 0.92, ax: 0.24, ay: 0.22, fx: 0.34, fy: 0.44, px: 4.5, py: 3.6, r: 0.52, useC2: false },
    { bx: 0.50, by: 0.50, ax: 0.48, ay: 0.46, fx: 0.31, fy: 0.23, px: 0.5, py: 1.9, r: 0.46, useC2: false },
    { bx: 0.50, by: 0.50, ax: 0.48, ay: 0.46, fx: 0.26, fy: 0.36, px: 2.8, py: 0.4, r: 0.46, useC2: true  },
    { bx: 0.50, by: 0.50, ax: 0.46, ay: 0.48, fx: 0.39, fy: 0.28, px: 4.1, py: 2.7, r: 0.40, useC2: true  },
    { bx: 0.50, by: 0.50, ax: 0.46, ay: 0.48, fx: 0.22, fy: 0.33, px: 1.3, py: 4.9, r: 0.40, useC2: false },
  ];

  interface BeatWave {
    x: number;
    y: number;
    vx: number;
    vy: number;
    life: number;
    maxR: number;
    useC2: boolean;
  }
  const waves: BeatWave[] = [];

  let bassFloor = 0;
  let beatEnv = 0;
  let prevHit = 0;
  let lastWaveTime = 0;
  let flowTime = 0;
  let flowSpeed = 1.0;
  let waveToggle = false;
  let lastTime = performance.now();

  function animate(now: number) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    let hit = 0;
    if (activeAnalyser && freqData) {
      activeAnalyser.getByteFrequencyData(freqData as any);
      let sum = 0;
      for (let i = 1; i <= 5; i++) sum += freqData[i] / 255;
      const subBass = sum / 5;

      bassFloor = bassFloor * 0.90 + subBass * 0.10;
      const transient = Math.max(0, subBass - bassFloor * 0.94);

      if (theme.sensitivity > 0) {
        hit = Math.min(1.0, Math.pow(transient * 4.4 * theme.sensitivity, 1.35));
      }

      meterBar.style.width = `${Math.round(hit * 100)}%`;

      if (hit > beatEnv) {
        beatEnv = beatEnv * 0.12 + hit * 0.88;
      } else {
        beatEnv *= Math.pow(0.012, dt);
      }

      const risingEdge = hit - prevHit;
      prevHit = hit;

      if (risingEdge > 0.18 && hit > 0.28 && now - lastWaveTime > 170) {
        lastWaveTime = now;
        flowSpeed = Math.min(4.2, flowSpeed + 2.2 * hit);

        const w = canvas.width;
        const h = canvas.height;
        const ang = Math.random() * Math.PI * 2;
        waveToggle = !waveToggle;

        waves.push({
          x: (0.08 + Math.random() * 0.84) * w,
          y: (0.08 + Math.random() * 0.84) * h,
          vx: Math.cos(ang) * w * 0.28,
          vy: Math.sin(ang) * h * 0.28,
          life: 1.0,
          maxR: Math.max(w, h) * (0.34 + 0.18 * hit),
          useC2: waveToggle,
        });
        if (waves.length > 10) waves.shift();

        beatDot.style.background = theme.color2;
      } else if (beatEnv < 0.15) {
        beatDot.style.background = "#52525b";
      }
    } else {
      beatEnv *= Math.pow(0.05, dt);
    }

    flowSpeed += (1.0 - flowSpeed) * (dt * 5.0);
    flowTime += dt * 0.62 * flowSpeed;

    const w = canvas.width;
    const h = canvas.height;
    const maxDim = Math.max(w, h);
    const [r1, g1, b1] = hexToRgb(theme.color1);
    const [r2, g2, b2] = hexToRgb(theme.color2);

    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = "lighter";

    for (let i = 0; i < currents.length; i++) {
      const c = currents[i];
      const cx = (c.bx + c.ax * Math.sin(flowTime * c.fx + c.px)) * w;
      const cy = (c.by + c.ay * Math.cos(flowTime * c.fy + c.py)) * h;
      const rad = maxDim * c.r * (1.0 + beatEnv * 0.16);

      const [r, g, bl] = c.useC2 ? [r2, g2, b2] : [r1, g1, b1];
      const alpha = 0.14 + beatEnv * 0.14;

      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      grad.addColorStop(0, `rgba(${r}, ${g}, ${bl}, ${alpha.toFixed(3)})`);
      grad.addColorStop(0.55, `rgba(${r}, ${g}, ${bl}, ${(alpha * 0.45).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${r}, ${g}, ${bl}, 0)`);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let i = waves.length - 1; i >= 0; i--) {
      const d = waves[i];
      d.life -= dt * 2.6;
      if (d.life <= 0) {
        waves.splice(i, 1);
        continue;
      }
      d.x += d.vx * dt;
      d.y += d.vy * dt;

      const progress = 1.0 - d.life;
      const rad = d.maxR * (0.25 + progress * 0.85);
      const alpha = d.life * 0.24;
      const [r, g, bl] = d.useC2 ? [r2, g2, b2] : [r1, g1, b1];

      const grad = ctx.createRadialGradient(d.x, d.y, 0, d.x, d.y, rad);
      grad.addColorStop(0, `rgba(${r}, ${g}, ${bl}, ${alpha.toFixed(3)})`);
      grad.addColorStop(0.5, `rgba(${r}, ${g}, ${bl}, ${(alpha * 0.4).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${r}, ${g}, ${bl}, 0)`);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(d.x, d.y, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    const liveBlur = Math.round(theme.blur + beatEnv * 28);
    canvas.style.filter = `blur(${liveBlur}px)`;

    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
})();
