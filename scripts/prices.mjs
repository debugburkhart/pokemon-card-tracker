// Nightly price history job (Node 22, GitHub Actions; needs the 7z command).
// Reads TCGCSV's daily TCGplayer price archives (https://tcgcsv.com/archive/tcgplayer/prices-YYYY-MM-DD.ppmd.7z),
// keeps the Pokemon category (3), and adds each day to data/history/{shard}.json (format: assets/history-core.js).
// data/history/state.json { last } = newest day added. A first run starts at HISTORY_START and works forward;
// each run stops after MAX_DAYS days or BUDGET_MIN minutes and reports more=true so the workflow starts the next run.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import * as H from '../assets/history-core.js';
import { updateCardMap } from '../assets/cardmap.js';

const DIR = 'data/history';
const MAX_DAYS = Number(process.env.MAX_DAYS || 400);
const BUDGET_MIN = Number(process.env.BUDGET_MIN || 70);
const UA = { 'User-Agent': 'pokemon-card-tracker (GitHub Actions; personal price history)' };
const started = Date.now();

const nextDate = (d) => H.dateOf(H.dayOf(d) + 1);
const log = (...a) => console.log(...a);

fs.mkdirSync(DIR, { recursive: true });
const statePath = path.join(DIR, 'state.json');
const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : {};

// All shards in memory (a few MB each at most).
const shards = [];
for (let i = 0; i < H.SHARDS; i++) {
  const f = path.join(DIR, `${i}.json`);
  const ent = {};
  if (fs.existsSync(f)) {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    for (const [k, a] of Object.entries(j.p || {})) ent[k] = H.fromArr(a);
  }
  shards.push(ent);
}

const latestText = await (await fetch('https://tcgcsv.com/last-updated.txt', { headers: UA })).text();
const latest = latestText.trim().slice(0, 10);
log(`TCGCSV last updated ${latestText.trim()}; history through ${state.last || '(none)'}`);

const groupOf = new Map(); // productId -> TCGplayer group (set) on the newest day read this run
let date = state.last ? nextDate(state.last) : H.HISTORY_START;
let done = 0;
let more = false;
const missing = state.missing || [];
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tcgcsv-'));

while (date <= latest) {
  if (done >= MAX_DAYS || Date.now() - started > BUDGET_MIN * 60000) { more = true; break; }
  const url = `https://tcgcsv.com/archive/tcgplayer/prices-${date}.ppmd.7z`;
  const res = await fetch(url, { headers: UA });
  if (res.status === 404) {
    if (date >= latest) { log(`${date}: archive not published yet`); break; }
    log(`${date}: no archive (skipped)`);
    missing.push(date);
    state.last = date;
    date = nextDate(date);
    continue;
  }
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const file = path.join(tmpRoot, 'day.7z');
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  const out = path.join(tmpRoot, 'x');
  fs.rmSync(out, { recursive: true, force: true });
  execFileSync('7z', ['x', file, `-o${out}`, '*/3/*', '-r', '-y'], { stdio: 'ignore' });

  const day = H.dayOf(date);
  groupOf.clear();
  let rows = 0;
  for (const top of fs.readdirSync(out)) {
    const cat = path.join(out, top, '3');
    if (!fs.existsSync(cat)) continue;
    for (const group of fs.readdirSync(cat)) {
      const f = path.join(cat, group, 'prices');
      if (!fs.existsSync(f)) continue;
      let j;
      try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
      for (const r of j.results || []) {
        if (r.marketPrice == null || !r.productId) continue;
        const key = H.keyOf(r.productId, r.subTypeName || 'Normal');
        const ent = shards[H.shardOf(r.productId)];
        const e = ent[key] || (ent[key] = H.blank());
        H.addPrice(e, day, Math.round(r.marketPrice * 100));
        groupOf.set(r.productId, group);
        rows++;
      }
    }
  }
  log(`${date}: ${rows} prices`);
  state.last = date;
  done++;
  date = nextDate(date);
}
fs.rmSync(tmpRoot, { recursive: true, force: true });

if (done || !fs.existsSync(path.join(DIR, '0.json'))) {
  const today = H.dayOf(state.last || H.HISTORY_START);
  let products = 0;
  shards.forEach((ent, i) => {
    for (const e of Object.values(ent)) H.trim(e, today);
    products += Object.keys(ent).length;
    fs.writeFileSync(path.join(DIR, `${i}.json`), H.serializeShard(state.last || null, ent));
  });
  state.products = products;
}
const caughtUp = !more; // prices are current (the card map below may still ask for another run)

