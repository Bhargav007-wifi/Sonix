// Sonix Playlists v2: Secret Device ID Ownership + Collaborator Invite Codes
(function initSonixPlaylists() {
  if (typeof window === "undefined" || (window as any).__sonixPlaylistsLoaded) return;
  (window as any).__sonixPlaylistsLoaded = true;

  // Optional: Paste your free Supabase details here later for live multi-user sync
  const SUPABASE_URL = "";
  const SUPABASE_ANON_KEY = "";
  const USE_CLOUD = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

  interface Track {
    id: string;
    title: string;
    artist: string;
    cover: string;
    duration?: number;
  }

  interface Collaborator {
    id: string;
    name: string;
  }

  interface Playlist {
    id: string;
    name: string;
    owner_id: string;
    owner: string;
    is_public: boolean;
    collab_code: string;
    collaborators: Collaborator[];
    tracks: Track[];
    created_at: string;
  }

  const USER_ID_KEY = "sonix_secret_uid_v2";
  const USER_NAME_KEY = "sonix_username_v1";
  const DATA_KEY = "sonix_playlists_v1";

  const makeUid = () => {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return "uid_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 12);
  };

  const makeInviteCode = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let out = "SX-";
    for (let i = 0; i < 6; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  };

  // Permanent secret device ID (cannot be spoofed by renaming @username)
  let myUserId = localStorage.getItem(USER_ID_KEY) || "";
  if (!myUserId) {
    myUserId = makeUid();
    localStorage.setItem(USER_ID_KEY, myUserId);
  }

  let username = localStorage.getItem(USER_NAME_KEY) || "";
  if (!username) {
    username = "user_" + Math.floor(1000 + Math.random() * 9000);
    localStorage.setItem(USER_NAME_KEY, username);
  }

  const trackCatalog = new Map<string, Track>();
  let currentTrack: Track | null = null;
  let pendingAddTrack: Track | null = null;
  let activeAudioEl: HTMLAudioElement | null = null;
  let activeQueue: Track[] = [];
  let activeQueueIndex = -1;

  (window as any).__sonixAddTrackToPlaylist = (raw: {
    id: string;
    title: string;
    artist: string;
    cover?: string;
    duration?: number;
  }) => {
    if (!raw?.id) return;
    const t: Track = {
      id: String(raw.id),
      title: String(raw.title || "Untitled Track"),
      artist: String(raw.artist || "Unknown Artist"),
      cover: String(raw.cover || ""),
      duration: Number(raw.duration || 0),
    };
    trackCatalog.set(t.id, t);
    pendingAddTrack = t;
    document.getElementById("sonix-theme-panel")?.classList.remove("open");
    activeTab = "mine";
    selectedPlaylistId = null;
    drawer.classList.add("open");
    renderDrawer();
  };

  const origFetch = window.fetch.bind(window);
  window.fetch = async (...args: Parameters<typeof fetch>) => {
    const res = await origFetch(...args);
    try {
      const url = typeof args[0] === "string" ? args[0] : (args[0] as Request).url;
      if (url.includes("/search")) {
        const clone = res.clone();
        clone.json().then((data: any) => {
          const list = Array.isArray(data?.tracks) ? data.tracks : [];
          list.forEach((t: any) => {
            if (t?.id) {
              trackCatalog.set(t.id, {
                id: String(t.id),
                title: String(t.title || "Unknown Title"),
                artist: String(t.artist || "Unknown Artist"),
                cover: String(t.cover || ""),
                duration: Number(t.duration || 0),
              });
            }
          });
        }).catch(() => {});
      }
    } catch {}
    return res;
  };

  const detectCurrentTrack = (el: HTMLMediaElement) => {
    if (el instanceof HTMLAudioElement) activeAudioEl = el;
    const src = el.currentSrc || el.src || "";
    const match = src.match(/\/(?:stream|audio)\/([A-Za-z0-9_-]{6,})/);
    if (match) {
      const id = match[1];
      currentTrack = trackCatalog.get(id) || {
        id,
        title: `Track (${id})`,
        artist: "Sonix Stream",
        cover: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      };
      renderDrawer();
    }
  };

  document.addEventListener("play", (e) => {
    if (e.target instanceof HTMLMediaElement) detectCurrentTrack(e.target);
  }, true);

  // Normalize & migrate older local playlists safely
  const normalizePlaylist = (raw: any): Playlist => {
    const rawCollabs = Array.isArray(raw.collaborators) ? raw.collaborators : [];
    const collaborators: Collaborator[] = rawCollabs.map((c: any) =>
      typeof c === "string" ? { id: "legacy_" + c, name: c } : { id: String(c.id), name: String(c.name) }
    );
    const ownerName = String(raw.owner || "unknown");
    const migratedOwnerId =
      raw.owner_id ||
      (ownerName.toLowerCase() === username.toLowerCase() ? myUserId : "legacy_owner_" + ownerName);

    return {
      id: String(raw.id || "pl_" + Date.now()),
      name: String(raw.name || "Untitled"),
      owner_id: String(migratedOwnerId),
      owner: ownerName,
      is_public: Boolean(raw.is_public),
      collab_code: String(raw.collab_code || makeInviteCode()),
      collaborators,
      tracks: Array.isArray(raw.tracks) ? raw.tracks : [],
      created_at: String(raw.created_at || new Date().toISOString()),
    };
  };

  const loadLocal = (): Playlist[] => {
    try {
      const raw = localStorage.getItem(DATA_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.map(normalizePlaylist);
      }
    } catch {}
    return [
      {
        id: "demo-night-drive",
        name: "Late Night Flux",
        owner_id: "sonix_official_id",
        owner: "sonix_official",
        is_public: true,
        collab_code: "SX-DEMO01",
        collaborators: [],
        tracks: [],
        created_at: new Date().toISOString(),
      },
    ];
  };

  let playlists: Playlist[] = loadLocal();

  const saveLocal = () => {
    try { localStorage.setItem(DATA_KEY, JSON.stringify(playlists)); } catch {}
  };
  saveLocal();

  const cloudHeaders = () => ({
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    "Content-Type": "application/json",
    Prefer: "return=representation",
  });

  const syncFromCloud = async () => {
    if (!USE_CLOUD) return;
    try {
      const res = await origFetch(`${SUPABASE_URL}/rest/v1/playlists?select=*&order=created_at.desc`, {
        headers: cloudHeaders(),
      });
      if (res.ok) {
        const data = await res.json();
        playlists = Array.isArray(data) ? data.map(normalizePlaylist) : [];
        saveLocal();
        renderDrawer();
      }
    } catch {}
  };

  const savePlaylist = async (pl: Playlist, isNew = false) => {
    if (isNew) {
      playlists.unshift(pl);
    } else {
      playlists = playlists.map((p) => (p.id === pl.id ? pl : p));
    }
    saveLocal();
    renderDrawer();

    if (USE_CLOUD) {
      try {
        if (isNew) {
          await origFetch(`${SUPABASE_URL}/rest/v1/playlists`, {
            method: "POST",
            headers: cloudHeaders(),
            body: JSON.stringify(pl),
          });
        } else {
          await origFetch(`${SUPABASE_URL}/rest/v1/playlists?id=eq.${encodeURIComponent(pl.id)}`, {
            method: "PATCH",
            headers: cloudHeaders(),
            body: JSON.stringify({
              name: pl.name,
              owner: pl.owner,
              is_public: pl.is_public,
              collab_code: pl.collab_code,
              collaborators: pl.collaborators,
              tracks: pl.tracks,
            }),
          });
        }
      } catch {}
    }
  };

  const deletePlaylist = async (id: string) => {
    playlists = playlists.filter((p) => p.id !== id);
    if (selectedPlaylistId === id) selectedPlaylistId = null;
    saveLocal();
    renderDrawer();

    if (USE_CLOUD) {
      try {
        await origFetch(`${SUPABASE_URL}/rest/v1/playlists?id=eq.${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: cloudHeaders(),
        });
      } catch {}
    }
  };

  // Ownership & collab checks use the SECRET DEVICE ID, never the display name
  const isOwnerOf = (pl: Playlist) => pl.owner_id === myUserId;
  const isCollabOf = (pl: Playlist) => pl.collaborators.some((c) => c.id === myUserId);
  const canEdit = (pl: Playlist) => isOwnerOf(pl) || isCollabOf(pl);

  const playTrackFromList = (list: Track[], index: number) => {
    const track = list[index];
    if (!track) return;
    activeQueue = list;
    activeQueueIndex = index;
    currentTrack = track;

    if (!activeAudioEl) {
      activeAudioEl = document.querySelector("audio") || new Audio();
      activeAudioEl.crossOrigin = "anonymous";
      activeAudioEl.addEventListener("ended", () => {
        if (activeQueueIndex >= 0 && activeQueueIndex + 1 < activeQueue.length) {
          playTrackFromList(activeQueue, activeQueueIndex + 1);
        }
      });
    }
    const params = new URLSearchParams();
    if (track.title) params.set("title", track.title);
    if (track.artist) params.set("artist", track.artist);
    if (track.duration && track.duration > 0) params.set("duration", String(Math.round(track.duration)));
    const qs = params.toString();
    activeAudioEl.src = `/api/stream/${encodeURIComponent(track.id)}${qs ? `?${qs}` : ""}`;
    activeAudioEl.play().catch(() => {});
    renderDrawer();
  };

  const style = document.createElement("style");
  style.textContent = `
    #sonix-pl-btn {
      position: fixed;
      top: 14px;
      right: 112px;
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
    #sonix-pl-btn:hover { border-color: rgba(255, 255, 255, 0.45); }
    #sonix-pl-drawer {
      position: fixed;
      top: 52px;
      right: 16px;
      bottom: 20px;
      width: 344px;
      max-width: calc(100vw - 32px);
      z-index: 9998;
      border-radius: 16px;
      background: rgba(13, 10, 22, 0.94);
      border: 1px solid rgba(255, 255, 255, 0.14);
      backdrop-filter: blur(22px);
      color: #f4f4f5;
      font-family: system-ui, sans-serif;
      font-size: 12px;
      display: none;
      flex-direction: column;
      overflow: hidden;
      box-shadow: 0 18px 42px rgba(0, 0, 0, 0.65);
    }
    #sonix-pl-drawer.open { display: flex; }
    .sx-pl-head {
      padding: 12px 14px;
      border-bottom: 1px solid rgba(255,255,255,0.1);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .sx-tabs { display: flex; gap: 6px; }
    .sx-tab {
      flex: 1; padding: 6px 8px; border-radius: 8px; border: none; cursor: pointer;
      background: rgba(255,255,255,0.07); color: #d4d4d8; font-weight: 600; font-size: 12px;
    }
    .sx-tab.active { background: linear-gradient(135deg, #9333ea, #ec4899); color: #fff; }
    .sx-pl-body { flex: 1; overflow-y: auto; padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }
    .sx-card {
      background: rgba(255,255,255,0.05);
      border: 1px solid rgba(255,255,255,0.08);
      border-radius: 12px;
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .sx-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .sx-input {
      flex: 1; background: rgba(0,0,0,0.35); border: 1px solid rgba(255,255,255,0.15);
      border-radius: 8px; padding: 6px 8px; color: #fff; font-size: 12px; outline: none;
    }
    .sx-btn {
      background: rgba(255,255,255,0.1); color: #fff; border: 1px solid rgba(255,255,255,0.14);
      border-radius: 8px; padding: 5px 9px; font-size: 11px; font-weight: 600; cursor: pointer;
    }
    .sx-btn:hover { background: rgba(255,255,255,0.18); }
    .sx-btn-accent { background: linear-gradient(135deg, #9333ea, #ec4899); border: none; }
    .sx-pill {
      font-size: 10px; padding: 2px 7px; border-radius: 9999px;
      background: rgba(147,51,234,0.28); color: #e9d5ff;
    }
    .sx-code-box {
      font-family: ui-monospace, Consolas, monospace;
      font-size: 12px; font-weight: 700; letter-spacing: 0.08em;
      padding: 4px 8px; border-radius: 6px;
      background: rgba(147,51,234,0.2); border: 1px dashed rgba(236,72,153,0.5); color: #f5d0fe;
    }
    .sx-collab-chip {
      display: inline-flex; align-items: center; gap: 4px; font-size: 10px;
      padding: 2px 7px; border-radius: 9999px; background: rgba(236,72,153,0.22); color: #fbcfe8;
    }
    .sx-track {
      display: flex; align-items: center; gap: 8px; padding: 6px; border-radius: 8px;
      background: rgba(255,255,255,0.04); cursor: pointer;
    }
    .sx-track:hover { background: rgba(255,255,255,0.1); }
    .sx-track img { width: 32px; height: 32px; border-radius: 6px; object-fit: cover; }
  `;
  document.head.appendChild(style);

  const btn = document.createElement("button");
  btn.id = "sonix-pl-btn";
  btn.textContent = "🎵 Playlists";

  const drawer = document.createElement("div");
  drawer.id = "sonix-pl-drawer";
  document.body.append(btn, drawer);

  let activeTab: "mine" | "discover" = "mine";
  let selectedPlaylistId: string | null = null;
  let searchResults: Track[] = [];

  btn.addEventListener("click", () => {
    document.getElementById("sonix-theme-panel")?.classList.remove("open");
    drawer.classList.toggle("open");
    if (drawer.classList.contains("open")) {
      syncFromCloud();
      renderDrawer();
    }
  });

  function renderDrawer() {
    const selected = playlists.find((p) => p.id === selectedPlaylistId) || null;
    const myPlaylists = playlists.filter((p) => canEdit(p));
    const publicPlaylists = playlists.filter((p) => p.is_public);

    drawer.innerHTML = "";

    const head = document.createElement("div");
    head.className = "sx-pl-head";
    head.innerHTML = `
      <div class="sx-row">
        <span style="font-weight:700;font-size:13px;">Sonix Playlists ${USE_CLOUD ? "☁️" : "💻"}</span>
        <button id="sx-user-btn" class="sx-btn" title="Change display name (keeps your ownership!)">@${username}</button>
      </div>
      <div class="sx-tabs">
        <button id="sx-tab-mine" class="sx-tab ${activeTab === "mine" ? "active" : ""}">My Playlists (${myPlaylists.length})</button>
        <button id="sx-tab-disc" class="sx-tab ${activeTab === "discover" ? "active" : ""}">Discover (${publicPlaylists.length})</button>
      </div>
    `;
    drawer.appendChild(head);

    // Renaming updates your display name across all playlists you own/collab on without losing access
    head.querySelector("#sx-user-btn")?.addEventListener("click", () => {
      const next = prompt("Change your display @username (your secret ID keeps all your playlists safe):", username);
      if (next && next.trim()) {
        username = next.trim().replace(/^@/, "").replace(/\s+/g, "_");
        localStorage.setItem(USER_NAME_KEY, username);
        playlists.forEach((pl) => {
          let changed = false;
          const updated = { ...pl };
          if (pl.owner_id === myUserId && pl.owner !== username) {
            updated.owner = username;
            changed = true;
          }
          if (pl.collaborators.some((c) => c.id === myUserId)) {
            updated.collaborators = pl.collaborators.map((c) =>
              c.id === myUserId ? { ...c, name: username } : c
            );
            changed = true;
          }
          if (changed) savePlaylist(updated);
        });
        renderDrawer();
      }
    });

    head.querySelector("#sx-tab-mine")?.addEventListener("click", () => {
      activeTab = "mine"; selectedPlaylistId = null; renderDrawer();
    });
    head.querySelector("#sx-tab-disc")?.addEventListener("click", () => {
      activeTab = "discover"; selectedPlaylistId = null; syncFromCloud(); renderDrawer();
    });

    const body = document.createElement("div");
    body.className = "sx-pl-body";
    drawer.appendChild(body);

    // DETAIL VIEW
    if (selected) {
      const editable = canEdit(selected);
      const isOwner = isOwnerOf(selected);

      const topBar = document.createElement("div");
      topBar.className = "sx-row";
      topBar.innerHTML = `
        <button id="sx-back" class="sx-btn">← Back</button>
        <div style="display:flex;gap:6px;">
          ${selected.tracks.length ? `<button id="sx-play-all" class="sx-btn sx-btn-accent">▶ Play All</button>` : ""}
          ${isOwner ? `<button id="sx-del-pl" class="sx-btn" style="color:#fda4af;">Delete</button>` : ""}
        </div>
      `;
      body.appendChild(topBar);
      topBar.querySelector("#sx-back")?.addEventListener("click", () => { selectedPlaylistId = null; searchResults = []; renderDrawer(); });
      topBar.querySelector("#sx-play-all")?.addEventListener("click", () => playTrackFromList(selected.tracks, 0));
      topBar.querySelector("#sx-del-pl")?.addEventListener("click", () => {
        if (confirm(`Delete "${selected.name}"?`)) deletePlaylist(selected.id);
      });

      const info = document.createElement("div");
      info.className = "sx-card";
      info.innerHTML = `
        <div class="sx-row">
          <strong style="font-size:14px;">${selected.name}</strong>
          <button id="sx-priv-toggle" class="sx-btn" ${!isOwner ? "disabled" : ""}>
            ${selected.is_public ? "🌐 Public" : "🔒 Private"}
          </button>
        </div>
        <div style="color:#a1a1aa;font-size:11px;">
          Owner: @${selected.owner} · ${selected.tracks.length} songs
        </div>
        <div id="sx-collab-list" style="display:flex;flex-wrap:wrap;gap:5px;align-items:center;"></div>
      `;
      body.appendChild(info);

      const collabList = info.querySelector("#sx-collab-list") as HTMLDivElement;
      if (!selected.collaborators.length) {
        collabList.innerHTML = `<span style="color:#71717a;font-size:11px;">Collaborators: None</span>`;
      } else {
        selected.collaborators.forEach((c) => {
          const chip = document.createElement("span");
          chip.className = "sx-collab-chip";
          chip.innerHTML = `@${c.name}${isOwner ? ` <span style="cursor:pointer;font-weight:700;" title="Remove">×</span>` : ""}`;
          if (isOwner) {
            chip.querySelector("span")?.addEventListener("click", () => {
              savePlaylist({ ...selected, collaborators: selected.collaborators.filter((x) => x.id !== c.id) });
            });
          }
          collabList.appendChild(chip);
        });
      }

      if (isOwner) {
        info.querySelector("#sx-priv-toggle")?.addEventListener("click", () => {
          savePlaylist({ ...selected, is_public: !selected.is_public });
        });

        // Collaborator Invite Code bar (only visible to owner)
        const inviteRow = document.createElement("div");
        inviteRow.className = "sx-row";
        inviteRow.style.marginTop = "4px";
        inviteRow.innerHTML = `
          <span style="font-size:11px;color:#d4d4d8;">Invite Code:</span>
          <span class="sx-code-box">${selected.collab_code}</span>
          <button id="sx-copy-code" class="sx-btn">Copy</button>
          <button id="sx-reset-code" class="sx-btn" title="Generate new code">↻</button>
        `;
        info.appendChild(inviteRow);

        inviteRow.querySelector("#sx-copy-code")?.addEventListener("click", (e) => {
          const b = e.currentTarget as HTMLButtonElement;
          navigator.clipboard?.writeText(selected.collab_code).catch(() => {});
          b.textContent = "Copied!";
          setTimeout(() => (b.textContent = "Copy"), 1200);
        });
        inviteRow.querySelector("#sx-reset-code")?.addEventListener("click", () => {
          savePlaylist({ ...selected, collab_code: makeInviteCode() });
        });
      }

      if (editable) {
        const addBox = document.createElement("div");
        addBox.className = "sx-card";
        if (currentTrack) {
          const addNow = document.createElement("button");
          addNow.className = "sx-btn sx-btn-accent";
          addNow.textContent = `+ Add Playing: ${currentTrack.title.slice(0, 28)}`;
          addNow.addEventListener("click", () => {
            if (currentTrack && !selected.tracks.some((t) => t.id === currentTrack!.id)) {
              savePlaylist({ ...selected, tracks: [...selected.tracks, currentTrack] });
            }
          });
          addBox.appendChild(addNow);
        }

        const searchRow = document.createElement("div");
        searchRow.className = "sx-row";
        searchRow.innerHTML = `
          <input id="sx-add-q" class="sx-input" placeholder="Search a song to add..." />
          <button id="sx-add-go" class="sx-btn">Search</button>
        `;
        addBox.appendChild(searchRow);

        const doSearch = async () => {
          const q = (searchRow.querySelector("#sx-add-q") as HTMLInputElement).value.trim();
          if (!q) return;
          try {
            const res = await origFetch(`/api/search?q=${encodeURIComponent(q)}&limit=5`);
            const data = await res.json();
            searchResults = data.tracks || [];
            renderDrawer();
          } catch {}
        };
        searchRow.querySelector("#sx-add-go")?.addEventListener("click", doSearch);
        searchRow.querySelector("#sx-add-q")?.addEventListener("keydown", (e: any) => {
          if (e.key === "Enter") doSearch();
        });

        if (searchResults.length) {
          searchResults.forEach((t) => {
            const row = document.createElement("div");
            row.className = "sx-track";
            row.innerHTML = `
              <img src="${t.cover || ""}" />
              <div style="flex:1;min-width:0;">
                <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600;">${t.title}</div>
                <div style="font-size:10px;color:#a1a1aa;">${t.artist}</div>
              </div>
              <button class="sx-btn sx-btn-accent">+ Add</button>
            `;
            row.querySelector("button")?.addEventListener("click", () => {
              if (!selected.tracks.some((x) => x.id === t.id)) {
                savePlaylist({ ...selected, tracks: [...selected.tracks, t] });
              }
            });
            addBox.appendChild(row);
          });
        }
        body.appendChild(addBox);
      }

      if (!selected.tracks.length) {
        const empty = document.createElement("div");
        empty.style.cssText = "color:#71717a;text-align:center;padding:18px 0;";
        empty.textContent = "No songs yet. Search above or play a song to add it!";
        body.appendChild(empty);
      } else {
        selected.tracks.forEach((t, idx) => {
          const row = document.createElement("div");
          row.className = "sx-track";
          row.innerHTML = `
            <img src="${t.cover || ""}" />
            <div style="flex:1;min-width:0;">
              <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600;">${t.title}</div>
              <div style="font-size:10px;color:#a1a1aa;">${t.artist}</div>
            </div>
            ${editable ? `<button class="sx-btn" style="padding:3px 6px;">✕</button>` : ""}
          `;
          row.addEventListener("click", (e) => {
            if ((e.target as HTMLElement).tagName === "BUTTON") {
              savePlaylist({ ...selected, tracks: selected.tracks.filter((x) => x.id !== t.id) });
            } else {
              playTrackFromList(selected.tracks, idx);
            }
          });
          body.appendChild(row);
        });
      }
      return;
    }

    // MY PLAYLISTS TAB
    if (activeTab === "mine") {
      if (pendingAddTrack) {
        const pick = pendingAddTrack;
        const banner = document.createElement("div");
        banner.className = "sx-card";
        banner.style.borderColor = "rgba(34,211,238,0.45)";
        banner.style.background = "rgba(34,211,238,0.09)";
        banner.innerHTML = `
          <div class="sx-row">
            <span style="font-weight:700;color:#a5f3fc;font-size:11px;">Add to a playlist:</span>
            <button id="sx-cancel-pick" class="sx-btn" style="padding:2px 6px;">✕</button>
          </div>
          <div style="font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${pick.title}</div>
          <div style="font-size:10px;color:#a1a1aa;">${pick.artist} · Tap any playlist below to add</div>
        `;
        banner.querySelector("#sx-cancel-pick")?.addEventListener("click", () => {
          pendingAddTrack = null;
          renderDrawer();
        });
        body.appendChild(banner);
      }

      const createBox = document.createElement("div");
      createBox.className = "sx-card";
      createBox.innerHTML = `
        <div class="sx-row">
          <input id="sx-new-name" class="sx-input" placeholder="New playlist name..." />
          <button id="sx-create-btn" class="sx-btn sx-btn-accent">+ Create</button>
        </div>
        <label style="display:flex;align-items:center;gap:6px;font-size:11px;color:#d4d4d8;cursor:pointer;">
          <input id="sx-new-pub" type="checkbox" checked /> Make Public (discoverable by others)
        </label>
      `;
      body.appendChild(createBox);

      createBox.querySelector("#sx-create-btn")?.addEventListener("click", () => {
        const name = (createBox.querySelector("#sx-new-name") as HTMLInputElement).value.trim();
        const isPub = (createBox.querySelector("#sx-new-pub") as HTMLInputElement).checked;
        if (!name) return;
        const initialTracks = pendingAddTrack ? [pendingAddTrack] : [];
        pendingAddTrack = null;
        const pl: Playlist = {
          id: "pl_" + Date.now() + "_" + Math.floor(Math.random() * 1000),
          name,
          owner_id: myUserId,
          owner: username,
          is_public: isPub,
          collab_code: makeInviteCode(),
          collaborators: [],
          tracks: initialTracks,
          created_at: new Date().toISOString(),
        };
        selectedPlaylistId = pl.id;
        savePlaylist(pl, true);
      });

      // Join a friend's playlist as collaborator using their Invite Code
      const joinBox = document.createElement("div");
      joinBox.className = "sx-card";
      joinBox.innerHTML = `
        <div class="sx-row">
          <input id="sx-join-code" class="sx-input" placeholder="Join collab with code (SX-...)" />
          <button id="sx-join-btn" class="sx-btn">Join</button>
        </div>
      `;
      body.appendChild(joinBox);

      joinBox.querySelector("#sx-join-btn")?.addEventListener("click", async () => {
        const code = (joinBox.querySelector("#sx-join-code") as HTMLInputElement).value.trim().toUpperCase();
        if (!code) return;
        await syncFromCloud();
        const target = playlists.find((p) => p.collab_code.toUpperCase() === code);
        if (!target) {
          alert("No playlist found with that invite code.");
          return;
        }
        if (target.owner_id !== myUserId && !target.collaborators.some((c) => c.id === myUserId)) {
          await savePlaylist({
            ...target,
            collaborators: [...target.collaborators, { id: myUserId, name: username }],
          });
        }
        selectedPlaylistId = target.id;
        renderDrawer();
      });

      myPlaylists.forEach((pl) => {
        const card = document.createElement("div");
        card.className = "sx-card";
        card.style.cursor = "pointer";
        card.innerHTML = `
          <div class="sx-row">
            <strong>${pl.name}</strong>
            <span class="sx-pill">${pl.is_public ? "🌐 Public" : "🔒 Private"}</span>
          </div>
          <div style="font-size:11px;color:#a1a1aa;">
            ${pl.tracks.length} songs · ${isOwnerOf(pl) ? "Owner" : "Collaborator"}
          </div>
        `;
        card.addEventListener("click", () => {
          if (pendingAddTrack) {
            const pick = pendingAddTrack;
            pendingAddTrack = null;
            if (!pl.tracks.some((x) => x.id === pick.id)) {
              savePlaylist({ ...pl, tracks: [...pl.tracks, pick] });
            }
            selectedPlaylistId = pl.id;
            renderDrawer();
            return;
          }
          selectedPlaylistId = pl.id;
          renderDrawer();
        });
        body.appendChild(card);
      });
    } else {
      // DISCOVER TAB
      if (!publicPlaylists.length) {
        const empty = document.createElement("div");
        empty.style.cssText = "color:#71717a;text-align:center;padding:24px 0;";
        empty.textContent = "No public playlists found yet.";
        body.appendChild(empty);
      } else {
        publicPlaylists.forEach((pl) => {
          const card = document.createElement("div");
          card.className = "sx-card";
          card.style.cursor = "pointer";
          card.innerHTML = `
            <div class="sx-row">
              <strong>${pl.name}</strong>
              <span class="sx-pill">@${pl.owner}</span>
            </div>
            <div style="font-size:11px;color:#a1a1aa;">
              ${pl.tracks.length} songs ${pl.collaborators.length ? `· ${pl.collaborators.length} collab` : ""}
            </div>
          `;
          card.addEventListener("click", () => {
          if (pendingAddTrack) {
            const pick = pendingAddTrack;
            pendingAddTrack = null;
            if (!pl.tracks.some((x) => x.id === pick.id)) {
              savePlaylist({ ...pl, tracks: [...pl.tracks, pick] });
            }
            selectedPlaylistId = pl.id;
            renderDrawer();
            return;
          }
          selectedPlaylistId = pl.id;
          renderDrawer();
        });
          body.appendChild(card);
        });
      }
    }
  }
})();
