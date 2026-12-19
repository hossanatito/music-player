/*
 * Accent colour from album art. window.MPColor
 *   dominant(url)      -> Promise<[r, g, b] | null>  the cover's strongest colour
 *   fit(rgb, theme)    -> { accent, step }            a readable version for that theme
 */
window.MPColor = (() => {
  "use strict";
  const cache = new Map();

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, s, l];
  }

  function hslToRgb(h, s, l) {
    if (!s) return [l * 255, l * 255, l * 255];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const f = (t) => {
      t = (t + 1) % 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
  }

  const lum = (rgb) => {
    const c = rgb.map((v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const contrast = (a, b) => {
    const x = lum(a), y = lum(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  };
  const hex = (rgb) => "#" + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");

  // Group pixels by hue, weight by how vivid they are, take the strongest group.
  function pick(px) {
    const N = 24;
    const buckets = Array.from({ length: N }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 128) continue;
      const [h, s, l] = rgbToHsl(px[i], px[i + 1], px[i + 2]);
      if (s < 0.25 || l < 0.12 || l > 0.9) continue;
      const w = s * (1 - Math.abs(l - 0.5) * 1.3);
      if (w <= 0) continue;
      const k = buckets[Math.floor(h * N) % N];
      k.w += w; k.r += px[i] * w; k.g += px[i + 1] * w; k.b += px[i + 2] * w;
    }
    let best = -1, score = 0;
    for (let i = 0; i < N; i++) {
      const v = buckets[(i + N - 1) % N].w + buckets[i].w * 2 + buckets[(i + 1) % N].w;
      if (v > score) { score = v; best = i; }
    }
    const k = buckets[best];
    if (!k || k.w < 12) return null;
    return [k.r / k.w, k.g / k.w, k.b / k.w];
  }

  function dominant(url) {
    if (!url) return Promise.resolve(null);
    if (!cache.has(url)) {
      cache.set(url, new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          try {
            const c = document.createElement("canvas");
            c.width = c.height = 48;
            const x = c.getContext("2d", { willReadFrequently: true });
            x.drawImage(img, 0, 0, 48, 48);
            resolve(pick(x.getImageData(0, 0, 48, 48).data));
          } catch (e) {
            resolve(null); // a page opened from disk cannot read its own images
          }
        };
        img.onerror = () => resolve(null);
        img.src = url;
      }));
    }
    return cache.get(url);
  }

  const DARK_BG = [14, 13, 12];
  const LIGHT_BG = [247, 245, 242];
  const WHITE = [255, 255, 255];

  function fit(rgb, theme) {
    let [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
    s = Math.min(0.9, Math.max(0.5, s));
    const at = (L) => hslToRgb(h, s, L);
    if (theme === "light") {
      l = Math.min(l, 0.46);
      while (l > 0.12 && (contrast(at(l), WHITE) < 4.6 || contrast(at(l), LIGHT_BG) < 4.5)) l -= 0.02;
      return { accent: hex(at(l)), step: hex(at(Math.max(0.08, l - 0.06))) };
    }
    l = Math.max(l, 0.55);
    while (l < 0.92 && contrast(at(l), DARK_BG) < 6.5) l += 0.02;
    return { accent: hex(at(l)), step: hex(at(Math.min(0.95, l + 0.06))) };
  }

  return { dominant, fit };
})();
