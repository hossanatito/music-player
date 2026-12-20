#!/usr/bin/env node
/*
 * Builds MuiscPlyr/library.js from the audio files in MuiscPlyr/songs.
 *
 *   node tools/build-library.mjs            update library.js (keeps your edits)
 *   node tools/build-library.mjs --dry-run  print the result, write nothing
 *   node tools/build-library.mjs --fresh    ignore the current library.js and rebuild from tags
 *   node tools/build-library.mjs --app path/to/app
 *
 * What it does:
 *   - reads title, artists, album, track number and year from each MP3's ID3 tags
 *     (other audio files use "Artist - Title" from the file name)
 *   - works out each song's length from the MP3 frames
 *   - saves the cover art of new albums to covers/ (and a 400px copy to covers/thumbs/
 *     when ffmpeg is installed)
 *   - keeps every song and album already in library.js as you wrote it, adds new files
 *     and drops entries whose file is gone
 *
 * No dependencies: Node 18 or newer.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const APP = path.resolve(opt("--app", path.join(here, "..", "MuiscPlyr")));
const SONGS = path.join(APP, "songs");
const LIB_FILE = path.join(APP, "library.js");
const DRY = flag("--dry-run");
const FRESH = flag("--fresh");
const AUDIO = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/i;

const require = createRequire(import.meta.url);
const ID3 = require(path.join(APP, "js", "id3.js"));

/* ---------- helpers ---------- */
const slug = (s) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "untitled";

const SMALL = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "in", "of", "on", "or", "the", "to", "vs", "ft", "feat"]);

// Tags written in CAPITALS become Title Case; anything else is left as written.
// A short word with no vowels (LCND) is taken for an abbreviation and kept.
function smartCase(s) {
  if (!s || s !== s.toUpperCase() || !/[A-Z]{2}/.test(s)) return s;
  let first = true;
  return s.replace(/[A-Za-z\u00C0-\u024F']+/g, (w, at) => {
    const prev = s.slice(0, at).trimEnd().slice(-1);
    const startOfGroup = first || prev === "(" || prev === "-" || prev === ":";
    first = false;
    if (w.length <= 4 && !/[AEIOUY]/.test(w)) return w;
    const lower = w.toLowerCase();
    if (!startOfGroup && SMALL.has(lower)) return lower;
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  });
}

const splitArtists = (s) =>
  s
    .split(/\s*[\/;]\s*|,\s+/)
    .map((a) => a.trim())
    .filter(Boolean);

function fromFileName(file) {
  const base = path.basename(file).replace(AUDIO, "");
  const m = base.match(/^(.+?)\s+-\s+(.+)$/);
  if (!m) return { title: base };
  return { artist: m[1].replace(/\s+ft\.?\s+/i, "/"), title: m[2] };
}

function hasFfmpeg() {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/* ---------- current library ---------- */
let current = { albums: [], tracks: [] };
if (!FRESH && fs.existsSync(LIB_FILE)) {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(LIB_FILE, "utf8"), sandbox, { filename: LIB_FILE });
  current = sandbox.window.LIBRARY || current;
}

/* ---------- scan ---------- */
if (!fs.existsSync(SONGS)) {
  console.error(`No songs folder at ${SONGS}`);
  process.exit(1);
}
const files = fs
  .readdirSync(SONGS)
  .filter((f) => AUDIO.test(f))
  .sort((a, b) => a.localeCompare(b));

const bySrc = new Map(current.tracks.map((t) => [t.src, t]));
const albums = current.albums.map((a) => ({ ...a }));
const albumByKey = new Map(albums.map((a) => [a.title.toLowerCase(), a]));
const usedTrackIds = new Set();
const usedAlbumIds = new Set(albums.map((a) => a.id));
const uniqueId = (base, used) => {
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  used.add(id);
  return id;
};

const tracks = [];
const added = [];
const coversWritten = [];
const ffmpeg = hasFfmpeg();

