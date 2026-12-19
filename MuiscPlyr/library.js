/*
 * MusicPlyr library.
 * Titles, artists, album and track numbers come from each MP3's own tags;
 * durations are in seconds (read with ffprobe).
 * To add a song: drop the file in songs/, add an entry below.
 */
window.LIBRARY = {
  albums: [
    {
      id: "timeless",
      title: "Timeless",
      artist: "Davido",
      year: 2023,
      type: "Album",
      cover: "covers/Timeless.jpg",
      thumb: "covers/thumbs/Timeless.jpg",
    },
    {
      id: "two-thirty",
      title: "2:30",
      artist: "Asake",
      year: 2023,
      type: "Single",
      cover: "covers/Asake_230.jpg",
      thumb: "covers/thumbs/Asake_230.jpg",
    },
    {
      id: "disturbing-u",
      title: "Disturbing U",
      artist: "Darkoo & Ayra Starr",
      year: 2023,
      type: "Single",
      cover: "covers/Disturbing_You.jpg",
      thumb: "covers/thumbs/Disturbing_You.jpg",
    },
  ],

  tracks: [
    { id: "over-dem", title: "Over Dem", artists: ["Davido"], album: "timeless", no: 1, duration: 199, src: "songs/Davido - OVER DEM.mp3" },
    { id: "feel", title: "Feel", artists: ["Davido"], album: "timeless", no: 2, duration: 155, src: "songs/Davido - FEEL.mp3" },
    { id: "in-the-garden", title: "In the Garden", artists: ["Davido", "Morravey"], album: "timeless", no: 3, duration: 165, src: "songs/Davido ft. Morravey - IN THE GARDEN.mp3" },
    { id: "godfather", title: "Godfather", artists: ["Davido"], album: "timeless", no: 4, duration: 171, src: "songs/Davido - GODFATHER.mp3" },
    { id: "unavailable", title: "Unavailable", artists: ["Davido", "Musa Keys"], album: "timeless", no: 5, duration: 170, src: "songs/Davido ft. Musa Keys - UNAVAILABLE.mp3" },
    { id: "bop", title: "Bop", artists: ["Davido", "Dexta Daps"], album: "timeless", no: 6, duration: 161, src: "songs/Davido ft. Dexta Daps - BOP.mp3" },
    { id: "e-pain-me", title: "E Pain Me", artists: ["Davido"], album: "timeless", no: 7, duration: 184, src: "songs/Davido - E PAIN ME.mp3" },
    { id: "away", title: "Away", artists: ["Davido"], album: "timeless", no: 8, duration: 154, src: "songs/Davido - AWAY.mp3" },
    { id: "precision", title: "Precision", artists: ["Davido"], album: "timeless", no: 9, duration: 187, src: "songs/Davido - PRECISION.mp3" },
    { id: "kante", title: "Kante", artists: ["Davido", "Fave"], album: "timeless", no: 10, duration: 194, src: "songs/Davido ft. Fave - KANTE.mp3" },
    { id: "na-money", title: "Na Money", artists: ["Davido", "The Cavemen.", "Angélique Kidjo"], album: "timeless", no: 11, duration: 161, src: "songs/Davido ft. The Cavemen. & Angélique Kidjo - NA MONEY.mp3" },
    { id: "u-juju", title: "U (Juju)", artists: ["Davido", "Skepta"], album: "timeless", no: 12, duration: 193, src: "songs/Davido ft. Skepta - U (JUJU).mp3" },
    { id: "no-competition", title: "No Competition", artists: ["Davido", "Asake"], album: "timeless", no: 13, duration: 156, src: "songs/Davido ft. Asake - NO COMPETITION.mp3" },
    { id: "picasso", title: "Picasso", artists: ["Davido", "Logos Olori"], album: "timeless", no: 14, duration: 155, src: "songs/Davido ft. Logos Olori - PICASSO.mp3" },
    { id: "for-the-road", title: "For the Road", artists: ["Davido"], album: "timeless", no: 15, duration: 147, src: "songs/Davido - FOR THE ROAD.mp3" },
    { id: "lcnd", title: "LCND", artists: ["Davido"], album: "timeless", no: 16, duration: 170, src: "songs/Davido - LCND.mp3" },
    { id: "champion-sound", title: "Champion Sound", artists: ["Davido", "Focalistic"], album: "timeless", no: 17, duration: 238, src: "songs/Davido, Focalistic - Champion Sound.mp3" },
    { id: "two-thirty", title: "2:30", artists: ["Asake"], album: "two-thirty", no: 1, duration: 138, src: "songs/Asake - 2 30.mp3" },
    { id: "disturbing-u", title: "Disturbing U", artists: ["Darkoo", "Ayra Starr"], album: "disturbing-u", no: 1, duration: 151, src: "songs/Darkoo, Ayra Starr - Disturbing U.mp3" },
  ],
};
