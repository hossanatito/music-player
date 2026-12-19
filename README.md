# MusicPlyr

A music player for your own library that runs in the browser. It's plain HTML, CSS and JavaScript, with no build step and no dependencies.

Open `MuiscPlyr/index.html`, or serve the folder (for example with GitHub Pages or `npx serve MuiscPlyr`). Serve it over HTTP to get everything: seeking, the equalizer and the visualizer need it (see [Opened from a file](#opened-from-a-file)).

## Features

- **Albums and singles** built from the MP3 tags, with track numbers, durations and running times
- **Playlists**: create, rename and delete them; add songs or whole albums from the ⋯ menu; reorder with Move up / Move down. With a mouse, drag a song onto a playlist or Liked Songs in the sidebar, or drag within a playlist to reorder it.
- **Import your own music**: drop audio files anywhere on the page, or choose **Import music** in Your library. Titles, artists, albums, track numbers, cover art and lyrics are read from the files' tags. Imported music is kept in the browser on this device (IndexedDB) and can be removed from the song menu.
- **Lyrics** (Y): synced lyrics follow the song and you can click a line to jump to it. Lyrics come from the music file's tags, a `lyrics/` folder, LRCLIB (a free lyrics library, only when you ask) or your own paste.
- **Sound** (E): equalizer with presets, crossfade between songs (0–12 seconds), playback speed and a sleep timer (fades out, then pauses)
- **Visualizer** in Now Playing, and colours that follow the album art. Both can be switched off in Sound.
- **Your stats**: listening time, plays, top songs and top artists for the last 7 days, 30 days or all time, with a daily or monthly chart. Stored on this device only.
- **Queue**: play next, add to queue, remove, clear, and "Next from …" for the album or list you started
- **Shuffle and repeat** (off, all, one song). Previous restarts the song if it's past 3 seconds.
- **Liked Songs**, **search** (songs, artists, albums and playlists) and **recently played**
- **Resume**: reopening the app brings back your song, position, queue and settings
- **Light and dark themes** (follows your system the first time)
- **Media keys and lock screen controls** (Media Session API)
- **Phone layout**: mini player, tab bar, full-screen player and queue
- **Accessible**: keyboard reachable, visible focus, labelled controls, 44px touch targets, reduced-motion support

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| Space | Play or pause |
| ← / → | Back or forward 5 seconds |
| Shift + ← / → | Previous or next song |
| Shift + ↑ / ↓ | Volume |
| M | Mute |
| S | Shuffle |
| R | Repeat: off, all, one |
| L | Like the current song |
| Q | Queue |
| F | Now playing |
| Y | Lyrics |
| E | Sound: equalizer, crossfade, speed, sleep timer |
| / | Search |
| ? | Show all shortcuts |

## Adding songs to the built-in library

Anyone can import music in the app itself. To ship songs with the app:

1. Put the MP3s in `MuiscPlyr/songs/`.
2. Run the library generator from the repository root (Node 18 or later):

   ```sh
   node tools/build-library.mjs
   ```

   It reads each new file's tags, adds the songs and albums to `MuiscPlyr/library.js`, saves the embedded cover art to `MuiscPlyr/covers/` and makes a 400px thumbnail in `covers/thumbs/` when `ffmpeg` is installed. Songs and albums already in `library.js` keep any edits you made by hand, and entries whose file is gone are dropped.

   | Option | What it does |
   | --- | --- |
   | `--dry-run` | Print what would change and write nothing |
   | `--fresh` | Rebuild every entry from the tags, ignoring the current `library.js` |
   | `--app <folder>` | Use another app folder than `MuiscPlyr` |

## Lyrics files

To ship lyrics with a built-in song, put a file named after the song's `id` from `library.js` in `MuiscPlyr/lyrics/`: `lyrics/over-dem.lrc` for synced lyrics (`[01:23.45] words` lines), or `lyrics/over-dem.txt` for plain text. Only add lyrics you have the right to share.

**Find lyrics online** looks the song up on [LRCLIB](https://lrclib.net) and sends it the song's title, artist, album and length. It only runs when you press the button, and the lyrics it finds are saved on this device.

## Opened from a file

Opened straight from disk (`file://`), the browser won't let the page route its own audio. Playback, crossfade, speed and the sleep timer still work, but the equalizer and visualizer turn off, and lyrics from the `lyrics/` folder and colours from the album art aren't available. Serve the folder over HTTP to get them back.

## Files

- `MuiscPlyr/index.html`: the app shell, dialogs and icons
- `MuiscPlyr/style.css`: the design tokens, layout and components
- `MuiscPlyr/script.js`: the player engine, playlists, import, lyrics, sound, views and shortcuts
- `MuiscPlyr/library.js`: your albums and songs
- `MuiscPlyr/js/id3.js`: reads MP3 tags and length (shared with the generator)
- `MuiscPlyr/js/db.js`: stores imported music in IndexedDB
- `MuiscPlyr/js/color.js`: picks an accent colour from album art
- `MuiscPlyr/js/lyrics.js`: reads LRC and plain lyrics and talks to LRCLIB
- `MuiscPlyr/js/stats.js`: records listening and draws the stats chart
- `tools/build-library.mjs`: generates `library.js` from the MP3 tags
