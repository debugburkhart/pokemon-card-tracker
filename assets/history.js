// Price history for one card version: nightly files in data/history (TCGplayer market price since Feb 2024)
// plus prices this browser has seen (filled in until the nightly file has them).
import * as H from './history-core.js';

const shards = new Map();
const localDate = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const todayDay = () => H.dayOf(localDate());

async function loadShard(n) {
  if (!shards.has(n)) {
    shards.set(n, fetch(`data/history/${n}.json`, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null));
  }
  return shards.get(n);
}

// Nightly per-set price file: { v, date, c: { cardId: { variantKey: [productId, now, d1, d7, d30] } } } (cents), or null.
const setFiles = new Map();
export function setPrices(setId) {
  if (!setFiles.has(setId)) {
    setFiles.set(setId, fetch(`data/sets/${encodeURIComponent(setId)}.json`, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null));
  }
  return setFiles.get(setId);
}

const VARIANT_ORDER = ['normal', 'holofoil', 'reverse-holofoil', '1st-edition-holofoil', '1st-edition-normal', 'unlimited-holofoil', 'unlimited-normal'];
const rank = (k) => { const i = VARIANT_ORDER.indexOf(k); return i < 0 ? 99 : i; };
// One card's price from a set file: the asked version, else its first priced version.
// -> { key, cents, ch: { d1, d7, d30 } (fractions or null) } or null
export function priceFromSetFile(file, cardId, key) {
  const vars = file?.c?.[cardId];
  if (!vars) return null;
  const keys = Object.keys(vars).sort((a, b) => rank(a) - rank(b));
  const k = (key && vars[key]?.[1] != null) ? key : keys.find((x) => vars[x][1] != null);
  if (!k) return null;
  const [, now, d1, d7, d30] = vars[k];
  const ch = (was) => (was ? (now - was) / was : null);
  return { key: k, cents: now, ch: { d1: ch(d1), d7: ch(d7), d30: ch(d30) } };
}

// Change over 1 / 7 / 30 days from a live price (cents) and a set file's earlier prices, so views with live prices
// show trends that end at today's price.
export function liveChange(file, cardId, key, cents) {
  const row = file?.c?.[cardId]?.[key];
  if (!row || cents == null) return null;
  const ch = (was) => (was ? (cents - was) / was : null);
  // the file's newest price is usually yesterday's, which is what "1 day ago" means for a live price
  const old = file.date && H.dayOf(file.date) < todayDay();
  return { d1: ch(old ? row[1] : row[2]), d7: ch(row[3]), d30: ch(row[4]) };
}

const localKey = (productId, sub) => `pct-ph-${productId}|${sub}`;

// Save today's market price for each version of a card (cents).
export function recordLocal(variants) {
  const day = todayDay();
  for (const v of variants) {
    if (v.market == null || !v.productId) continue;
    try {
      const k = localKey(v.productId, H.subOf(v.key));
      const o = JSON.parse(localStorage.getItem(k) || '{}');
      o[day] = v.market;
      const days = Object.keys(o).map(Number).sort((a, b) => a - b);
      while (days.length > 400) delete o[days.shift()];
      localStorage.setItem(k, JSON.stringify(o));
    } catch { /* storage full or blocked */ }
  }
}

// { points: [[day, cents]], hi: { c, day }, lo: { c, day }, since, through, nightly (bool) }
export async function seriesFor(variant) {
  if (!variant?.productId) return null;
  const sub = H.subOf(variant.key);
  const shard = await loadShard(H.shardOf(variant.productId));
  let entry = null;
  if (shard?.p) {
    const a = shard.p[H.keyOf(variant.productId, sub)]
      || Object.entries(shard.p).find(([k]) => k.startsWith(variant.productId + '|'))?.[1];
    if (a) entry = H.fromArr(a);
  }
  const byDay = new Map(entry ? H.points(entry) : []);
  let hi = entry && entry.hiD >= 0 ? { c: entry.hi, day: entry.hiD } : null;
  let lo = entry && entry.loD >= 0 ? { c: entry.lo, day: entry.loD } : null;
  const lastNightly = byDay.size ? Math.max(...byDay.keys()) : -1;

  try {
    const local = JSON.parse(localStorage.getItem(localKey(variant.productId, sub)) || '{}');
    for (const [d, c] of Object.entries(local)) if (Number(d) > lastNightly) byDay.set(Number(d), c);
  } catch { /* ignore */ }
  if (variant.market != null) byDay.set(todayDay(), variant.market);

  const points = [...byDay.entries()].sort((a, b) => a[0] - b[0]);
  for (const [day, c] of points) {
    if (!hi || c > hi.c) hi = { c, day };
    if (!lo || c < lo.c) lo = { c, day };
  }
  return {
    points, hi, lo, nightly: !!entry,
    since: points.length ? points[0][0] : null,
    through: shard?.upd || null,
  };
}

// Change over the last N days (fraction), from the closest point at or before that day.
export function changeOver(series, days) {
  if (!series?.points?.length) return null;
  const pts = series.points;
  const last = pts[pts.length - 1];
  const target = last[0] - days;
  let base = null;
  for (const p of pts) { if (p[0] <= target) base = p; else break; }
  if (!base || !base[1]) return null;
  return (last[1] - base[1]) / base[1];
}

export const dateOf = H.dateOf;
export const dayOfDate = H.dayOf;
