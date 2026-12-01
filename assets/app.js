// Card Tracker: hash routes #/search, #/collection, #/binders, #/card/{id}
import * as T from './tcgdex.js';
import * as S from './store.js';
import * as Hs from './history.js';
import { drawChart, money, fmtDate } from './chart.js';
import * as TK from './ticker.js';

const main = document.getElementById('main');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const price = (c) => (c == null ? '—' : money(c));
const pct = (f) => (f == null ? '—' : `${f > 0 ? '+' : ''}${(f * 100).toFixed(1)}%`);
const tone = (f) => (f == null || Math.abs(f) < 0.005 ? '' : f > 0 ? 'up' : 'down');
const PAGE = 60;

let renderId = 0;

function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [p, q = ''] = h.split('?');
  const [page, ...rest] = p.split('/');
  return { page: page || (S.getDb().cards.length ? 'collection' : 'search'), arg: decodeURIComponent(rest.join('/')), params: new URLSearchParams(q) };
}

function render() {
  const id = ++renderId;
  const r = route();
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.page === (r.page === 'card' ? '' : r.page)));
  window.scrollTo(0, 0);
  selBar(null);
  const pages = { search: renderSearch, collection: renderCollection, binders: renderBinders, card: renderCard, sets: renderSets, ticker: renderTickerPage };
  (pages[r.page] || renderSearch)(r, () => id === renderId).catch((e) => {
    if (id !== renderId) return;
    main.innerHTML = `<section class="page"><div class="empty"><h2>Something went wrong</h2><p>${esc(e.message)}</p><button class="btn" onclick="location.reload()">Try again</button></div></section>`;
  });
}
window.addEventListener('hashchange', render);

let toastTimer;
function toast(html, ms = 3200) {
  const t = document.getElementById('toast');
  t.innerHTML = html;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  return t;
}

// Price change window shown on card tiles (sets, collection, binders), remembered in this browser.
const TREND_WINS = [['d1', '1D'], ['d7', '7D'], ['d30', '30D']];
function trendWin() { try { return localStorage.getItem('pct-trendwin') || 'd7'; } catch { return 'd7'; } }
function setTrendWin(w) { try { localStorage.setItem('pct-trendwin', w); } catch { /* ignore */ } }
const trendSeg = () => `<div class="seg" id="twin" role="group" aria-label="Price change over">${TREND_WINS.map(([k, l]) => `<button data-tw="${k}" class="${k === trendWin() ? 'on' : ''}">${l}</button>`).join('')}</div>`;
const tchip = (f) => `<span class="tchip ${TK.toneOf(f)}" title="Change over ${trendWin().slice(1)} day${trendWin() === 'd1' ? '' : 's'}">${f == null ? '—' : TK.pctTxt(f)}</span>`;
function bindTrendSeg(onChange) {
  document.getElementById('twin')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tw]');
    if (!b) return;
    setTrendWin(b.dataset.tw);
    document.querySelectorAll('#twin button').forEach((x) => x.classList.toggle('on', x === b));
    onChange();
  });
}

// Bottom bar for bulk actions (null = remove it).
function selBar(html) {
  let b = document.getElementById('selbar');
  if (html == null) { b?.remove(); document.body.classList.remove('has-sel'); return null; }
  if (!b) {
    b = document.createElement('div');
    b.id = 'selbar';
    b.className = 'selbar';
    b.setAttribute('role', 'region');
    b.setAttribute('aria-label', 'Selected cards');
    document.body.appendChild(b);
  }
  b.innerHTML = html;
  document.body.classList.add('has-sel');
  return b;
}

const cardImg = (base, name, q = 'low') => base
  ? `<img src="${T.img(base, q)}" alt="${esc(name)}" loading="lazy" decoding="async">`
  : `<div class="noimg"><span>${esc(name)}</span><small>No image yet</small></div>`;

function binderOptions(sel) {
  const db = S.getDb();
  return `<option value="">Unsorted</option>${db.binders.map((b) => `<option value="${b.id}"${b.id === sel ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}<option value="__new">+ New binder…</option>`;
}
function pickBinder(selectEl) {
  if (selectEl.value !== '__new') return selectEl.value || null;
  const name = prompt('Name for the new binder');
  if (!name || !name.trim()) { selectEl.value = ''; return null; }
  const b = S.addBinder(name);
  selectEl.innerHTML = binderOptions(b.id);
  return b.id;
}

// ---------- Search ----------
async function renderSearch({ params }, alive) {
  const q = (params.get('q') || '').trim();
  main.innerHTML = `<section class="page">
    <form id="sf" class="search" role="search">
      <input id="q" type="search" name="q" value="${esc(q)}" placeholder="Search cards by name, like Charizard" autocomplete="off" enterkeyhint="search" aria-label="Card name">
      <button class="btn primary" type="submit">Search</button>
    </form>
    <div id="res">${q ? '<p class="muted pad">Searching…</p>' : `<div class="empty"><h2>Find a card</h2><p>Search over 23,000 English cards. Tap a card to see its prices, or + to add it to your collection.</p></div>`}</div>
  </section>`;
  const input = document.getElementById('q');
  document.getElementById('sf').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (v.length < 2) { input.focus(); return; }
    location.hash = '#/search?q=' + encodeURIComponent(v);
  });
  if (!q) { input.focus(); return; }
  const list = await T.searchCards(q);
  if (!alive()) return;
  const res = document.getElementById('res');
  if (!list.length) { res.innerHTML = `<div class="empty"><h2>No cards found</h2><p>Nothing matches “${esc(q)}”. Check the spelling, or try part of the name.</p></div>`; return; }
  let shown = 0;
  res.innerHTML = `<p class="muted pad">${list.length.toLocaleString()} card${list.length === 1 ? '' : 's'} · newest sets first</p><div class="grid" id="grid"></div><div class="more" id="more"></div>`;
  const grid = document.getElementById('grid');
  const more = document.getElementById('more');
  const draw = () => {
    grid.insertAdjacentHTML('beforeend', list.slice(shown, shown + PAGE).map((c) => {
      const n = S.countOf(c.id);
      return `<div class="tile">
        <a class="tile-img" href="#/card/${encodeURIComponent(c.id)}">${cardImg(c.image, c.name)}${n ? `<span class="owned">${n} owned</span>` : ''}</a>
        <div class="tile-body">
          <a class="tile-name" href="#/card/${encodeURIComponent(c.id)}">${esc(c.name)}</a>
          <span class="tile-sub">${esc(c.setName)} · ${esc(c.num)}${c.setTotal ? '/' + c.setTotal : ''}</span>
        </div>
        <button class="add" data-add="${esc(c.id)}" aria-label="Add ${esc(c.name)} to your collection" title="Add to collection">+</button>
      </div>`;
    }).join(''));
    shown = Math.min(list.length, shown + PAGE);
    more.innerHTML = shown < list.length ? `<button class="btn" id="morebtn">Show ${Math.min(PAGE, list.length - shown)} more</button>` : '';
    document.getElementById('morebtn')?.addEventListener('click', draw);
  };
  draw();
  grid.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-add]');
    if (!b) return;
    b.disabled = true;
    try {
      const card = await T.getCard(b.dataset.add);
      const v = T.priceFor(card, null);
      const binder = S.lastBinder();
      const entry = S.addCard(card, { variant: v?.key || null, binder });
      Hs.recordLocal(T.variantsOf(card));
      const tile = b.closest('.tile');
      const n = S.countOf(card.id);
      const tag = tile.querySelector('.owned');
      if (tag) tag.textContent = `${n} owned`; else tile.querySelector('.tile-img').insertAdjacentHTML('beforeend', `<span class="owned">${n} owned</span>`);
      toast(`Added <b>${esc(card.name)}</b>${v ? ` (${esc(v.label)})` : ''} to ${esc(S.binderName(binder))}. <button class="link" id="undo">Undo</button>`);
      document.getElementById('undo').onclick = () => {
        if (entry.qty > 1) S.updateCard(entry.uid, { qty: entry.qty - 1 }); else S.removeCard(entry.uid);
        const m = S.countOf(card.id);
        if (m) tile.querySelector('.owned').textContent = `${m} owned`; else tile.querySelector('.owned')?.remove();
        toast('Removed.');
      };
    } catch (err) {
      toast(`Couldn't add that card: ${esc(err.message)}`);
    }
    b.disabled = false;
  });
}

