/*
 * MusicPlyr
 * A small, dependency-free music player for a local library (library.js).
 * Plain script (no modules) so it also runs when index.html is opened from disk.
 */
(() => {
  "use strict";

  const USER_NAME = "Hossana";

  /* ---------- Library ---------- */
  const { tracks: TRACKS, albums: ALBUMS } = window.LIBRARY;
  const trackById = new Map(TRACKS.map((t) => [t.id, t]));
  const albumById = new Map(ALBUMS.map((a) => [a.id, a]));
  const albumTracks = (id) => TRACKS.filter((t) => t.album === id).sort((a, b) => a.no - b.no);

  /* ---------- Storage ---------- */
  const store = {
    get(key, fallback) {
      try {
        const v = localStorage.getItem("mp:" + key);
        return v === null ? fallback : JSON.parse(v);
      } catch (e) {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem("mp:" + key, JSON.stringify(value));
      } catch (e) {
        /* private mode or full: the app still works, it just forgets */
      }
    },
  };

  /* ---------- Helpers ---------- */
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const fmt = (sec) => {
    sec = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
    return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
  };
  const icon = (name, cls = "") => `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const artistsOf = (t) => t.artists.join(", ");
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const runtime = (list) => {
    const mins = Math.round(list.reduce((s, t) => s + t.duration, 0) / 60);
    return mins >= 60 ? `${Math.floor(mins / 60)} hr ${mins % 60} min` : `${mins} min`;
  };
  const shuffled = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const setLabel = (el, text) => {
    el.setAttribute("aria-label", text);
    el.title = text;
  };
  const setIcon = (el, name) => {
    const use = el.querySelector("use");
    if (use) use.setAttribute("href", "#i-" + name);
  };

  /* ---------- Elements ---------- */
  const audio = $("#audio");
  const app = $(".app");
  const content = $("#content");
  const main = $("#main");
  const view = $("#view");
  const shelf = $("#shelf");
  const queuePanel = $("#queue");
  const queueBody = $("#queueBody");
  const np = $("#np");
  const menu = $("#menu");
  const toastEl = $("#toast");
  const volumeEl = $("#volume");
  const muteBtn = $("#muteBtn");
  const themeBtn = $("#themeBtn");
  const shortcuts = $("#shortcuts");
  const miniLine = $("#miniLine");

  /* ---------- State ---------- */
  let keySeq = 0;
  const entry = (id, user = false) => ({ id, key: ++keySeq, user });

  const state = {
    queue: [], // [{ id, key, user }] in play order
    index: -1, // position of the current song in queue
    base: [], // the collection's own order, used when shuffle is switched off
    context: { key: "all", label: "All songs", href: "#/" },
    shuffle: !!store.get("shuffle", false),
    repeat: ["off", "all", "one"].includes(store.get("repeat")) ? store.get("repeat") : "off",
    liked: new Set(store.get("liked", []).filter((id) => trackById.has(id))),
    recent: store.get("recent", []).filter((id) => trackById.has(id)),
    volume: clamp(Number(store.get("volume", 0.8)) || 0, 0, 1),
    muted: !!store.get("muted", false),
    seeking: false,
    pendingSeek: 0,
    wantPlay: false,
    errors: 0,
    counted: false,
    lastSave: 0,
  };

  const current = () => {
    const e = state.queue[state.index];
    return e ? trackById.get(e.id) : null;
  };

  /* ---------- Collections ---------- */
  const likedIds = () => Array.from(state.liked).reverse();

  function search(q) {
    const needle = q.trim().toLowerCase();
    if (!needle) return { tracks: [], albums: [], artists: [] };
    const has = (s) => s.toLowerCase().includes(needle);
    return {
      tracks: TRACKS.filter((t) => has(t.title) || t.artists.some(has) || has(albumById.get(t.album).title)),
      albums: ALBUMS.filter((a) => has(a.title) || has(a.artist)),
      artists: allArtists().filter((a) => has(a.name)),
    };
  }

  function getCollection(key) {
    if (key === "all") return { ids: TRACKS.map((t) => t.id), ctx: { key, label: "All songs", href: "#/" } };
    if (key === "liked") return { ids: likedIds(), ctx: { key, label: "Liked Songs", href: "#/liked" } };
    if (key === "recent") return { ids: state.recent.slice(), ctx: { key, label: "Recently played", href: "#/" } };
    if (key.startsWith("album:")) {
      const a = albumById.get(key.slice(6));
      if (a) return { ids: albumTracks(a.id).map((t) => t.id), ctx: { key, label: a.title, href: "#/album/" + a.id } };
    }
    if (key.startsWith("search:")) {
      const q = key.slice(7);
      return {
        ids: search(q).tracks.map((t) => t.id),
        ctx: { key, label: `Search: “${q}”`, href: "#/search?q=" + encodeURIComponent(q) },
      };
    }
    return { ids: [], ctx: { key, label: "Your library", href: "#/" } };
  }

  function allArtists() {
    const counts = new Map();
    TRACKS.forEach((t) => t.artists.forEach((a) => counts.set(a, (counts.get(a) || 0) + 1)));
    return Array.from(counts, ([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }

  /* =========================================================
     Playback engine
     ========================================================= */

  function setQueue(ids, startId, ctx) {
    state.base = ids.slice();
    state.context = ctx;
    if (startId == null) startId = state.shuffle ? ids[Math.floor(Math.random() * ids.length)] : ids[0];
    const order = state.shuffle ? [startId, ...shuffled(ids.filter((id) => id !== startId))] : ids;
    state.queue = order.map((id) => entry(id));
    state.index = Math.max(0, state.queue.findIndex((e) => e.id === startId));
  }

  function playFrom(key, startId = null) {
    const { ids, ctx } = getCollection(key);
    if (!ids.length) return;
    setQueue(ids, startId, ctx);
    load(true);
  }

  function load(autoplay, startAt = 0) {
    const t = current();
    if (!t) return;
    state.pendingSeek = startAt;
    state.wantPlay = autoplay;
    state.counted = false;
    audio.src = encodeURI(t.src);
    if (autoplay) play();
    renderNow();
    saveSession();
  }

  function play() {
    if (!current()) return playFrom("all");
    state.wantPlay = true;
    const p = audio.play();
    if (p && p.catch) {
      p.catch((err) => {
        // AbortError: a newer load() replaced this one. NotAllowedError: the browser
        // wants a tap first. Neither needs a message.
        if (err.name !== "AbortError" && err.name !== "NotAllowedError") console.warn(err);
      });
    }
  }

  function toggle() {
    if (!current()) return playFrom("all");
    if (audio.paused) play();
    else audio.pause();
  }

  // Move past the current song. Songs the listener queued are used up once played.
  function advance() {
    const cur = state.queue[state.index];
    if (cur && cur.user && state.queue.length > 1) {
      state.queue.splice(state.index, 1);
      if (state.index < state.queue.length) return true;
      state.index = state.queue.length - 1;
      return false;
    }
    if (state.index < state.queue.length - 1) {
      state.index++;
      return true;
    }
    return false;
  }

  function next(auto = false) {
    if (!state.queue.length) return;
    if (auto && state.repeat === "one") {
      audio.currentTime = 0;
      play();
      return;
    }
    if (advance()) return load(true);

    // End of the queue.
    if (state.shuffle) {
      const cur = current();
      state.queue = shuffled(state.base).map((id) => entry(id));
      if (cur && state.queue.length > 1 && state.queue[0].id === cur.id) state.queue.push(state.queue.shift());
    }
    state.index = 0;
    if (state.repeat === "all" || !auto) {
      load(true);
    } else {
      load(false);
      toast("That was the last song in the queue");
    }
  }

  function prev() {
    if (!current()) return;
    if (audio.currentTime > 3 || (state.index === 0 && state.repeat !== "all")) {
      audio.currentTime = 0;
      if (audio.paused) play();
      return;
    }
    state.index = state.index > 0 ? state.index - 1 : state.queue.length - 1;
    load(true);
  }

  function seekBy(sec) {
    if (!current()) return;
    const d = duration();
    audio.currentTime = clamp(audio.currentTime + sec, 0, d ? d - 0.25 : 0);
    paintSeek(audio.currentTime);
  }

  function setShuffle(on, quiet = false) {
    state.shuffle = on;
    store.set("shuffle", on);
    const cur = state.queue[state.index];
    if (cur) {
      const userNext = [];
      for (const e of state.queue.slice(state.index + 1)) {
        if (e.user) userNext.push(e);
        else break;
      }
      if (on) {
        const rest = shuffled(state.base.filter((id) => id !== cur.id)).map((id) => entry(id));
        state.queue = [cur, ...userNext, ...rest];
        state.index = 0;
      } else {
        const i = state.base.indexOf(cur.id);
        const before = (i >= 0 ? state.base.slice(0, i) : []).map((id) => entry(id));
        const after = (i >= 0 ? state.base.slice(i + 1) : state.base).map((id) => entry(id));
        state.queue = [...before, cur, ...userNext, ...after];
        state.index = before.length;
      }
      saveSession();
    }
    renderToggles();
    renderQueue();
    if (!quiet) toast(on ? "Shuffle is on" : "Shuffle is off");
  }

  function cycleRepeat() {
    state.repeat = { off: "all", all: "one", one: "off" }[state.repeat];
    store.set("repeat", state.repeat);
    renderToggles();
    toast({ off: "Repeat is off", all: "Repeating the queue", one: "Repeating this song" }[state.repeat]);
  }

  function addToQueue(id, playNext) {
    const t = trackById.get(id);
    if (!current()) {
      state.base = [id];
      state.queue = [entry(id)];
      state.index = 0;
      state.context = { key: "album:" + t.album, label: albumById.get(t.album).title, href: "#/album/" + t.album };
      load(true);
      return;
    }
    let i = state.index + 1;
    if (!playNext) while (i < state.queue.length && state.queue[i].user) i++;
    state.queue.splice(i, 0, entry(id, true));
    toast(playNext ? `“${t.title}” plays next` : `“${t.title}” added to the queue`);
    renderQueue();
    saveSession();
  }

  function removeFromQueue(key) {
    const i = state.queue.findIndex((e) => e.key === key);
    if (i < 0 || i === state.index) return;
    state.queue.splice(i, 1);
    if (i < state.index) state.index--;
    renderQueue();
    saveSession();
  }

  function clearUpNext() {
    state.queue = state.queue.filter((e, i) => i <= state.index || !e.user);
    state.index = Math.min(state.index, state.queue.length - 1);
    renderQueue();
    saveSession();
  }

  function jumpTo(key) {
    const i = state.queue.findIndex((e) => e.key === key);
    if (i < 0) return;
    if (i === state.index) return toggle();
    state.index = i;
    load(true);
  }

  /* ---------- Volume ---------- */
  function applyVolume() {
    audio.volume = state.volume;
    audio.muted = state.muted;
    const shown = state.muted ? 0 : state.volume;
    volumeEl.value = Math.round(shown * 100);
    volumeEl.style.setProperty("--p", shown * 100 + "%");
    volumeEl.setAttribute("aria-valuetext", Math.round(shown * 100) + "%");
    setIcon(muteBtn, shown === 0 ? "vol-0" : shown < 0.5 ? "vol-1" : "vol-2");
    setLabel(muteBtn, shown === 0 ? "Unmute" : "Mute");
    store.set("volume", state.volume);
    store.set("muted", state.muted);
  }

  function setVolume(v) {
    state.volume = clamp(v, 0, 1);
    state.muted = false;
    applyVolume();
  }

  function toggleMute() {
    if (state.muted || state.volume === 0) {
      state.muted = false;
      if (state.volume === 0) state.volume = 0.5;
    } else {
      state.muted = true;
    }
    applyVolume();
  }

  /* ---------- Likes ---------- */
  function toggleLike(id) {
    const t = trackById.get(id);
    if (!t) return;
    if (state.liked.has(id)) {
      state.liked.delete(id);
      toast(`Removed “${t.title}” from Liked Songs`);
    } else {
      state.liked.add(id);
      toast(`Saved “${t.title}” to Liked Songs`);
    }
    store.set("liked", Array.from(state.liked));
    renderLikes();
    renderShelf();
    const r = route();
    if (r.name === "liked" || r.name === "library") render({ focus: false });
  }

  function paintLike(btn, id) {
    const t = trackById.get(id);
    const on = !!t && state.liked.has(id);
    btn.setAttribute("aria-pressed", String(on));
    setIcon(btn, on ? "heart-fill" : "heart");
    if (t) setLabel(btn, on ? `Remove ${t.title} from Liked Songs` : `Save ${t.title} to Liked Songs`);
  }

  function renderLikes() {
    $$("[data-like]").forEach((b) => paintLike(b, b.dataset.like));
    const t = current();
    $$("[data-like-current]").forEach((b) => {
      b.disabled = !t;
      if (t) paintLike(b, t.id);
    });
  }

  /* ---------- Recently played ---------- */
  function pushRecent(id) {
    state.recent = [id, ...state.recent.filter((x) => x !== id)].slice(0, 8);
    store.set("recent", state.recent);
  }

  /* ---------- Session (resume where you left off) ---------- */
  function saveSession() {
    if (!current()) return;
    store.set("session", {
      q: state.queue.map((e) => [e.id, e.user ? 1 : 0]),
      i: state.index,
      base: state.base,
      ctx: state.context.key,
      t: Math.floor(state.pendingSeek || audio.currentTime || 0),
    });
  }

  function restoreSession() {
    const s = store.get("session", null);
    if (!s || !Array.isArray(s.q)) return;
    const q = s.q.filter((p) => trackById.has(p[0]));
    if (!q.length) return;
    state.queue = q.map((p) => entry(p[0], !!p[1]));
    state.index = clamp(s.i | 0, 0, state.queue.length - 1);
    state.base = (s.base || []).filter((id) => trackById.has(id));
    state.context = getCollection(String(s.ctx || "all")).ctx;
    load(false, Math.max(0, s.t | 0));
  }

  /* =========================================================
     Rendering: player
     ========================================================= */

  const duration = () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) return audio.duration;
    const t = current();
    return t ? t.duration : 0;
  };

  function paintSeek(time, except) {
    const d = duration();
    const pct = d ? clamp((time / d) * 100, 0, 100) : 0;
    $$("[data-seek]").forEach((r) => {
      r.max = d || 100;
      if (r !== except) r.value = time;
      r.style.setProperty("--p", pct + "%");
      r.setAttribute("aria-valuetext", `${fmt(time)} of ${fmt(d)}`);
    });
    $$('[data-time="cur"]').forEach((el) => (el.textContent = fmt(time)));
    $$('[data-time="dur"]').forEach((el) => (el.textContent = fmt(d)));
    miniLine.style.transform = `scaleX(${pct / 100})`;
  }

  function renderNow() {
    const t = current();
    const a = t ? albumById.get(t.album) : null;
    $("#pTitle").textContent = t ? t.title : "Nothing playing";
    $("#pArtist").textContent = t ? artistsOf(t) : "Pick a song to start";
    $("#npTitle").textContent = t ? t.title : "Nothing playing";
    $("#npArtist").textContent = t ? artistsOf(t) : "Pick a song to start";
    if (a) {
      $("#pCover").classList.remove("is-empty");
      $("#pCover").src = a.thumb;
      $("#npCover").src = a.cover;
      $("#npBg").src = a.thumb;
    }
    const ctxLink = $("#npContext");
    ctxLink.textContent = state.context.label;
    ctxLink.href = state.context.href;

    paintSeek(state.pendingSeek || 0);
    markCurrent();
    renderLikes();
    renderQueue();
    renderTitle();
    updateMediaSession();
  }

  function markCurrent() {
    const t = current();
    const id = t ? t.id : null;
    $$(".view .row").forEach((r) => r.classList.toggle("is-current", r.dataset.id === id));
    $$("[data-collection-tile]").forEach((el) =>
      el.classList.toggle("is-current", el.dataset.collectionTile === state.context.key && !!t)
    );
    $$(".shelf__item").forEach((el) =>
      el.classList.toggle("is-current", !!t && el.dataset.collectionTile === state.context.key)
    );
  }

  function renderPlaying() {
    const playing = !audio.paused && !!current();
    document.body.classList.toggle("is-playing", playing);
    $$('[data-action="toggle"]').forEach((b) => {
      setIcon(b, playing ? "pause" : "play");
      const label = b.querySelector(".btn__label");
      if (label) label.textContent = playing ? "Pause" : "Resume";
      else setLabel(b, playing ? "Pause" : "Play");
    });
    $$('[data-action="play-collection"]').forEach((b) => {
      const mine = playing && b.dataset.collection === state.context.key;
      setIcon(b, mine ? "pause" : "play");
      const label = b.querySelector(".btn__label");
      if (label) label.textContent = mine ? "Pause" : "Play";
      else setLabel(b, `${mine ? "Pause" : "Play"} ${b.dataset.name || ""}`.trim());
    });
    const eyebrow = $("[data-np-eyebrow]");
    if (eyebrow) eyebrow.textContent = playing ? "Now playing" : "Continue listening";
    renderTitle();
  }

  function renderToggles() {
    $$('[data-action="shuffle"]').forEach((b) => {
      b.setAttribute("aria-pressed", String(state.shuffle));
      setLabel(b, state.shuffle ? "Shuffle: on" : "Shuffle: off");
    });
    $$('[data-action="repeat"]').forEach((b) => {
      b.setAttribute("aria-pressed", String(state.repeat !== "off"));
      setIcon(b, state.repeat === "one" ? "repeat-one" : "repeat");
      setLabel(b, { off: "Repeat: off", all: "Repeat: all", one: "Repeat: one song" }[state.repeat]);
    });
  }

  function renderTitle() {
    const t = current();
    document.title = t && !audio.paused ? `${t.title} · ${artistsOf(t)} | MusicPlyr` : "MusicPlyr";
  }

  function updateMediaSession() {
    if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;
    const t = current();
    if (!t) return;
    const a = albumById.get(t.album);
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title,
      artist: artistsOf(t),
      album: a.title,
      artwork: [{ src: new URL(a.cover, location.href).href, type: "image/jpeg" }],
    });
  }

  function updatePositionState() {
    if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
    const d = duration();
    if (!d) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: d,
        playbackRate: audio.playbackRate,
        position: clamp(audio.currentTime, 0, d),
      });
    } catch (e) {
      /* some browsers reject while metadata is loading */
    }
  }

  /* =========================================================
     Rendering: views
     ========================================================= */

  function highlight(text, q) {
    if (!q) return esc(text);
    const i = text.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return esc(text);
    return esc(text.slice(0, i)) + "<mark>" + esc(text.slice(i, i + q.length)) + "</mark>" + esc(text.slice(i + q.length));
  }

  function likeButton(t) {
    return `<button class="icon-btn icon-btn--sm like" type="button" data-like="${t.id}" aria-pressed="false" aria-label="Save ${esc(t.title)} to Liked Songs">${icon("heart")}</button>`;
  }

  function rowHTML(t, i, opts) {
    const a = albumById.get(t.album);
    const q = opts.q || "";
    return `<li class="row" data-id="${t.id}">
      <button class="row__play" type="button" data-action="row" aria-label="Play ${esc(t.title)} by ${esc(artistsOf(t))}"></button>
      <span class="row__idx"><span>${opts.numbered ? t.no : i + 1}</span>${icon("play")}<b class="eq" aria-hidden="true"><i></i><i></i><i></i></b></span>
      <span class="row__main">
        ${opts.art === false ? "" : `<img class="row__art" src="${a.thumb}" alt="" width="44" height="44" loading="lazy" />`}
        <span class="row__text"><span class="row__title">${highlight(t.title, q)}</span><span class="row__artist">${highlight(artistsOf(t), q)}</span></span>
      </span>
      ${opts.album === false ? "" : `<a class="row__album" href="#/album/${a.id}">${highlight(a.title, q)}</a>`}
      ${likeButton(t)}
      <span class="row__dur">${fmt(t.duration)}</span>
      <button class="icon-btn icon-btn--sm row__more" type="button" data-action="menu" aria-haspopup="menu" aria-expanded="false" aria-label="More options for ${esc(t.title)}">${icon("more")}</button>
    </li>`;
  }

  function trackList(key, list, opts = {}) {
    const album = opts.album !== false;
    return `<div class="tracks ${album ? "" : "tracks--album"}">
      <div class="tracks__head" aria-hidden="true"><span>#</span><span>Title</span>${album ? '<span class="th-album">Album</span>' : ""}<span></span>${icon("clock")}<span></span></div>
      <ol data-collection="${esc(key)}">${list.map((t, i) => rowHTML(t, i, opts)).join("")}</ol>
    </div>`;
  }

  function playButton(key, name, cls = "btn btn--primary btn--round") {
    return `<button class="${cls}" type="button" data-action="play-collection" data-collection="${esc(key)}" data-name="${esc(name)}" aria-label="Play ${esc(name)}">${icon("play")}</button>`;
  }

  function albumTile(a, eager) {
    const list = albumTracks(a.id);
    const key = "album:" + a.id;
    return `<div class="tile" data-collection-tile="${key}">
      <div class="tile__frame">
        <img class="tile__img" src="${a.thumb}" alt="" width="400" height="400" ${eager ? "" : 'loading="lazy"'} />
        ${playButton(key, a.title, "play-btn tile__play")}
      </div>
      <a class="tile__link" href="#/album/${a.id}">${esc(a.title)}</a>
      <p class="tile__sub">${a.type === "Single" ? "Single" : `${a.year} · ${plural(list.length, "song")}`} · ${esc(a.artist)}</p>
    </div>`;
  }

  function likedTile() {
    const n = state.liked.size;
    return `<div class="tile" data-collection-tile="liked">
      <div class="tile__frame shelf__art--liked collection__art--liked">${icon("heart-fill")}</div>
      <a class="tile__link" href="#/liked">Liked Songs</a>
      <p class="tile__sub">Playlist · ${plural(n, "song")}</p>
    </div>`;
  }

  function trackTile(t) {
    const a = albumById.get(t.album);
    return `<div class="tile">
      <div class="tile__frame">
        <img class="tile__img" src="${a.thumb}" alt="" width="400" height="400" loading="lazy" />
        <button class="play-btn tile__play" type="button" data-action="play-recent" data-id="${t.id}" aria-label="Play ${esc(t.title)}">${icon("play")}</button>
      </div>
      <a class="tile__link" href="#/album/${a.id}">${esc(t.title)}</a>
      <p class="tile__sub">${esc(artistsOf(t))}</p>
    </div>`;
  }

  function greeting() {
    const h = new Date().getHours();
    return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  }

  function viewHome() {
    const t = current();
    let feature;
    if (t) {
      const a = albumById.get(t.album);
      feature = `<section class="feature" aria-labelledby="featureTitle">
        <img class="feature__bg" src="${a.thumb}" alt="" aria-hidden="true" />
        <img class="feature__art" src="${a.cover}" alt="" width="204" height="204" />
        <div>
          <span class="eyebrow" data-np-eyebrow>Continue listening</span>
          <h2 id="featureTitle">${esc(t.title)}</h2>
          <p class="meta"><strong>${esc(artistsOf(t))}</strong> · from <a class="section__link" href="#/album/${a.id}">${esc(a.title)}</a></p>
          <div class="actions">
            <button class="btn btn--primary" type="button" data-action="toggle">${icon("play")}<span class="btn__label">Resume</span></button>
            <button class="btn btn--ghost" type="button" data-action="np">${icon("expand")}<span>Open player</span></button>
          </div>
        </div>
      </section>`;
    } else {
      const a = ALBUMS[0];
      const list = albumTracks(a.id);
      feature = `<section class="feature" aria-labelledby="featureTitle">
        <img class="feature__bg" src="${a.thumb}" alt="" aria-hidden="true" />
        <img class="feature__art" src="${a.cover}" alt="" width="204" height="204" />
        <div>
          <span class="eyebrow">${a.type} · ${a.year}</span>
          <h2 id="featureTitle"><a href="#/album/${a.id}">${esc(a.title)}</a></h2>
          <p class="meta"><strong>${esc(a.artist)}</strong> · ${plural(list.length, "song")}, ${runtime(list)}</p>
          <div class="actions">
            <button class="btn btn--primary" type="button" data-action="play-collection" data-collection="album:${a.id}">${icon("play")}<span class="btn__label">Play</span></button>
            <button class="btn btn--ghost" type="button" data-action="shuffle-collection" data-collection="album:${a.id}">${icon("shuffle")}<span>Shuffle</span></button>
          </div>
        </div>
      </section>`;
    }

    const recent = state.recent.map((id) => trackById.get(id)).filter(Boolean).slice(0, 6);
    const recentHTML = recent.length
      ? `<section class="section" aria-labelledby="recentTitle">
          <div class="section__head"><h2 id="recentTitle">Recently played</h2></div>
          <div class="tiles">${recent.map(trackTile).join("")}</div>
        </section>`
      : "";

    return `<h1 class="greeting" tabindex="-1">${greeting()}, ${esc(USER_NAME)}</h1>
      ${feature}
      ${recentHTML}
      <section class="section" aria-labelledby="albumsTitle">
        <div class="section__head"><h2 id="albumsTitle">Albums and singles</h2><a class="section__link" href="#/library">Your library</a></div>
        <div class="tiles">${ALBUMS.map((a, i) => albumTile(a, i < 3)).join("")}</div>
      </section>
      <section class="section" aria-labelledby="allTitle">
        <div class="section__head"><h2 id="allTitle">All songs</h2><span class="meta">${plural(TRACKS.length, "song")}, ${runtime(TRACKS)}</span></div>
        ${trackList("all", TRACKS)}
      </section>`;
  }

  function collectionHeader({ art, eyebrow, title, meta, key, name, haze, bar = true }) {
    return `<header class="collection">
      ${haze ? `<div class="collection__haze" aria-hidden="true"><img src="${haze}" alt="" /></div>` : ""}
      ${art}
      <div>
        <span class="eyebrow">${eyebrow}</span>
        <h1 tabindex="-1">${esc(title)}</h1>
        <p class="meta">${meta}</p>
      </div>
    </header>
    ${bar ? `<div class="collection__bar">
      ${playButton(key, name)}
      <button class="icon-btn" type="button" data-action="shuffle-collection" data-collection="${esc(key)}" aria-label="Shuffle ${esc(name)}" title="Shuffle ${esc(name)}">${icon("shuffle")}</button>
    </div>` : ""}`;
  }

  function viewAlbum(id) {
    const a = albumById.get(id);
    const list = albumTracks(id);
    const others = ALBUMS.filter((x) => x.id !== id);
    return `${collectionHeader({
      art: `<img class="collection__art" src="${a.cover}" alt="" width="232" height="232" />`,
      eyebrow: `${a.type} · ${a.year}`,
      title: a.title,
      meta: `<strong>${esc(a.artist)}</strong> · ${plural(list.length, "song")}, ${runtime(list)}`,
      key: "album:" + id,
      name: a.title,
      haze: a.thumb,
    })}
    ${trackList("album:" + id, list, { numbered: true, art: false, album: false })}
    <section class="section" aria-labelledby="moreTitle">
      <div class="section__head"><h2 id="moreTitle">More in your library</h2></div>
      <div class="tiles">${others.map((x) => albumTile(x)).join("")}</div>
    </section>`;
  }

  function viewLiked() {
    const list = likedIds().map((id) => trackById.get(id));
    const header = collectionHeader({
      art: `<div class="collection__art collection__art--liked">${icon("heart-fill")}</div>`,
      eyebrow: "Playlist",
      title: "Liked Songs",
      meta: `<strong>${esc(USER_NAME)}</strong> · ${plural(list.length, "song")}${list.length ? ", " + runtime(list) : ""}`,
      key: "liked",
      name: "Liked Songs",
      bar: list.length > 0,
    });
    if (!list.length) {
      return header + `<div class="empty">
          <h2>Songs you like will live here</h2>
          <p>Tap the heart next to any song to save it. Your likes stay on this device.</p>
          <a class="btn btn--primary btn--sm" href="#/">${icon("home")}<span>Browse songs</span></a>
        </div>`;
    }
    return header + trackList("liked", list);
  }

  function viewLibrary() {
    return `<h1 class="greeting" tabindex="-1">Your library</h1>
      <div class="tiles tiles--wrap">${likedTile()}${ALBUMS.map((a, i) => albumTile(a, i < 3)).join("")}</div>
      <section class="section" aria-labelledby="artistsTitle">
        <div class="section__head"><h2 id="artistsTitle">Artists</h2></div>
        <div class="chips">${allArtists().map((a) => `<a class="chip" href="#/search?q=${encodeURIComponent(a.name)}">${esc(a.name)}</a>`).join("")}</div>
      </section>`;
  }

  function viewSearch(q) {
    return `<h1 class="greeting" tabindex="-1">Search</h1>
      <label class="search search--page">
        <span class="sr-only">Search songs, artists and albums</span>
        ${icon("search")}
        <input type="search" data-search value="${esc(q)}" placeholder="Songs, artists, albums" autocomplete="off" spellcheck="false" />
      </label>
      <div id="results" aria-live="polite"></div>`;
  }

  function renderResults(q) {
    const box = $("#results");
    if (!box) return;
    q = q.trim();
    if (!q) {
      box.innerHTML = `<section class="section" aria-labelledby="browseArtists">
          <div class="section__head"><h2 id="browseArtists">Browse artists</h2></div>
          <div class="chips">${allArtists().map((a) => `<a class="chip" href="#/search?q=${encodeURIComponent(a.name)}">${esc(a.name)}</a>`).join("")}</div>
        </section>
        <section class="section" aria-labelledby="browseAlbums">
          <div class="section__head"><h2 id="browseAlbums">Albums and singles</h2></div>
          <div class="tiles">${ALBUMS.map((a) => albumTile(a, true)).join("")}</div>
        </section>`;
    } else {
      const r = search(q);
      if (!r.tracks.length && !r.albums.length) {
        box.innerHTML = `<div class="empty"><h2>No match for “${esc(q)}”</h2><p>Check the spelling, or try an artist or album name.</p></div>`;
      } else {
        box.innerHTML = `${r.tracks.length ? `<section class="section" aria-labelledby="resSongs">
            <div class="section__head"><h2 id="resSongs">Songs</h2><span class="meta">${plural(r.tracks.length, "result")}</span></div>
            ${trackList("search:" + q, r.tracks, { q })}
          </section>` : ""}
          ${r.albums.length ? `<section class="section" aria-labelledby="resAlbums">
            <div class="section__head"><h2 id="resAlbums">Albums</h2></div>
            <div class="tiles">${r.albums.map((a) => albumTile(a, true)).join("")}</div>
          </section>` : ""}`;
      }
    }
    afterRender();
  }

  function viewNotFound() {
    return `<div class="empty"><h1 tabindex="-1">This page isn't in your library</h1><p>The link may be old, or the album was removed.</p><a class="btn btn--primary btn--sm" href="#/">${icon("home")}<span>Go home</span></a></div>`;
  }

  function renderShelf() {
    const r = route();
    const items = [
      `<li><a class="shelf__item" href="#/liked" data-collection-tile="liked" ${r.name === "liked" ? 'aria-current="page"' : ""}>
        <span class="shelf__art shelf__art--liked">${icon("heart-fill")}</span>
        <span class="shelf__text"><span class="shelf__title">Liked Songs</span><span class="shelf__sub">Playlist · ${plural(state.liked.size, "song")}</span></span>
      </a></li>`,
      ...ALBUMS.map(
        (a) => `<li><a class="shelf__item" href="#/album/${a.id}" data-collection-tile="album:${a.id}" ${r.name === "album" && r.id === a.id ? 'aria-current="page"' : ""}>
          <img class="shelf__art" src="${a.thumb}" alt="" width="44" height="44" />
          <span class="shelf__text"><span class="shelf__title">${esc(a.title)}</span><span class="shelf__sub">${a.type} · ${esc(a.artist)}</span></span>
        </a></li>`
      ),
    ];
    shelf.innerHTML = items.join("");
    markCurrent();
  }

  function renderQueue() {
    if (queuePanel.hidden) return;
    const t = current();
    if (!t) {
      queueBody.innerHTML = `<div class="empty" style="padding: 24px 12px"><h2>Your queue is empty</h2><p>Play an album or a song and what comes next shows up here.</p></div>`;
      return;
    }
    const cur = state.queue[state.index];
    const after = state.queue.slice(state.index + 1);
    const user = [];
    for (const e of after) {
      if (e.user) user.push(e);
      else break;
    }
    const rest = after.slice(user.length);

    const qRow = (e, isCurrent) => {
      const tr = trackById.get(e.id);
      const a = albumById.get(tr.album);
      return `<li class="row ${isCurrent ? "is-current" : ""}" data-id="${tr.id}">
        <button class="row__play" type="button" data-action="jump" data-key="${e.key}" aria-label="${isCurrent ? "Play or pause" : "Play"} ${esc(tr.title)}"></button>
        <span class="row__main">
          <img class="row__art" src="${a.thumb}" alt="" width="44" height="44" loading="lazy" />
          <span class="row__text"><span class="row__title">${esc(tr.title)}</span><span class="row__artist">${esc(artistsOf(tr))}</span></span>
        </span>
        ${isCurrent ? likeButton(tr) : `<button class="icon-btn icon-btn--sm row__more" type="button" data-action="dequeue" data-key="${e.key}" aria-label="Remove ${esc(tr.title)} from the queue">${icon("x")}</button>`}
      </li>`;
    };

    queueBody.innerHTML = `
      <p class="queue__label"><span>Now playing</span></p>
      <ol class="tracks">${qRow(cur, true)}</ol>
      ${user.length ? `<p class="queue__label"><span>Next in queue</span><button class="text-btn" type="button" data-action="clear-queue">Clear</button></p>
      <ol class="tracks">${user.map((e) => qRow(e)).join("")}</ol>` : ""}
      ${rest.length ? `<p class="queue__label"><span>Next from <a href="${state.context.href}">${esc(state.context.label)}</a></span></p>
      <ol class="tracks">${rest.map((e) => qRow(e)).join("")}</ol>` : ""}
      ${!user.length && !rest.length ? `<p class="queue__label"><span>${state.repeat === "all" ? "The queue starts again after this song." : "Nothing after this song."}</span></p>` : ""}`;
    renderLikes();
  }

  /* ---------- Router ---------- */
  function route() {
    const h = location.hash.replace(/^#\/?/, "");
    const [path, qs] = h.split("?");
    const parts = path.split("/").filter(Boolean);
    const params = new URLSearchParams(qs || "");
    if (!parts.length) return { name: "home" };
    if (parts[0] === "search") return { name: "search", q: params.get("q") || "" };
    if (parts[0] === "library") return { name: "library" };
    if (parts[0] === "liked") return { name: "liked" };
    if (parts[0] === "album" && albumById.has(parts[1])) return { name: "album", id: parts[1] };
    return { name: "notfound" };
  }

  function render({ focus = true, keepScroll = false } = {}) {
    closeMenu(false);
    const r = route();
    const scroll = content.scrollTop;
    const html =
      r.name === "home" ? viewHome()
      : r.name === "album" ? viewAlbum(r.id)
      : r.name === "liked" ? viewLiked()
      : r.name === "library" ? viewLibrary()
      : r.name === "search" ? viewSearch(r.q)
      : viewNotFound();
    view.innerHTML = html;
    if (r.name === "search") renderResults(r.q);

    // Navigation state
    const navName = r.name === "album" || r.name === "liked" ? "library" : r.name;
    $$("[data-route]").forEach((a) => {
      if (a.dataset.route === navName) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    $$("[data-search]").forEach((i) => {
      if (document.activeElement !== i) i.value = r.name === "search" ? r.q : "";
    });
    renderShelf();
    afterRender();

    content.scrollTop = keepScroll ? scroll : 0;
    if (focus) {
      const h1 = view.querySelector("h1");
      if (h1) h1.focus({ preventScroll: true });
    }
  }

  function afterRender() {
    markCurrent();
    renderLikes();
    renderPlaying();
  }

  /* =========================================================
     Overlays: now playing, queue, menu, dialog, toast
     ========================================================= */

  let npReturn = null;
  let npTimer;

  function openNP() {
    if (!current()) return toast("Pick a song to start");
    clearTimeout(npTimer);
    npReturn = document.activeElement;
    closeMenu(false);
    np.hidden = false;
    app.inert = true;
    requestAnimationFrame(() => np.classList.add("is-open"));
    $('[data-action="np-close"]', np).focus();
  }

  function closeNP(returnFocus = true) {
    if (np.hidden) return;
    np.classList.remove("is-open");
    app.inert = false;
    npTimer = setTimeout(() => (np.hidden = true), 220);
    if (returnFocus && npReturn && document.contains(npReturn)) npReturn.focus();
  }

  let queueReturn = null;

  function toggleQueue(force) {
    const open = typeof force === "boolean" ? force : queuePanel.hidden;
    if (open && !np.hidden) closeNP(false);
    if (open) queueReturn = document.activeElement;
    queuePanel.hidden = !open;
    $$('[data-action="queue"].toggle').forEach((b) => b.setAttribute("aria-pressed", String(open)));
    if (open) {
      renderQueue();
      $('[data-action="queue"]', queuePanel).focus();
    } else if (queueReturn && document.contains(queueReturn) && !queueReturn.closest("#np")) {
      queueReturn.focus();
    }
  }

  let menuOpener = null;

  function openMenu(btn) {
    const li = btn.closest(".row");
    if (!li) return;
    if (menuOpener === btn) return closeMenu();
    closeMenu(false);
    const t = trackById.get(li.dataset.id);
    const a = albumById.get(t.album);
    const onAlbum = route().name === "album" && route().id === a.id;
    const liked = state.liked.has(t.id);
    menu.innerHTML = `
      <button type="button" role="menuitem" data-menu="next">${icon("play-next")}Play next</button>
      <button type="button" role="menuitem" data-menu="queue">${icon("queue-add")}Add to queue</button>
      <button type="button" role="menuitem" data-menu="like">${icon(liked ? "heart-fill" : "heart")}${liked ? "Remove from Liked Songs" : "Save to Liked Songs"}</button>
      ${onAlbum ? "" : `<button type="button" role="menuitem" data-menu="album">${icon("disc")}Go to ${esc(a.title)}</button>`}`;
    menu.dataset.id = t.id;
    menu.hidden = false;
    menuOpener = btn;
    btn.setAttribute("aria-expanded", "true");

    const b = btn.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    let top = b.bottom + 6;
    if (top + m.height > window.innerHeight - 8) top = b.top - m.height - 6;
    const left = clamp(b.right - m.width, 8, window.innerWidth - m.width - 8);
    menu.style.top = Math.max(8, top) + "px";
    menu.style.left = left + "px";
    $("button", menu).focus();
  }

  function closeMenu(returnFocus = true) {
    if (menu.hidden) return;
    menu.hidden = true;
    if (menuOpener) {
      menuOpener.setAttribute("aria-expanded", "false");
      if (returnFocus && document.contains(menuOpener)) menuOpener.focus();
    }
    menuOpener = null;
  }

  menu.addEventListener("click", (e) => {
    const b = e.target.closest("[data-menu]");
    if (!b) return;
    const id = menu.dataset.id;
    const t = trackById.get(id);
    closeMenu(b.dataset.menu !== "album");
    if (b.dataset.menu === "next") addToQueue(id, true);
    else if (b.dataset.menu === "queue") addToQueue(id, false);
    else if (b.dataset.menu === "like") toggleLike(id);
    else if (b.dataset.menu === "album") location.hash = "#/album/" + t.album;
  });

  menu.addEventListener("keydown", (e) => {
    const items = $$("button", menu);
    const i = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = (i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items[n].focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      items[e.key === "Home" ? 0 : items.length - 1].focus();
    } else if (e.key === "Tab") {
      closeMenu(false);
    }
  });

  let toastTimer;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("is-shown");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("is-shown"), 2400);
  }

  /* ---------- Theme ---------- */
  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    setIcon(themeBtn, theme === "dark" ? "sun" : "moon");
    setLabel(themeBtn, theme === "dark" ? "Switch to light theme" : "Switch to dark theme");
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.content = theme === "dark" ? "#0e0d0c" : "#f7f5f2";
  }

  /* =========================================================
     Events
     ========================================================= */

  document.addEventListener("click", (e) => {
    if (!menu.hidden && !e.target.closest("#menu") && e.target.closest("[data-action]") !== menuOpener) closeMenu(false);

    const likeBtn = e.target.closest("[data-like]");
    if (likeBtn) return toggleLike(likeBtn.dataset.like);
    const likeCur = e.target.closest("[data-like-current]");
    if (likeCur) {
      const t = current();
      return t && toggleLike(t.id);
    }

    const el = e.target.closest("[data-action]");
    if (!el) return;
    const action = el.dataset.action;
    switch (action) {
      case "toggle": return toggle();
      case "prev": return prev();
      case "next": return next();
      case "shuffle": return setShuffle(!state.shuffle);
      case "repeat": return cycleRepeat();
      case "mute": return toggleMute();
      case "queue": return toggleQueue();
      case "np": return openNP();
      case "np-close": return closeNP();
      case "back": return history.back();
      case "forward": return history.forward();
      case "shortcuts": return shortcuts.showModal();
      case "shortcuts-close": return shortcuts.close();
      case "theme": {
        const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        store.set("theme", nextTheme);
        return applyTheme(nextTheme);
      }
      case "row": {
        const li = el.closest(".row");
        const list = el.closest("[data-collection]");
        const t = current();
        if (t && t.id === li.dataset.id && state.context.key === list.dataset.collection) return toggle();
        return playFrom(list.dataset.collection, li.dataset.id);
      }
      case "play-collection": {
        const key = el.dataset.collection;
        if (current() && state.context.key === key) return toggle();
        return playFrom(key);
      }
      case "shuffle-collection": {
        if (!state.shuffle) setShuffle(true, true);
        return playFrom(el.dataset.collection);
      }
      case "play-recent": return playFrom("recent", el.dataset.id);
      case "menu": return openMenu(el);
      case "jump": return jumpTo(Number(el.dataset.key));
      case "dequeue": return removeFromQueue(Number(el.dataset.key));
      case "clear-queue": return clearUpNext();
    }
  });

  // Seek bars
  $$("[data-seek]").forEach((r) => {
    r.addEventListener("input", () => {
      state.seeking = true;
      paintSeek(Number(r.value), r);
    });
    r.addEventListener("change", () => {
      const v = Number(r.value);
      state.seeking = false;
      if (!current()) return;
      if (audio.readyState >= 1) audio.currentTime = v;
      else state.pendingSeek = v;
      paintSeek(v);
      updatePositionState();
    });
    const release = () => (state.seeking = false);
    r.addEventListener("pointerup", release);
    r.addEventListener("blur", release);
  });

  volumeEl.addEventListener("input", () => setVolume(Number(volumeEl.value) / 100));

  // Search typing
  document.addEventListener("input", (e) => {
    const input = e.target.closest("[data-search]");
    if (!input) return;
    const q = input.value;
    $$("[data-search]").forEach((i) => i !== input && (i.value = q));
    const hash = "#/search" + (q ? "?q=" + encodeURIComponent(q) : "");
    if (route().name === "search") {
      history.replaceState(null, "", hash);
      renderResults(q);
    } else {
      location.hash = hash;
    }
  });

  document.addEventListener("keydown", (e) => {
    const input = e.target.closest("[data-search]");
    if (input && e.key === "Escape") {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }
    if (input && e.key === "Enter") {
      const first = $('.view [data-action="row"]');
      if (first) first.focus();
      return;
    }
  });

  // Global keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target;
    const typing = target.closest("input, textarea, select, [contenteditable='true']");
    if (shortcuts.open) return;

    if (e.key === "Escape") {
      if (!menu.hidden) return closeMenu();
      if (!np.hidden) return closeNP();
      if (!queuePanel.hidden && window.matchMedia("(max-width: 1023px)").matches) return toggleQueue(false);
      return;
    }
    if (typing) return;

    const onControl = target.closest("button, a, [role='menuitem']");
    switch (e.key) {
      case " ":
      case "k":
        if (onControl && e.key === " ") return; // Space presses the focused button
        e.preventDefault();
        return toggle();
      case "ArrowRight":
        if (!menu.hidden) return;
        e.preventDefault();
        return e.shiftKey ? next() : seekBy(5);
      case "ArrowLeft":
        if (!menu.hidden) return;
        e.preventDefault();
        return e.shiftKey ? prev() : seekBy(-5);
      case "ArrowUp":
        if (!e.shiftKey) return;
        e.preventDefault();
        return setVolume((state.muted ? 0 : state.volume) + 0.05);
      case "ArrowDown":
        if (!e.shiftKey) return;
        e.preventDefault();
        return setVolume((state.muted ? 0 : state.volume) - 0.05);
    }
    switch (e.key.toLowerCase()) {
      case "m": return toggleMute();
      case "s": return setShuffle(!state.shuffle);
      case "r": return cycleRepeat();
      case "l": {
        const t = current();
        return t && toggleLike(t.id);
      }
      case "q": return toggleQueue();
      case "f": return np.hidden ? openNP() : closeNP();
      case "/": {
        e.preventDefault();
        closeNP(false);
        const desktop = window.matchMedia("(min-width: 1024px)").matches;
        if (desktop) return $(".search--top input").focus();
        if (route().name !== "search") location.hash = "#/search";
        return setTimeout(() => {
          const i = $(".search--page input");
          if (i) i.focus();
        }, 0);
      }
      case "?": return shortcuts.showModal();
    }
  });

  // Trap focus inside now playing while it is open
  np.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const f = $$("button:not(:disabled), a[href], input", np).filter((el) => el.offsetParent !== null);
    if (!f.length) return;
    const first = f[0];
    const last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  // Following a link inside now playing closes it
  np.addEventListener("click", (e) => {
    if (e.target.closest("a[href^='#']")) closeNP(false);
  });

  shortcuts.addEventListener("click", (e) => {
    if (e.target === shortcuts) shortcuts.close(); // click on the backdrop
  });

  window.addEventListener("hashchange", () => {
    const typing = document.activeElement && document.activeElement.matches("[data-search]");
    render({ focus: !typing });
  });

  window.addEventListener("resize", () => closeMenu(false));
  content.addEventListener("scroll", () => closeMenu(false), { passive: true });
  window.addEventListener("pagehide", saveSession);

  /* ---------- Audio events ---------- */
  audio.addEventListener("loadedmetadata", () => {
    if (state.pendingSeek) {
      audio.currentTime = Math.min(state.pendingSeek, audio.duration - 1);
      state.pendingSeek = 0;
    }
    paintSeek(audio.currentTime);
    updatePositionState();
  });

  audio.addEventListener("timeupdate", () => {
    if (!state.seeking) paintSeek(audio.currentTime);
    const now = Date.now();
    if (now - state.lastSave > 5000) {
      state.lastSave = now;
      saveSession();
    }
  });

  audio.addEventListener("play", renderPlaying);
  audio.addEventListener("pause", () => {
    renderPlaying();
    saveSession();
  });
  audio.addEventListener("playing", () => {
    state.errors = 0;
    document.body.classList.remove("is-buffering");
    const t = current();
    if (t && !state.counted) {
      state.counted = true;
      pushRecent(t.id);
    }
    updatePositionState();
  });
  audio.addEventListener("waiting", () => document.body.classList.add("is-buffering"));
  audio.addEventListener("canplay", () => document.body.classList.remove("is-buffering"));
  audio.addEventListener("ended", () => next(true));
  audio.addEventListener("error", () => {
    const t = current();
    if (!t) return;
    document.body.classList.remove("is-buffering");
    toast(`Couldn't play “${t.title}”`);
    state.errors++;
    if (state.wantPlay && state.errors < state.queue.length) setTimeout(() => next(), 900);
  });

  /* ---------- Media keys and lock screen ---------- */
  if ("mediaSession" in navigator) {
    const handlers = {
      play: () => play(),
      pause: () => audio.pause(),
      previoustrack: () => prev(),
      nexttrack: () => next(),
      seekbackward: (d) => seekBy(-(d.seekOffset || 10)),
      seekforward: (d) => seekBy(d.seekOffset || 10),
      seekto: (d) => {
        audio.currentTime = d.seekTime;
        paintSeek(d.seekTime);
      },
    };
    Object.entries(handlers).forEach(([name, fn]) => {
      try {
        navigator.mediaSession.setActionHandler(name, fn);
      } catch (e) {
        /* action not supported here */
      }
    });
  }

  /* =========================================================
     Start
     ========================================================= */
  // Give every icon-only button a tooltip that matches its accessible name.
  $$("button[aria-label]").forEach((b) => (b.title = b.getAttribute("aria-label")));

  applyTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
  applyVolume();
  renderToggles();
  restoreSession();
  render({ focus: false });
  renderNow();
  renderPlaying();
})();
