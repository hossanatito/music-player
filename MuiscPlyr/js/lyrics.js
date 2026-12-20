/*
 * Lyrics: parse LRC and plain text, read local files, look up LRCLIB. window.MPLyrics
 *   parse(text)          -> { synced: true, lines: [{ t, text }] } | { synced: false, lines: [string] } | null
 *   fromFile(trackId)    -> Promise<string | null>   lyrics/<id>.lrc or lyrics/<id>.txt next to the app
 *   fromLRCLIB(info)     -> Promise<string | null>   https://lrclib.net (free, no key)
 */
window.MPLyrics = (() => {
  "use strict";
  const STAMP = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;

  function parse(text) {
    if (!text || !text.trim()) return null;
    const raw = text.replace(/\r\n?/g, "\n").split("\n");
    let offset = 0;
    const timed = [];
    const plain = [];
    for (const line of raw) {
      const off = line.match(/^\[offset:\s*([+-]?\d+)\]/i);
      if (off) { offset = Number(off[1]) / 1000; continue; }
      if (/^\[(ar|ti|al|au|by|length|re|ve|#):/i.test(line)) continue;
      const stamps = [...line.matchAll(STAMP)];
      const words = line.replace(STAMP, "").trim();
      if (stamps.length) {
        stamps.forEach((m) => timed.push({ t: Number(m[1]) * 60 + Number(m[2].replace(":", ".")), text: words }));
      } else {
        plain.push(line.trim());
      }
    }
    if (timed.length >= 2) {
      timed.forEach((l) => (l.t = Math.max(0, l.t - offset)));
      timed.sort((a, b) => a.t - b.t);
      return { synced: true, lines: timed };
    }
    const lines = plain.join("\n").replace(/\n{3,}/g, "\n\n").trim().split("\n");
    return lines.join("").trim() ? { synced: false, lines } : null;
  }

  async function fromFile(id) {
    if (location.protocol === "file:") return null;
    for (const ext of ["lrc", "txt"]) {
      try {
        const r = await fetch(`lyrics/${encodeURIComponent(id)}.${ext}`, { cache: "no-cache" });
        if (r.ok) {
          const text = await r.text();
          if (text.trim() && !/^\s*</.test(text)) return text;
        }
      } catch (e) {
        /* no file */
      }
    }
    return null;
  }

  async function fromLRCLIB({ title, artist, album, duration }) {
    const base = "https://lrclib.net/api/";
    const pick = (j) => (j && (j.syncedLyrics || j.plainLyrics)) || null;
    const exact = new URLSearchParams({ track_name: title, artist_name: artist });
    if (album) exact.set("album_name", album);
    if (duration) exact.set("duration", String(Math.round(duration)));
    const r = await fetch(base + "get?" + exact);
    if (r.ok) {
      const found = pick(await r.json());
      if (found) return found;
    } else if (r.status !== 404) {
      throw new Error("LRCLIB answered " + r.status);
    }
    const s = await fetch(base + "search?" + new URLSearchParams({ track_name: title, artist_name: artist }));
    if (!s.ok) throw new Error("LRCLIB answered " + s.status);
    const list = (await s.json()) || [];
    const close = list.filter((x) => !duration || !x.duration || Math.abs(x.duration - duration) <= 4);
    const best = close.find((x) => x.syncedLyrics) || close.find((x) => x.plainLyrics);
    return pick(best);
  }

  return { parse, fromFile, fromLRCLIB };
})();