// Card map (TCGdex card -> TCGplayer product ids) and one price file per set: data/sets/{setId}.json
// = { v, date, c: { cardId: { variantKey: [productId, now, d1, d7, d30] } } }  (cents; see history-core trendRow).
{
  const mapPath = 'data/cardmap.json';
  const map = fs.existsSync(mapPath) ? JSON.parse(fs.readFileSync(mapPath, 'utf8')) : {};
  let changed = new Set();
  try {
    const getJson = async (url) => {
      for (let i = 0; ; i++) {
        const r = await fetch(url, { headers: UA });
        if (r.ok) return r.json();
        if (i >= 2 || r.status === 404) throw new Error(`HTTP ${r.status}`);
        await new Promise((res) => setTimeout(res, 2000 * (i + 1)));
      }
    };
    const res = await updateCardMap(map, { getJson, maxCards: Number(process.env.MAP_MAX || 8000), deadline: started + BUDGET_MIN * 60000, log });
    changed = res.changed;
    if (res.more) more = true;
    fs.writeFileSync(mapPath, JSON.stringify(map) + '\n');
    log(`Card map: ${res.fetched} cards read; ${Object.keys(map.sets).length} sets${res.more ? ' (more next run)' : ''}`);
  } catch (err) {
    log(`Card map update failed (kept last copy): ${err.message}`);
  }
  if (state.last && (done || changed.size || !fs.existsSync('data/sets'))) {
    const today = H.dayOf(state.last);
    const find = (pid, key) => {
      const ent = shards[H.shardOf(pid)];
      return ent[H.keyOf(pid, H.subOf(key))] || Object.entries(ent).find(([k]) => k.startsWith(pid + '|'))?.[1] || null;
    };
    fs.mkdirSync('data/sets', { recursive: true });
    let files = 0;
    for (const [setId, m] of Object.entries(map.sets || {})) {
      const c = {};
      for (const [cardId, vars] of Object.entries(m.c || {})) {
        const row = {};
        for (const [key, pid] of Object.entries(vars)) {
          const e = find(pid, key);
          row[key] = [pid, ...((e && H.trendRow(e, today)) || [null, null, null, null])];
        }
        if (Object.keys(row).length) c[cardId] = row;
      }
      const lines = Object.keys(c).map((k) => JSON.stringify(k) + ':' + JSON.stringify(c[k]));
      fs.writeFileSync(path.join('data/sets', `${setId}.json`), `{"v":1,"date":${JSON.stringify(state.last)},"c":{\n${lines.join(',\n')}\n}}\n`);
      files++;
    }
    log(`Set price files: ${files}`);
  }
}

// Biggest movers of the newest day (only once caught up with TCGCSV, not during the first fill).
if (done && caughtUp && groupOf.size) {
  try {
    const today = H.dayOf(state.last);
    const all = (function* () { for (const ent of shards) yield* Object.entries(ent); })();
    const { lists, used } = H.movers(all, today);
    const groups = [...new Set([...used.keys()].map((k) => groupOf.get(Number(k.split('|')[0]))).filter(Boolean))];
    const gj = await (await fetch('https://tcgcsv.com/tcgplayer/3/groups', { headers: UA })).json();
    const groupName = new Map((gj.results || []).map((g) => [String(g.groupId), g.name]));
    const prod = new Map();
    for (let i = 0; i < groups.length; i += 8) {
      await Promise.all(groups.slice(i, i + 8).map(async (g) => {
        try {
          const j = await (await fetch(`https://tcgcsv.com/tcgplayer/3/${g}/products`, { headers: UA })).json();
          for (const p of j.results || []) {
            const num = (p.extendedData || []).find((x) => x.name === 'Number')?.value || '';
            prod.set(p.productId, { n: p.name, s: groupName.get(String(g)) || '', no: num, u: p.url || '' });
          }
        } catch (err) { log(`products ${g}: ${err.message}`); }
      }));
    }
    const items = {};
    for (const [key, u] of used) {
      const pid = Number(key.split('|')[0]);
      const meta = prod.get(pid) || { n: `Product ${pid}`, s: '', no: '', u: '' };
      items[key] = { ...meta, v: key.split('|')[1], p: u.p, h: u.h };
    }
    fs.writeFileSync('data/movers.json', JSON.stringify({ v: 1, date: state.last, bands: H.MOVER_BANDS, items, lists }) + '\n');
    log(`Movers: ${Object.keys(items).length} products from ${groups.length} sets`);
  } catch (err) {
    log(`Movers failed (history saved anyway): ${err.message}`);
  }
}

state.missing = missing.slice(-200);
state.at = new Date().toISOString();
fs.writeFileSync(statePath, JSON.stringify(state, null, 1) + '\n');
log(`Added ${done} days; history through ${state.last}; ${state.products ?? '?'} products; more=${more}`);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `more=${more}\nlast=${state.last}\n`);
