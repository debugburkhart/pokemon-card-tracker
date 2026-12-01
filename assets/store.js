// Your collection and binders, saved in this browser (localStorage). Back it up with Export.
const KEY = 'pct-collection-v1';
let saveOk = true;

function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d && d.v === 1 && Array.isArray(d.cards)) return { binders: [], ...d };
  } catch { /* nothing saved yet */ }
  return { v: 1, cards: [], binders: [] };
}

let db = load();
const listeners = new Set();

export const getDb = () => db;
export const canSave = () => saveOk;
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

let batching = 0;
// Run many changes, save once.
export function bulk(fn) {
  batching++;
  try { return fn(); } finally { if (--batching === 0) save(); }
}

function save() {
  if (batching) return;
  db.at = new Date().toISOString();
  try { localStorage.setItem(KEY, JSON.stringify(db)); saveOk = true; } catch { saveOk = false; }
  listeners.forEach((fn) => fn(db));
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export const binderName = (id) => (id ? db.binders.find((b) => b.id === id)?.name : null) || 'Unsorted';

// card = TCGdex card (slim) or search result; variant = TCGdex pricing key
export function addCard(card, { variant = null, qty = 1, binder = null } = {}) {
  const same = db.cards.find((c) => c.id === card.id && c.variant === variant && c.binder === binder);
  if (same) { same.qty += qty; save(); return same; }
  const entry = {
    uid: uid(), id: card.id, name: card.name,
    set: card.set?.name || card.setName || '', setId: card.set?.id || card.setId || '',
    num: card.localId ?? card.num ?? '', img: card.image || null,
    variant, qty, binder, added: today(),
  };
  db.cards.push(entry);
  save();
  return entry;
}

export function updateCard(id, patch) {
  const c = db.cards.find((x) => x.uid === id);
  if (!c) return;
  Object.assign(c, patch);
  if (c.qty <= 0) db.cards = db.cards.filter((x) => x.uid !== id);
  save();
}
// Move entries to a binder; copies of the same card + version that land together are merged.
export function moveCards(uids, binder) {
  const set = new Set(uids);
  let moved = 0;
  for (const c of db.cards) if (set.has(c.uid)) { c.binder = binder; moved += c.qty; }
  const seen = new Map();
  db.cards = db.cards.filter((c) => {
    const k = `${c.id}|${c.variant}|${c.binder}`;
    const first = seen.get(k);
    if (first) { first.qty += c.qty; return false; }
    seen.set(k, c);
    return true;
  });
  save();
  return moved;
}
export function removeCards(uids) { const set = new Set(uids); db.cards = db.cards.filter((c) => !set.has(c.uid)); save(); }
export function removeCard(id) { db.cards = db.cards.filter((x) => x.uid !== id); save(); }
export function restoreCard(entry) { db.cards.push(entry); save(); }

export function addBinder(name) {
  const b = { id: uid(), name: name.trim().slice(0, 40) || 'New binder', created: today() };
  db.binders.push(b);
  save();
  return b;
}
export function renameBinder(id, name) {
  const b = db.binders.find((x) => x.id === id);
  if (b && name.trim()) { b.name = name.trim().slice(0, 40); save(); }
}
export function deleteBinder(id) {
  db.binders = db.binders.filter((b) => b.id !== id);
  db.cards.forEach((c) => { if (c.binder === id) c.binder = null; });
  save();
}

export const ownedOf = (cardId) => db.cards.filter((c) => c.id === cardId);
export const countOf = (cardId) => ownedOf(cardId).reduce((n, c) => n + c.qty, 0);

// ---- Ticker favorites: one card version each ----
export const favs = () => db.favs || [];
export const isFav = (id, key) => favs().some((f) => f.id === id && (f.key || null) === (key || null));
export function toggleFav(card, key) {
  if (isFav(card.id, key)) db.favs = favs().filter((f) => !(f.id === card.id && (f.key || null) === (key || null)));
  else db.favs = [...favs(), { id: card.id, key: key || null, name: card.name, set: card.set?.name || card.setName || card.set || '', num: card.localId ?? card.num ?? '' }];
  save();
  return isFav(card.id, key);
}
export function moveFav(i, dir) {
  const f = [...favs()];
  const j = i + dir;
  if (j < 0 || j >= f.length) return;
  [f[i], f[j]] = [f[j], f[i]];
  db.favs = f;
  save();
}
export function removeFav(i) { db.favs = favs().filter((_, k) => k !== i); save(); }

// ---- Ticker settings ----
export const TICKER_SECTIONS = [
  ['fav', 'Your favorites'], ['d1up', 'Daily gainers'], ['d1down', 'Daily losers'],
  ['d7up', 'Weekly gainers'], ['d7down', 'Weekly losers'], ['d30up', 'Monthly gainers'], ['d30down', 'Monthly losers'],
];
const TICKER_DEFAULT = { show: true, motion: 'auto', speed: 'normal', band: 5, count: 10, favWin: 'd1', order: TICKER_SECTIONS.map((s) => s[0]), off: [] };
export function ticker() {
  const t = { ...TICKER_DEFAULT, ...(db.ticker || {}) };
  const known = TICKER_SECTIONS.map((s) => s[0]);
  t.order = [...t.order.filter((k) => known.includes(k)), ...known.filter((k) => !t.order.includes(k))];
  return t;
}
export function setTicker(patch) { db.ticker = { ...ticker(), ...patch }; save(); }
export function resetTicker() { delete db.ticker; save(); }

export const exportJson = () => JSON.stringify(db, null, 1);
export function importJson(text) {
  const d = JSON.parse(text);
  if (!d || d.v !== 1 || !Array.isArray(d.cards)) throw new Error('This is not a Card Tracker backup.');
  db = { v: 1, cards: d.cards, binders: d.binders || [], favs: d.favs || [], ...(d.ticker ? { ticker: d.ticker } : {}) };
  save();
}

// Remember the binder last used for adding cards.
export function lastBinder() {
  try { const id = localStorage.getItem('pct-last-binder'); return db.binders.some((b) => b.id === id) ? id : null; } catch { return null; }
}
export function setLastBinder(id) { try { localStorage.setItem('pct-last-binder', id || ''); } catch { /* ignore */ } }