// ---------- Collection ----------
const SORTS = [['value', 'Value'], ['up', 'Biggest gain'], ['down', 'Biggest drop'], ['name', 'Name'], ['added', 'Recently added'], ['set', 'Set']];

async function loadPrices(cards, onEach) {
  const cache = new Map();
  await T.getCards(cards.map((c) => c.id), (card, id) => {
    cache.set(id, card);
    if (card) Hs.recordLocal(T.variantsOf(card));
    onEach?.(id, card);
  });
  return cache;
}

async function renderCollection({ params }, alive) {
  const db = S.getDb();
  const binder = params.get('binder') || 'all';
  const sort = params.get('sort') || 'value';
  const all = db.cards;
  const cards = all.filter((c) => binder === 'all' || (binder === 'none' ? !c.binder : c.binder === binder));
  const b = db.binders.find((x) => x.id === binder);
  const title = binder === 'all' ? 'My collection' : binder === 'none' ? 'Unsorted' : b ? esc(b.name) : 'Binder not found';
  const link = (patch) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) if (v == null) p.delete(k); else p.set(k, v);
    const s = p.toString();
    return '#/collection' + (s ? '?' + s : '');
  };
  const chips = [['all', 'All'], ['none', 'Unsorted'], ...db.binders.map((x) => [x.id, x.name])]
    .map(([id, name]) => {
      const n = all.filter((c) => id === 'all' || (id === 'none' ? !c.binder : c.binder === id)).reduce((s, c) => s + c.qty, 0);
      return `<a class="chip${id === binder ? ' on' : ''}" href="${link({ binder: id === 'all' ? null : id })}">${esc(name)} <small>${n}</small></a>`;
    }).join('');

  main.innerHTML = `<section class="page">
    <div class="head">
      <div><h1>${title}</h1><p class="muted" id="sum">${cards.length ? 'Loading prices…' : ''}</p></div>
      <div class="row"><label class="sortsel">Sort <select id="sort">${SORTS.map(([k, l]) => `<option value="${k}"${k === sort ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      ${cards.length ? `${trendSeg()}<button class="btn" id="selmode" aria-pressed="false">Select</button>` : ''}</div>
    </div>
    <div class="chips">${chips}<a class="chip ghost" href="#/binders">Manage binders</a></div>
    <div id="cgrid" class="grid"></div>
    ${!cards.length ? `<div class="empty"><h2>${all.length ? 'No cards here yet' : 'Start your collection'}</h2><p>${all.length ? 'Add cards to this binder from a card’s page, or move them here from another binder.' : 'Search for a card, then tap + or open it and choose Add to collection.'}</p><a class="btn primary" href="#/search">Search cards</a></div>` : ''}
    <details class="backup"><summary>Back up or restore</summary>
      <p class="muted">Your collection is saved in this browser only. Export a backup file to keep it safe or move it to another device.</p>
      <div class="row"><button class="btn" id="exp">Export backup</button><label class="btn">Import backup<input type="file" id="imp" accept="application/json,.json" hidden></label></div>
      ${S.canSave() ? '' : '<p class="warn">This browser is blocking storage, so changes won’t be kept after you close the page.</p>'}
    </details>
  </section>`;

  document.getElementById('sort').addEventListener('change', (e) => { location.hash = link({ sort: e.target.value === 'value' ? null : e.target.value }); });
  document.getElementById('exp').addEventListener('click', () => {
    const blob = new Blob([S.exportJson()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `card-tracker-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
  document.getElementById('imp').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (!confirm('Replace the collection in this browser with this backup?')) return;
    try { S.importJson(await f.text()); toast('Backup restored.'); render(); } catch (err) { toast(esc(err.message)); }
  });
  if (!cards.length) return;

  const grid = document.getElementById('cgrid');
  const prices = new Map();
  const keys = new Map();   // uid -> version key the price is for
  const trends = new Map(); // uid -> { d1, d7, d30 }
  const sel = new Set();
  let selecting = false;
  bindTrendSeg(() => { grid.innerHTML = sorted().map(tile).join(''); paintSel(); });
  const modeBtn = document.getElementById('selmode');
  const drawBar = () => {
    if (!selecting) { selBar(null); return; }
    const n = sel.size;
    const copies = cards.filter((c) => sel.has(c.uid)).reduce((s, c) => s + c.qty, 0);
    const bar = selBar(`<div class="selbar-in">
      <span class="sel-n"><b>${n}</b> selected${copies > n ? ` <small>(${copies} copies)</small>` : ''}</span>
      <button class="link" data-act="all">Select all</button><button class="link" data-act="none">Clear</button>
      <span class="sel-acts"><select id="selbinder" aria-label="Binder">${binderOptions(binder !== 'all' && binder !== 'none' ? null : S.lastBinder())}</select>
      <button class="btn primary" data-act="move"${n ? '' : ' disabled'}>Move</button>
      <button class="btn" data-act="remove"${n ? '' : ' disabled'}>Remove</button>
      <button class="btn" data-act="done">Done</button></span>
    </div>`);
    bar.onclick = (e) => {
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (a === 'all') { cards.forEach((c) => sel.add(c.uid)); paintSel(); }
      else if (a === 'none') { sel.clear(); paintSel(); }
      else if (a === 'done') { setMode(false); }
      else if (a === 'move') {
        const s = document.getElementById('selbinder');
        const to = pickBinder(s);
        if (s.value === '__new') return;
        const moved = S.moveCards([...sel], to);
        S.setLastBinder(to);
        toast(`Moved ${moved} card${moved === 1 ? '' : 's'} to ${esc(S.binderName(to))}.`);
        render();
      } else if (a === 'remove') {
        const gone = cards.filter((c) => sel.has(c.uid)).map((c) => ({ ...c }));
        if (!confirm(`Remove ${gone.length} card${gone.length === 1 ? '' : 's'} from your collection?`)) return;
        S.removeCards([...sel]);
        render();
        toast(`Removed ${gone.length}. <button class="link" id="undo">Undo</button>`, 6000);
        document.getElementById('undo').onclick = () => { S.bulk(() => gone.forEach((c) => S.restoreCard(c))); toast('Restored.'); render(); };
      }
    };
    bar.querySelector('#selbinder').onchange = (e) => { if (e.target.value === '__new') pickBinder(e.target); };
  };
  const paintSel = () => {
    grid.querySelectorAll('.tile').forEach((t) => t.classList.toggle('picked', sel.has(t.dataset.uid)));
    drawBar();
  };
  const setMode = (on) => {
    selecting = on;
    if (!on) sel.clear();
    grid.classList.toggle('selecting', on);
    modeBtn.setAttribute('aria-pressed', String(on));
    modeBtn.textContent = on ? 'Done' : 'Select';
    paintSel();
  };
  modeBtn.addEventListener('click', () => setMode(!selecting));
  grid.addEventListener('click', (e) => {
    if (!selecting) return;
    const t = e.target.closest('.tile');
    if (!t) return;
    e.preventDefault();
    if (sel.has(t.dataset.uid)) sel.delete(t.dataset.uid); else sel.add(t.dataset.uid);
    paintSel();
  });
  const tile = (c) => {
    const p = prices.get(c.uid);
    return `<a class="tile${sel.has(c.uid) ? ' picked' : ''}" data-uid="${c.uid}" href="#/card/${encodeURIComponent(c.id)}?v=${encodeURIComponent(c.variant || '')}">
      <span class="tile-img">${cardImg(c.img, c.name)}${c.qty > 1 ? `<span class="owned">×${c.qty}</span>` : ''}<span class="check" aria-hidden="true"></span></span>
      <span class="tile-body">
        <span class="tile-name">${esc(c.name)}</span>
        <span class="tile-sub">${esc(c.set)} · ${esc(c.num)}${c.variant ? ' · ' + esc(T.variantLabel(c.variant)) : ''}</span>
        <span class="tile-price">${p === undefined ? '<span class="muted">…</span>' : price(p)}${p != null && c.qty > 1 ? ` <small class="muted">each</small>` : ''}${p != null ? ' ' + tchip(trends.get(c.uid)?.[trendWin()] ?? null) : ''}</span>
        ${binder === 'all' ? `<span class="tile-binder">${esc(S.binderName(c.binder))}</span>` : ''}
      </span>
    </a>`;
  };
  const sorted = () => {
    const list = [...cards];
    if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === 'added') list.sort((a, b) => (b.added || '').localeCompare(a.added || ''));
    else if (sort === 'set') list.sort((a, b) => a.set.localeCompare(b.set) || (parseInt(a.num) || 0) - (parseInt(b.num) || 0));
    else if (sort === 'up' || sort === 'down') {
      const w = trendWin();
      const v = (c) => trends.get(c.uid)?.[w];
      list.sort((a, b) => (v(a) == null) - (v(b) == null) || (sort === 'up' ? v(b) - v(a) : v(a) - v(b)));
    }
    else list.sort((a, b) => (prices.get(b.uid) ?? -1) * b.qty - (prices.get(a.uid) ?? -1) * a.qty);
    return list;
  };
  const summary = (done) => {
    const qty = cards.reduce((s, c) => s + c.qty, 0);
    const val = cards.reduce((s, c) => s + (prices.get(c.uid) || 0) * c.qty, 0);
    const unpriced = cards.filter((c) => prices.get(c.uid) === null).length;
    document.getElementById('sum').innerHTML = `${qty} card${qty === 1 ? '' : 's'} · ${cards.length} unique · value <b>${money(val)}</b>${done ? '' : ' <span class="muted">(loading…)</span>'}${unpriced ? ` · ${unpriced} without a price` : ''}`;
  };
  grid.innerHTML = sorted().map(tile).join('');
  let pending = 0;
  await loadPrices(cards, (id, card) => {
    if (!alive()) return;
    for (const c of cards.filter((x) => x.id === id)) {
      const v = card ? T.priceFor(card, c.variant) : null;
      prices.set(c.uid, v?.cents ?? null);
      if (v) keys.set(c.uid, v.key);
    }
    if (++pending % 8 === 0) summary(false);
  });
  if (!alive()) return;
  // Trends: today's live price against the nightly set files' earlier prices.
  const setIds = [...new Set(cards.map((c) => c.setId).filter(Boolean))];
  const files = new Map(await Promise.all(setIds.map(async (s) => [s, await Hs.setPrices(s)])));
  if (!alive()) return;
  for (const c of cards) trends.set(c.uid, Hs.liveChange(files.get(c.setId), c.id, keys.get(c.uid), prices.get(c.uid)));
  grid.innerHTML = sorted().map(tile).join('');
  summary(true);
}

