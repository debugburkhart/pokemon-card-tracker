// Scrolling price ticker under the top bar: your favorite cards + biggest daily / weekly / monthly movers.
// Settings live in the collection (store.js ticker()), edited on #/ticker.
import * as T from './tcgdex.js';
import * as S from './store.js';
import * as Hs from './history.js';

const SPEED = { slow: 30, normal: 55, fast: 95 }; // pixels per second
const WIN_DAYS = { d1: 1, d7: 7, d30: 30 };
export const SECTION_TAG = {
  fav: '★ Watchlist', d1up: '1D ▲ Gainers', d1down: '1D ▼ Losers', d7up: '7D ▲ Gainers', d7down: '7D ▼ Losers',
  d30up: '30D ▲ Gainers', d30down: '30D ▼ Losers',
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (c) => (c == null ? '—' : '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
export const pctTxt = (f) => (f == null ? '—' : `${f > 0 ? '▲' : f < 0 ? '▼' : ''}${Math.abs(f * 100).toFixed(1)}%`);
export const toneOf = (f) => (f == null || Math.abs(f) < 0.0005 ? 'flat' : f > 0 ? 'up' : 'down');

let moversP = null;
export function loadMovers() {
  if (!moversP) moversP = fetch('data/movers.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return moversP;
}
export const cleanName = (n) => String(n || '').split(' - ')[0].trim();
export const moverHref = (it) => `#/search?q=${encodeURIComponent(cleanName(it.n))}`;

// Rows for one movers section: [{ name, sub, price, ch, href }]
export function moverRows(m, win, dir, band, count) {
  const keys = m?.lists?.[win]?.[band]?.[dir] || [];
  return keys.slice(0, count).map((k) => {
    const it = m.items[k];
    const was = it?.h?.[win];
    return it && { name: cleanName(it.n), sub: [it.s, it.no, it.v !== 'Normal' ? it.v : ''].filter(Boolean).join(' · '), price: it.p, was, ch: was ? (it.p - was) / was : null, href: moverHref(it), url: it.u };
  }).filter(Boolean);
}

export async function favRows(win) {
  const out = [];
  await Promise.all(S.favs().map(async (f, i) => {
    try {
      const card = await T.getCard(f.id);
      const v = T.variantsOf(card).find((x) => x.key === f.key) || T.priceFor(card, f.key);
      const series = v ? await Hs.seriesFor(v) : null;
      out[i] = { name: f.name, sub: `${f.set} · ${f.num}${f.key ? ' · ' + T.variantLabel(f.key) : ''}`, price: v?.market ?? v?.mid ?? null, ch: Hs.changeOver(series, WIN_DAYS[win] || 1), href: `#/card/${encodeURIComponent(f.id)}?v=${encodeURIComponent(f.key || '')}` };
    } catch {
      out[i] = { name: f.name, sub: f.set, price: null, ch: null, href: `#/card/${encodeURIComponent(f.id)}` };
    }
  }));
  return out.filter(Boolean);
}

const item = (r) => `<a class="tk-i" href="${r.href}" title="${esc(r.sub)}"><span class="tk-n">${esc(r.name)}</span><span class="tk-p">${money(r.price)}</span><span class="tk-c ${toneOf(r.ch)}">${pctTxt(r.ch)}</span></a>`;

let sig = '';
let building = 0;
export async function buildTicker(el, { force = false } = {}) {
  const t = S.ticker();
  const s = JSON.stringify([t, S.favs()]);
  if (!force && s === sig) return;
  sig = s;
  const id = ++building;
  if (!t.show) { el.hidden = true; el.innerHTML = ''; document.body.classList.remove('has-ticker'); return; }
  el.hidden = false;
  document.body.classList.add('has-ticker');
  if (!el.innerHTML) el.innerHTML = '<div class="tk-wrap"><span class="tk-empty">Loading prices…</span></div><a class="tk-gear" href="#/ticker" aria-label="Customize the ticker" title="Customize the ticker">⚙</a>';

  const on = t.order.filter((k) => !t.off.includes(k));
  const needMovers = on.some((k) => k !== 'fav');
  const [m, favs] = await Promise.all([needMovers ? loadMovers() : null, on.includes('fav') && S.favs().length ? favRows(t.favWin) : []]);
  if (id !== building) return;
  const parts = [];
  for (const k of on) {
    const rows = k === 'fav' ? favs : moverRows(m, k.replace(/(up|down)$/, ''), k.endsWith('up') ? 'up' : 'down', t.band, t.count);
    if (rows.length) parts.push(`<span class="tk-h">${esc(SECTION_TAG[k])}</span>${rows.map(item).join('')}`);
  }
  const wrap = el.querySelector('.tk-wrap');
  if (!parts.length) {
    const why = [];
    if (on.includes('fav') && !S.favs().length) why.push('Tap ☆ on any card to add it here');
    if (needMovers && !m) why.push('market movers appear after the nightly price update');
    wrap.innerHTML = `<span class="tk-empty">${esc(why.join(' · ') || 'Nothing to show. Tap ⚙ to pick sections.')}</span>`;
    return;
  }
  const run = parts.join('');
  // motion: auto = follow the device's Reduce Motion setting, always = scroll anyway, off = a strip you swipe
  const reduce = t.motion === 'off' || (t.motion !== 'always' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  wrap.innerHTML = reduce
    ? `<div class="tk-static">${run}</div>`
    : `<div class="tk-track"><div class="tk-run">${run}</div><div class="tk-run" aria-hidden="true">${run}</div></div>`;
  const track = wrap.querySelector('.tk-track');
  if (track) {
    const w = track.firstElementChild.scrollWidth;
    track.style.animationDuration = `${Math.max(12, w / (SPEED[t.speed] || SPEED.normal))}s`;
    track.querySelectorAll('[aria-hidden] a').forEach((a) => a.setAttribute('tabindex', '-1'));
  }
}
