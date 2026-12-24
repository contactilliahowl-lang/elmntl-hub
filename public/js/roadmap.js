// The projects of one client the way they look on the timeline, with everything opened, cut to the days they take. It only shows:
// the team sees it on a client's Projects page, and the client behind their link. The timeline takes its rules from here too.
import { MONTHS, dayNumber, fromDayNumber, h, showDate, stageName, today } from './util.js';
import { pageIcon } from './pop.js';

// A client is as long as the projects inside. Its edges can be pulled further out, and then they stay there.
export function sized(c, list) {
  const fit = { start: list.map((p) => p.start).sort()[0], end: list.map((p) => p.end).sort().at(-1) };
  return { fit, start: c.from_day && c.from_day < fit.start ? c.from_day : fit.start, end: c.to_day && c.to_day > fit.end ? c.to_day : fit.end };
}
export function stageOf(list) {
  const all = new Set(list.map((p) => p.stage));
  if (all.size === 1) return list[0].stage;
  if (all.has('in_progress') || all.has('not_started')) return 'in_progress';
  return all.has('in_review') ? 'in_review' : 'frozen'; // what is left when the rest is done
}
// A bar is filled up to the line of today. Done is full, and what has not started stays empty, also when it should have.
export function fillBar(bar, stage, start, end, dayWidth) {
  const days = dayNumber(end) - dayNumber(start) + 1;
  const gone = stage === 'done' ? days : stage === 'not_started' ? 0 : Math.max(0, Math.min(days, dayNumber(today()) - dayNumber(start) + 0.5));
  bar.style.setProperty('--fill', `${gone * dayWidth}px`);
  bar.classList.toggle('going', gone > 0 && gone < days && stage !== 'frozen');
}
export const isReached = (p, now = today()) => p.stage === 'done' || (p.stage !== 'not_started' && p.start <= now);

const TRUNK = 13; // where the line to what is inside leaves a bar
const AROUND = 3; // days before the first and after the last one

// The first thing on the page, with a title of its own. The list of projects comes under it.
export const roadmapPart = (roadmap) => h('section', { class: 'hub-part' }, h('div', { class: 'hub-top' }, h('h1', { class: 'hub-title' }, 'Project roadmap')), roadmap.el);