// ---------- Binders ----------
async function renderBinders(_r, alive) {
  const db = S.getDb();
  const groups = [{ id: null, name: 'Unsorted' }, ...db.binders];
  const cardsIn = (id) => db.cards.filter((c) => (c.binder || null) === id);
  main.innerHTML = `<section class="page">
    <div class="head"><div><h1>Binders</h1><p class="muted">Group your cards any way you like: by set, by deck, for trade…</p></div></div>
    <form class="search" id="nb"><input id="nbn" maxlength="40" placeholder="New binder name, like Trade binder" aria-label="New binder name"><button class="btn primary">Create binder</button></form>
    <div class="binders">${groups.map((g) => {
      const cs = cardsIn(g.id);
      const n = cs.reduce((s, c) => s + c.qty, 0);
      if (!g.id && !n) return '';
      const covers = cs.slice(0, 3).map((c) => (c.img ? `<img src="${T.img(c.img)}" alt="" loading="lazy">` : '<span class="ph"></span>')).join('');
      return `<div class="binder">
        <a class="binder-covers" href="#/collection?binder=${g.id || 'none'}">${covers || '<span class="ph empty-ph">Empty</span>'}</a>
        <div class="binder-body">
          <a class="binder-name" href="#/collection?binder=${g.id || 'none'}">${esc(g.name)}</a>
          <span class="muted">${n} card${n === 1 ? '' : 's'} · <span data-val="${g.id || ''}">${n ? '…' : '$0.00'}</span></span>
          ${g.id ? `<span class="row"><button class="link" data-ren="${g.id}">Rename</button><button class="link danger" data-del="${g.id}">Delete</button></span>` : ''}
        </div>
      </div>`;
    }).join('')}</div>
    ${!db.binders.length ? '<p class="muted pad">No binders yet. Create one above, then pick it when you add a card.</p>' : ''}
  </section>`;
  document.getElementById('nb').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = document.getElementById('nbn').value.trim();
    if (!v) { document.getElementById('nbn').focus(); return; }
    S.addBinder(v);
    render();
  });
  main.querySelector('.binders').addEventListener('click', (e) => {
    const ren = e.target.closest('[data-ren]');
    const del = e.target.closest('[data-del]');
    if (ren) {
      const b = db.binders.find((x) => x.id === ren.dataset.ren);
      const name = prompt('Rename binder', b?.name || '');
      if (name) { S.renameBinder(b.id, name); render(); }
    } else if (del) {
      const b = db.binders.find((x) => x.id === del.dataset.del);
      const n = cardsIn(b.id).length;
      if (confirm(`Delete the binder “${b.name}”?${n ? ` Its ${n} card${n === 1 ? '' : 's'} move to Unsorted.` : ''}`)) { S.deleteBinder(b.id); render(); }
    }
  });
  if (!db.cards.length) return;
  const cache = await loadPrices(db.cards);
  if (!alive()) return;
  for (const g of groups) {
    const el = main.querySelector(`[data-val="${g.id || ''}"]`);
    if (!el) continue;
    const v = cardsIn(g.id).reduce((s, c) => s + (T.priceFor(cache.get(c.id), c.variant)?.cents || 0) * c.qty, 0);
    el.textContent = money(v);
  }
}

