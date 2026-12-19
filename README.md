# MusicPlyr

A music player for your own library that runs in the browser. It's plain HTML, CSS and JavaScript, with no build step and no dependencies.

Open `MuiscPlyr/index.html`, or serve the folder (for example with GitHub Pages or `npx serve MuiscPlyr`). Seeking works best when the files are served over HTTP.

## Features

- **Albums and singles** built from the MP3 tags, with track numbers, durations and running times
- **Queue**: play next, add to queue, remove, clear, and "Next from …" for the album or list you started
- **Shuffle and repeat** (off, all, one song). Previous restarts the song if it's past 3 seconds.
- **Liked Songs**: tap the heart on any song (saved on this device)
- **Search** across songs, artists and albums, with matches highlighted. Browse by artist.
- **Now Playing** full-screen view with a blurred cover backdrop
- **Resume**: reopening the app brings back your song, position, queue, volume, shuffle and repeat
- **Recently played** on the home screen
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
| / | Search |
| ? | Show all shortcuts |

## Adding songs

1. Put the MP3 in `MuiscPlyr/songs/` and its cover in `MuiscPlyr/covers/` (plus a 400px copy in `covers/thumbs/`).
2. Add the album (if new) and the track to `MuiscPlyr/library.js`.

## Files

- `index.html`: the app shell and icons
- `style.css`: the design tokens, layout and components
- `script.js`: the player engine, views and shortcuts
- `library.js`: your albums and songs
