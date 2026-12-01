// TCGdex card -> TCGplayer product ids, kept in data/cardmap.json by the nightly job (scripts/prices.mjs).
// No DOM or Node APIs here (testable in a browser).
//
// map = { v, sets: { setId: { name, n (cards in the set when fully mapped), t (last full check, ms),
//                             c: { cardId: { variantKey: productId } } } } }   ({} = TCGdex has no TCGplayer price for it)
// First run maps every card (~23,000 requests, spread over runs by maxCards). After that only sets whose card count
// changed are read, plus a weekly re-check of cards that had no TCGplayer price yet (new cards often get one later).

const API = 'https://api.tcgdex.net/v2/en';
export const DIGITAL_SERIES = ['tcgp']; // TCG Pocket: phone game, no paper cards
const RECHECK_MS = 7 * 24 * 3600e3;

async function pool(items, n, fn) {
  const q = [...items];
  await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { while (q.length) await fn(q.shift()); }));
}

export async function updateCardMap(map, { getJson, maxCards = 6000, deadline = Infinity, now = Date.now(), only = null, log = () => {} }) {
  map.v = 1;
  map.sets = map.sets || {};
  const skip = new Set();
  for (const s of DIGITAL_SERIES) {
    const j = await getJson(`${API}/series/${s}`).catch(() => null);
    (j?.sets || []).forEach((x) => skip.add(x.id));
  }
  let sets = (await getJson(`${API}/sets`)).filter((s) => !skip.has(s.id));
  if (only) sets = sets.filter((s) => only.includes(s.id));
  for (const id of Object.keys(map.sets)) if (skip.has(id)) delete map.sets[id];

  let fetched = 0;
  let more = false;
  const changed = new Set();
  for (const s of sets) {
    const m = map.sets[s.id] || (map.sets[s.id] = { name: s.name, n: 0, t: 0, c: {} });
    m.name = s.name;
    const total = s.cardCount?.total ?? 0;
    const recheck = now - (m.t || 0) > RECHECK_MS;
    if (m.n === total && total > 0 && !recheck) continue;
    if (fetched >= maxCards || Date.now() > deadline) { more = true; break; }
    let detail;
    try { detail = await getJson(`${API}/sets/${encodeURIComponent(s.id)}`); } catch (e) { log(`set ${s.id}: ${e.message}`); continue; }
    const cards = detail.cards || [];
    const todo = cards.filter((c) => !(c.id in m.c) || (recheck && !Object.keys(m.c[c.id]).length));
    let failed = 0;
    await pool(todo, 6, async (c) => {
      try {
        const card = await getJson(`${API}/cards/${encodeURIComponent(c.id)}`);
        const v = {};
        for (const [k, x] of Object.entries(card.pricing?.tcgplayer || {})) if (x && typeof x === 'object' && x.productId) v[k] = x.productId;
        if (JSON.stringify(v) !== JSON.stringify(m.c[c.id])) changed.add(s.id);
        m.c[c.id] = v;
      } catch { failed++; }
    });
    fetched += todo.length;
    for (const id of Object.keys(m.c)) if (!cards.some((c) => c.id === id)) { delete m.c[id]; changed.add(s.id); }
    if (!failed && cards.every((c) => c.id in m.c)) { m.n = total; m.t = now; }
    if (todo.length) log(`card map ${s.id}: ${todo.length} read${failed ? `, ${failed} failed` : ''}`);
  }
  return { more, fetched, changed };
}