// ---------- Sets ----------
const ownedInSet = (setId) => new Set(S.getDb().cards.filter((c) => c.setId === setId).map((c) => c.id));
const logoImg = (logo, name) => (logo ? `<img src="${logo}.webp" alt="${esc(name)} logo" loading="lazy" decoding="async">` : `<span class="nologo">${esc(name)}</span>`);
const bar = (have, total) => `<span class="prog" role="img" aria-label="${have} of ${total} owned"><span style="width:${total ? Math.min(100, (have / total) * 100).toFixed(1) : 0}%"></span></span>`;

async function renderSets(r, alive) {
  if (r.arg) return renderSet(r, alive);
  main.innerHTML = '<section class="page"><p class="muted pad">Loading every set…</p></section>';
  const series = await T.getSeries();
  if (!alive()) return;
  const total = series.reduce((n, s) => n + s.sets.length, 0);
  const q = r.params.get('q') || '';
  main.innerHTML = `<section class="page">
    <div class="head"><div><h1>Sets</h1><p class="muted">${total} English sets across ${series.length} series, newest first. Open a set to see every card in it.</p></div></div>
    <input id="setq" type="search" placeholder="Find a set, like Base Set or Obsidian" value="${esc(q)}" aria-label="Find a set" autocomplete="off">
    <div id="serieslist">${series.map((s) => `<section class="series" data-series>
      <h2>${esc(s.name)}${s.releaseDate ? ` <small class="muted">${s.releaseDate.slice(0, 4)}</small>` : ''}</h2>
      <div class="setlist">${[...s.sets].reverse().map((x) => {
        const have = ownedInSet(x.id).size;
        const n = x.official || x.total || 0;
        return `<a class="setrow" href="#/sets/${encodeURIComponent(x.id)}" data-name="${esc(x.name.toLowerCase())}">
          <span class="set-logo">${logoImg(x.logo, x.name)}</span>
          <span class="set-txt"><b>${esc(x.name)}</b><small class="muted">${x.total ?? '?'} cards${have ? ` · ${have} owned` : ''}</small>${have ? bar(have, x.total || n) : ''}</span>
        </a>`;
      }).join('')}</div></section>`).join('')}</div>
    <p class="muted pad" id="nosets" hidden>No set matches that name.</p>
  </section>`;
  const input = document.getElementById('setq');
  const filter = () => {
    const v = input.value.trim().toLowerCase();
    let any = false;
    main.querySelectorAll('[data-series]').forEach((sec) => {
      let shown = 0;
      sec.querySelectorAll('.setrow').forEach((a) => { const ok = !v || a.dataset.name.includes(v); a.hidden = !ok; if (ok) shown++; });
      sec.hidden = !shown;
      any = any || shown > 0;
    });
    document.getElementById('nosets').hidden = any;
    history.replaceState(null, '', '#/sets' + (v ? '?q=' + encodeURIComponent(input.value.trim()) : ''));
  };
  input.addEventListener('input', filter);
  if (q) filter();
}