// show({ client, projects }): client is { name, from_day, to_day }, and each project has its subs. mark() draws the client's picture.
// open(p) and menu(e, p): what a click and a right click do, for the team. extra(p): more next to the name.
export function createRoadmap({ mark, open, menu, extra }) {
  let data = null;
  let width = 0;
  let grown = false;
  const months = h('div', { class: 'tl-months' });
  const days = h('div', { class: 'tl-days' });
  const shade = h('div', { class: 'tl-shade', 'aria-hidden': 'true' });
  const body = h('div', { class: 'tl-body' });
  const corner = h('div', { class: 'tl-corner' }, 'Project name');
  const inner = h('div', { class: 'tl-inner' }, h('div', { class: 'tl-head' }, corner, months, days), shade, body);
  const el = h('div', { class: 'tl roadmap', tabIndex: 0, role: 'region', 'aria-label': 'Timeline of the projects' }, inner);

  // Every row from top to bottom: the client, its projects, and what is in them. lines: the ones that go past this row to a later one.
  function rowsOf({ client, projects }) {
    const root = { p: { ...client, ...sized(client, projects), stage: stageOf(projects) }, depth: 0, lines: [] };
    const out = [root];
    const inside = (up, list, lines) => list.forEach((p, i) => {
      const later = list.slice(i + 1);
      const own = later.length ? [{ up, lit: later.some((x) => isReached(x)) }] : [];
      const row = { p, up, depth: up.depth + 1, lit: isReached(p), lines: [...lines, ...own] };
      out.push(row);
      inside(row, p.subs ?? [], row.lines);
    });
    inside(root, projects, []);
    return out;
  }

  function draw() {
    if (!data?.projects.length || !width) return;
    const rows = rowsOf(data);
    const side = corner.offsetWidth;
    const room = width - side;
    const now = dayNumber(today());
    const first = dayNumber(rows[0].p.start) - AROUND;
    let last = dayNumber(rows[0].p.end) + AROUND;
    const w = Math.min(40, Math.max(room / (last - first + 1), last - first > 240 ? 5 : 16));
    const x = (day) => side + (day - first) * w;

    body.replaceChildren(...rows.map((r) => {
      const { p, up, depth } = r;
      const picture = () => (depth ? pageIcon(p.icon) : mark());
      const go = depth && open ? () => open(p) : null;
      r.label = h('span', { class: 'label' }, !depth && mark(), h('span', { class: 'what' }, h('b', {}, p.name), h('span', { class: 'dates' }, `${showDate(p.start)} → ${showDate(p.end)}`)));
      r.bar = h('div', { class: `bar s-${p.stage}${go ? ' opens' : ''}`, title: `${p.name}\n${stageName(p.stage)}`, onclick: go }, h('i', { class: 'fill' }), r.label);
      r.left = x(dayNumber(p.start));
      r.bar.style.left = `${r.left}px`;
      r.bar.style.width = `${(dayNumber(p.end) - dayNumber(p.start) + 1) * w}px`;
      fillBar(r.bar, p.stage, p.start, p.end, w);
      const line = (cls, from, lit) => { const i = h('i', { class: `${cls} s-${from.p.stage} ${lit ? 'lit' : ''}` }); i.style.left = `${from.left + TRUNK}px`; return i; };
      const wire = up && r.left - 2 - up.left - TRUNK >= 8 && line('wire', up, r.lit);
      if (wire) wire.style.width = `${r.left - 2 - up.left - TRUNK}px`;
      const shown = picture();
      return h('div', { class: 'tl-row', data: { depth: String(depth) }, oncontextmenu: depth && menu ? (e) => { if (e.target.closest('.tl-name, .bar')) menu(e, p); } : null },
        h('div', { class: `tl-name s-${p.stage}` }, shown && h('span', { class: 'row-icon' }, shown),
          go ? h('button', { class: 'name', title: p.name, onclick: go }, p.name) : h('span', { class: 'name still', title: p.name }, p.name), depth > 0 && extra?.(p)),
        r.lines.map((l) => line('trunk', l.up, l.lit)), wire, r.bar);
    }));
    for (const r of rows) r.bar.style.setProperty('--what', `${r.label.querySelector('.what').offsetLeft}px`);
    // The names next to short bars need room too, and the days go on to the edge.
    const ends = Math.max(...rows.map((r) => r.left + r.label.offsetWidth + 8));
    last = Math.max(last, first + Math.ceil((Math.max(ends, width - 1) - side) / w) - 1);
    const total = (last - first + 1) * w;
    inner.style.setProperty('--days', `${Math.max(room, total)}px`);
    inner.style.setProperty('--beat', `${-Math.round(performance.now() % 3000)}ms`);

    const [cells, bands, labels] = [[], [], []];
    const at = (cls, left, size, ...inside) => { const i = h(size === undefined ? 'i' : 'span', { class: cls }, ...inside); i.style.left = `${left}px`; if (size) i.style.width = `${size}px`; return i; };
    for (let d = first; d <= last; d++) {
      const date = new Date(d * 86_400_000);
      const [weekday, dom, m] = [date.getUTCDay(), date.getUTCDate(), date.getUTCMonth()];
      if (w >= 26 || (w >= 10 && weekday === 1) || (d === now && w >= 10)) cells.push(at(d === now ? 'now' : '', x(d) - Math.max(0, 24 - w) / 2, Math.max(w, 24), String(dom)));
      if (weekday === 6 && w >= 10) { const i = at('', x(d)); i.style.width = `${w * 2}px`; bands.push(i); }
      if (d === now) { bands.push(at('today', x(d) + w / 2)); cells.push(at('today-dot', x(d) + w / 2)); }
      if (dom === 1 || d === first) {
        const start = dayNumber(`${fromDayNumber(d).slice(0, 7)}-01`);
        const end = Math.min(last + 1, start + new Date(Date.UTC(date.getUTCFullYear(), m + 1, 0)).getUTCDate());
        const size = (end - d) * w;
        const name = w < 16 ? MONTHS[m].slice(0, 3) : MONTHS[m];
        const box = h('div', {}, size > 60 || d !== first ? h('span', {}, size > 130 && (d === first || m === 0) ? `${name} ${date.getUTCFullYear()}` : name) : '');
        box.style.left = `${x(d)}px`;
        box.style.width = `${size}px`;
        labels.push(box);
        if (w < 16 && d !== first) bands.push(at('month', x(d)));
      }
    }
    // A Monday next to today would be under its number.
    const spot = w < 26 && now >= first && now <= last ? x(now) : null;
    days.replaceChildren(...cells.filter((c) => spot === null || c.className || Math.abs(parseFloat(c.style.left) - spot) > 26));
    shade.replaceChildren(...bands);
    months.replaceChildren(...labels);

    if (!grown) {
      grown = true;
      el.scrollLeft = Math.max(0, x(now) - side - room / 3);
      for (const r of rows) {
        r.bar.style.setProperty('--from', '0px');
        r.bar.style.setProperty('--to', `${Math.max(r.bar.offsetWidth, r.label.offsetWidth)}px`);
        r.bar.classList.add('grow');
      }
    }
  }
  new ResizeObserver(() => { const next = el.clientWidth; if (next && next !== width) { width = next; draw(); } }).observe(el);

  return {
    el,
    show(next) { data = next; el.hidden = !next.projects.length; draw(); },
  };
}
