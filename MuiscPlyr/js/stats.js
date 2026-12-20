/*
 * Listening stats, kept on this device. window.MPStats
 *
 * Stored per local day: seconds listened and plays counted, per song.
 * A play counts once a song has played for 30 seconds or half its length.
 */
window.MPStats = (() => {
  "use strict";
  const KEY = "mp:stats";
  const KEEP_DAYS = 800;
  let data = load();
  let dirty = false;

  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY));
      if (d && d.v === 1 && d.days) return d;
    } catch (e) {
      /* fall through */
    }
    return { v: 1, days: {} };
  }

  const pad = (n) => String(n).padStart(2, "0");
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fromKey = (k) => {
    const [y, m, d] = k.split("-").map(Number);
    return new Date(y, m - 1, d);
  };
  const day = () => (data.days[dayKey()] ||= { s: {}, p: {} });

  function addTime(id, seconds) {
    const d = day();
    d.s[id] = Math.round(((d.s[id] || 0) + seconds) * 10) / 10;
    dirty = true;
  }

  function addPlay(id) {
    const d = day();
    d.p[id] = (d.p[id] || 0) + 1;
    dirty = true;
    flush();
  }

  function flush() {
    if (!dirty) return;
    const cutoff = dayKey(new Date(Date.now() - KEEP_DAYS * 864e5));
    Object.keys(data.days).forEach((k) => k < cutoff && delete data.days[k]);
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
      dirty = false;
    } catch (e) {
      /* storage full: keep in memory */
    }
  }

  function clear() {
    data = { v: 1, days: {} };
    dirty = true;
    flush();
  }

  function forget(id) {
    Object.values(data.days).forEach((d) => {
      delete d.s[id];
      delete d.p[id];
    });
    dirty = true;
    flush();
  }

  const hasData = () => Object.keys(data.days).length > 0;

  /*
   * Totals for the last `days` days (null = all time).
   * Returns per-song totals, and a series: one point per day (7 or 30 days)
   * or per month (all time, last 12 months).
   */
  function summary(days) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = days ? new Date(today.getTime() - (days - 1) * 864e5) : null;
    const startKey = start ? dayKey(start) : "";
    const perSong = new Map();
    let seconds = 0;
    let plays = 0;

    for (const [k, d] of Object.entries(data.days)) {
      if (k < startKey) continue;
      for (const [id, s] of Object.entries(d.s)) {
        const e = perSong.get(id) || { id, seconds: 0, plays: 0 };
        e.seconds += s;
        seconds += s;
        perSong.set(id, e);
      }
      for (const [id, p] of Object.entries(d.p)) {
        const e = perSong.get(id) || { id, seconds: 0, plays: 0 };
        e.plays += p;
        plays += p;
        perSong.set(id, e);
      }
    }

    const series = [];
    const daySeconds = (k) => {
      const d = data.days[k];
      return d ? Object.values(d.s).reduce((a, b) => a + b, 0) : 0;
    };
    if (days) {
      for (let i = 0; i < days; i++) {
        const d = new Date(start.getTime() + i * 864e5);
        series.push({
          key: dayKey(d),
          label: d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }),
          short: days <= 7 ? d.toLocaleDateString(undefined, { weekday: "short" }) : d.toLocaleDateString(undefined, { day: "numeric", month: "short" }),
          seconds: daySeconds(dayKey(d)),
        });
      }
    } else {
      const months = new Map();
      for (const k of Object.keys(data.days)) {
        const m = k.slice(0, 7);
        months.set(m, (months.get(m) || 0) + daySeconds(k));
      }
      for (let i = 11; i >= 0; i--) {
        const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
        const m = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
        series.push({
          key: m,
          label: d.toLocaleDateString(undefined, { month: "long", year: "numeric" }),
          short: d.toLocaleDateString(undefined, { month: "short" }),
          seconds: months.get(m) || 0,
        });
      }
    }
    return { seconds, plays, songs: Array.from(perSong.values()), series };
  }

  /* ---------- Chart ---------- */
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  function niceMax(v) {
    if (v <= 0) return 10;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const n = v / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
  }

  /*
   * One series of columns: minutes per period. Values in minutes.
   * Every column is a hover and focus target; a table view sits under the chart.
   */
  function columnChart(points, { title, periodName }) {
    const max = niceMax(Math.max(...points.map((p) => p.value)));
    const ticks = [max, max / 2, 0];
    const every = points.length <= 12 ? 1 : Math.ceil(points.length / 6);
    const fmt = (m) => (m >= 60 ? `${Math.floor(m / 60)} hr ${Math.round(m % 60)} min` : `${Math.round(m)} min`);
    const cols = points
      .map((p, i) => {
        const h = p.value > 0 ? Math.max(1.5, (p.value / max) * 100) : 0;
        return `<div class="chart__col" role="listitem" tabindex="${i === points.length - 1 ? 0 : -1}"
          aria-label="${esc(p.label)}: ${esc(fmt(p.value))}" data-tip-label="${esc(p.label)}" data-tip-value="${esc(fmt(p.value))}">
          <span class="chart__bar" style="height:${h}%"></span>
        </div>`;
      })
      .join("");
    const xs = points
      .map((p, i) => `<span${i % every === 0 || i === points.length - 1 ? "" : ' aria-hidden="true" class="is-hidden"'}>${esc(p.short)}</span>`)
      .join("");
    const rows = points.map((p) => `<tr><th scope="row">${esc(p.label)}</th><td>${Math.round(p.value)}</td></tr>`).join("");
    return `<figure class="chart">
      <figcaption class="sr-only">${esc(title)}</figcaption>
      <div class="chart__plot">
        <div class="chart__grid" aria-hidden="true">${ticks.map((t) => `<div class="chart__tick"><span>${Math.round(t)}</span></div>`).join("")}</div>
        <div class="chart__cols" role="list" aria-label="${esc(title)}" style="--n:${points.length}">${cols}</div>
      </div>
      <div class="chart__x" aria-hidden="true" style="--n:${points.length}">${xs}</div>
      <details class="chart__table">
        <summary>Show as a table</summary>
        <table><thead><tr><th scope="col">${esc(periodName)}</th><th scope="col">Minutes</th></tr></thead><tbody>${rows}</tbody></table>
      </details>
    </figure>`;
  }

  window.addEventListener("pagehide", flush);
  return { addTime, addPlay, flush, clear, forget, summary, hasData, columnChart };
})();