async function renderSet({ arg: id }, alive) {
  main.innerHTML = '<section class="page"><p class="muted pad">Loading set…</p></section>';
  const set = await T.getSet(id);
  if (!alive()) return;
  const series = await T.getSeries().catch(() => []);
  const ser = series.find((s) => s.id === set.serie?.id);
  let show = 'all';
  let find = '';
  const sel = new Set();
  const owned = () => ownedInSet(set.id);

  main.innerHTML = `<section class="page">
    <a class="back" href="#/sets">← All sets</a>
    <div class="set-head">
      <span class="set-logo big">${logoImg(set.logo, set.name)}</span>
      <div><h1>${esc(set.name)}</h1>
      <p class="muted">${[ser?.name || set.serie?.name, set.releaseDate ? new Date(set.releaseDate + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : null, `${set.cards.length} cards${set.official && set.official !== set.cards.length ? ` (${set.official} + ${set.cards.length - set.official} secret)` : ''}`].filter(Boolean).map(esc).join(' · ')}</p>
      <p id="sethave"></p><p class="muted small" id="setval">Loading prices…</p></div>
    </div>
    <div class="toolbar">
      <div class="seg" id="showseg"><button data-show="all" class="on">All</button><button data-show="have">Owned</button><button data-show="miss">Missing</button></div>
      <input id="setfind" type="search" placeholder="Name or number" aria-label="Find a card in this set" autocomplete="off">
      <label class="sortsel">Sort <select id="ssort"><option value="num">Number</option><option value="price">Price</option><option value="up">Biggest gain</option><option value="down">Biggest drop</option></select></label>
      ${trendSeg()}
      <button class="btn" id="pickall">Select all shown</button>
    </div>
    <p class="muted small">Tap ○ on cards to select several, then add them or move the ones you own into a binder. + adds one card right away.</p>
    <div class="grid" id="sgrid"></div>
  </section>`;

  const grid = document.getElementById('sgrid');
  // card id -> { key, cents, ch: { d1, d7, d30 } }; nightly set file (a day old), else live from TCGdex without trends
  const prices = new Map();
  let priced = false;
  let sort = 'num';
  const pr = (c) => prices.get(c.id);
  const shown = () => {
    const have = owned();
    const f = find.toLowerCase();
    const w = trendWin();
    const list = set.cards.filter((c) => (show === 'all' || (show === 'have') === have.has(c.id))
      && (!f || c.name.toLowerCase().includes(f) || String(c.localId).toLowerCase() === f.replace(/^#/, '')));
    const val = (c, fn) => { const v = fn(pr(c)); return v == null ? null : v; };
    const by = (fn, dir) => (a, b) => { const x = val(a, fn); const y = val(b, fn); return (x == null) - (y == null) || (x == null ? 0 : dir * (y - x)); };
    if (sort === 'price') list.sort(by((p) => p?.cents, 1));
    else if (sort === 'up') list.sort(by((p) => p?.ch?.[w], 1));
    else if (sort === 'down') list.sort(by((p) => p?.ch?.[w], -1));
    return list;
  };
  const priceHtml = (c) => {
    const p = pr(c);
    if (!priced && !p) return '<span class="muted">…</span>';
    return `${p ? price(p.cents) : '<span class="muted">No price</span>'}${p?.ch ? ' ' + tchip(p.ch[trendWin()]) : ''}`;
  };
  const drawHead = () => {
    const have = owned();
    document.getElementById('sethave').innerHTML = `<b>${have.size} / ${set.cards.length}</b> owned ${bar(have.size, set.cards.length)}`;
    if (!prices.size) return;
    const full = set.cards.reduce((s, c) => s + (pr(c)?.cents || 0), 0);
    const mine = S.getDb().cards.filter((c) => c.setId === set.id).reduce((s, c) => s + (pr(c)?.cents || 0) * c.qty, 0);
    document.getElementById('setval').innerHTML = `One of every card <b>${money(full)}</b>${mine ? ` · your cards <b>${money(mine)}</b>` : ''} · ${priceNote}${priced ? '' : ' (loading…)'}`;
  };
  let priceNote = '';
  const drawGrid = () => {
    const list = shown();
    grid.innerHTML = list.length ? list.map((c) => {
      const n = S.countOf(c.id);
      return `<div class="tile${n ? ' have' : ''}${sel.has(c.id) ? ' picked' : ''}" data-id="${esc(c.id)}">
        <a class="tile-img" href="#/card/${encodeURIComponent(c.id)}">${cardImg(c.image, c.name)}${n ? `<span class="owned">✓ ${n}</span>` : ''}</a>
        <button class="check" data-pick aria-pressed="${sel.has(c.id)}" aria-label="Select ${esc(c.name)}"></button>
        <button class="add" data-add aria-label="Add ${esc(c.name)} to your collection" title="Add one">+</button>
        <div class="tile-body"><a class="tile-name" href="#/card/${encodeURIComponent(c.id)}">${esc(c.name)}</a><span class="tile-sub">#${esc(c.localId)}${set.official ? ' / ' + set.official : ''}${pr(c) && pr(c).key !== 'normal' && pr(c).key !== 'holofoil' ? ' · ' + esc(T.variantLabel(pr(c).key)) : ''}</span>
        <span class="tile-price" data-p>${priceHtml(c)}</span></div>
      </div>`;
    }).join('') : `<p class="muted pad">${show === 'miss' ? 'You have every card in this set.' : show === 'have' ? 'You don’t own any cards from this set yet.' : 'No card matches.'}</p>`;
  };
  const loadPricesForSet = async () => {
    const file = await Hs.setPrices(set.id);
    if (!alive()) return;
    if (file?.c && Object.keys(file.c).length) {
      for (const c of set.cards) { const p = Hs.priceFromSetFile(file, c.id, null); if (p) prices.set(c.id, p); }
      priced = true;
      priceNote = `TCGplayer market prices as of ${fmtDate(Hs.dayOfDate(file.date))}`;
      drawHead(); drawGrid();
      return;
    }
    // No nightly file yet: today's prices card by card (no trend until the nightly update has run).
    priceNote = 'today’s TCGplayer market prices; trends arrive with the nightly update';
    let n = 0;
    await T.getCards(set.cards.map((c) => c.id), (card, cid) => {
      if (!alive()) return;
      const v = card && T.priceFor(card, null);
      if (v?.cents != null) prices.set(cid, { key: v.key, cents: v.cents, ch: null });
      const el = grid.querySelector(`.tile[data-id="${CSS.escape(cid)}"] [data-p]`);
      if (el) el.innerHTML = priceHtml({ id: cid });
      if (++n % 12 === 0) drawHead();
    }, 8);
    if (!alive()) return;
    priced = true;
    drawHead();
    grid.querySelectorAll('.tile [data-p]').forEach((el) => { el.innerHTML = priceHtml({ id: el.closest('.tile').dataset.id }); });
    if (sort !== 'num') drawGrid();
  };
  document.getElementById('ssort').addEventListener('change', (e) => { sort = e.target.value; drawGrid(); });
  bindTrendSeg(drawGrid);
  const drawBar = () => {
    if (!sel.size) { selBar(null); return; }
    const ownedUids = S.getDb().cards.filter((c) => sel.has(c.id)).map((c) => c.uid);
    const b = selBar(`<div class="selbar-in">
      <span class="sel-n"><b>${sel.size}</b> selected</span>
      <button class="link" data-act="none">Clear</button>
      <span class="sel-acts"><select id="selbinder" aria-label="Binder">${binderOptions(S.lastBinder())}</select>
      <button class="btn primary" data-act="add">Add 1 of each</button>
      <button class="btn" data-act="move"${ownedUids.length ? '' : ' disabled title="You don’t own any of the selected cards yet"'}>Move owned (${ownedUids.length})</button></span>
    </div>`);
    b.querySelector('#selbinder').onchange = (e) => { if (e.target.value === '__new') pickBinder(e.target); };
    b.onclick = async (e) => {
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (!a) return;
      if (a === 'none') { sel.clear(); drawGrid(); drawBar(); return; }
      const s = document.getElementById('selbinder');
      const to = pickBinder(s);
      if (s.value === '__new') return;
      S.setLastBinder(to);
      if (a === 'move') {
        const moved = S.moveCards(ownedUids, to);
        toast(`Moved ${moved} ${esc(set.name)} card${moved === 1 ? '' : 's'} to ${esc(S.binderName(to))}.`);
      } else if (a === 'add') {
        const ids = [...sel];
        const btn = e.target.closest('button');
        btn.disabled = true;
        const got = new Map();
        let n = 0;
        await T.getCards(ids, (card, cid) => { got.set(cid, card); btn.textContent = `Adding ${++n} / ${ids.length}…`; });
        const brief = new Map(set.cards.map((c) => [c.id, c]));
        S.bulk(() => ids.forEach((cid) => {
          const card = got.get(cid) || { ...brief.get(cid), set: { id: set.id, name: set.name } };
          const v = got.get(cid) ? T.priceFor(card, null) : null;
          if (got.get(cid)) Hs.recordLocal(T.variantsOf(card));
          S.addCard(card, { variant: v?.key || null, binder: to });
        }));
        toast(`Added ${ids.length} card${ids.length === 1 ? '' : 's'} to ${esc(S.binderName(to))}.`);
      }
      sel.clear();
      drawHead(); drawGrid(); drawBar();
    };
  };

  main.querySelector('#showseg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-show]');
    if (!b) return;
    show = b.dataset.show;
    main.querySelectorAll('#showseg button').forEach((x) => x.classList.toggle('on', x === b));
    drawGrid();
  });
  document.getElementById('setfind').addEventListener('input', (e) => { find = e.target.value.trim(); drawGrid(); });
  document.getElementById('pickall').addEventListener('click', () => {
    const list = shown();
    const allIn = list.length && list.every((c) => sel.has(c.id));
    list.forEach((c) => (allIn ? sel.delete(c.id) : sel.add(c.id)));
    drawGrid(); drawBar();
  });
  grid.addEventListener('click', async (e) => {
    const tile = e.target.closest('.tile');
    if (!tile) return;
    const cid = tile.dataset.id;
    if (e.target.closest('[data-pick]')) {
      if (sel.has(cid)) sel.delete(cid); else sel.add(cid);
      tile.classList.toggle('picked', sel.has(cid));
      e.target.closest('[data-pick]').setAttribute('aria-pressed', String(sel.has(cid)));
      drawBar();
    } else if (e.target.closest('[data-add]')) {
      const b = e.target.closest('[data-add]');
      b.disabled = true;
      try {
        const card = await T.getCard(cid);
        const v = T.priceFor(card, null);
        const binder = S.lastBinder();
        S.addCard(card, { variant: v?.key || null, binder });
        Hs.recordLocal(T.variantsOf(card));
        toast(`Added <b>${esc(card.name)}</b> to ${esc(S.binderName(binder))}.`);
        drawHead(); drawGrid();
      } catch (err) { toast(`Couldn't add that card: ${esc(err.message)}`); b.disabled = false; }
    }
  });
  drawHead();
  drawGrid();
  await loadPricesForSet();
}

// ---------- Ticker settings + market movers ----------
async function renderTickerPage(_r, alive) {
  let win = 'd1';
  main.innerHTML = `<section class="page">
    <div class="head"><div><h1>Ticker &amp; movers</h1><p class="muted">The biggest TCGplayer market price moves, and how the ticker at the top looks.</p></div></div>
    <div class="panel"><div class="panel-head"><h2>Market movers</h2>
      <div class="seg" id="mwin"><button data-w="d1" class="on">1 day</button><button data-w="d7">7 days</button><button data-w="d30">30 days</button></div></div>
      <div id="movers"><p class="muted">Loading…</p></div></div>
    <div class="cd-own">
      <div class="panel" id="tkset"></div>
      <div class="panel" id="tkfav"></div>
    </div>
  </section>`;
  const m = await TK.loadMovers();
  if (!alive()) return;
  const table = (rows, label) => `<div class="mv-col"><h3>${label}</h3>${rows.length ? `<ol class="mv">${rows.map((r) => `<li><a href="${r.href}"><span class="mv-n"><b>${esc(r.name)}</b><small class="muted">${esc(r.sub)}</small></span><span class="mv-p">${price(r.price)}<small class="muted">was ${price(r.was)}</small></span><span class="mv-c ${TK.toneOf(r.ch)}">${TK.pctTxt(r.ch)}</span></a></li>`).join('')}</ol>` : '<p class="muted">None at this price level.</p>'}</div>`;
  const drawMovers = () => {
    const t = S.ticker();
    const box = document.getElementById('movers');
    if (!m) { box.innerHTML = '<p class="muted">Movers are worked out by the nightly price update. They’ll appear here after its first run.</p>'; return; }
    box.innerHTML = `<p class="muted small">Prices of $${t.band}+ (then and now) · as of ${fmtDate(Hs.dayOfDate(m.date))} · change the price level below</p>
      <div class="mv-cols">${table(TK.moverRows(m, win, 'up', t.band, 25), 'Gainers')}${table(TK.moverRows(m, win, 'down', t.band, 25), 'Losers')}</div>`;
  };
  document.getElementById('mwin').addEventListener('click', (e) => {
    const b = e.target.closest('[data-w]');
    if (!b) return;
    win = b.dataset.w;
    main.querySelectorAll('#mwin button').forEach((x) => x.classList.toggle('on', x === b));
    drawMovers();
  });

  const seg = (name, opts, cur) => `<div class="seg" data-set="${name}">${opts.map(([v, l]) => `<button data-v="${v}" class="${String(v) === String(cur) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const drawSettings = () => {
    const t = S.ticker();
    document.getElementById('tkset').innerHTML = `<h2>Customize the ticker</h2>
      <label class="tgl"><input type="checkbox" id="tkshow"${t.show ? ' checked' : ''}> Show the ticker at the top</label>
      <div class="setrow2"><span>Scrolling <small class="muted">(Auto follows your device’s Reduce Motion setting)</small></span>${seg('motion', [['auto', 'Auto'], ['always', 'Always'], ['off', 'Off']], t.motion)}</div>
      <div class="setrow2"><span>Speed</span>${seg('speed', [['slow', 'Slow'], ['normal', 'Normal'], ['fast', 'Fast']], t.speed)}</div>
      <div class="setrow2"><span>Movers priced at least</span>${seg('band', [[1, '$1'], [5, '$5'], [20, '$20'], [100, '$100']], t.band)}</div>
      <div class="setrow2"><span>Cards per movers list</span>${seg('count', [[5, '5'], [10, '10'], [15, '15'], [25, '25']], t.count)}</div>
      <div class="setrow2"><span>Favorites show change over</span>${seg('favWin', [['d1', '1D'], ['d7', '7D'], ['d30', '30D']], t.favWin)}</div>
      <h3>Sections and order</h3>
      <ol class="sections">${t.order.map((k, i) => `<li><label><input type="checkbox" data-sec="${k}"${t.off.includes(k) ? '' : ' checked'}> ${esc(TK.SECTION_TAG[k])}</label>
        <span><button class="mini" data-mv="${i}" data-d="-1" aria-label="Move up"${i ? '' : ' disabled'}>↑</button><button class="mini" data-mv="${i}" data-d="1" aria-label="Move down"${i < t.order.length - 1 ? '' : ' disabled'}>↓</button></span></li>`).join('')}</ol>
      <button class="link" id="tkreset">Reset to default</button>`;
  };
  const drawFavs = () => {
    const f = S.favs();
    document.getElementById('tkfav').innerHTML = `<h2>Favorites on the ticker</h2>
      ${f.length ? `<ol class="sections">${f.map((x, i) => `<li><a href="#/card/${encodeURIComponent(x.id)}?v=${encodeURIComponent(x.key || '')}"><b>${esc(x.name)}</b> <small class="muted">${esc(x.set)} · ${esc(x.num)}${x.key ? ' · ' + esc(T.variantLabel(x.key)) : ''}</small></a>
        <span><button class="mini" data-fm="${i}" data-d="-1" aria-label="Move up"${i ? '' : ' disabled'}>↑</button><button class="mini" data-fm="${i}" data-d="1" aria-label="Move down"${i < f.length - 1 ? '' : ' disabled'}>↓</button><button class="mini" data-fx="${i}" aria-label="Remove">✕</button></span></li>`).join('')}</ol>`
        : '<p class="muted">None yet. Open any card and tap ☆ Add to ticker.</p>'}`;
  };
  document.getElementById('tkset').addEventListener('click', (e) => {
    const sb = e.target.closest('[data-set] [data-v]');
    const mv = e.target.closest('[data-mv]');
    if (sb) {
      const name = sb.parentElement.dataset.set;
      S.setTicker({ [name]: ['band', 'count'].includes(name) ? Number(sb.dataset.v) : sb.dataset.v });
      drawSettings();
      if (name === 'band') drawMovers();
    } else if (mv) {
      const t = S.ticker();
      const o = [...t.order];
      const i = Number(mv.dataset.mv);
      const j = i + Number(mv.dataset.d);
      [o[i], o[j]] = [o[j], o[i]];
      S.setTicker({ order: o });
      drawSettings();
    } else if (e.target.id === 'tkreset') { S.resetTicker(); drawSettings(); drawMovers(); }
  });
  document.getElementById('tkset').addEventListener('change', (e) => {
    if (e.target.id === 'tkshow') S.setTicker({ show: e.target.checked });
    const k = e.target.dataset.sec;
    if (k) {
      const off = S.ticker().off.filter((x) => x !== k);
      if (!e.target.checked) off.push(k);
      S.setTicker({ off });
    }
  });
  document.getElementById('tkfav').addEventListener('click', (e) => {
    const fm = e.target.closest('[data-fm]');
    const fx = e.target.closest('[data-fx]');
    if (fm) { S.moveFav(Number(fm.dataset.fm), Number(fm.dataset.d)); drawFavs(); }
    if (fx) { S.removeFav(Number(fx.dataset.fx)); drawFavs(); }
  });
  drawMovers(); drawSettings(); drawFavs();
}

