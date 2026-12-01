// TCGdex API (https://tcgdex.dev): card search, card details and prices. Free, no key, open to browsers.
import { subOf } from './history-core.js';

const API = 'https://api.tcgdex.net/v2/en';
const CARD_TTL = 6 * 3600e3;      // prices update daily; re-read a card after 6 hours
const SETS_TTL = 7 * 24 * 3600e3;
const mem = new Map();

function lsGet(key, ttl) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    if (v && Date.now() - v.t < ttl) return v.d;
  } catch { /* storage blocked or bad JSON */ }
  return null;
}
function lsSet(key, d) {
  try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), d })); }
  catch { pruneCardCache(); }
}
function pruneCardCache() {
  try {
    const keys = Object.keys(localStorage).filter((k) => k.startsWith('pct-c-') || k.startsWith('pct-s-'));
    keys.slice(0, Math.ceil(keys.length / 2)).forEach((k) => localStorage.removeItem(k));
  } catch { /* ignore */ }
}

async function getJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`TCGdex ${r.status}`);
  return r.json();
}

// Set id -> { id, name, idx (release order), logo, symbol, total }
export async function getSets() {
  if (mem.has('sets')) return mem.get('sets');
  let list = lsGet('pct-sets', SETS_TTL);
  if (!list) {
    list = (await getJson(`${API}/sets`)).map((s) => ({ id: s.id, name: s.name, logo: s.logo || null, symbol: s.symbol || null, total: s.cardCount?.official ?? null }));
    lsSet('pct-sets', list);
  }
  const map = new Map(list.map((s, i) => [s.id, { ...s, idx: i }]));
  mem.set('sets', map);
  return map;
}

// Every series with its sets, newest series first (21 requests the first time, then cached a week).
export async function getSeries() {
  if (mem.has('series')) return mem.get('series');
  let list = lsGet('pct-series', SETS_TTL);
  if (!list) {
    const brief = await getJson(`${API}/series`);
    const full = await Promise.all(brief.map((s) => getJson(`${API}/series/${encodeURIComponent(s.id)}`).catch(() => null)));
    list = full.filter(Boolean).map((s) => ({
      id: s.id, name: s.name, logo: s.logo || null, releaseDate: s.releaseDate || null,
      sets: (s.sets || []).map((x) => ({ id: x.id, name: x.name, logo: x.logo || null, symbol: x.symbol || null, official: x.cardCount?.official ?? null, total: x.cardCount?.total ?? null })),
    }));
    // newest first; series without a date (misc, trainer kits...) at the end
    list.sort((a, b) => (b.releaseDate || '0').localeCompare(a.releaseDate || '0'));
    lsSet('pct-series', list);
  }
  list = list.filter((s) => !DIGITAL_SERIES.includes(s.id));
  mem.set('series', list);
  return list;
}

// TCG Pocket (the phone game) is in TCGdex too, but those cards don't exist on paper.
const DIGITAL_SERIES = ['tcgp'];
async function digitalSetIds() {
  if (mem.has('digital')) return mem.get('digital');
  const p = (async () => {
    let ids = lsGet('pct-digital', SETS_TTL);
    if (!ids) {
      ids = (await Promise.all(DIGITAL_SERIES.map((s) => getJson(`${API}/series/${s}`).catch(() => null))))
        .flatMap((s) => (s?.sets || []).map((x) => x.id));
      lsSet('pct-digital', ids);
    }
    return new Set(ids);
  })();
  mem.set('digital', p);
  return p;
}

// One set with all its cards (cached a day).
export async function getSet(id) {
  if (mem.has('s:' + id)) return mem.get('s:' + id);
  let s = lsGet('pct-s-' + id, 24 * 3600e3);
  if (!s) {
    const j = await getJson(`${API}/sets/${encodeURIComponent(id)}`);
    s = {
      id: j.id, name: j.name, logo: j.logo || null, symbol: j.symbol || null, releaseDate: j.releaseDate || null,
      serie: j.serie || null, official: j.cardCount?.official ?? null, total: j.cardCount?.total ?? null,
      cards: (j.cards || []).map((c) => ({ id: c.id, localId: c.localId, name: c.name, image: c.image || null })),
    };
    lsSet('pct-s-' + id, s);
  }
  mem.set('s:' + id, s);
  return s;
}

