/*
 * ID3 tag reader and MP3 duration estimate. No dependencies.
 * Works in the browser (window.ID3) and in Node (require).
 *
 *   ID3.tagSize(first10Bytes)        -> bytes taken by the ID3v2 tag (0 if none)
 *   ID3.parse(bytes)                 -> { title, artist, albumArtist, album, track, year,
 *                                         picture: { mime, data }, lyrics, syncedLyrics }
 *   ID3.duration(bytes, fileSize)    -> seconds (0 if unknown). bytes = start of file,
 *                                       at least the tag plus a few KB of audio.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ID3 = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const toBytes = (b) => (b instanceof Uint8Array ? b : new Uint8Array(b.buffer ? b.buffer : b, b.byteOffset || 0, b.byteLength));
  const syncsafe = (b, i) => ((b[i] & 0x7f) << 21) | ((b[i + 1] & 0x7f) << 14) | ((b[i + 2] & 0x7f) << 7) | (b[i + 3] & 0x7f);
  const u32 = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
  const u24 = (b, i) => (b[i] << 16) + (b[i + 1] << 8) + b[i + 2];
  const ascii = (b, i, n) => String.fromCharCode.apply(null, b.subarray(i, i + n));

  function tagSize(bytes) {
    const b = toBytes(bytes);
    if (b.length < 10 || ascii(b, 0, 3) !== "ID3") return 0;
    const footer = b[3] === 4 && b[5] & 0x10 ? 10 : 0;
    return 10 + syncsafe(b, 6) + footer;
  }

  // Undo ID3 "unsynchronisation": every 0xFF 0x00 pair becomes 0xFF.
  function resync(b) {
    const out = new Uint8Array(b.length);
    let j = 0;
    for (let i = 0; i < b.length; i++) {
      out[j++] = b[i];
      if (b[i] === 0xff && b[i + 1] === 0x00) i++;
    }
    return out.subarray(0, j);
  }

  const decoders = {};
  function decode(bytes, enc) {
    const label = enc === 0 ? "latin1" : enc === 1 ? "utf-16" : enc === 2 ? "utf-16be" : "utf-8";
    if (enc === 0) {
      let s = "";
      for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      return s;
    }
    if (!decoders[label]) decoders[label] = new TextDecoder(label);
    return decoders[label].decode(bytes);
  }

  // Find the end of a null-terminated string (1 or 2 zero bytes by encoding).
  function strEnd(b, start, enc) {
    if (enc === 1 || enc === 2) {
      for (let i = start; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) return i;
      return b.length;
    }
    for (let i = start; i < b.length; i++) if (b[i] === 0) return i;
    return b.length;
  }
  const termLen = (enc) => (enc === 1 || enc === 2 ? 2 : 1);

  const clean = (s) => s.replace(/\u0000+$/, "").replace(/\u0000/g, "/").replace(/^\uFEFF/, "").trim();

  function textFrame(d) {
    return clean(decode(d.subarray(1), d[0]));
  }

  function picture(d, v2) {
    const enc = d[0];
    let i = 1;
    let mime;
    if (v2) {
      const fmt = ascii(d, 1, 3).toUpperCase();
      mime = fmt === "PNG" ? "image/png" : "image/jpeg";
      i = 4;
    } else {
      const e = strEnd(d, 1, 0);
      mime = ascii(d, 1, e - 1).toLowerCase() || "image/jpeg";
      if (!mime.includes("/")) mime = "image/" + (mime === "png" ? "png" : "jpeg");
      if (mime === "image/jpg") mime = "image/jpeg";
      i = e + 1;
    }
    const type = d[i];
    i += 1;
    i = strEnd(d, i, enc) + termLen(enc);
    return { mime, type, data: d.slice(i) };
  }

  function uslt(d) {
    const enc = d[0];
    let i = 4; // encoding + 3-byte language
    i = strEnd(d, i, enc) + termLen(enc);
    return decode(d.subarray(i), enc).replace(/\u0000+$/, "").replace(/\r\n?/g, "\n").trim();
  }

  // Synced lyrics. Only millisecond timestamps (format 2) are used.
  function sylt(d) {
    const enc = d[0];
    const format = d[4];
    if (format !== 2) return null;
    let i = 6;
    i = strEnd(d, i, enc) + termLen(enc);
    const lines = [];
    while (i < d.length) {
      const e = strEnd(d, i, enc);
      const text = decode(d.subarray(i, e), enc).replace(/^[\n\r]+/, "");
      i = e + termLen(enc);
      if (i + 4 > d.length) break;
      lines.push({ t: u32(d, i) / 1000, text });
      i += 4;
    }
    return lines.length ? lines : null;
  }

  const IDS = {
    TIT2: "title", TT2: "title",
    TPE1: "artist", TP1: "artist",
    TPE2: "albumArtist", TP2: "albumArtist",
    TALB: "album", TAL: "album",
    TRCK: "track", TRK: "track",
    TYER: "year", TYE: "year", TDRC: "year",
  };

  function parse(bytes) {
    let b = toBytes(bytes);
    const out = {};
    if (b.length < 10 || ascii(b, 0, 3) !== "ID3") return out;
    const ver = b[3];
    const flags = b[5];
    const size = syncsafe(b, 6);
    let tag = b.subarray(10, Math.min(b.length, 10 + size));
    if (ver < 4 && flags & 0x80) tag = resync(tag);
    let i = 0;
    if (flags & 0x40) {
      // extended header
      i = ver === 4 ? syncsafe(tag, 0) : u32(tag, 0) + 4;
    }
    const v2 = ver === 2;
    const idLen = v2 ? 3 : 4;
    const headLen = v2 ? 6 : 10;
    while (i + headLen <= tag.length) {
      const id = ascii(tag, i, idLen);
      if (!/^[A-Z0-9]{3,4}$/.test(id)) break;
      const fsize = v2 ? u24(tag, i + 3) : ver === 4 ? syncsafe(tag, i + 4) : u32(tag, i + 4);
      const fflags = v2 ? 0 : (tag[i + 8] << 8) | tag[i + 9];
      const start = i + headLen;
      i = start + fsize;
      if (fsize <= 0 || i > tag.length) break;
      let d = tag.subarray(start, i);
      if (ver === 4) {
        if (fflags & 0x0002) d = resync(d); // frame unsynchronised
        if (fflags & 0x0001) d = d.subarray(4); // data length indicator
        if (fflags & 0x000c) continue; // compressed or encrypted: skip
      }
      try {
        if (IDS[id]) {
          if (!out[IDS[id]]) out[IDS[id]] = textFrame(d);
        } else if (id === "APIC" || id === "PIC") {
          const p = picture(d, v2);
          if (!out.picture || p.type === 3) out.picture = { mime: p.mime, data: p.data }; // 3 = front cover
        } else if ((id === "USLT" || id === "ULT") && !out.lyrics) {
          out.lyrics = uslt(d);
        } else if ((id === "SYLT" || id === "SLT") && !out.syncedLyrics) {
          out.syncedLyrics = sylt(d);
        } else if ((id === "TXXX" || id === "TXX") && !out.lyrics) {
          // Some taggers keep lyrics in a user text frame: TXXX:LYRICS, UNSYNCEDLYRICS or USLT.
          const enc = d[0];
          const e = strEnd(d, 1, enc);
          if (/^(lyrics|unsyncedlyrics|unsynced lyrics|uslt)$/i.test(decode(d.subarray(1, e), enc).trim())) {
            out.lyrics = decode(d.subarray(e + termLen(enc)), enc).replace(/\u0000+$/, "").replace(/\r\n?/g, "\n").trim();
          }
        }
      } catch (e) {
        /* a broken frame should not lose the others */
      }
    }
    if (out.year) out.year = (out.year.match(/\d{4}/) || [""])[0];
    if (out.track) out.track = parseInt(out.track, 10) || undefined;
    return out;
  }

  /* ---------- MP3 duration ---------- */
  const BITRATES = {
    // [version 1][layer], [version 2/2.5][layer], kbps by index 1..14
    V1L1: [32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
    V1L2: [32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
    V1L3: [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
    V2L1: [32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
    V2L23: [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  };
  const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

  function frameHeader(b, i) {
    if (b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
    const version = (b[i + 1] >> 3) & 3; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
    const layer = (b[i + 1] >> 1) & 3; // 3 = I, 2 = II, 1 = III
    const brIndex = b[i + 2] >> 4;
    const srIndex = (b[i + 2] >> 2) & 3;
    if (version === 1 || layer === 0 || brIndex === 0 || brIndex === 15 || srIndex === 3) return null;
    const L = 4 - layer;
    const table = version === 3 ? BITRATES["V1L" + L] : L === 1 ? BITRATES.V2L1 : BITRATES.V2L23;
    const bitrate = table[brIndex - 1] * 1000;
    const sampleRate = RATES[version][srIndex];
    const padding = (b[i + 2] >> 1) & 1;
    const mono = b[i + 3] >> 6 === 3;
    const samples = L === 1 ? 384 : L === 2 || version === 3 ? 1152 : 576;
    const length = L === 1 ? Math.floor((12 * bitrate) / sampleRate + padding) * 4 : Math.floor((samples / 8) * bitrate / sampleRate) + padding;
    return { version, layer: L, bitrate, sampleRate, samples, mono, length };
  }

  function duration(bytes, fileSize) {
    const b = toBytes(bytes);
    let start = tagSize(b);
    if (!fileSize) fileSize = b.length;
    // Find two consecutive frames so a stray 0xFF in the data is not taken for a header.
    let h = null;
    for (let i = start; i < b.length - 4; i++) {
      const f = frameHeader(b, i);
      if (!f) continue;
      const nxt = i + f.length;
      if (nxt + 4 <= b.length && !frameHeader(b, nxt)) continue;
      h = f;
      start = i;
      break;
    }
    if (!h) return 0;
    // Xing / Info (VBR) header
    const side = h.version === 3 ? (h.mono ? 17 : 32) : h.mono ? 9 : 17;
    const x = start + 4 + side;
    const tagId = ascii(b, x, 4);
    if ((tagId === "Xing" || tagId === "Info") && b[x + 7] & 1) {
      const frames = u32(b, x + 8);
      if (frames) return (frames * h.samples) / h.sampleRate;
    }
    // VBRI header (Fraunhofer)
    if (ascii(b, start + 36, 4) === "VBRI") {
      const frames = u32(b, start + 36 + 14);
      if (frames) return (frames * h.samples) / h.sampleRate;
    }
    // Constant bitrate
    return ((fileSize - start) * 8) / h.bitrate;
  }

  return { tagSize, parse, duration };
});
