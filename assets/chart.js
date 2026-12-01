// Price trend chart: plain SVG drawn to the box's width. Points = [[day, cents]].
import { dateOf } from './history-core.js';

const money = (c) => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = (day, withYear = true) => new Date(dateOf(day) + 'T12:00:00Z')
  .toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' });

export function drawChart(box, points, { hi, lo } = {}) {
  const W = Math.max(260, box.clientWidth || 600);
  const Hh = W < 480 ? 200 : 260;
  const pad = { l: 52, r: 12, t: 14, b: 26 };
  if (!points.length) { box.innerHTML = '<p class="muted">No price history yet.</p>'; return; }
  const x0 = points[0][0];
  const x1 = Math.max(points[points.length - 1][0], x0 + 1);
  let y0 = Math.min(...points.map((p) => p[1]));
  let y1 = Math.max(...points.map((p) => p[1]));
  if (y1 === y0) { y0 = Math.max(0, y0 - 50); y1 += 50; }
  const span = y1 - y0;
  y0 = Math.max(0, y0 - span * 0.08); y1 += span * 0.08;
  const X = (d) => pad.l + ((d - x0) / (x1 - x0)) * (W - pad.l - pad.r);
  const Y = (c) => pad.t + (1 - (c - y0) / (y1 - y0)) * (Hh - pad.t - pad.b);

  const line = points.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('');
  const area = `${line}L${X(points[points.length - 1][0]).toFixed(1)},${Hh - pad.b}L${X(points[0][0]).toFixed(1)},${Hh - pad.b}Z`;
  const first = points[0][1];
  const lastP = points[points.length - 1][1];
  const trend = lastP > first ? 'up' : lastP < first ? 'down' : 'flat';
  const ticks = [0, 0.5, 1].map((f) => y0 + f * (y1 - y0));
  const spanDays = x1 - x0;
  const yr = spanDays > 300 || new Date(dateOf(x0)).getUTCFullYear() !== new Date(dateOf(x1)).getUTCFullYear();
  const marks = [];
  if (hi && hi.day >= x0 && hi.day <= x1) marks.push(['hi', hi]);
  if (lo && lo.day >= x0 && lo.day <= x1 && (!hi || lo.day !== hi.day)) marks.push(['lo', lo]);

  box.innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${Hh}" width="${W}" height="${Hh}" role="img" aria-label="Price from ${fmtDate(x0)} to ${fmtDate(x1)}">
    ${ticks.map((t) => `<line class="grid" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(t)}" y2="${Y(t)}"/><text class="ax" x="${pad.l - 6}" y="${Y(t) + 4}" text-anchor="end">${money(Math.round(t))}</text>`).join('')}
    <text class="ax" x="${pad.l}" y="${Hh - 6}">${fmtDate(x0, yr)}</text>
    ${points.length > 1 ? `<text class="ax" x="${W - pad.r}" y="${Hh - 6}" text-anchor="end">${fmtDate(points[points.length - 1][0], yr)}</text>` : ''}
    <path class="area ${trend}" d="${area}"/>
    <path class="line ${trend}" d="${line}"/>
    ${marks.map(([k, m]) => `<circle class="mk ${k}" cx="${X(m.day)}" cy="${Y(m.c)}" r="4.5"><title>${k === 'hi' ? 'High' : 'Low'} ${money(m.c)} · ${fmtDate(m.day)}</title></circle>`).join('')}
    ${points.length === 1 ? `<circle class="dot" cx="${X(points[0][0])}" cy="${Y(points[0][1])}" r="4"/>` : ''}
    <g class="cross" visibility="hidden"><line class="cl" y1="${pad.t}" y2="${Hh - pad.b}"/><circle class="dot ${trend}" r="4"/></g>
  </svg><div class="chart-tip" aria-live="polite"></div>`;

  const svg = box.querySelector('svg');
  const cross = svg.querySelector('.cross');
  const tip = box.querySelector('.chart-tip');
  const show = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    let best = points[0];
    for (const p of points) if (Math.abs(X(p[0]) - px) < Math.abs(X(best[0]) - px)) best = p;
    cross.setAttribute('visibility', 'visible');
    cross.querySelector('.cl').setAttribute('x1', X(best[0]));
    cross.querySelector('.cl').setAttribute('x2', X(best[0]));
    cross.querySelector('.dot').setAttribute('cx', X(best[0]));
    cross.querySelector('.dot').setAttribute('cy', Y(best[1]));
    tip.textContent = `${fmtDate(best[0])}: ${money(best[1])}`;
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); tip.textContent = ''; });
}

export { money, fmtDate };