for (const file of files) {
  const src = `songs/${file}`;
  const known = bySrc.get(src);
  if (known) {
    usedTrackIds.add(known.id);
    tracks.push({ ...known });
    continue;
  }

  const full = path.join(SONGS, file);
  const buf = fs.readFileSync(full);
  const isMp3 = /\.mp3$/i.test(file);
  const tags = isMp3 ? ID3.parse(buf) : {};
  const named = fromFileName(file);

  const title = smartCase(tags.title || named.title);
  const artists = splitArtists(tags.artist || named.artist || "Unknown artist");
  const albumTitle = tags.album || title;
  const albumArtist = tags.albumArtist || (artists.length === 2 ? artists.join(" & ") : artists[0]);
  const duration = isMp3 ? Math.round(ID3.duration(buf, buf.length)) : 0;

  let album = albumByKey.get(albumTitle.toLowerCase());
  if (!album) {
    const id = uniqueId(slug(albumTitle), usedAlbumIds);
    album = {
      id,
      title: smartCase(albumTitle),
      artist: albumArtist,
      year: Number(tags.year) || undefined,
      type: "Album",
      cover: "img/icon.svg",
      thumb: "img/icon.svg",
    };
    if (tags.picture) {
      const ext = tags.picture.mime === "image/png" ? "png" : "jpg";
      const cover = `covers/${id}.${ext}`;
      const thumb = `covers/thumbs/${id}.jpg`;
      album.cover = cover;
      album.thumb = cover;
      if (!DRY) {
        fs.mkdirSync(path.join(APP, "covers", "thumbs"), { recursive: true });
        if (!fs.existsSync(path.join(APP, cover))) fs.writeFileSync(path.join(APP, cover), tags.picture.data);
        if (ffmpeg) {
          try {
            execFileSync("ffmpeg", ["-v", "error", "-y", "-i", path.join(APP, cover), "-vf", "scale=400:400:force_original_aspect_ratio=increase,crop=400:400", "-q:v", "4", path.join(APP, thumb)]);
            album.thumb = thumb;
          } catch {
            /* keep the full cover as the thumbnail */
          }
        }
      } else if (ffmpeg) {
        album.thumb = thumb;
      }
      coversWritten.push(album.cover);
    }
    albums.push(album);
    albumByKey.set(albumTitle.toLowerCase(), album);
  }

  const track = {
    id: uniqueId(slug(title), usedTrackIds),
    title,
    artists,
    album: album.id,
    no: tags.track || 0,
    duration,
    src,
  };
  tracks.push(track);
  added.push(track);
}

const gone = current.tracks.filter((t) => !files.includes(t.src.replace(/^songs\//, "")));

/* ---------- tidy ---------- */
const albumOrder = new Map(albums.map((a, i) => [a.id, i]));
tracks.sort((a, b) => albumOrder.get(a.album) - albumOrder.get(b.album) || (a.no || 999) - (b.no || 999) || a.title.localeCompare(b.title));
const kept = albums.filter((a) => tracks.some((t) => t.album === a.id));
for (const a of kept) {
  const list = tracks.filter((t) => t.album === a.id);
  if (!current.albums.some((c) => c.id === a.id)) a.type = list.length === 1 ? "Single" : "Album";
  list.forEach((t, i) => {
    if (!t.no) t.no = i + 1;
  });
}

/* ---------- write ---------- */
const q = (v) => JSON.stringify(v);
const albumText = (a) =>
  [
    "    {",
    `      id: ${q(a.id)},`,
    `      title: ${q(a.title)},`,
    `      artist: ${q(a.artist)},`,
    a.year ? `      year: ${a.year},` : null,
    `      type: ${q(a.type)},`,
    `      cover: ${q(a.cover)},`,
    `      thumb: ${q(a.thumb)},`,
    "    },",
  ]
    .filter(Boolean)
    .join("\n");
const trackText = (t) =>
  `    { id: ${q(t.id)}, title: ${q(t.title)}, artists: [${t.artists.map(q).join(", ")}], album: ${q(t.album)}, no: ${t.no}, duration: ${t.duration}, src: ${q(t.src)} },`;

const out = `/*
 * MusicPlyr library.
 * Made by tools/build-library.mjs from each MP3's own tags; edit freely, the tool keeps
 * your changes. Durations are in seconds.
 * To add songs: drop the files in songs/ and run  node tools/build-library.mjs
 */
window.LIBRARY = {
  albums: [
${kept.map(albumText).join("\n")}
  ],

  tracks: [
${tracks.map(trackText).join("\n")}
  ],
};
`;

if (DRY) process.stdout.write(out);
else fs.writeFileSync(LIB_FILE, out);

const log = DRY ? console.error : console.log;
log(`${tracks.length} songs in ${kept.length} albums.`);
if (added.length) log(`Added ${added.length}: ${added.map((t) => t.title).join(", ")}`);
if (gone.length) log(`Removed ${gone.length} whose file is gone: ${gone.map((t) => t.title).join(", ")}`);
if (coversWritten.length) log(`Covers ${DRY ? "to write" : "written"}: ${coversWritten.join(", ")}`);
if (!added.length && !gone.length) log("Nothing new.");
if (!DRY) log(`Wrote ${path.relative(process.cwd(), LIB_FILE)}`);
