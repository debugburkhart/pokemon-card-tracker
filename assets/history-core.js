// Price history format, shared by the nightly job (scripts/prices.mjs) and the site.
// No DOM or Node APIs here.
//
// data/history/{shard}.json = { v, upd, p: { "productId|Subtype": [hi, hiDay, lo, loDay, wStart, w, dStart, d] } }
//   prices are TCGplayer MARKET prices in cents; days count from 2024-01-01 (day 0, UTC)
//   d = one price per day for the last DAILY_KEEP days (null = no price that day), starting at dStart
//   w = one price per week (the last price seen that week) for older days, starting at week wStart (week = floor(day / 7))
//   hi / lo = highest / lowest daily market price ever seen, with the day it happened

export const EPOCH_MS = Date.UTC(2024, 0, 1);
export const DAILY_KEEP = 90;
export const SHARDS = 1000; // ~46,000 products -> ~60 KB per file once full
export const HISTORY_START = '2024-02-08'; // first TCGCSV daily archive

export const dayOf = (date) => Math.round((Date.parse(date + 'T00:00:00Z') - EPOCH_MS) / 86400000);
export const dateOf = (day) => new Date(EPOCH_MS + day * 86400000).toISOString().slice(0, 10);
export const shardOf = (productId) => Number(productId) % SHARDS;
export const keyOf = (productId, sub) => `${productId}|${sub}`;

// TCGdex pricing key ("reverse-holofoil", "1st-edition-holofoil") -> TCGplayer subtype ("Reverse Holofoil")
export const subOf = (key) => String(key).split('-').map((w) => w ? w[0].toUpperCase() + w.slice(1) : w).join(' ');

export const blank = () => ({ hi: 0, hiD: -1, lo: 0, loD: -1, ws: -1, w: [], ds: -1, d: [] });
export const fromArr = (a) => ({ hi: a[0], hiD: a[1], lo: a[2], loD: a[3], ws: a[4], w: a[5] || [], ds: a[6], d: a[7] || [] });
export const toArr = (e) => [e.hi, e.hiD, e.lo, e.loD, e.ws, e.w, e.ds, e.d];

// Add one day's price (cents). Days must arrive oldest first.
export function addPrice(e, day, cents) {
  if (e.ds >= 0 && day < e.ds + e.d.length) {
    if (day < e.ds) return; // older than the daily window: already folded into weeks
    e.d[day - e.ds] = cents;
  } else {
    if (e.ds < 0) e.ds = day;
    while (e.ds + e.d.length < day) e.d.push(null);
    e.d.push(cents);
  }
  if (e.hiD < 0 || cents > e.hi) { e.hi = cents; e.hiD = day; }
  if (e.loD < 0 || cents < e.lo) { e.lo = cents; e.loD = day; }
}

// Move days older than the daily window into weekly points.
export function trim(e, today) {
  while (e.d.length && e.ds <= today - DAILY_KEEP) {
    const c = e.d.shift();
    const day = e.ds++;
    if (c == null) continue;
    const b = Math.floor(day / 7);
    if (e.ws < 0) e.ws = b;
    while (e.ws + e.w.length <= b) e.w.push(null);
    e.w[b - e.ws] = c;
  }
  while (e.d.length && e.d[0] == null) { e.d.shift(); e.ds++; }
  if (!e.d.length) e.ds = -1;
}

// Chart points [day, cents], oldest first.
export function points(e) {
  const out = [];
  e.w.forEach((c, i) => {
    if (c == null) return;
    let day = (e.ws + i) * 7 + 6;
    if (e.ds >= 0 && day >= e.ds) day = e.ds - 1;
    if (!out.length || day > out[out.length - 1][0]) out.push([day, c]);
  });
  e.d.forEach((c, i) => { if (c != null) out.push([e.ds + i, c]); });
  return out;
}

// Price on a day from the daily window, or the nearest earlier day within `slack` days.
export function priceAt(e, day, slack = 0) {
  if (e.ds < 0) return null;
  for (let d = day; d >= day - slack; d--) {
    const i = d - e.ds;
    if (i >= 0 && i < e.d.length && e.d[i] != null) return e.d[i];
  }
  return null;
}

// [now, d1, d7, d30] in cents: the newest price (within 3 days) and the price 1, 7 and 30 days earlier (null if unknown).
// Used for the per-set files data/sets/{setId}.json (see scripts/prices.mjs).
export function trendRow(e, today) {
  const now = priceAt(e, today, 3);
  if (now == null) return null;
  return [now, priceAt(e, today - 1, 0), priceAt(e, today - 7, 3), priceAt(e, today - 30, 3)];
}

// Biggest movers. data/movers.json lists = { d1|d7|d30: { band: { up: [key], down: [key] } } }
// band = minimum price in dollars (both today and back then), so a $0.10 -> $0.40 card can't top the list
// unless you ask for it.
export const MOVER_WINDOWS = { d1: 1, d7: 7, d30: 30 };
export const MOVER_BANDS = [1, 5, 20, 100];
export function movers(entries, today, top = 25) {
  const rows = { d1: [], d7: [], d30: [] };
  for (const [key, e] of entries) {
    const now = priceAt(e, today);
    if (now == null || now < MOVER_BANDS[0] * 100) continue;
    for (const [w, n] of Object.entries(MOVER_WINDOWS)) {
      const was = priceAt(e, today - n, n === 1 ? 0 : 3);
      if (was == null || was === now || was < MOVER_BANDS[0] * 100) continue;
      rows[w].push({ key, now, was, ch: (now - was) / was, low: Math.min(now, was) });
    }
  }
  const lists = {};
  const used = new Map(); // key -> { p, h: { d1, d7, d30 } }
  for (const [w, list] of Object.entries(rows)) {
    lists[w] = {};
    for (const band of MOVER_BANDS) {
      const ok = list.filter((r) => r.low >= band * 100);
      const up = ok.filter((r) => r.ch > 0).sort((a, b) => b.ch - a.ch).slice(0, top);
      const down = ok.filter((r) => r.ch < 0).sort((a, b) => a.ch - b.ch).slice(0, top);
      for (const r of [...up, ...down]) {
        const u = used.get(r.key) || { p: r.now, h: {} };
        u.h[w] = r.was;
        used.set(r.key, u);
      }
      lists[w][band] = { up: up.map((r) => r.key), down: down.map((r) => r.key) };
    }
  }
  return { lists, used };
}

// One product per line, so git stores each night's change as a small delta.
export function serializeShard(upd, entries) {
  const keys = Object.keys(entries).sort((a, b) => parseInt(a) - parseInt(b) || (a < b ? -1 : 1));
  const lines = keys.map((k) => JSON.stringify(k) + ':' + JSON.stringify(toArr(entries[k])));
  return `{"v":1,"upd":${JSON.stringify(upd)},"p":{\n${lines.join(',\n')}\n}}\n`;
}