export const setIdOf =(card) => card.set?.id || (card.localId != null && card.id.endsWith('-' + card.localId)
  ? card.id.slice(0, -(String(card.localId).length + 1)) : card.id.split('-').slice(0, -1).join('-'));

// Name search (TCGdex matches names that contain the text). Newest sets first.
export async function searchCards(q) {
  const [list, sets, digital] = await Promise.all([getJson(`${API}/cards?name=${encodeURIComponent(q)}`), getSets(), digitalSetIds()]);
  return list.filter((c) => !digital.has(setIdOf(c))).map((c) => {
    const setId = setIdOf(c);
    const s = sets.get(setId);
    return { id: c.id, name: c.name, num: c.localId, image: c.image || null, setId, setName: s?.name || setId, setIdx: s?.idx ?? -1, setTotal: s?.total ?? null };
  }).sort((a, b) => b.setIdx - a.setIdx || (parseInt(a.num) || 0) - (parseInt(b.num) || 0) || String(a.num).localeCompare(String(b.num)));
}

const slim = (c) => ({
  id: c.id, name: c.name, localId: c.localId, image: c.image || null, rarity: c.rarity || null, category: c.category,
  hp: c.hp ?? null, types: c.types || [], illustrator: c.illustrator || null, stage: c.stage || null,
  set: { id: c.set?.id, name: c.set?.name, logo: c.set?.logo || null, official: c.set?.cardCount?.official ?? null },
  variants: c.variants || null, pricing: c.pricing || null,
});

export async function getCard(id, { fresh = false } = {}) {
  if (!fresh && mem.has('c:' + id)) return mem.get('c:' + id);
  let c = fresh ? null : lsGet('pct-c-' + id, CARD_TTL);
  if (!c) {
    c = slim(await getJson(`${API}/cards/${encodeURIComponent(id)}`));
    lsSet('pct-c-' + id, c);
  }
  mem.set('c:' + id, c);
  return c;
}

// Many cards, a few at a time; onCard(card, id) as each arrives (card = null on failure).
export async function getCards(ids, onCard, limit = 6) {
  const queue = [...new Set(ids)];
  const work = async () => {
    while (queue.length) {
      const id = queue.shift();
      let c = null;
      try { c = await getCard(id); } catch { c = null; }
      onCard(c, id);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, work));
}

export const img = (base, q = 'low') => base ? `${base}/${q}.webp` : null;

const ORDER = ['normal', 'holofoil', 'reverse-holofoil', '1st-edition-holofoil', '1st-edition-normal', 'unlimited-holofoil', 'unlimited-normal'];
export const variantLabel = (key) => key ? subOf(key) : 'Any';

// Price variants from TCGplayer (USD, cents) for a card.
export function variantsOf(card) {
  const tp = card?.pricing?.tcgplayer || {};
  const out = [];
  for (const [key, v] of Object.entries(tp)) {
    if (!v || typeof v !== 'object') continue;
    const c = (x) => (x == null ? null : Math.round(x * 100));
    out.push({ key, label: subOf(key), productId: v.productId, market: c(v.marketPrice), low: c(v.lowPrice), mid: c(v.midPrice), high: c(v.highPrice) });
  }
  return out.sort((a, b) => (ORDER.indexOf(a.key) + 99) % 99 - (ORDER.indexOf(b.key) + 99) % 99);
}

// The variant whose price we show for a collection entry.
export function priceFor(card, key) {
  const vs = variantsOf(card);
  const v = vs.find((x) => x.key === key) || vs.find((x) => x.market != null) || vs[0] || null;
  return v ? { ...v, cents: v.market ?? v.mid ?? v.low } : null;
}

export function cardmarketOf(card) {
  const cm = card?.pricing?.cardmarket;
  if (!cm) return null;
  return { trend: cm.trend, avg: cm.avg, low: cm.low, avg7: cm.avg7, avg30: cm.avg30, updated: cm.updated };
}

export const tcgUpdated = (card) => {
  const tp = card?.pricing?.tcgplayer;
  return tp?.updated || null;
};
