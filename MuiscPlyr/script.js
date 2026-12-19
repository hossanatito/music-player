/*
 * MusicPlyr
 * A dependency-free music player for a local library (library.js) plus music
 * imported by drag and drop (kept in IndexedDB on this device).
 * Plain script (no modules) so it also runs when index.html is opened from disk.
 *
 * Helpers loaded before this file: ID3 (js/id3.js), MPDB (js/db.js),
 * MPColor (js/color.js), MPLyrics (js/lyrics.js), MPStats (js/stats.js).
 */
(() => {
  "use strict";

  const USER_NAME = "Hossana";
  const DRAG_TYPE = "application/x-musicplyr-track";
  const AUDIO_FILE = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/i;

  /* =========================================================
     Helpers
     ========================================================= */
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const fmt = (sec) => {
    sec = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
    return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
  };
  const fmtLong = (sec) => {
    const mins = Math.round(sec / 60);
    if (sec > 0 && mins < 1) return "Under a minute";
    return mins >= 60 ? `${Math.floor(mins / 60)} hr ${mins % 60} min` : `${mins} min`;
  };
  const icon = (name, cls = "") => `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const artistsOf = (t) => t.artists.join(", ");
  const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
  const runtime = (list) => fmtLong(list.reduce((s, t) => s + (t.duration || 0), 0));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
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
  const finePointer = () => window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Tags written in CAPITALS become Title Case; a short word with no vowels (LCND) stays.
  const SMALL = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "in", "of", "on", "or", "the", "to", "vs", "ft", "feat"]);
  function smartCase(s) {
    if (!s || s !== s.toUpperCase() || !/[A-Z]{2}/.test(s)) return s;
    let first = true;
    return s.replace(/[A-Za-z\u00C0-\u024F']+/g, (w, at) => {
      const prev = s.slice(0, at).trimEnd().slice(-1);
      const start = first || prev === "(" || prev === "-" || prev === ":";
      first = false;
      if (w.length <= 4 && !/[AEIOUY]/.test(w)) return w;
      const lower = w.toLowerCase();
      if (!start && SMALL.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    });
  }
  const splitArtists = (s) => s.split(/\s*[\/;]\s*|,\s+/).map((a) => a.trim()).filter(Boolean);
  function fromFileName(name) {
    const base = name.replace(AUDIO_FILE, "").replace(/_/g, " ").trim();
    // "01 - Title", "Artist - Title", "01 - Artist - Title", "01. Title"
    const no = base.match(/^(\d{1,3})\s*[-.]\s+(.+)$/);
    const rest = no ? no[2] : base;
    const m = rest.match(/^(.+?)\s+-\s+(.+)$/);
    const track = no ? Number(no[1]) : 0;
    if (!m) return { title: rest, track };
    return { artist: m[1].replace(/\s+(ft\.?|feat\.?)\s+/i, "/"), title: m[2], track };
  }
  const hash = (s) => Array.from(s).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  // A cover for music that came without one: a flat colour from the album name and a note.
  function placeholderCover(seed) {
    const h = hash(seed) % 360;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="hsl(${h} 32% 26%)"/><path transform="translate(108 104) scale(.8)" fill="hsl(${h} 55% 78%)" d="M212.92 25.71a7.89 7.89 0 0 0-6.86-1.46l-128 32A8 8 0 0 0 72 64v110.1A36 36 0 1 0 88 204v-93.75l112-28v59.85a36 36 0 1 0 16 29.9V32a8 8 0 0 0-3.08-6.29Z"/></svg>`;
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }

  /* =========================================================
     Storage and settings
     ========================================================= */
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
    remove(key) {
      try {
        localStorage.removeItem("mp:" + key);
      } catch (e) {
        /* ignore */
      }
    },
  };

  const BANDS = [60, 230, 910, 3600, 7000, 14000];
  const BAND_LABELS = ["60", "230", "910", "3.6k", "7k", "14k"];
  const PRESETS = {
    flat: { name: "Flat", gains: [0, 0, 0, 0, 0, 0] },
    bass: { name: "Bass boost", gains: [6, 4, 1, 0, 0, 0] },
    "less-bass": { name: "Less bass", gains: [-6, -4, -1, 0, 0, 0] },
    vocal: { name: "Vocals", gains: [-2, -1, 2, 4, 3, 0] },
    treble: { name: "Treble boost", gains: [0, 0, 0, 2, 4, 6] },
    loud: { name: "Loudness", gains: [5, 3, -1, 1, 3, 5] },
  };
  const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

  const settings = Object.assign(
    { speed: 1, crossfade: 0, visualizer: true, tint: true, eq: { on: false, preset: "flat", gains: [0, 0, 0, 0, 0, 0] } },
    store.get("settings", {})
  );
  if (!SPEEDS.includes(settings.speed)) settings.speed = 1;
  settings.crossfade = clamp(Number(settings.crossfade) || 0, 0, 12);
  if (!settings.eq || !Array.isArray(settings.eq.gains) || settings.eq.gains.length !== BANDS.length) {
    settings.eq = { on: false, preset: "flat", gains: [0, 0, 0, 0, 0, 0] };
  }
  const saveSettings = () => store.set("settings", settings);

  /* =========================================================
     Library (built in + imported)
     ========================================================= */
  const TRACKS = window.LIBRARY.tracks.map((t) => ({ ...t }));
  const ALBUMS = window.LIBRARY.albums.map((a) => ({ ...a }));
  const trackById = new Map();
  const albumById = new Map();
  TRACKS.forEach((t) => trackById.set(t.id, t));
  ALBUMS.forEach((a) => albumById.set(a.id, a));

  const albumTracks = (id) =>
    TRACKS.filter((t) => t.album === id).sort((a, b) => (a.no || 0) - (b.no || 0) || a.title.localeCompare(b.title));
  const albumType = (a) => (a.imported ? (albumTracks(a.id).length === 1 ? "Single" : "Album") : a.type);
  const srcFor = (t) => (t.imported ? (t.url ||= URL.createObjectURL(t.blob)) : encodeURI(t.src));

  function addImportedAlbum(rec) {
    const url = rec.cover ? URL.createObjectURL(rec.cover) : placeholderCover(rec.title + rec.artist);
    const a = { id: rec.id, title: rec.title, artist: rec.artist, year: rec.year, type: "Album", cover: url, thumb: url, imported: true };
    ALBUMS.push(a);
    albumById.set(a.id, a);
    return a;
  }

  function addImportedTrack(rec) {
    const t = {
      id: rec.id,
      title: rec.title,
      artists: rec.artists,
      album: rec.album,
      no: rec.no || 0,
      duration: rec.duration || 0,
      imported: true,
      blob: rec.blob,
      lyricsText: rec.lyrics || null,
      lyricsSynced: rec.synced || null,
    };
    TRACKS.push(t);
    trackById.set(t.id, t);
    return t;
  }

  async function loadImported() {
    if (!window.MPDB || !MPDB.available()) return;
    try {
      const [albums, tracks] = await Promise.all([MPDB.all("albums"), MPDB.all("tracks")]);
      albums.sort((a, b) => (a.added || 0) - (b.added || 0)).forEach(addImportedAlbum);
      tracks
        .filter((t) => albumById.has(t.album))
        .sort((a, b) => (a.added || 0) - (b.added || 0))
        .forEach(addImportedTrack);
    } catch (e) {
      console.warn("Imported music could not be loaded:", e);
    }
  }

  /* =========================================================
     Elements
     ========================================================= */
  const decks = [$("#deckA"), $("#deckB")];
  let audio = decks[0]; // the deck that is playing now
  const otherDeck = () => (audio === decks[0] ? decks[1] : decks[0]);
  const app = $(".app");
  const content = $("#content");
  const view = $("#view");
  const shelf = $("#shelf");
  const queuePanel = $("#queue");
  const queueBody = $("#queueBody");
  const np = $("#np");
  const lyricsEl = $("#lyrics");
  const viz = $("#viz");
  const menu = $("#menu");
  const toastEl = $("#toast");
  const tip = $("#tip");
  const volumeEl = $("#volume");
  const muteBtn = $("#muteBtn");
  const themeBtn = $("#themeBtn");
  const shortcuts = $("#shortcuts");
  const soundDlg = $("#sound");
  const miniLine = $("#miniLine");
  const dropzone = $("#dropzone");
  const fileInput = $("#fileInput");

  /* =========================================================
     State
     ========================================================= */
  let keySeq = 0;
  const entry = (id, user = false) => ({ id, key: ++keySeq, user });

  const state = {
    queue: [], // [{ id, key, user }] in play order
    index: -1,
    base: [], // the collection's own order, for switching shuffle off
    context: { key: "all", label: "All songs", href: "#/" },
    shuffle: !!store.get("shuffle", false),
    repeat: ["off", "all", "one"].includes(store.get("repeat")) ? store.get("repeat") : "off",
    liked: new Set(store.get("liked", [])),
    recent: store.get("recent", []),
    playlists: (store.get("playlists", []) || []).filter((p) => p && p.id && Array.isArray(p.ids)),
    volume: clamp(Number(store.get("volume", 0.8)) || 0, 0, 1),
    muted: !!store.get("muted", false),
    seeking: false,
    pendingSeek: 0,
    wantPlay: false,
    errors: 0,
    counted: false, // added to recently played for this load
    statCounted: false, // counted as a play in the stats for this load
    listened: 0,
    lastTick: 0,
    lastSave: 0,
    sleep: { mode: "off", end: 0 },
    lyricsOpen: false,
  };

  const current = () => {
    const e = state.queue[state.index];
    return e ? trackById.get(e.id) || null : null;
  };

  // Drop ids that no longer exist (an imported song removed in another tab, say).
  function pruneMissing() {
    state.liked = new Set(Array.from(state.liked).filter((id) => trackById.has(id)));
    state.recent = state.recent.filter((id) => trackById.has(id));
    state.playlists.forEach((p) => (p.ids = p.ids.filter((id) => trackById.has(id))));
  }

  /* =========================================================
     Collections
     ========================================================= */
  const likedIds = () => Array.from(state.liked).filter((id) => trackById.has(id)).reverse();
  const playlistById = (id) => state.playlists.find((p) => p.id === id);
  const playlistTracks = (p) => p.ids.map((id) => trackById.get(id)).filter(Boolean);

  function allArtists() {
    const counts = new Map();
    TRACKS.forEach((t) => t.artists.forEach((a) => counts.set(a, (counts.get(a) || 0) + 1)));
    return Array.from(counts, ([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }

  function search(q) {
    const needle = q.trim().toLowerCase();
    if (!needle) return { tracks: [], albums: [], playlists: [] };
    const has = (s) => String(s).toLowerCase().includes(needle);
    return {
      tracks: TRACKS.filter((t) => has(t.title) || t.artists.some(has) || has(albumById.get(t.album).title)),
      albums: ALBUMS.filter((a) => has(a.title) || has(a.artist)),
      playlists: state.playlists.filter((p) => has(p.name)),
    };
  }

  const RANGES = { 7: "Last 7 days", 30: "Last 30 days", all: "All time" };
  function topSongs(range) {
    const s = MPStats.summary(range === "all" ? null : Number(range));
    return s.songs
      .filter((e) => trackById.has(e.id) && (e.plays || e.seconds >= 30))
      .sort((a, b) => b.plays - a.plays || b.seconds - a.seconds);
  }

  function getCollection(key) {
    if (key === "all") return { ids: TRACKS.map((t) => t.id), ctx: { key, label: "All songs", href: "#/" } };
    if (key === "liked") return { ids: likedIds(), ctx: { key, label: "Liked Songs", href: "#/liked" } };
    if (key === "recent") return { ids: state.recent.filter((id) => trackById.has(id)), ctx: { key, label: "Recently played", href: "#/" } };
    if (key.startsWith("album:")) {
      const a = albumById.get(key.slice(6));
      if (a) return { ids: albumTracks(a.id).map((t) => t.id), ctx: { key, label: a.title, href: "#/album/" + a.id } };
    }
    if (key.startsWith("playlist:")) {
      const p = playlistById(key.slice(9));
      if (p) return { ids: playlistTracks(p).map((t) => t.id), ctx: { key, label: p.name, href: "#/playlist/" + p.id } };
    }
    if (key.startsWith("top:")) {
      const r = key.slice(4);
      return { ids: topSongs(r).slice(0, 10).map((e) => e.id), ctx: { key, label: "Your top songs", href: "#/stats?range=" + r } };
    }
    if (key.startsWith("search:")) {
      const q = key.slice(7);
      return { ids: search(q).tracks.map((t) => t.id), ctx: { key, label: `Search: “${q}”`, href: "#/search?q=" + encodeURIComponent(q) } };
    }
    return { ids: [], ctx: { key, label: "Your library", href: "#/" } };
  }

  /* =========================================================
     Sound chain: equalizer, crossfade, visualizer
     The Web Audio graph is built only when the equalizer or visualizer needs it,
     and only over http(s): a page opened from a file cannot route its own audio.
     ========================================================= */
  const AC = window.AudioContext || window.webkitAudioContext;
  const fx = { supported: !!AC && /^https?:$/.test(location.protocol), ctx: null, filters: [], pre: null, analyser: null };

  function ensureGraph() {
    if (fx.ctx) return true;
    if (!fx.supported) return false;
    try {
      const ctx = new AC();
      fx.pre = ctx.createGain();
      fx.filters = BANDS.map((f, i) => {
        const b = ctx.createBiquadFilter();
        b.type = i === 0 ? "lowshelf" : i === BANDS.length - 1 ? "highshelf" : "peaking";
        b.frequency.value = f;
        b.Q.value = 1.1;
        return b;
      });
      fx.analyser = ctx.createAnalyser();
      fx.analyser.fftSize = 2048;
      fx.analyser.smoothingTimeConstant = 0.82;
      let node = fx.pre;
      fx.filters.forEach((f) => {
        node.connect(f);
        node = f;
      });
      node.connect(fx.analyser);
      fx.analyser.connect(ctx.destination);
      decks.forEach((d) => {
        const src = ctx.createMediaElementSource(d);
        const g = ctx.createGain();
        src.connect(g);
        g.connect(fx.pre);
        d._gain = g;
      });
      fx.ctx = ctx;
      applyEq();
      return true;
    } catch (e) {
      console.warn("Sound effects are not available:", e);
      fx.supported = false;
      return false;
    }
  }

  const dbToGain = (db) => Math.pow(10, db / 20);
  function applyEq() {
    if (!fx.ctx) return;
    const gains = settings.eq.on ? settings.eq.gains : BANDS.map(() => 0);
    const now = fx.ctx.currentTime;
    fx.filters.forEach((f, i) => f.gain.setTargetAtTime(gains[i], now, 0.03));
    // Pull the level down by half the biggest boost so boosts do not clip.
    fx.pre.gain.setTargetAtTime(dbToGain(-Math.max(0, ...gains) * 0.5), now, 0.03);
  }

  // Each deck has its own fade level on top of the master volume.
  function applyDeckVolume(d) {
    d.volume = clamp(state.volume * (d._fade == null ? 1 : d._fade), 0, 1);
    d.muted = state.muted;
  }

  function rampDeck(d, from, to, secs) {
    clearInterval(d._ramp);
    if (fx.ctx && d._gain) {
      const g = d._gain.gain;
      const now = fx.ctx.currentTime;
      g.cancelScheduledValues(now);
      g.setValueAtTime(from, now);
      g.linearRampToValueAtTime(to, now + secs);
      d._fade = 1;
      applyDeckVolume(d);
      return;
    }
    // Without Web Audio: step the element volume. Timers keep running in a background tab.
    const t0 = performance.now();
    d._fade = from;
    applyDeckVolume(d);
    d._ramp = setInterval(() => {
      const p = clamp((performance.now() - t0) / (secs * 1000), 0, 1);
      d._fade = from + (to - from) * p;
      applyDeckVolume(d);
      if (p >= 1) clearInterval(d._ramp);
    }, 40);
  }

  function resetDeck(d) {
    clearInterval(d._ramp);
    d._fade = 1;
    if (d._gain && fx.ctx) {
      d._gain.gain.cancelScheduledValues(fx.ctx.currentTime);
      d._gain.gain.setValueAtTime(1, fx.ctx.currentTime);
    }
    applyDeckVolume(d);
  }

  function emptyDeck(d) {
    d.pause();
    if (d.getAttribute("src")) {
      d.removeAttribute("src");
      d.load();
    }
    resetDeck(d);
  }

  let xfade = null; // { out, timer } while one song fades into the next
  function finishCrossfade() {
    if (!xfade) return;
    clearTimeout(xfade.timer);
    const out = xfade.out;
    xfade = null;
    emptyDeck(out);
    resetDeck(audio);
  }

  function checkCrossfade() {
    const cf = settings.crossfade;
    if (!cf || xfade || audio.paused || state.repeat === "one" || state.sleep.mode === "song") return;
    const d = audio.duration;
    if (!Number.isFinite(d) || d < cf * 3) return;
    if (d - audio.currentTime > cf * (audio.playbackRate || 1)) return;
    if (!(state.index < state.queue.length - 1 || state.repeat === "all")) return;
    next(true, true);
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
    if (!ids.length) return toast("Nothing to play here yet");
    setQueue(ids, startId, ctx);
    load(true);
  }

  function load(autoplay, startAt = 0, fade = false) {
    const t = current();
    if (!t) return;
    finishCrossfade();
    cancelSleepFade();
    if (fade && autoplay && settings.crossfade) {
      const out = audio;
      audio = otherDeck();
      emptyDeck(audio);
      xfade = { out, timer: setTimeout(finishCrossfade, settings.crossfade * 1000 + 150) };
      rampDeck(out, 1, 0, settings.crossfade);
      rampDeck(audio, 0, 1, settings.crossfade);
    } else {
      emptyDeck(otherDeck());
      resetDeck(audio);
    }
    state.pendingSeek = startAt;
    state.wantPlay = autoplay;
    state.counted = false;
    state.statCounted = false;
    state.listened = 0;
    audio.src = srcFor(t);
    audio.defaultPlaybackRate = settings.speed;
    audio.playbackRate = settings.speed;
    if (autoplay) play();
    renderNow();
    renderPlaying();
    saveSession();
  }

  function play() {
    if (!current()) return playFrom("all");
    state.wantPlay = true;
    cancelSleepFade();
    if (settings.eq.on || settings.visualizer) ensureGraph();
    if (fx.ctx && fx.ctx.state === "suspended") fx.ctx.resume();
    const p = audio.play();
    if (p && p.catch) {
      p.catch((err) => {
        // AbortError: a newer load replaced this one. NotAllowedError: the browser wants a tap first.
        if (err.name !== "AbortError" && err.name !== "NotAllowedError") console.warn(err);
      });
    }
  }

  function pause() {
    finishCrossfade();
    audio.pause();
  }

  function toggle() {
    if (!current()) return playFrom("all");
    if (audio.paused) play();
    else pause();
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

  function next(auto = false, fade = false) {
    if (!state.queue.length) return;
    if (auto && state.sleep.mode === "song") {
      setSleep("off", true);
      pause();
      return toast("Sleep timer: stopped at the end of the song");
    }
    if (auto && state.repeat === "one") {
      audio.currentTime = 0;
      play();
      return;
    }
    if (advance()) return load(true, 0, fade);

    // End of the queue.
    if (state.shuffle) {
      const cur = current();
      state.queue = shuffled(state.base).map((id) => entry(id));
      if (cur && state.queue.length > 1 && state.queue[0].id === cur.id) state.queue.push(state.queue.shift());
    }
    state.index = 0;
    if (state.repeat === "all" || !auto) {
      load(true, 0, fade);
    } else {
      load(false);
      toast("That was the last song in the queue");
    }
  }

  function prev() {
    if (!current()) return;
    if (audio.currentTime > 3 || (state.index === 0 && state.repeat !== "all")) {
      finishCrossfade();
      audio.currentTime = 0;
      if (audio.paused) play();
      return;
    }
    state.index = state.index > 0 ? state.index - 1 : state.queue.length - 1;
    load(true);
  }

  const duration = () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) return audio.duration;
    const t = current();
    return t ? t.duration : 0;
  };

  function seekTo(sec) {
    if (!current()) return;
    finishCrossfade();
    const d = duration();
    sec = clamp(sec, 0, d ? d - 0.25 : 0);
    if (audio.readyState >= 1) audio.currentTime = sec;
    else state.pendingSeek = sec;
    paintSeek(sec);
    updatePositionState();
    syncLyrics(true);
  }
  const seekBy = (sec) => seekTo(audio.currentTime + sec);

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

  function addToQueue(id, playNext, quiet = false) {
    const t = trackById.get(id);
    if (!t) return;
    if (!current()) {
      state.base = [id];
      state.queue = [entry(id)];
      state.index = 0;
      state.context = getCollection("album:" + t.album).ctx;
      return load(true);
    }
    let i = state.index + 1;
    if (!playNext) while (i < state.queue.length && state.queue[i].user) i++;
    state.queue.splice(i, 0, entry(id, true));
    if (!quiet) toast(playNext ? `“${t.title}” plays next` : `“${t.title}” added to the queue`);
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
    decks.forEach(applyDeckVolume);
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

  /* ---------- Speed ---------- */
  function setSpeed(v) {
    settings.speed = v;
    saveSettings();
    decks.forEach((d) => {
      d.defaultPlaybackRate = v;
      d.playbackRate = v;
    });
    renderSoundState();
    updatePositionState();
  }

  /* ---------- Sleep timer ---------- */
  let sleepTick = null;
  let sleepFade = null;
  function setSleep(mode, quiet = false) {
    clearInterval(sleepTick);
    cancelSleepFade();
    if (mode === "off") state.sleep = { mode: "off", end: 0 };
    else if (mode === "song") state.sleep = { mode: "song", end: 0 };
    else {
      state.sleep = { mode: "time", end: Date.now() + Number(mode) * 60000, minutes: Number(mode) };
      sleepTick = setInterval(() => {
        if (Date.now() >= state.sleep.end) sleepNow();
        else renderSleep();
      }, 1000);
    }
    renderSoundState();
    if (!quiet) {
      toast(mode === "off" ? "Sleep timer is off" : mode === "song" ? "Music stops at the end of this song" : `Music stops in ${mode} min`);
    }
  }

  // Time is up: fade out over 8 seconds, then pause.
  function sleepNow() {
    clearInterval(sleepTick);
    state.sleep = { mode: "off", end: 0 };
    renderSoundState();
    if (audio.paused) return;
    finishCrossfade();
    const d = audio;
    rampDeck(d, 1, 0, 8);
    sleepFade = setTimeout(() => {
      sleepFade = null;
      d.pause();
      resetDeck(d);
      toast("Sleep timer: music paused");
    }, 8000);
  }

  function cancelSleepFade() {
    if (!sleepFade) return;
    clearTimeout(sleepFade);
    sleepFade = null;
    resetDeck(audio);
  }

  function sleepText() {
    if (state.sleep.mode === "song") return "End of song";
    if (state.sleep.mode !== "time") return "";
    return fmt(Math.max(0, (state.sleep.end - Date.now()) / 1000));
  }

  /* ---------- Likes ---------- */
  function setLiked(id, on, quiet = false) {
    const t = trackById.get(id);
    if (!t || state.liked.has(id) === on) return;
    if (on) state.liked.add(id);
    else state.liked.delete(id);
    store.set("liked", Array.from(state.liked));
    if (!quiet) toast(on ? `Saved “${t.title}” to Liked Songs` : `Removed “${t.title}” from Liked Songs`);
    renderLikes();
    renderShelf();
    const r = route();
    if (r.name === "liked" || r.name === "library") render({ focus: false, keepScroll: true });
  }
  const toggleLike = (id) => setLiked(id, !state.liked.has(id));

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
    state.recent = [id, ...state.recent.filter((x) => x !== id)].slice(0, 12);
    store.set("recent", state.recent);
  }

  /* ---------- Session (resume where you left off) ---------- */
  function saveSession() {
    if (!current()) return store.remove("session");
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
     Playlists
     ========================================================= */
  const savePlaylists = () => store.set("playlists", state.playlists);

  function createPlaylist(name, ids = []) {
    const p = { id: "pl-" + uid(), name: name.slice(0, 80), ids: ids.filter((id) => trackById.has(id)), created: Date.now() };
    state.playlists.push(p);
    savePlaylists();
    renderShelf();
    return p;
  }

  function addToPlaylist(pid, ids, quiet = false) {
    const p = playlistById(pid);
    if (!p) return;
    const fresh = ids.filter((id) => trackById.has(id) && !p.ids.includes(id));
    if (!fresh.length) {
      if (!quiet) toast(ids.length === 1 ? `Already in ${p.name}` : `Those songs are already in ${p.name}`);
      return;
    }
    p.ids.push(...fresh);
    savePlaylists();
    if (!quiet) toast(fresh.length === 1 ? `Added “${trackById.get(fresh[0]).title}” to ${p.name}` : `Added ${plural(fresh.length, "song")} to ${p.name}`);
    afterPlaylistChange(p);
  }

  function insertIntoPlaylist(pid, id, at) {
    const p = playlistById(pid);
    if (!p || !trackById.has(id)) return;
    const was = p.ids.indexOf(id);
    if (was >= 0) {
      p.ids.splice(was, 1);
      if (was < at) at--;
    }
    p.ids.splice(clamp(at, 0, p.ids.length), 0, id);
    savePlaylists();
    if (was < 0) toast(`Added “${trackById.get(id).title}” to ${p.name}`);
    afterPlaylistChange(p);
  }

  function removeFromPlaylist(pid, id) {
    const p = playlistById(pid);
    if (!p) return;
    p.ids = p.ids.filter((x) => x !== id);
    savePlaylists();
    toast(`Removed from ${p.name}`);
    afterPlaylistChange(p);
  }

  function movePlaylistTrack(pid, id, by) {
    const p = playlistById(pid);
    if (!p) return;
    const i = p.ids.indexOf(id);
    const j = clamp(i + by, 0, p.ids.length - 1);
    if (i < 0 || i === j) return;
    p.ids.splice(j, 0, p.ids.splice(i, 1)[0]);
    savePlaylists();
    afterPlaylistChange(p, id);
  }

  function afterPlaylistChange(p, focusId) {
    if (state.context.key === "playlist:" + p.id) state.base = playlistTracks(p).map((t) => t.id);
    renderShelf();
    const r = route();
    if ((r.name === "playlist" && r.id === p.id) || r.name === "library" || r.name === "home") {
      render({ focus: false, keepScroll: true });
      if (focusId) {
        const btn = $(`.view .row[data-id="${CSS.escape(focusId)}"] .row__more`);
        if (btn) btn.focus();
      }
    }
  }

  async function newPlaylist(withIds = [], what = "") {
    const name = await askName({ title: "New playlist", value: `My playlist #${state.playlists.length + 1}`, ok: "Create playlist" });
    if (!name) return null;
    const p = createPlaylist(name, withIds);
    toast(withIds.length ? `Created ${p.name} with ${what}` : `Created ${p.name}`);
    if (!withIds.length) location.hash = "#/playlist/" + p.id;
    else afterPlaylistChange(p);
    return p;
  }

  async function renamePlaylist(pid) {
    const p = playlistById(pid);
    if (!p) return;
    const name = await askName({ title: "Rename playlist", value: p.name, ok: "Save name" });
    if (!name || name === p.name) return;
    p.name = name.slice(0, 80);
    savePlaylists();
    if (state.context.key === "playlist:" + p.id) state.context.label = p.name;
    renderShelf();
    render({ focus: false, keepScroll: true });
    renderNow();
  }

  async function deletePlaylist(pid) {
    const p = playlistById(pid);
    if (!p) return;
    const ok = await confirmAction({
      title: `Delete ${p.name}?`,
      text: "The playlist goes; its songs stay in your library. This can't be undone.",
      ok: "Delete playlist",
    });
    if (!ok) return;
    state.playlists = state.playlists.filter((x) => x !== p);
    savePlaylists();
    toast(`Deleted ${p.name}`);
    if (route().name === "playlist") location.hash = "#/library";
    else render({ focus: false, keepScroll: true });
    renderShelf();
  }

  /* =========================================================
     Import (drag and drop or file picker)
     ========================================================= */
  let importing = false;

  function probeDuration(file) {
    return new Promise((resolve) => {
      const a = new Audio();
      const url = URL.createObjectURL(file);
      let timer;
      const done = (v) => {
        clearTimeout(timer);
        URL.revokeObjectURL(url);
        a.removeAttribute("src");
        resolve(v);
      };
      timer = setTimeout(() => done(0), 8000);
      a.preload = "metadata";
      a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? a.duration : 0);
      a.onerror = () => done(-1);
      a.src = url;
    });
  }

  async function importOne(file) {
    const isMp3 = /\.mp3$/i.test(file.name) || file.type === "audio/mpeg";
    let tags = {};
    let seconds = 0;
    if (isMp3 && window.ID3) {
      const head = new Uint8Array(await file.slice(0, 10).arrayBuffer());
      const size = ID3.tagSize(head);
      const bytes = new Uint8Array(await file.slice(0, size + 32768).arrayBuffer());
      tags = ID3.parse(bytes) || {};
      seconds = ID3.duration(bytes, file.size) || 0;
    }
    if (!seconds) seconds = await probeDuration(file);
    if (seconds < 0) throw new Error("This browser can't play " + file.name);

    const named = fromFileName(file.name);
    const title = smartCase(tags.title || named.title) || "Untitled";
    const artists = splitArtists(smartCase(tags.artist || named.artist || "Unknown artist"));
    const duration = Math.round(seconds);
    const dupe = TRACKS.find(
      (t) =>
        t.title.toLowerCase() === title.toLowerCase() &&
        t.artists[0].toLowerCase() === artists[0].toLowerCase() &&
        (!duration || Math.abs((t.duration || 0) - duration) <= 2)
    );
    if (dupe) return { dupe };

    const albumTitle = smartCase(tags.album || title);
    const albumArtist = smartCase(tags.albumArtist) || (artists.length === 2 ? artists.join(" & ") : artists[0]);
    let album = ALBUMS.find(
      (a) =>
        a.title.toLowerCase() === albumTitle.toLowerCase() &&
        (a.artist.toLowerCase() === albumArtist.toLowerCase() || a.artist.toLowerCase().startsWith(artists[0].toLowerCase()))
    );
    if (!album) {
      const rec = {
        id: "ua-" + uid(),
        title: albumTitle,
        artist: albumArtist,
        year: Number(tags.year) || undefined,
        cover: tags.picture ? new Blob([tags.picture.data], { type: tags.picture.mime }) : null,
        added: Date.now(),
      };
      await MPDB.put("albums", rec);
      album = addImportedAlbum(rec);
    }

    const rec = {
      id: "ut-" + uid(),
      title,
      artists,
      album: album.id,
      no: tags.track || named.track || 0,
      duration,
      blob: file,
      lyrics: tags.lyrics || null,
      synced: tags.syncedLyrics && tags.syncedLyrics.length ? tags.syncedLyrics : null,
      added: Date.now(),
    };
    await MPDB.put("tracks", rec);
    return { track: addImportedTrack(rec) };
  }

  async function importFiles(list) {
    if (importing) return toast("Still adding the last batch, one moment");
    const all = Array.from(list || []);
    const files = all.filter((f) => AUDIO_FILE.test(f.name) || (f.type || "").startsWith("audio/"));
    if (!files.length) return toast(all.length ? "Those aren't audio files. Try MP3, M4A, WAV, OGG or FLAC." : "No files to add");
    if (!window.MPDB || !MPDB.available()) return toast("This browser can't keep music on this device");
    importing = true;
    const added = [];
    let dupes = 0;
    let failed = 0;
    for (let i = 0; i < files.length; i++) {
      toast(files.length === 1 ? `Adding ${files[i].name}…` : `Adding ${i + 1} of ${files.length}: ${files[i].name}`, { sticky: true });
      try {
        const r = await importOne(files[i]);
        if (r.dupe) dupes++;
        else added.push(r.track);
      } catch (e) {
        console.warn(e);
        failed++;
      }
    }
    importing = false;
    const bits = [];
    if (added.length) bits.push(`Added ${plural(added.length, "song")}`);
    if (dupes) bits.push(`${plural(dupes, "song")} already in your library`);
    if (failed) bits.push(`${plural(failed, "file")} couldn't be read`);
    toast(bits.join(" · ") || "Nothing added");
    if (!added.length) return;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    renderShelf();
    const albumsAdded = new Set(added.map((t) => t.album));
    const target = albumsAdded.size === 1 ? "#/album/" + added[0].album : "#/library";
    if (location.hash === target) render({ focus: false });
    else location.hash = target;
  }

  async function removeFromLibrary(id) {
    const t = trackById.get(id);
    if (!t || !t.imported) return;
    const ok = await confirmAction({
      title: `Remove “${t.title}”?`,
      text: "It leaves your library, playlists and Liked Songs on this device. The original file on your computer is not touched.",
      ok: "Remove song",
    });
    if (!ok) return;
    if (current() === t) {
      if (state.queue.length > 1) next();
      else emptyDeck(audio);
    }
    try {
      await MPDB.del("tracks", id);
    } catch (e) {
      console.warn(e);
    }
    if (t.url) URL.revokeObjectURL(t.url);
    TRACKS.splice(TRACKS.indexOf(t), 1);
    trackById.delete(id);

    // Out of every list
    const curEntry = state.queue[state.index];
    state.queue = state.queue.filter((e) => e.id !== id);
    state.index = state.queue.length ? Math.max(0, state.queue.indexOf(curEntry)) : -1;
    state.base = state.base.filter((x) => x !== id);
    state.liked.delete(id);
    store.set("liked", Array.from(state.liked));
    state.recent = state.recent.filter((x) => x !== id);
    store.set("recent", state.recent);
    state.playlists.forEach((p) => (p.ids = p.ids.filter((x) => x !== id)));
    savePlaylists();
    store.remove("lyrics:" + id);
    lyricsCache.delete(id);
    MPStats.forget(id);

    // An album with nothing left goes too
    const a = albumById.get(t.album);
    if (a && a.imported && !TRACKS.some((x) => x.album === a.id)) {
      try {
        await MPDB.del("albums", a.id);
      } catch (e) {
        console.warn(e);
      }
      if (a.cover.startsWith("blob:")) URL.revokeObjectURL(a.cover);
      ALBUMS.splice(ALBUMS.indexOf(a), 1);
      albumById.delete(a.id);
    }
    toast(`Removed “${t.title}”`);
    renderShelf();
    const r = route();
    if (r.name === "notfound") location.hash = "#/library";
    else render({ focus: false, keepScroll: true });
    renderNow();
    renderPlaying();
    saveSession();
  }

  /* =========================================================
     Lyrics
     ========================================================= */
  const lyricsCache = new Map(); // id -> { synced, lines, source } | null
  let lyricsFor = null; // the song the panel shows
  let lyricActive = -1;
  let lyricsTouched = 0; // when the listener last scrolled the lyrics by hand

  async function getLyrics(t) {
    if (lyricsCache.has(t.id)) return lyricsCache.get(t.id);
    let out = null;
    const mine = store.get("lyrics:" + t.id, null);
    if (mine && mine.text) out = { ...MPLyrics.parse(mine.text), source: mine.source || "you" };
    else if (t.lyricsSynced && t.lyricsSynced.length) out = { synced: true, lines: t.lyricsSynced, source: "file" };
    else if (t.lyricsText) out = { ...MPLyrics.parse(t.lyricsText), source: "file" };
    else {
      const text = t.imported ? null : await MPLyrics.fromFile(t.id);
      if (text) out = { ...MPLyrics.parse(text), source: "folder" };
    }
    if (out && !out.lines) out = null;
    lyricsCache.set(t.id, out);
    return out;
  }

  const SOURCE = { you: "Added by you", file: "From the music file", folder: "From the lyrics folder", LRCLIB: "From LRCLIB, a free lyrics library" };

  function lyricsEmpty(title, text, find = true) {
    return `<div class="lyrics__empty">
      <h3>${title}</h3>
      <p>${text}</p>
      <div class="actions">
        ${find ? `<button class="btn btn--primary btn--sm" type="button" data-action="find-lyrics">${icon("globe")}<span>Find lyrics online</span></button>` : ""}
        <button class="btn ${find ? "btn--ghost" : "btn--primary"} btn--sm" type="button" data-action="edit-lyrics">${icon("pencil")}<span>Add lyrics</span></button>
      </div>
    </div>`;
  }

  async function renderLyrics(force = false) {
    if (!state.lyricsOpen) return;
    const t = current();
    if (!t) return;
    if (!force && lyricsFor === t.id) return;
    lyricsFor = t.id;
    lyricActive = -1;
    lyricsEl.innerHTML = `<p class="lyrics__status">Looking for lyrics…</p>`;
    const l = await getLyrics(t);
    if (lyricsFor !== t.id) return;
    if (!l) {
      lyricsEl.innerHTML = lyricsEmpty(
        `No lyrics for “${esc(t.title)}” yet`,
        "Look them up on LRCLIB, a free lyrics library, or paste them in yourself."
      );
      return;
    }
    const body = l.synced
      ? l.lines.map((x, i) => `<button class="lyric" type="button" data-i="${i}" data-t="${x.t}">${esc(x.text) || "♪"}</button>`).join("")
      : l.lines.map((x) => (x ? `<p class="lyric lyric--plain">${esc(x)}</p>` : `<p class="lyric lyric--gap" aria-hidden="true"></p>`)).join("");
    lyricsEl.innerHTML = `<div class="lyrics__lines ${l.synced ? "is-synced" : ""}">${body}</div>
      <footer class="lyrics__foot">
        <span>${esc(SOURCE[l.source] || "")}${l.synced ? "" : " · not timed to the song"}</span>
        <button class="text-btn" type="button" data-action="edit-lyrics">Edit lyrics</button>
      </footer>`;
    lyricsEl.scrollTop = 0;
    syncLyrics(true);
  }

  function syncLyrics(jump = false) {
    if (!state.lyricsOpen || np.hidden) return;
    const t = current();
    const l = t && lyricsCache.get(t.id);
    if (!l || !l.synced || lyricsFor !== t.id) return;
    const now = audio.currentTime + 0.2;
    let i = -1;
    for (let k = 0; k < l.lines.length; k++) {
      if (l.lines[k].t <= now) i = k;
      else break;
    }
    if (i === lyricActive && !jump) return;
    lyricActive = i;
    $$(".lyric", lyricsEl).forEach((el, k) => {
      el.classList.toggle("is-active", k === i);
      el.classList.toggle("is-past", k < i);
    });
    const el = i >= 0 ? $(`.lyric[data-i="${i}"]`, lyricsEl) : null;
    if (el && (jump || Date.now() - lyricsTouched > 4000)) {
      lyricsEl.scrollTo({ top: el.offsetTop - lyricsEl.clientHeight * 0.35, behavior: jump || reducedMotion() ? "auto" : "smooth" });
    }
  }

  async function findLyricsOnline() {
    const t = current();
    if (!t) return;
    const a = albumById.get(t.album);
    lyricsFor = t.id;
    lyricsEl.innerHTML = `<p class="lyrics__status">Searching LRCLIB for “${esc(t.title)}”…</p>`;
    try {
      const text = await MPLyrics.fromLRCLIB({ title: t.title, artist: t.artists[0], album: a.title, duration: t.duration });
      if (current() !== t) return;
      if (!text) {
        lyricsEl.innerHTML = lyricsEmpty("LRCLIB has no lyrics for this song", "You can paste them in yourself.", false);
        return;
      }
      store.set("lyrics:" + t.id, { text, source: "LRCLIB" });
      lyricsCache.delete(t.id);
      renderLyrics(true);
    } catch (e) {
      console.warn(e);
      if (current() !== t) return;
      lyricsEl.innerHTML = lyricsEmpty("Couldn't reach LRCLIB", "Check the connection and try again, or paste the lyrics in yourself.");
    }
  }

  const toLrc = (x) => {
    const m = Math.floor(x.t / 60);
    const s = (x.t % 60).toFixed(2).padStart(5, "0");
    return `[${String(m).padStart(2, "0")}:${s}] ${x.text}`;
  };

  async function editLyrics() {
    const t = current();
    if (!t) return;
    const d = $("#lyricsDialog");
    const area = d.querySelector("textarea");
    const mine = store.get("lyrics:" + t.id, null);
    const l = await getLyrics(t);
    area.value = mine ? mine.text : l ? (l.synced ? l.lines.map(toLrc).join("\n") : l.lines.join("\n")) : "";
    $("#lyricsFor").textContent = `Lyrics for “${t.title}”`;
    $("#lyricsRemove").hidden = !mine;
    const result = await openDialog(d, area);
    if (result === "ok") {
      const text = area.value.trim();
      if (text) store.set("lyrics:" + t.id, { text, source: "you" });
      else store.remove("lyrics:" + t.id);
    } else if (result === "remove") {
      store.remove("lyrics:" + t.id);
    } else return;
    lyricsCache.delete(t.id);
    renderLyrics(true);
    toast(result === "remove" ? "Lyrics removed" : "Lyrics saved");
  }

  function setLyricsOpen(open) {
    state.lyricsOpen = open;
    np.classList.toggle("np--lyrics", open);
    lyricsEl.hidden = !open;
    $$('[data-action="lyrics"]').forEach((b) => {
      b.setAttribute("aria-pressed", String(open));
      setLabel(b, open ? "Hide lyrics" : "Show lyrics");
    });
    if (open) renderLyrics(true);
    else lyricsFor = null;
  }

  function toggleLyrics() {
    if (!current()) return toast("Pick a song to start");
    if (np.hidden) {
      setLyricsOpen(true);
      return openNP();
    }
    setLyricsOpen(!state.lyricsOpen);
  }

  /* =========================================================
     Colour from the album art, and the visualizer
     ========================================================= */
  let tintFor = null;
  async function updateAccent() {
    const t = current();
    const clear = () =>
      [document.documentElement, np].forEach((el) => ["--accent", "--accent-step"].forEach((p) => el.style.removeProperty(p)));
    if (!settings.tint || !t) {
      tintFor = null;
      return clear();
    }
    const a = albumById.get(t.album);
    const theme = document.documentElement.dataset.theme;
    const key = a.id + theme;
    if (tintFor === key) return;
    tintFor = key;
    const rgb = await MPColor.dominant(a.thumb);
    if (tintFor !== key) return;
    if (!rgb) return clear();
    const page = MPColor.fit(rgb, theme);
    const dark = theme === "dark" ? page : MPColor.fit(rgb, "dark");
    document.documentElement.style.setProperty("--accent", page.accent);
    document.documentElement.style.setProperty("--accent-step", page.step);
    np.style.setProperty("--accent", dark.accent);
    np.style.setProperty("--accent-step", dark.step);
  }

  let vizFrame = 0;
  let vizData = null;
  const npCover = $("#npCover");
  const vizActive = () => settings.visualizer && fx.analyser && !np.hidden && !audio.paused && !reducedMotion();

  function startViz() {
    if (vizFrame || !vizActive()) return;
    vizFrame = requestAnimationFrame(drawViz);
  }

  function stopViz() {
    cancelAnimationFrame(vizFrame);
    vizFrame = 0;
    viz.getContext("2d").clearRect(0, 0, viz.width, viz.height);
    npCover.style.transform = "";
  }

  function drawViz() {
    vizFrame = 0;
    if (!vizActive()) return stopViz();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = viz.clientWidth;
    const h = viz.clientHeight;
    if (viz.width !== Math.round(w * dpr) || viz.height !== Math.round(h * dpr)) {
      viz.width = Math.round(w * dpr);
      viz.height = Math.round(h * dpr);
    }
    const an = fx.analyser;
    if (!vizData) vizData = new Uint8Array(an.frequencyBinCount);
    an.getByteFrequencyData(vizData);
    const c = viz.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const n = clamp(Math.floor(w / 18), 24, 96);
    const gap = 4;
    const bw = (w - gap * (n - 1)) / n;
    const r = Math.min(4, bw / 2);
    const nyquist = fx.ctx.sampleRate / 2;
    const lo = Math.log(32);
    const hi = Math.log(16000);
    c.fillStyle = getComputedStyle(np).getPropertyValue("--accent").trim() || "#ff7426";
    c.globalAlpha = state.lyricsOpen ? 0.2 : 0.36;
    for (let i = 0; i < n; i++) {
      // Log-spaced bands so the bass does not take half the width.
      const f0 = Math.exp(lo + ((hi - lo) * i) / n);
      const f1 = Math.exp(lo + ((hi - lo) * (i + 1)) / n);
      const b0 = Math.floor((f0 / nyquist) * vizData.length);
      const b1 = Math.max(b0 + 1, Math.floor((f1 / nyquist) * vizData.length));
      let sum = 0;
      for (let k = b0; k < b1; k++) sum += vizData[k];
      const v = sum / (b1 - b0) / 255;
      const bh = Math.max(2, Math.pow(v, 1.7) * h * 0.9);
      const x = i * (bw + gap);
      c.beginPath();
      if (c.roundRect) c.roundRect(x, h - bh, bw, bh, [r, r, 0, 0]);
      else c.rect(x, h - bh, bw, bh);
      c.fill();
    }
    // The cover swells with the bass: two percent at most.
    let bass = 0;
    const bassBins = Math.max(2, Math.floor((140 / nyquist) * vizData.length));
    for (let k = 1; k <= bassBins; k++) bass += vizData[k];
    bass = bass / bassBins / 255;
    npCover.style.transform = state.lyricsOpen ? "" : `scale(${(1 + Math.pow(bass, 3) * 0.02).toFixed(4)})`;
    vizFrame = requestAnimationFrame(drawViz);
  }

  /* =========================================================
     Rendering: player
     ========================================================= */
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
    const pc = $("#pCover");
    if (a) {
      pc.classList.remove("is-empty");
      pc.src = a.thumb;
      npCover.src = a.cover;
      $("#npBg").src = a.thumb;
    } else {
      pc.classList.add("is-empty");
      pc.src = "img/icon.svg";
    }
    const ctxLink = $("#npContext");
    ctxLink.textContent = state.context.label;
    ctxLink.href = state.context.href;

    paintSeek(state.pendingSeek || audio.currentTime || 0);
    markCurrent();
    renderLikes();
    renderQueue();
    renderTitle();
    updateMediaSession();
    updateAccent();
    if (state.lyricsOpen) renderLyrics();
  }

  function markCurrent() {
    const t = current();
    const id = t ? t.id : null;
    $$(".view .row").forEach((r) => r.classList.toggle("is-current", r.dataset.id === id));
    $$("[data-collection-tile]").forEach((el) => el.classList.toggle("is-current", !!t && el.dataset.collectionTile === state.context.key));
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
      setLabel(b, `${mine ? "Pause" : "Play"} ${b.dataset.name || ""}`.trim());
    });
    const eyebrow = $("[data-np-eyebrow]");
    if (eyebrow) eyebrow.textContent = playing ? "Now playing" : "Continue listening";
    renderTitle();
    if (playing) startViz();
    else stopViz();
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

  function renderSleep() {
    const chip = $("#sleepChip");
    const on = state.sleep.mode !== "off";
    chip.hidden = !on;
    if (on) {
      chip.innerHTML = state.sleep.mode === "song" ? icon("timer") : `${icon("timer")}<span>${esc(sleepText())}</span>`;
      setLabel(chip, state.sleep.mode === "song" ? "Sleep timer: stops at the end of this song" : `Sleep timer: ${sleepText()} left`);
    }
    const status = $("#sleepStatus");
    if (status) status.textContent = on ? (state.sleep.mode === "song" ? "Stops at the end of this song" : `${sleepText()} left`) : "";
  }

  function renderSpeedChip() {
    const chip = $("#speedChip");
    chip.hidden = settings.speed === 1;
    chip.textContent = settings.speed + "×";
    setLabel(chip, `Playback speed ${settings.speed}×`);
  }

  function updateMediaSession() {
    if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;
    const t = current();
    if (!t) return;
    const a = albumById.get(t.album);
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title,
        artist: artistsOf(t),
        album: a.title,
        artwork: /^(https?|blob):/.test(new URL(a.cover, location.href).protocol) ? [{ src: new URL(a.cover, location.href).href }] : [],
      });
    } catch (e) {
      /* some browsers reject blob artwork */
    }
  }

  function updatePositionState() {
    if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
    const d = duration();
    if (!d) return;
    try {
      navigator.mediaSession.setPositionState({ duration: d, playbackRate: audio.playbackRate || 1, position: clamp(audio.currentTime, 0, d) });
    } catch (e) {
      /* metadata still loading */
    }
  }

  /* =========================================================
     Rendering: shared pieces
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
    const drag = opts.draggable ? ' draggable="true"' : "";
    return `<li class="row" data-id="${t.id}" data-index="${i}"${drag}>
      <button class="row__play" type="button" data-action="row" aria-label="Play ${esc(t.title)} by ${esc(artistsOf(t))}"></button>
      <span class="row__idx"><span>${opts.numbered ? t.no : i + 1}</span>${icon("play")}<b class="eq" aria-hidden="true"><i></i><i></i><i></i></b></span>
      <span class="row__main">
        ${opts.art === false ? "" : `<img class="row__art" src="${a.thumb}" alt="" width="44" height="44" loading="lazy" />`}
        <span class="row__text"><span class="row__title">${highlight(t.title, q)}</span><span class="row__artist">${highlight(artistsOf(t), q)}</span></span>
      </span>
      ${opts.album === false ? "" : `<a class="row__album" href="#/album/${a.id}">${highlight(a.title, q)}</a>`}
      ${likeButton(t)}
      <span class="row__dur">${opts.right ? esc(opts.right(t)) : fmt(t.duration)}</span>
      <button class="icon-btn icon-btn--sm row__more" type="button" data-action="menu" aria-haspopup="menu" aria-expanded="false" aria-label="More options for ${esc(t.title)}">${icon("more")}</button>
    </li>`;
  }

  function trackList(key, list, opts = {}) {
    const album = opts.album !== false;
    const draggable = finePointer() && opts.draggable !== false;
    return `<div class="tracks ${album ? "" : "tracks--album"} ${opts.right ? "tracks--wide-end" : ""}">
      <div class="tracks__head" aria-hidden="true"><span>#</span><span>Title</span>${album ? '<span class="th-album">Album</span>' : ""}<span></span>${opts.rightHead ? `<span class="th-right">${esc(opts.rightHead)}</span>` : icon("clock")}<span></span></div>
      <ol data-collection="${esc(key)}">${list.map((t, i) => rowHTML(t, i, { ...opts, draggable })).join("")}</ol>
    </div>`;
  }

  function playButton(key, name, cls = "btn btn--primary btn--round") {
    return `<button class="${cls}" type="button" data-action="play-collection" data-collection="${esc(key)}" data-name="${esc(name)}" aria-label="Play ${esc(name)}">${icon("play")}</button>`;
  }

  function playlistArt(p, cls) {
    const covers = [...new Set(playlistTracks(p).map((t) => albumById.get(t.album).thumb))];
    if (!covers.length) return `<div class="${cls} art--empty">${icon("playlist")}</div>`;
    if (covers.length < 4) return `<img class="${cls}" src="${covers[0]}" alt="" />`;
    return `<div class="${cls} art--mosaic">${covers.slice(0, 4).map((c) => `<img src="${c}" alt="" />`).join("")}</div>`;
  }

  function albumTile(a, eager) {
    const list = albumTracks(a.id);
    const key = "album:" + a.id;
    const type = albumType(a);
    return `<div class="tile" data-collection-tile="${key}">
      <div class="tile__frame">
        <img class="tile__img" src="${a.thumb}" alt="" width="400" height="400" ${eager ? "" : 'loading="lazy"'} />
        ${playButton(key, a.title, "play-btn tile__play")}
      </div>
      <a class="tile__link" href="#/album/${a.id}">${esc(a.title)}</a>
      <p class="tile__sub">${type === "Single" ? "Single" : `${a.year ? a.year + " · " : ""}${plural(list.length, "song")}`} · ${esc(a.artist)}</p>
    </div>`;
  }

  function playlistTile(p) {
    const key = "playlist:" + p.id;
    const n = playlistTracks(p).length;
    return `<div class="tile" data-collection-tile="${key}" data-drop="${key}">
      <div class="tile__frame">
        ${playlistArt(p, "tile__img")}
        ${n ? playButton(key, p.name, "play-btn tile__play") : ""}
      </div>
      <a class="tile__link" href="#/playlist/${p.id}">${esc(p.name)}</a>
      <p class="tile__sub">Playlist · ${plural(n, "song")}</p>
    </div>`;
  }

  function likedTile() {
    const n = likedIds().length;
    return `<div class="tile" data-collection-tile="liked" data-drop="liked">
      <div class="tile__frame art--liked">${icon("heart-fill")}${n ? playButton("liked", "Liked Songs", "play-btn tile__play") : ""}</div>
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

  const chipsFor = (artists) => artists.map((a) => `<a class="chip" href="#/search?q=${encodeURIComponent(a.name)}">${esc(a.name)}</a>`).join("");

  function collectionHeader({ art, eyebrow, title, meta, key, name, haze, bar = true, extra = "" }) {
    return `<header class="collection">
      ${haze ? `<div class="collection__haze" aria-hidden="true"><img src="${haze}" alt="" /></div>` : ""}
      ${art}
      <div>
        <span class="eyebrow">${eyebrow}</span>
        <h1 tabindex="-1">${esc(title)}</h1>
        <p class="meta">${meta}</p>
      </div>
    </header>
    ${bar
      ? `<div class="collection__bar">
      ${playButton(key, name)}
      <button class="icon-btn" type="button" data-action="shuffle-collection" data-collection="${esc(key)}" aria-label="Shuffle ${esc(name)}" title="Shuffle ${esc(name)}">${icon("shuffle")}</button>
      ${extra}
    </div>`
      : extra
        ? `<div class="collection__bar">${extra}</div>`
        : ""}`;
  }

  function greeting() {
    const h = new Date().getHours();
    return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  }

  /* =========================================================
     Views
     ========================================================= */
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
          <span class="eyebrow">${albumType(a)}${a.year ? " · " + a.year : ""}</span>
          <h2 id="featureTitle"><a href="#/album/${a.id}">${esc(a.title)}</a></h2>
          <p class="meta"><strong>${esc(a.artist)}</strong> · ${plural(list.length, "song")}, ${runtime(list)}</p>
          <div class="actions">
            <button class="btn btn--primary" type="button" data-action="play-collection" data-collection="album:${a.id}" data-name="${esc(a.title)}">${icon("play")}<span class="btn__label">Play</span></button>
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
    const playlistsHTML = state.playlists.length
      ? `<section class="section" aria-labelledby="plTitle">
          <div class="section__head"><h2 id="plTitle">Your playlists</h2><a class="section__link" href="#/library">See all</a></div>
          <div class="tiles">${likedTile()}${state.playlists.slice(0, 5).map(playlistTile).join("")}</div>
        </section>`
      : "";

    return `<h1 class="greeting" tabindex="-1">${greeting()}, ${esc(USER_NAME)}</h1>
      ${feature}
      ${recentHTML}
      ${playlistsHTML}
      <section class="section" aria-labelledby="albumsTitle">
        <div class="section__head"><h2 id="albumsTitle">Albums and singles</h2><a class="section__link" href="#/library">Your library</a></div>
        <div class="tiles">${ALBUMS.map((a, i) => albumTile(a, i < 3)).join("")}</div>
      </section>
      <section class="section" aria-labelledby="allTitle">
        <div class="section__head"><h2 id="allTitle">All songs</h2><span class="meta">${plural(TRACKS.length, "song")}, ${runtime(TRACKS)}</span></div>
        ${trackList("all", TRACKS)}
      </section>`;
  }

  function viewAlbum(id) {
    const a = albumById.get(id);
    const list = albumTracks(id);
    const others = ALBUMS.filter((x) => x.id !== id).slice(0, 8);
    return `${collectionHeader({
      art: `<img class="collection__art" src="${a.cover}" alt="" width="232" height="232" />`,
      eyebrow: `${albumType(a)}${a.year ? " · " + a.year : ""}${a.imported ? " · Imported" : ""}`,
      title: a.title,
      meta: `<strong>${esc(a.artist)}</strong> · ${plural(list.length, "song")}, ${runtime(list)}`,
      key: "album:" + id,
      name: a.title,
      haze: a.thumb,
      extra: `<button class="icon-btn" type="button" data-action="album-to-playlist" data-id="${a.id}" aria-haspopup="menu" aria-expanded="false" aria-label="Add ${esc(a.title)} to a playlist" title="Add ${esc(a.title)} to a playlist">${icon("playlist-add")}</button>`,
    })}
    ${trackList("album:" + id, list, { numbered: list.every((t) => t.no), art: false, album: false })}
    ${others.length
      ? `<section class="section" aria-labelledby="moreTitle">
      <div class="section__head"><h2 id="moreTitle">More in your library</h2></div>
      <div class="tiles">${others.map((x) => albumTile(x)).join("")}</div>
    </section>`
      : ""}`;
  }

  function viewPlaylist(id) {
    const p = playlistById(id);
    if (!p) return viewNotFound();
    const list = playlistTracks(p);
    const extra = `<button class="icon-btn" type="button" data-action="playlist-menu" data-id="${p.id}" aria-haspopup="menu" aria-expanded="false" aria-label="More options for ${esc(p.name)}" title="More options for ${esc(p.name)}">${icon("more")}</button>`;
    const header = collectionHeader({
      art: playlistArt(p, "collection__art"),
      eyebrow: "Playlist",
      title: p.name,
      meta: `<strong>${esc(USER_NAME)}</strong> · ${plural(list.length, "song")}${list.length ? ", " + runtime(list) : ""}`,
      key: "playlist:" + p.id,
      name: p.name,
      bar: list.length > 0,
      extra,
    });
    if (!list.length) {
      return (
        header +
        `<div class="empty">
        <h2>Nothing in ${esc(p.name)} yet</h2>
        <p>Open the ⋯ menu on any song and choose Add to playlist${finePointer() ? ", or drag a song onto this playlist in the sidebar" : ""}.</p>
        <a class="btn btn--primary btn--sm" href="#/search">${icon("search")}<span>Find songs</span></a>
      </div>`
      );
    }
    return header + trackList("playlist:" + p.id, list);
  }

  function viewLiked() {
    const list = likedIds().map((id) => trackById.get(id));
    const header = collectionHeader({
      art: `<div class="collection__art art--liked">${icon("heart-fill")}</div>`,
      eyebrow: "Playlist",
      title: "Liked Songs",
      meta: `<strong>${esc(USER_NAME)}</strong> · ${plural(list.length, "song")}${list.length ? ", " + runtime(list) : ""}`,
      key: "liked",
      name: "Liked Songs",
      bar: list.length > 0,
    });
    if (!list.length) {
      return (
        header +
        `<div class="empty">
          <h2>Songs you like will live here</h2>
          <p>Tap the heart next to any song to save it. Your likes stay on this device.</p>
          <a class="btn btn--primary btn--sm" href="#/">${icon("home")}<span>Browse songs</span></a>
        </div>`
      );
    }
    return header + trackList("liked", list);
  }

  function viewLibrary() {
    const imported = TRACKS.filter((t) => t.imported).length;
    return `<div class="page-head">
        <h1 class="greeting" tabindex="-1">Your library</h1>
        <div class="actions">
          <button class="btn btn--ghost btn--sm" type="button" data-action="new-playlist">${icon("plus")}<span>New playlist</span></button>
          <button class="btn btn--primary btn--sm" type="button" data-action="import">${icon("upload")}<span>Import music</span></button>
        </div>
      </div>
      ${imported ? "" : `<p class="hint">${icon("upload")}<span>${finePointer() ? "Add your own music: drop audio files anywhere on this page, or choose <strong>Import music</strong>." : "Add your own music: choose <strong>Import music</strong> and pick songs from this device."} They stay on this device.</span></p>`}
      <section class="section section--first" aria-labelledby="plTitle">
        <div class="section__head"><h2 id="plTitle">Playlists</h2></div>
        <div class="tiles tiles--wrap">${likedTile()}${state.playlists.map(playlistTile).join("")}
          <div class="tile tile--new"><div class="tile__frame art--empty">${icon("plus")}</div><button class="tile__link" type="button" data-action="new-playlist">New playlist</button><p class="tile__sub">Name it, then add songs</p></div>
        </div>
      </section>
      <section class="section" aria-labelledby="alTitle">
        <div class="section__head"><h2 id="alTitle">Albums and singles</h2><span class="meta">${plural(TRACKS.length, "song")}${imported ? `, ${imported.toLocaleString()} imported` : ""}</span></div>
        <div class="tiles tiles--wrap">${ALBUMS.map((a, i) => albumTile(a, i < 3)).join("")}</div>
      </section>
      <section class="section" aria-labelledby="artistsTitle">
        <div class="section__head"><h2 id="artistsTitle">Artists</h2></div>
        <div class="chips">${chipsFor(allArtists())}</div>
      </section>`;
  }

  function viewSearch(q) {
    return `<h1 class="greeting" tabindex="-1">Search</h1>
      <label class="search search--page">
        <span class="sr-only">Search songs, artists, albums and playlists</span>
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
          <div class="chips">${chipsFor(allArtists())}</div>
        </section>
        <section class="section" aria-labelledby="browseAlbums">
          <div class="section__head"><h2 id="browseAlbums">Albums and singles</h2></div>
          <div class="tiles">${ALBUMS.map((a) => albumTile(a, true)).join("")}</div>
        </section>`;
    } else {
      const r = search(q);
      if (!r.tracks.length && !r.albums.length && !r.playlists.length) {
        box.innerHTML = `<div class="empty"><h2>No match for “${esc(q)}”</h2><p>Check the spelling, or try an artist or album name.</p></div>`;
      } else {
        box.innerHTML = `${r.tracks.length
          ? `<section class="section" aria-labelledby="resSongs">
            <div class="section__head"><h2 id="resSongs">Songs</h2><span class="meta">${plural(r.tracks.length, "result")}</span></div>
            ${trackList("search:" + q, r.tracks, { q })}
          </section>`
          : ""}
          ${r.playlists.length
            ? `<section class="section" aria-labelledby="resPl">
            <div class="section__head"><h2 id="resPl">Playlists</h2></div>
            <div class="tiles">${r.playlists.map(playlistTile).join("")}</div>
          </section>`
            : ""}
          ${r.albums.length
            ? `<section class="section" aria-labelledby="resAlbums">
            <div class="section__head"><h2 id="resAlbums">Albums</h2></div>
            <div class="tiles">${r.albums.map((a) => albumTile(a, true)).join("")}</div>
          </section>`
            : ""}`;
      }
    }
    afterRender();
  }

  function viewStats(range) {
    if (!RANGES[range]) range = "30";
    const s = MPStats.summary(range === "all" ? null : Number(range));
    const songs = s.songs.filter((e) => trackById.has(e.id));
    const artistSecs = new Map();
    songs.forEach((e) => trackById.get(e.id).artists.forEach((a) => artistSecs.set(a, (artistSecs.get(a) || 0) + e.seconds)));
    const artists = Array.from(artistSecs, ([name, seconds]) => ({ name, seconds })).sort((a, b) => b.seconds - a.seconds);
    const top = topSongs(range).slice(0, 10);
    const plays = new Map(top.map((e) => [e.id, e.plays]));

    const tabs = Object.entries(RANGES)
      .map(([k, label]) => `<a class="chip" href="#/stats?range=${k}" ${k === range ? 'aria-current="page"' : ""}>${label}</a>`)
      .join("");
    const head = `<div class="page-head"><h1 class="greeting" tabindex="-1">Your listening</h1></div>
      <nav class="chips chips--tabs" aria-label="Time range">${tabs}</nav>`;

    if (s.seconds < 1) {
      return (
        head +
        `<div class="empty"><h2>Nothing to count yet</h2><p>Play some music and your listening time, top songs and top artists show up here. Your stats stay on this device.</p>
        <a class="btn btn--primary btn--sm" href="#/">${icon("home")}<span>Browse songs</span></a></div>`
      );
    }

    const tile = (label, value) => `<div class="stat"><p class="stat__label">${label}</p><p class="stat__value">${value}</p></div>`;
    const points = s.series.map((p) => ({ label: p.label, short: p.short, value: p.seconds / 60 }));
    const maxArtist = artists.length ? artists[0].seconds : 1;
    const per = range === "all" ? "month" : "day";

    return `${head}
      <div class="stats">
        ${tile("Listening time", fmtLong(s.seconds))}
        ${tile("Plays", s.plays.toLocaleString())}
        ${tile("Songs", songs.length.toLocaleString())}
        ${tile("Artists", artists.length.toLocaleString())}
      </div>
      <section class="section" aria-labelledby="chartTitle">
        <div class="section__head"><h2 id="chartTitle">Minutes listened per ${per}</h2><span class="meta">${range === "all" ? "Last 12 months" : RANGES[range]}</span></div>
        ${MPStats.columnChart(points, { title: `Minutes listened per ${per}`, periodName: range === "all" ? "Month" : "Day" })}
      </section>
      <div class="stats__split">
        <section class="section" aria-labelledby="topSongsTitle">
          <div class="section__head"><h2 id="topSongsTitle">Top songs</h2>${top.length
            ? `<button class="btn btn--ghost btn--sm" type="button" data-action="play-collection" data-collection="top:${range}" data-name="your top songs">${icon("play")}<span class="btn__label">Play</span></button>`
            : ""}</div>
          ${top.length
            ? trackList("top:" + range, top.map((e) => trackById.get(e.id)), { album: false, right: (t) => plural(plays.get(t.id) || 0, "play"), rightHead: "Plays", draggable: false })
            : `<p class="meta">No song has played for 30 seconds yet.</p>`}
        </section>
        <section class="section" aria-labelledby="topArtistsTitle">
          <div class="section__head"><h2 id="topArtistsTitle">Top artists</h2><span class="meta">By time listened</span></div>
          <ol class="hbars">${artists
            .slice(0, 8)
            .map(
              (a) => `<li class="hbar">
              <a class="hbar__name" href="#/search?q=${encodeURIComponent(a.name)}">${esc(a.name)}</a>
              <span class="hbar__track" aria-hidden="true"><span class="hbar__fill" style="width:${Math.max(1, (a.seconds / maxArtist) * 100).toFixed(1)}%"></span></span>
              <span class="hbar__value">${fmtLong(a.seconds)}</span>
            </li>`
            )
            .join("")}</ol>
        </section>
      </div>
      <p class="stats__foot"><span>Your stats stay on this device. A play counts after 30 seconds, or half of a short song.</span>
        <button class="text-btn" type="button" data-action="clear-stats">Clear listening history</button></p>`;
  }

  function viewNotFound() {
    return `<div class="empty"><h1 tabindex="-1">This page isn't in your library</h1><p>The link may be old, or the album or playlist was removed.</p><a class="btn btn--primary btn--sm" href="#/">${icon("home")}<span>Go home</span></a></div>`;
  }

  function renderShelf() {
    const r = route();
    const cur = (name, id) => (r.name === name && (!id || r.id === id) ? 'aria-current="page"' : "");
    const items = [
      `<li><a class="shelf__item" href="#/liked" data-collection-tile="liked" data-drop="liked" ${cur("liked")}>
        <span class="shelf__art art--liked">${icon("heart-fill")}</span>
        <span class="shelf__text"><span class="shelf__title">Liked Songs</span><span class="shelf__sub">Playlist · ${plural(likedIds().length, "song")}</span></span>
      </a></li>`,
      ...state.playlists.map(
        (p) => `<li><a class="shelf__item" href="#/playlist/${p.id}" data-collection-tile="playlist:${p.id}" data-drop="playlist:${p.id}" ${cur("playlist", p.id)}>
          ${playlistArt(p, "shelf__art")}
          <span class="shelf__text"><span class="shelf__title">${esc(p.name)}</span><span class="shelf__sub">Playlist · ${plural(playlistTracks(p).length, "song")}</span></span>
        </a></li>`
      ),
      ...ALBUMS.map(
        (a) => `<li><a class="shelf__item" href="#/album/${a.id}" data-collection-tile="album:${a.id}" ${cur("album", a.id)}>
          <img class="shelf__art" src="${a.thumb}" alt="" width="44" height="44" />
          <span class="shelf__text"><span class="shelf__title">${esc(a.title)}</span><span class="shelf__sub">${albumType(a)} · ${esc(a.artist)}</span></span>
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
      if (!tr) return "";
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
      ${user.length
        ? `<p class="queue__label"><span>Next in queue</span><button class="text-btn" type="button" data-action="clear-queue">Clear</button></p>
      <ol class="tracks">${user.map((e) => qRow(e)).join("")}</ol>`
        : ""}
      ${rest.length
        ? `<p class="queue__label"><span>Next from <a href="${state.context.href}">${esc(state.context.label)}</a></span></p>
      <ol class="tracks">${rest.map((e) => qRow(e)).join("")}</ol>`
        : ""}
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
    if (parts[0] === "stats") return { name: "stats", range: params.get("range") || "30" };
    if (parts[0] === "album" && albumById.has(parts[1])) return { name: "album", id: parts[1] };
    if (parts[0] === "playlist" && playlistById(parts[1])) return { name: "playlist", id: parts[1] };
    return { name: "notfound" };
  }

  function render({ focus = true, keepScroll = false } = {}) {
    closeMenu(false);
    hideTip();
    const r = route();
    const scroll = content.scrollTop;
    const html =
      r.name === "home" ? viewHome()
      : r.name === "album" ? viewAlbum(r.id)
      : r.name === "playlist" ? viewPlaylist(r.id)
      : r.name === "liked" ? viewLiked()
      : r.name === "library" ? viewLibrary()
      : r.name === "search" ? viewSearch(r.q)
      : r.name === "stats" ? viewStats(r.range)
      : viewNotFound();
    view.innerHTML = html;
    if (r.name === "search") renderResults(r.q);

    const navName = ["album", "liked", "playlist"].includes(r.name) ? "library" : r.name;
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
     Overlays: now playing, queue, menu, dialogs, toast, tooltip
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
    if (state.lyricsOpen) renderLyrics(true);
    startViz();
  }

  function closeNP(returnFocus = true) {
    if (np.hidden) return;
    np.classList.remove("is-open");
    app.inert = false;
    stopViz();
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

  /* ---------- Menus (songs, albums, playlists) ---------- */
  let menuOpener = null;
  let menuCtx = null; // { kind: "track" | "album" | "playlist", id, playlist }

  function menuItem(action, iconName, label, extra = "") {
    return `<button type="button" role="menuitem" data-menu="${action}" ${extra}>${icon(iconName)}<span>${esc(label)}</span></button>`;
  }

  function trackMenu() {
    const t = trackById.get(menuCtx.id);
    const a = albumById.get(t.album);
    const r = route();
    const inPlaylist = menuCtx.playlist ? playlistById(menuCtx.playlist) : null;
    const liked = state.liked.has(t.id);
    let html =
      menuItem("next", "play-next", "Play next") +
      menuItem("queue", "queue-add", "Add to queue") +
      menuItem("to-playlist", "playlist-add", "Add to playlist", 'aria-haspopup="menu"') +
      menuItem("like", liked ? "heart-fill" : "heart", liked ? "Remove from Liked Songs" : "Save to Liked Songs");
    if (!(r.name === "album" && r.id === a.id)) html += menuItem("album", "disc", `Go to ${a.title}`);
    if (inPlaylist) {
      const i = inPlaylist.ids.indexOf(t.id);
      html += '<hr role="separator" />';
      if (i > 0) html += menuItem("up", "up", "Move up");
      if (i < inPlaylist.ids.length - 1) html += menuItem("down", "down-arrow", "Move down");
      html += menuItem("unlist", "x", `Remove from ${inPlaylist.name}`);
    }
    if (t.imported) html += '<hr role="separator" />' + menuItem("delete", "trash", "Remove from library");
    return html;
  }

  function playlistPicker() {
    const items = state.playlists
      .map((p) => {
        const has = menuCtx.kind === "track" && p.ids.includes(menuCtx.id);
        return `<button type="button" role="menuitem" data-menu="add-to" data-pl="${p.id}">${icon(has ? "check" : "playlist")}<span>${esc(p.name)}</span></button>`;
      })
      .join("");
    return (
      (menuCtx.kind === "track" ? menuItem("back", "left", "Back") : "") +
      menuItem("create", "plus", "New playlist") +
      (items ? '<hr role="separator" />' + items : "")
    );
  }

  function playlistMenu() {
    const p = playlistById(menuCtx.id);
    return (
      (playlistTracks(p).length ? menuItem("queue-all", "queue-add", "Add to queue") : "") +
      menuItem("rename", "pencil", "Rename") +
      menuItem("delete-playlist", "trash", "Delete playlist")
    );
  }

  function openMenu(btn, ctx, contentFn) {
    if (menuOpener === btn) return closeMenu();
    closeMenu(false);
    menuCtx = ctx;
    menu.innerHTML = contentFn();
    menu.hidden = false;
    menuOpener = btn;
    btn.setAttribute("aria-expanded", "true");
    placeMenu();
    $("button", menu).focus();
  }

  function placeMenu() {
    const b = menuOpener.getBoundingClientRect();
    menu.style.top = "0px";
    menu.style.left = "0px";
    const m = menu.getBoundingClientRect();
    let top = b.bottom + 6;
    if (top + m.height > window.innerHeight - 8) top = b.top - m.height - 6;
    const left = clamp(b.right - m.width, 8, window.innerWidth - m.width - 8);
    menu.style.top = Math.max(8, top) + "px";
    menu.style.left = left + "px";
  }

  function swapMenu(contentFn) {
    menu.innerHTML = contentFn();
    placeMenu();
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

  async function onMenu(action, el) {
    const ctx = menuCtx;
    const idsOf = () => (ctx.kind === "track" ? [ctx.id] : ctx.kind === "album" ? albumTracks(ctx.id).map((t) => t.id) : []);
    switch (action) {
      case "to-playlist":
        return swapMenu(playlistPicker);
      case "back":
        return swapMenu(trackMenu);
      case "add-to":
        closeMenu();
        return addToPlaylist(el.dataset.pl, idsOf());
      case "create": {
        closeMenu(false);
        const ids = idsOf();
        const what = ctx.kind === "track" ? `“${trackById.get(ctx.id).title}”` : plural(ids.length, "song");
        return newPlaylist(ids, what);
      }
    }
    closeMenu(action !== "album");
    const t = ctx.kind === "track" ? trackById.get(ctx.id) : null;
    switch (action) {
      case "next":
        return addToQueue(t.id, true);
      case "queue":
        return addToQueue(t.id, false);
      case "like":
        return toggleLike(t.id);
      case "album":
        location.hash = "#/album/" + t.album;
        return;
      case "up":
        return movePlaylistTrack(ctx.playlist, t.id, -1);
      case "down":
        return movePlaylistTrack(ctx.playlist, t.id, 1);
      case "unlist":
        return removeFromPlaylist(ctx.playlist, t.id);
      case "delete":
        return removeFromLibrary(t.id);
      case "queue-all": {
        const p = playlistById(ctx.id);
        playlistTracks(p).forEach((x) => addToQueue(x.id, false, true));
        return toast(`Added ${p.name} to the queue`);
      }
      case "rename":
        return renamePlaylist(ctx.id);
      case "delete-playlist":
        return deletePlaylist(ctx.id);
    }
  }

  menu.addEventListener("click", (e) => {
    const b = e.target.closest("[data-menu]");
    if (b) onMenu(b.dataset.menu, b);
  });

  menu.addEventListener("keydown", (e) => {
    const items = $$("button", menu);
    const i = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      items[e.key === "Home" ? 0 : items.length - 1].focus();
    } else if (e.key === "ArrowLeft" && $('[data-menu="back"]', menu)) {
      e.preventDefault();
      swapMenu(trackMenu);
    } else if (e.key === "ArrowRight" && document.activeElement.dataset.menu === "to-playlist") {
      e.preventDefault();
      swapMenu(playlistPicker);
    } else if (e.key === "Tab") {
      closeMenu(false);
    }
  });

  /* ---------- Dialogs ---------- */
  function openDialog(d, focusEl) {
    return new Promise((resolve) => {
      d.returnValue = "";
      d.addEventListener("close", () => resolve(d.returnValue), { once: true });
      d.showModal();
      if (focusEl) focusEl.focus();
    });
  }

  async function askName({ title, value = "", ok }) {
    const d = $("#nameDialog");
    const input = d.querySelector("input");
    $("#nameTitle").textContent = title;
    $("#nameOk").textContent = ok;
    input.value = value;
    const p = openDialog(d, input);
    input.select();
    const r = await p;
    return r === "ok" ? input.value.trim() || null : null;
  }

  async function confirmAction({ title, text, ok }) {
    const d = $("#confirmDialog");
    $("#confirmTitle").textContent = title;
    $("#confirmText").textContent = text;
    $("#confirmOk").textContent = ok;
    return (await openDialog(d, $("#confirmOk"))) === "ok";
  }

  // Clicking the dim backdrop closes any dialog.
  $$("dialog").forEach((d) =>
    d.addEventListener("click", (e) => {
      if (e.target === d) d.close("cancel");
    })
  );

  /* ---------- Sound dialog ---------- */
  function buildSound() {
    $("#speedSeg").innerHTML = SPEEDS.map((v) => `<button type="button" role="radio" data-speed="${v}">${v}×</button>`).join("");
    $("#sleepSeg").innerHTML = [
      ["off", "Off"],
      ["15", "15 min"],
      ["30", "30 min"],
      ["45", "45 min"],
      ["60", "1 hour"],
      ["song", "End of song"],
    ]
      .map(([v, label]) => `<button type="button" role="radio" data-sleep="${v}">${label}</button>`)
      .join("");
    $("#eqPresets").innerHTML =
      Object.entries(PRESETS)
        .map(([k, p]) => `<button type="button" role="radio" data-preset="${k}">${p.name}</button>`)
        .join("") + `<button type="button" role="radio" data-preset="custom" disabled>Custom</button>`;
    $("#eqBands").innerHTML = BANDS.map(
      (f, i) => `<label class="eq-band">
        <span class="eq-band__db" data-db="${i}">0</span>
        <input type="range" min="-12" max="12" step="1" value="0" data-band="${i}" aria-label="${BAND_LABELS[i]} hertz" />
        <span class="eq-band__hz">${BAND_LABELS[i]}</span>
      </label>`
    ).join("");
    $("#fxNote").hidden = fx.supported;
    if (!fx.supported) {
      $$("#eqSwitch, #vizSwitch, #eqPresets button, #eqBands input").forEach((el) => (el.disabled = true));
    }
  }

  function renderSoundState() {
    const check = (sel, on) => $$(sel).forEach((b) => b.setAttribute("aria-checked", String(on(b))));
    check("#speedSeg button", (b) => Number(b.dataset.speed) === settings.speed);
    const sleepVal = state.sleep.mode === "off" ? "off" : state.sleep.mode === "song" ? "song" : String(state.sleep.minutes);
    check("#sleepSeg button", (b) => b.dataset.sleep === sleepVal);
    check("#eqPresets button", (b) => b.dataset.preset === settings.eq.preset);
    ["#speedSeg", "#sleepSeg", "#eqPresets"].forEach((g) => {
      const items = $$(g + " button");
      const on = items.find((b) => b.getAttribute("aria-checked") === "true" && !b.disabled) || items.find((b) => !b.disabled);
      items.forEach((b) => (b.tabIndex = b === on ? 0 : -1));
    });
    const fxOn = fx.supported;
    $("#eqSwitch").setAttribute("aria-checked", String(fxOn && settings.eq.on));
    $("#vizSwitch").setAttribute("aria-checked", String(fxOn && settings.visualizer));
    $("#tintSwitch").setAttribute("aria-checked", String(settings.tint));
    $("#eqBands").classList.toggle("is-off", !settings.eq.on);
    settings.eq.gains.forEach((g, i) => {
      const input = $(`[data-band="${i}"]`);
      input.value = g;
      input.setAttribute("aria-valuetext", `${g > 0 ? "+" : ""}${g} decibels`);
      $(`[data-db="${i}"]`).textContent = (g > 0 ? "+" : "") + g;
    });
    const xf = $("#xfRange");
    xf.value = settings.crossfade;
    xf.style.setProperty("--p", (settings.crossfade / 12) * 100 + "%");
    xf.setAttribute("aria-valuetext", settings.crossfade ? `${settings.crossfade} seconds` : "Off");
    $("#xfValue").textContent = settings.crossfade ? `${settings.crossfade} s` : "Off";
    renderSpeedChip();
    renderSleep();
  }

  function setEqOn(on) {
    if (on && !ensureGraph()) return toast("The equalizer needs MusicPlyr opened from a web address");
    settings.eq.on = on;
    saveSettings();
    applyEq();
    renderSoundState();
  }

  soundDlg.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) return soundDlg.close();
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    if (b.dataset.speed) return setSpeed(Number(b.dataset.speed));
    if (b.dataset.sleep) {
      if (b.dataset.sleep !== "off" && !current()) return toast("Play something first");
      return setSleep(b.dataset.sleep);
    }
    if (b.dataset.preset && PRESETS[b.dataset.preset]) {
      settings.eq.preset = b.dataset.preset;
      settings.eq.gains = PRESETS[b.dataset.preset].gains.slice();
      return setEqOn(true);
    }
    if (b.id === "eqSwitch") return setEqOn(!settings.eq.on);
    if (b.id === "vizSwitch") {
      if (!settings.visualizer && !ensureGraph()) return;
      settings.visualizer = !settings.visualizer;
      saveSettings();
      renderSoundState();
      if (settings.visualizer) {
        ensureGraph();
        startViz();
      } else stopViz();
      return;
    }
    if (b.id === "tintSwitch") {
      settings.tint = !settings.tint;
      saveSettings();
      tintFor = null;
      updateAccent();
      return renderSoundState();
    }
  });

  soundDlg.addEventListener("input", (e) => {
    const t = e.target;
    if (t.id === "xfRange") {
      settings.crossfade = Number(t.value);
      saveSettings();
      return renderSoundState();
    }
    if (t.dataset.band != null) {
      if (!ensureGraph()) return;
      settings.eq.gains[Number(t.dataset.band)] = Number(t.value);
      const match = Object.entries(PRESETS).find(([, p]) => p.gains.every((g, i) => g === settings.eq.gains[i]));
      settings.eq.preset = match ? match[0] : "custom";
      settings.eq.on = true;
      saveSettings();
      applyEq();
      renderSoundState();
    }
  });

  // Arrow keys move through a radio group (speed, sleep, presets) and pick.
  document.addEventListener("keydown", (e) => {
    const b = e.target.closest && e.target.closest('[role="radiogroup"] [role="radio"]');
    if (!b || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const items = $$('[role="radio"]:not(:disabled)', b.parentElement);
    const i = items.indexOf(b);
    const n = items[(i + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length];
    n.focus();
    n.click();
  });

  function openSound() {
    renderSoundState();
    if (!np.hidden) closeNP(false);
    soundDlg.showModal();
  }

  /* ---------- Toast ---------- */
  let toastTimer;
  function toast(msg, { sticky = false } = {}) {
    toastEl.textContent = msg;
    toastEl.classList.add("is-shown");
    clearTimeout(toastTimer);
    if (!sticky) toastTimer = setTimeout(() => toastEl.classList.remove("is-shown"), msg.length > 60 ? 4000 : 2600);
  }

  /* ---------- Chart tooltip ---------- */
  function showTip(col) {
    tip.querySelector("strong").textContent = col.dataset.tipValue;
    tip.querySelector("span").textContent = col.dataset.tipLabel;
    tip.hidden = false;
    const r = col.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const bar = col.querySelector(".chart__bar").getBoundingClientRect();
    const top = Math.min(bar.top, r.bottom - 4) - t.height - 8;
    tip.style.left = clamp(r.left + r.width / 2 - t.width / 2, 8, window.innerWidth - t.width - 8) + "px";
    tip.style.top = Math.max(8, top) + "px";
  }
  function hideTip() {
    tip.hidden = true;
  }

  view.addEventListener("pointerover", (e) => {
    const col = e.target.closest(".chart__col");
    if (col) showTip(col);
  });
  view.addEventListener("pointerout", (e) => {
    if (e.target.closest(".chart__col") && !(e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest(".chart__col"))) hideTip();
  });
  view.addEventListener("focusin", (e) => {
    const col = e.target.closest(".chart__col");
    if (col) showTip(col);
  });
  view.addEventListener("focusout", (e) => {
    if (e.target.closest(".chart__col")) hideTip();
  });
  view.addEventListener("keydown", (e) => {
    const col = e.target.closest(".chart__col");
    if (!col || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const cols = $$(".chart__col", col.parentElement);
    const i = cols.indexOf(col);
    const j =
      e.key === "Home" ? 0 : e.key === "End" ? cols.length - 1 : clamp(i + (e.key === "ArrowRight" ? 1 : -1), 0, cols.length - 1);
    cols.forEach((c, k) => (c.tabIndex = k === j ? 0 : -1));
    cols[j].focus();
  });

  /* ---------- Theme ---------- */
  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    setIcon(themeBtn, theme === "dark" ? "sun" : "moon");
    setLabel(themeBtn, theme === "dark" ? "Switch to light theme" : "Switch to dark theme");
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.content = theme === "dark" ? "#0e0d0c" : "#f7f5f2";
    tintFor = null;
    updateAccent();
  }

  /* =========================================================
     Events
     ========================================================= */
  document.addEventListener("click", (e) => {
    // composedPath, not closest: a submenu swap has already detached the clicked button.
    if (!menu.hidden && !e.composedPath().includes(menu) && e.target.closest("[data-action]") !== menuOpener) closeMenu(false);
    if (e.composedPath().includes(menu)) return;

    const likeBtn = e.target.closest("[data-like]");
    if (likeBtn) return toggleLike(likeBtn.dataset.like);
    const likeCur = e.target.closest("[data-like-current]");
    if (likeCur) {
      const t = current();
      return t && toggleLike(t.id);
    }
    const lyric = e.target.closest(".lyric[data-t]");
    if (lyric) return seekTo(Number(lyric.dataset.t));

    const el = e.target.closest("[data-action]");
    if (!el) return;
    switch (el.dataset.action) {
      case "toggle":
        return toggle();
      case "prev":
        return prev();
      case "next":
        return next();
      case "shuffle":
        return setShuffle(!state.shuffle);
      case "repeat":
        return cycleRepeat();
      case "mute":
        return toggleMute();
      case "queue":
        return toggleQueue();
      case "np":
        return openNP();
      case "np-close":
        return closeNP();
      case "lyrics":
        return toggleLyrics();
      case "find-lyrics":
        return findLyricsOnline();
      case "edit-lyrics":
        return editLyrics();
      case "sound":
        return openSound();
      case "back":
        return history.back();
      case "forward":
        return history.forward();
      case "shortcuts":
        return shortcuts.showModal();
      case "shortcuts-close":
        return shortcuts.close();
      case "import":
        return fileInput.click();
      case "new-playlist":
        return newPlaylist();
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
      case "shuffle-collection":
        if (!state.shuffle) setShuffle(true, true);
        return playFrom(el.dataset.collection);
      case "play-recent":
        return playFrom("recent", el.dataset.id);
      case "menu": {
        const li = el.closest(".row");
        const list = el.closest("[data-collection]");
        const key = list ? list.dataset.collection : "";
        return openMenu(el, { kind: "track", id: li.dataset.id, playlist: key.startsWith("playlist:") ? key.slice(9) : null }, trackMenu);
      }
      case "album-to-playlist":
        return openMenu(el, { kind: "album", id: el.dataset.id }, playlistPicker);
      case "playlist-menu":
        return openMenu(el, { kind: "playlist", id: el.dataset.id }, playlistMenu);
      case "jump":
        return jumpTo(Number(el.dataset.key));
      case "dequeue":
        return removeFromQueue(Number(el.dataset.key));
      case "clear-queue":
        return clearUpNext();
      case "clear-stats":
        return confirmAction({
          title: "Clear your listening history?",
          text: "Your listening time, plays, top songs and top artists are wiped from this device. This can't be undone.",
          ok: "Clear history",
        }).then((ok) => {
          if (!ok) return;
          MPStats.clear();
          toast("Listening history cleared");
          render({ focus: false });
        });
    }
  });

  // Seek bars
  $$("[data-seek]").forEach((r) => {
    r.addEventListener("input", () => {
      state.seeking = true;
      paintSeek(Number(r.value), r);
    });
    r.addEventListener("change", () => {
      state.seeking = false;
      seekTo(Number(r.value));
    });
    const release = () => (state.seeking = false);
    r.addEventListener("pointerup", release);
    r.addEventListener("blur", release);
  });

  volumeEl.addEventListener("input", () => setVolume(Number(volumeEl.value) / 100));
  fileInput.addEventListener("change", () => {
    importFiles(fileInput.files);
    fileInput.value = "";
  });

  // The listener scrolled the lyrics by hand: stop following the song for a few seconds.
  ["wheel", "touchmove"].forEach((type) => lyricsEl.addEventListener(type, () => (lyricsTouched = Date.now()), { passive: true }));

  // Search typing
  document.addEventListener("input", (e) => {
    const input = e.target.closest("[data-search]");
    if (!input) return;
    const q = input.value;
    $$("[data-search]").forEach((i) => i !== input && (i.value = q));
    const h = "#/search" + (q ? "?q=" + encodeURIComponent(q) : "");
    if (route().name === "search") {
      history.replaceState(null, "", h);
      renderResults(q);
    } else {
      location.hash = h;
    }
  });

  document.addEventListener("keydown", (e) => {
    const input = e.target.closest && e.target.closest("[data-search]");
    if (input && e.key === "Escape") {
      input.value = "";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    } else if (input && e.key === "Enter") {
      const first = $('.view [data-action="row"]');
      if (first) first.focus();
    }
  });

  // Global keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if ($("dialog[open]")) return;
    const target = e.target;

    if (e.key === "Escape") {
      if (!menu.hidden) return closeMenu();
      if (!np.hidden) return closeNP();
      if (!queuePanel.hidden && window.matchMedia("(max-width: 1023px)").matches) return toggleQueue(false);
      return;
    }
    if (target.closest("input, textarea, select, [contenteditable='true']")) return;
    if (target.closest(".chart__col, [role='radiogroup']")) return;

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
      case "m":
        return toggleMute();
      case "s":
        return setShuffle(!state.shuffle);
      case "r":
        return cycleRepeat();
      case "l": {
        const t = current();
        return t && toggleLike(t.id);
      }
      case "q":
        return toggleQueue();
      case "f":
        return np.hidden ? openNP() : closeNP();
      case "y":
        return toggleLyrics();
      case "e":
        return openSound();
      case "/": {
        e.preventDefault();
        closeNP(false);
        if (window.matchMedia("(min-width: 1024px)").matches) return $(".search--top input").focus();
        if (route().name !== "search") location.hash = "#/search";
        return setTimeout(() => {
          const i = $(".search--page input");
          if (i) i.focus();
        }, 0);
      }
      case "?":
        return shortcuts.showModal();
    }
  });

  // Keep focus inside now playing while it is open
  np.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const f = $$("button:not(:disabled), a[href], input, [tabindex='0']", np).filter((el) => el.offsetParent !== null);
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

  np.addEventListener("click", (e) => {
    if (e.target.closest("a[href^='#']")) closeNP(false);
  });

  window.addEventListener("hashchange", () => {
    const typing = document.activeElement && document.activeElement.matches("[data-search]");
    render({ focus: !typing });
  });

  window.addEventListener("resize", () => {
    closeMenu(false);
    hideTip();
  });
  content.addEventListener(
    "scroll",
    () => {
      closeMenu(false);
      hideTip();
    },
    { passive: true }
  );
  window.addEventListener("pagehide", () => {
    saveSession();
    MPStats.flush();
  });

  /* ---------- Drag and drop: files to import, songs to playlists ---------- */
  let dragDepth = 0;
  let dragInfo = null; // { id, key } while a song row is dragged
  const types = (e) => Array.from((e.dataTransfer && e.dataTransfer.types) || []);
  const isFileDrag = (e) => types(e).includes("Files");
  const isTrackDrag = (e) => !!dragInfo && types(e).includes(DRAG_TYPE);
  const closestOf = (e, sel) => (e.target && e.target.closest ? e.target.closest(sel) : null);

  function clearDropMarks() {
    $$(".is-drop-target, .drop-before, .drop-after").forEach((el) => el.classList.remove("is-drop-target", "drop-before", "drop-after"));
  }

  window.addEventListener("dragenter", (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth++;
    dropzone.hidden = false;
  });
  window.addEventListener("dragleave", (e) => {
    if (!isFileDrag(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dropzone.hidden = true;
  });
  window.addEventListener("dragover", (e) => {
    if (isFileDrag(e)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      return;
    }
    if (!isTrackDrag(e)) return;
    clearDropMarks();
    const target = closestOf(e, "[data-drop]");
    if (target) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      target.classList.add("is-drop-target");
      return;
    }
    const row = closestOf(e, '.view [data-collection^="playlist:"] .row');
    if (row) {
      e.preventDefault();
      const list = row.closest("[data-collection]").dataset.collection;
      e.dataTransfer.dropEffect = list === dragInfo.key ? "move" : "copy";
      const r = row.getBoundingClientRect();
      row.classList.add(e.clientY < r.top + r.height / 2 ? "drop-before" : "drop-after");
    }
  });
  window.addEventListener("drop", (e) => {
    if (isFileDrag(e)) {
      e.preventDefault();
      dragDepth = 0;
      dropzone.hidden = true;
      importFiles(e.dataTransfer.files);
      return;
    }
    if (!isTrackDrag(e)) return;
    e.preventDefault();
    const info = dragInfo;
    const target = closestOf(e, "[data-drop]");
    const row = closestOf(e, '.view [data-collection^="playlist:"] .row');
    const before = row && row.classList.contains("drop-before");
    endTrackDrag();
    if (target) {
      const key = target.dataset.drop;
      if (key === "liked") {
        if (state.liked.has(info.id)) toast("Already in Liked Songs");
        else setLiked(info.id, true);
      } else addToPlaylist(key.slice(9), [info.id]);
      return;
    }
    if (row) {
      const pid = row.closest("[data-collection]").dataset.collection.slice(9);
      const p = playlistById(pid);
      const at = p.ids.indexOf(row.dataset.id) + (before ? 0 : 1);
      insertIntoPlaylist(pid, info.id, at);
    }
  });

  document.addEventListener("dragstart", (e) => {
    const row = closestOf(e, ".view .row[draggable='true']");
    if (!row) return;
    const t = trackById.get(row.dataset.id);
    dragInfo = { id: t.id, key: row.closest("[data-collection]").dataset.collection };
    e.dataTransfer.setData(DRAG_TYPE, t.id);
    e.dataTransfer.setData("text/plain", `${t.title} · ${artistsOf(t)}`);
    e.dataTransfer.effectAllowed = "copyMove";
    let ghost = $(".drag-ghost");
    if (!ghost) {
      ghost = document.createElement("div");
      ghost.className = "drag-ghost";
      document.body.appendChild(ghost);
    }
    ghost.textContent = t.title;
    e.dataTransfer.setDragImage(ghost, 16, 18);
    row.classList.add("is-dragging");
    document.body.classList.add("is-dragging-track");
  });
  // dragend goes to the dragged row, which a drop may already have re-rendered away: tidy up in both.
  function endTrackDrag() {
    dragInfo = null;
    clearDropMarks();
    $$(".is-dragging").forEach((r) => r.classList.remove("is-dragging"));
    document.body.classList.remove("is-dragging-track");
  }
  document.addEventListener("dragend", endTrackDrag);

  /* ---------- Audio events (only the playing deck counts) ---------- */
  const onDeck = (type, fn) =>
    decks.forEach((d) =>
      d.addEventListener(type, (e) => {
        if (e.currentTarget === audio) fn(e);
      })
    );

  onDeck("loadedmetadata", () => {
    if (state.pendingSeek) {
      audio.currentTime = Math.min(state.pendingSeek, audio.duration - 1);
      state.pendingSeek = 0;
    }
    paintSeek(audio.currentTime);
    updatePositionState();
  });

  onDeck("timeupdate", () => {
    if (!state.seeking) paintSeek(audio.currentTime);
    const t = current();
    const now = performance.now();
    // Count wall-clock listening time; a gap over 2 s (a seek, a stall) is not counted.
    if (t && !audio.paused && state.lastTick) {
      const dt = (now - state.lastTick) / 1000;
      if (dt > 0 && dt < 2) {
        MPStats.addTime(t.id, dt);
        state.listened += dt;
        if (!state.statCounted && state.listened >= Math.min(30, duration() * 0.5)) {
          state.statCounted = true;
          MPStats.addPlay(t.id);
        }
      }
    }
    state.lastTick = audio.paused ? 0 : now;
    if (Date.now() - state.lastSave > 5000) {
      state.lastSave = Date.now();
      saveSession();
      MPStats.flush();
    }
    syncLyrics();
    checkCrossfade();
  });

  onDeck("play", renderPlaying);
  onDeck("pause", () => {
    state.lastTick = 0;
    renderPlaying();
    saveSession();
    MPStats.flush();
  });
  onDeck("playing", () => {
    state.errors = 0;
    state.lastTick = performance.now();
    document.body.classList.remove("is-buffering");
    const t = current();
    if (t && !state.counted) {
      state.counted = true;
      pushRecent(t.id);
    }
    updatePositionState();
    renderPlaying();
  });
  onDeck("ratechange", updatePositionState);
  onDeck("waiting", () => document.body.classList.add("is-buffering"));
  onDeck("canplay", () => document.body.classList.remove("is-buffering"));
  onDeck("ended", () => next(true));
  onDeck("error", () => {
    const t = current();
    if (!t || !audio.getAttribute("src")) return;
    document.body.classList.remove("is-buffering");
    toast(`Couldn't play “${t.title}”`);
    state.errors++;
    if (state.wantPlay && state.errors < state.queue.length) setTimeout(() => next(), 900);
  });

  /* ---------- Media keys and lock screen ---------- */
  if ("mediaSession" in navigator) {
    const handlers = {
      play: () => play(),
      pause: () => pause(),
      previoustrack: () => prev(),
      nexttrack: () => next(),
      seekbackward: (d) => seekBy(-(d.seekOffset || 10)),
      seekforward: (d) => seekBy(d.seekOffset || 10),
      seekto: (d) => seekTo(d.seekTime),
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
  async function start() {
    $$("button[aria-label]").forEach((b) => (b.title = b.getAttribute("aria-label")));
    applyTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
    buildSound();
    applyVolume();
    decks.forEach((d) => {
      d.defaultPlaybackRate = settings.speed;
      d.playbackRate = settings.speed;
    });
    renderToggles();
    renderSoundState();
    setLyricsOpen(false);

    // Imported music loads from IndexedDB first, so the session and playlists can find it.
    await loadImported();
    pruneMissing();
    restoreSession();
    render({ focus: false });
    renderNow();
    renderPlaying();
  }

  start();
})();