// ---------- Card ----------
const RANGES = [['1m', '1M', 31], ['3m', '3M', 92], ['1y', '1Y', 366], ['all', 'All', Infinity]];

async function renderCard({ arg: id, params }, alive) {
  main.innerHTML = '<section class="page"><p class="muted pad">Loading card…</p></section>';
  const card = await T.getCard(id);
  if (!alive()) return;
  const variants = T.variantsOf(card);
  Hs.recordLocal(variants);
  const owned = S.ownedOf(id);
  const want = params.get('v');
  const v = variants.find((x) => x.key === want) || variants.find((x) => x.key === owned[0]?.variant) || variants.find((x) => x.market != null) || variants[0] || null;
  const cm = T.cardmarketOf(card);
  const upd = T.tcgUpdated(card);
  const range = params.get('r') || '1y';
  const sub = [card.set?.name, `${card.localId}${card.set?.official ? '/' + card.set.official : ''}`, card.rarity].filter(Boolean).map(esc).join(' · ');
  const facts = [card.category, card.stage, card.hp ? `${card.hp} HP` : null, card.types?.join(', '), card.illustrator ? `Illustrated by ${card.illustrator}` : null].filter(Boolean).map(esc).join(' · ');
  const vlink = (k) => `#/card/${encodeURIComponent(id)}?v=${encodeURIComponent(k)}${range !== '1y' ? '&r=' + range : ''}`;

  main.innerHTML = `<section class="page card-page">
    <a class="back" href="javascript:history.length > 1 ? history.back() : location.assign('#/search')">← Back</a>
    <div class="cd">
      <div class="cd-img">${cardImg(card.image, card.name, 'high')}</div>
      <div class="cd-info">
        <div class="cd-title"><h1>${esc(card.name)}</h1>
          <button class="favbtn${S.isFav(id, v?.key) ? ' on' : ''}" id="fav" aria-pressed="${S.isFav(id, v?.key)}" title="Show this card on the ticker">${S.isFav(id, v?.key) ? '★ On ticker' : '☆ Add to ticker'}</button></div>
        <p class="sub">${sub}</p>
        ${facts ? `<p class="muted small">${facts}</p>` : ''}
        ${variants.length > 1 ? `<div class="chips">${variants.map((x) => `<a class="chip${x === v ? ' on' : ''}" href="${vlink(x.key)}">${esc(x.label)}</a>`).join('')}</div>` : ''}
        <div class="pricebox">
          ${v ? `<div class="big"><span class="lbl">Market price${variants.length ? ` · ${esc(v.label)}` : ''}</span><span class="val">${price(v.market ?? v.mid)}</span></div>
          <div class="lmh"><span>Low <b>${price(v.low)}</b></span><span>Mid <b>${price(v.mid)}</b></span><span>High listing <b>${price(v.high)}</b></span></div>
          <p class="muted small">TCGplayer, USD${upd ? ` · updated ${new Date(upd).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}</p>`
          : '<p class="muted">No TCGplayer price for this card.</p>'}
          ${cm ? `<p class="small cm">Cardmarket (EUR): trend <b>€${cm.trend?.toFixed(2) ?? '—'}</b> · 7-day avg €${cm.avg7?.toFixed(2) ?? '—'} · 30-day avg €${cm.avg30?.toFixed(2) ?? '—'}</p>` : ''}
        </div>
        <div class="stats" id="stats"></div>
      </div>
    </div>
    <div class="panel">
      <div class="panel-head"><h2>Price trend</h2><div class="seg">${RANGES.map(([k, l]) => `<button data-r="${k}" class="${k === range ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div id="chart" class="chart-box"><p class="muted">Loading history…</p></div>
      <p class="muted small" id="hnote"></p>
    </div>
    <div class="cd-own">
      <div class="panel">
        <h2>Add to collection</h2>
        <form id="addf" class="addf">
          ${variants.length ? `<label>Version<select id="av">${variants.map((x) => `<option value="${esc(x.key)}"${x === v ? ' selected' : ''}>${esc(x.label)}${x.market != null ? ' · ' + price(x.market) : ''}</option>`).join('')}</select></label>` : ''}
          <label>Copies<input id="aq" type="number" min="1" max="999" value="1" inputmode="numeric"></label>
          <label>Binder<select id="ab">${binderOptions(S.lastBinder())}</select></label>
          <button class="btn primary">Add to collection</button>
        </form>
      </div>
      <div class="panel" id="copies"></div>
    </div>
  </section>`;

  document.getElementById('fav').addEventListener('click', (e) => {
    const on = S.toggleFav(card, v?.key || null);
    const b = e.currentTarget;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
    b.textContent = on ? '★ On ticker' : '☆ Add to ticker';
    toast(on ? `${esc(card.name)}${v ? ` (${esc(v.label)})` : ''} is on your ticker. <a href="#/ticker">Customize</a>` : 'Removed from the ticker.');
  });

  let series = null;
  const drawCopies = () => {
    const mine = S.ownedOf(id);
    const box = document.getElementById('copies');
    box.style.display = mine.length ? '' : 'none';
    box.innerHTML = `<h2>In your collection</h2>${mine.map((c) => `<div class="copy">
      <div><b>${esc(T.variantLabel(c.variant))}</b><span class="muted small">Added ${esc(c.added || '')} · ${price(T.priceFor(card, c.variant)?.cents)} each</span></div>
      <div class="copy-ctl">
        <select data-mv="${c.uid}" aria-label="Binder">${binderOptions(c.binder)}</select>
        <span class="qty"><button data-q="-1" data-u="${c.uid}" aria-label="One fewer">−</button><b>${c.qty}</b><button data-q="1" data-u="${c.uid}" aria-label="One more">+</button></span>
        <button class="link danger" data-rm="${c.uid}">Remove</button>
      </div></div>`).join('')}`;
  };
  drawCopies();

  document.getElementById('addf').addEventListener('submit', (e) => {
    e.preventDefault();
    const qty = Math.max(1, Math.min(999, parseInt(document.getElementById('aq').value, 10) || 1));
    const sel = document.getElementById('ab');
    const binder = pickBinder(sel);
    if (sel.value === '__new') return;
    const variant = document.getElementById('av')?.value || null;
    S.addCard(card, { variant, qty, binder });
    S.setLastBinder(binder);
    toast(`Added ${qty} × <b>${esc(card.name)}</b> to ${esc(S.binderName(binder))}. <a href="#/collection${binder ? '?binder=' + binder : ''}">View</a>`);
    drawCopies();
  });
  document.getElementById('ab').addEventListener('change', (e) => { if (e.target.value === '__new') pickBinder(e.target); });
  document.getElementById('copies').addEventListener('change', (e) => {
    const s = e.target.closest('[data-mv]');
    if (!s) return;
    const binder = pickBinder(s);
    if (s.value === '__new') return;
    S.updateCard(s.dataset.mv, { binder });
    toast(`Moved to ${esc(S.binderName(binder))}.`);
    drawCopies();
  });
  document.getElementById('copies').addEventListener('click', (e) => {
    const q = e.target.closest('[data-q]');
    const rm = e.target.closest('[data-rm]');
    if (q) {
      const c = S.ownedOf(id).find((x) => x.uid === q.dataset.u);
      if (c.qty + Number(q.dataset.q) <= 0 && !confirm('Remove this card from your collection?')) return;
      S.updateCard(c.uid, { qty: c.qty + Number(q.dataset.q) });
      drawCopies();
    } else if (rm) {
      const c = S.ownedOf(id).find((x) => x.uid === rm.dataset.rm);
      S.removeCard(c.uid);
      drawCopies();
      toast(`Removed. <button class="link" id="undo">Undo</button>`);
      document.getElementById('undo').onclick = () => { S.restoreCard(c); drawCopies(); toast('Restored.'); };
    }
  });

  main.querySelector('.seg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-r]');
    if (!b) return;
    history.replaceState(null, '', `#/card/${encodeURIComponent(id)}?v=${encodeURIComponent(v?.key || '')}${b.dataset.r !== '1y' ? '&r=' + b.dataset.r : ''}`);
    main.querySelectorAll('.seg button').forEach((x) => x.classList.toggle('on', x === b));
    rangeNow = b.dataset.r;
    drawSeriesFor();
  });
  let rangeNow = range;
  const drawSeriesFor = () => {
    const box = document.getElementById('chart');
    if (!series || !series.points.length) { box.innerHTML = '<p class="muted">No TCGplayer price history for this version.</p>'; return; }
    const days = RANGES.find((x) => x[0] === rangeNow)?.[2] ?? 366;
    const last = series.points[series.points.length - 1][0];
    const pts = series.points.filter((p) => p[0] >= last - days);
    drawChart(box, pts.length ? pts : series.points.slice(-1), series);
  };

  if (!v) { document.getElementById('chart').innerHTML = '<p class="muted">No TCGplayer prices for this card, so there is no history to chart.</p>'; return; }
  series = await Hs.seriesFor(v);
  if (!alive()) return;
  const c30 = Hs.changeOver(series, 30);
  const c7 = Hs.changeOver(series, 7);
  const c365 = Hs.changeOver(series, 365);
  const stat = (lbl, val, small, cls = '') => `<div class="stat ${cls}"><span class="lbl">${lbl}</span><span class="val">${val}</span><span class="small muted">${small || ''}</span></div>`;
  document.getElementById('stats').innerHTML =
    stat('All-time high', price(series.hi?.c), series.hi ? fmtDate(series.hi.day) : '', 'hi')
    + stat('All-time low', price(series.lo?.c), series.lo ? fmtDate(series.lo.day) : '', 'lo')
    + stat('7 days', `<span class="${tone(c7)}">${pct(c7)}</span>`, '')
    + stat('30 days', `<span class="${tone(c30)}">${pct(c30)}</span>`, '')
    + stat('1 year', `<span class="${tone(c365)}">${pct(c365)}</span>`, '');
  document.getElementById('hnote').textContent = series.nightly
    ? `TCGplayer market price for ${v.label}, daily for the last 90 days and weekly before that. All-time = since ${new Date(Hs.dateOf(series.points[0][0]) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })} (TCGCSV's daily records start Feb 2024). Updated nightly.`
    : 'Price history hasn’t been loaded for this card yet (the nightly update fills it). For now this shows the prices this browser has seen.';
  let lastW = 0;
  const onResize = () => {
    if (!alive()) { window.removeEventListener('resize', onResize); return; }
    const w = document.getElementById('chart')?.clientWidth || 0;
    if (Math.abs(w - lastW) > 30) { lastW = w; drawSeriesFor(); }
  };
  window.addEventListener('resize', onResize, { passive: true });
  lastW = document.getElementById('chart').clientWidth;
  drawSeriesFor();
}

render();

const tickerEl = document.getElementById('ticker');
TK.buildTicker(tickerEl);
S.onChange(() => TK.buildTicker(tickerEl));
matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', () => TK.buildTicker(tickerEl, { force: true }));
