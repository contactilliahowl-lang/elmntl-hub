import {
  MONTHS, STAGES, addDays, api, attempt, avatar, dayNumber, h, options, showDate, stageName, today,
} from './util.js';
import { newProject, openCard } from './card.js';
import { icon } from './pop.js';

const ZOOMS = { days: 40, months: 16, year: 5 };
const ZOOM_LABELS = [['days', 'Days'], ['months', 'Months'], ['year', 'Year']];

// Kept while the app is open, so leaving the page and coming back does not lose your place.
const view = { zoom: 'days', leftDay: null, top: 0, open: new Set(), hidden: new Set(), mine: false, search: '' };

export async function showTimeline(box, { me, args }) {
  const canEdit = me.role !== 'member';
  let projects = [];
  let users = new Map();
  let first = 0;
  let last = 0;
  let rows = [];
  let dragging = false;

  const months = h('div', { class: 'tl-months' });
  const days = h('div', { class: 'tl-days' });
  const shade = h('div', { class: 'tl-shade', 'aria-hidden': 'true' });
  const body = h('div', { class: 'tl-body' });
  const head = h('div', { class: 'tl-head' }, h('div', { class: 'tl-corner' }, 'Project name'), months, days);
  const inner = h('div', { class: 'tl-inner' }, head, shade, body);
  const scroller = h('div', { class: 'tl', tabIndex: 0, role: 'region', 'aria-label': 'Project timeline' }, inner);

  const dw = () => ZOOMS[view.zoom];
  const nameWidth = () => head.firstChild.offsetWidth;
  const xOf = (iso) => (dayNumber(iso) - first) * dw();

  function goTo(day, smooth) {
    scroller.scrollTo({ left: Math.max(0, (day - first) * dw()), behavior: smooth ? 'smooth' : 'auto' });
  }

  // Only the visible days are drawn, so long timelines stay quick.
  function drawVisible() {
    if (!scroller.clientWidth) return;
    const w = dw();
    const nw = nameWidth();
    const left = scroller.scrollLeft;
    const width = scroller.clientWidth - nw;
    view.leftDay = first + left / w;
    view.top = scroller.scrollTop;
    const from = Math.max(first, first + Math.floor(left / w) - 2);
    const to = Math.min(last, first + Math.ceil((left + width) / w) + 2);
    const now = dayNumber(today());
    const cells = [];
    const bands = [];
    const labels = [];
    for (let d = from; d <= to; d++) {
      const x = nw + (d - first) * w;
      const date = new Date(d * 86400000);
      const weekday = date.getUTCDay();
      const dom = date.getUTCDate();
      if (w >= 40 || (w >= 16 && weekday === 1)) {
        cells.push(h('span', { class: d === now ? 'now' : '', style: { left: `${x}px`, width: `${Math.max(w, 24)}px` } }, String(dom)));
      }
      if (weekday === 6 && w >= 16) bands.push(h('i', { style: { left: `${x}px`, width: `${w * 2}px` } }));
      if (d === now) bands.push(h('i', { class: 'today', style: { left: `${x + w / 2}px` } }));
      if (dom === 1 || d === from) {
        const y = date.getUTCFullYear();
        const m = date.getUTCMonth();
        const start = nw + (Date.UTC(y, m, 1) / 86400000 - first) * w;
        const length = new Date(Date.UTC(y, m + 1, 0)).getUTCDate() * w;
        const name = w < 16 ? MONTHS[m].slice(0, 3) : MONTHS[m];
        labels.push(h('div', { style: { left: `${start}px`, width: `${length}px` } },
          h('span', {}, d === from || m === 0 ? `${name} ${y}` : name)));
        if (w < 16) bands.push(h('i', { class: 'month', style: { left: `${start}px` } }));
      }
    }
    months.replaceChildren(...labels);
    days.replaceChildren(...cells);
    shade.replaceChildren(...bands);
    for (const r of rows) {
      const a = xOf(r.p.start);
      const b = xOf(r.p.end) + w;
      r.back.hidden = !(a < left);
      r.next.hidden = !(b > left + width);
      // Keep the name readable beside the arrow while any part of the bar is showing.
      r.label.style.translate = `${a < left ? left - a + 24 : 0}px 0`;
      r.label.hidden = b <= left;
      r.back.style.left = `${nw + left + 8}px`;
      r.next.style.left = `${nw + left + width - 30}px`;
    }
  }

  function place(bar, start, end) {
    bar.style.left = `${nameWidth() + xOf(start)}px`;
    bar.style.width = `${(dayNumber(end) - dayNumber(start) + 1) * dw()}px`;
  }

  function startDrag(e, p, bar, dates) {
    if (!canEdit || e.button !== 0) return;
    e.preventDefault();
    const mode = e.target.dataset.edge || 'move';
    const from = e.clientX;
    let shift = 0;
    let moved = false;
    let { start, end } = p;
    dragging = true;
    bar.setPointerCapture(e.pointerId);
    const move = (ev) => {
      if (Math.abs(ev.clientX - from) > 4) moved = true;
      shift = moved ? Math.round((ev.clientX - from) / dw()) : 0;
      start = mode === 'end' ? p.start : addDays(p.start, shift);
      end = mode === 'start' ? p.end : addDays(p.end, shift);
      if (end < start) { if (mode === 'start') start = end; else end = start; }
      place(bar, start, end);
      dates.textContent = `${showDate(start)} → ${showDate(end)}`;
      bar.classList.toggle('dragging', moved);
    };
    const finish = async (ev) => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', finish);
      bar.removeEventListener('pointercancel', finish);
      dragging = false;
      if (ev.type === 'pointercancel') { draw(); return; }
      if (!moved) { open(p); return; }
      if (start !== p.start || end !== p.end) {
        const saved = await attempt(() => api('PATCH', `/projects/${p.id}`, { start, end }));
        if (saved) Object.assign(p, saved);
      }
      draw();
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', finish);
    bar.addEventListener('pointercancel', finish);
  }

  const open = (p) => openCard(p.id, { me, onChange: load });
  const create = (parent) => newProject({ me, onChange: load, parent });

  function row(p, children) {
    const isOpen = view.open.has(p.id);
    const people = p.members.map((id) => users.get(id)).filter(Boolean);
    const toggle = p.parent_id ? null : h('button', {
      class: `twist ${isOpen ? 'open' : ''} ${children.length ? '' : 'none'}`,
      'aria-expanded': String(isOpen),
      'aria-label': `Subtasks of ${p.name}`,
      onclick: () => { if (isOpen) view.open.delete(p.id); else view.open.add(p.id); draw(); },
    }, '▶');
    const dates = h('span', { class: 'dates' }, `${showDate(p.start)} → ${showDate(p.end)}`);
    const bar = h('div', {
      class: `bar s-${p.stage} ${canEdit ? 'editable' : ''}`,
      title: `${p.name}\n${stageName(p.stage)}${people.length ? `\n${people.map((u) => u.name).join(', ')}` : ''}`,
      onpointerdown: (e) => startDrag(e, p, bar, dates),
      onclick: () => { if (!canEdit) open(p); },
    },
    canEdit && h('i', { class: 'edge left', data: { edge: 'start' } }),
    h('span', { class: 'label' }, h('b', {}, p.name), dates, people.slice(0, 4).map(avatar),
      people.length > 4 && h('span', { class: 'dates' }, `+${people.length - 4}`)),
    canEdit && h('i', { class: 'edge right', data: { edge: 'end' } }));
    const back = h('button', { class: 'jump', 'aria-label': `Go to the start of ${p.name}`, onclick: () => goTo(dayNumber(p.start) - 1, true) }, '←');
    const next = h('button', {
      class: 'jump',
      'aria-label': `Go to the end of ${p.name}`,
      onclick: () => goTo(dayNumber(p.end) + 2 - (scroller.clientWidth - nameWidth()) / dw(), true),
    }, '→');
    rows.push({ p, bar, back, next, label: bar.querySelector('.label') });
    return h('div', { class: `tl-row ${p.parent_id ? 'sub' : ''}` },
      h('div', { class: `tl-name s-${p.stage}` }, toggle,
        h('button', { class: 'name', title: p.name, onclick: () => open(p) }, p.name),
        p.comments > 0 && h('span', { class: 'talk-count', title: 'Comments' }, icon('comment'), String(p.comments))),
      bar, back, next);
  }

  const visible = (p) => !view.hidden.has(p.stage);

  function draw() {
    const now = today();
    const starts = projects.map((p) => p.start).concat(now).sort();
    const ends = projects.map((p) => p.end).concat(now).sort();
    first = dayNumber(starts[0]) - 60;
    last = dayNumber(ends.at(-1)) + 180;
    inner.style.setProperty('--days', `${(last - first + 1) * dw()}px`);
    rows = [];
    const kids = Map.groupBy(projects.filter((p) => p.parent_id), (p) => p.parent_id);
    const q = view.search.trim().toLowerCase();
    const out = [];
    for (const p of projects) {
      if (p.parent_id) continue;
      const children = kids.get(p.id) || [];
      const family = [p, ...children];
      if (!visible(p)) continue;
      if (view.mine && !family.some((x) => x.members.includes(me.id))) continue;
      if (q && !family.some((x) => x.name.toLowerCase().includes(q))) continue;
      out.push(row(p, children));
      if (view.open.has(p.id)) {
        out.push(...children.map((c) => row(c, [])));
        if (canEdit) {
          out.push(h('div', { class: 'tl-row sub' }, h('div', { class: 'tl-name plain' },
            h('button', { class: 'name muted', onclick: () => create(p) }, '+ Subtask'))));
        } else if (!children.length) {
          out.push(h('div', { class: 'tl-row sub' }, h('div', { class: 'tl-name plain muted' }, 'No subtasks')));
        }
      }
    }
    if (canEdit) {
      out.push(h('div', { class: 'tl-row' }, h('div', { class: 'tl-name plain' },
        h('button', { class: 'name muted', onclick: () => create(null) }, '+ New'))));
    }
    body.replaceChildren(...out);
    empty.hidden = rows.length > 0;
    empty.textContent = projects.length ? 'No projects match these filters.'
      : canEdit ? 'No projects yet. Click New to add the first one.' : 'No projects yet.';
    if (!scroller.clientWidth) return;
    for (const r of rows) place(r.bar, r.p.start, r.p.end);
    goTo(view.leftDay ?? dayNumber(now) - 7);
    scroller.scrollTop = view.top;
    drawVisible();
  }

  async function load() {
    if (dragging) return;
    const [p, u] = await Promise.all([api('GET', '/projects'), api('GET', '/users')]);
    projects = p;
    users = new Map(u.map((x) => [x.id, x]));
    draw();
  }

  const zoom = h('select', {
    'aria-label': 'Zoom',
    onchange: () => {
      // Keep the middle of the screen in place while zooming.
      const half = (scroller.clientWidth - nameWidth()) / 2;
      const middle = view.leftDay + half / dw();
      view.zoom = zoom.value;
      view.leftDay = middle - half / dw();
      draw();
    },
  }, options(ZOOM_LABELS, view.zoom));
  const page = (dir) => scroller.scrollBy({ left: dir * (scroller.clientWidth - nameWidth()) * 0.8, behavior: 'smooth' });
  const empty = h('p', { class: 'tl-empty muted' });

  box.classList.add('full');
  box.append(
    h('header', { class: 'bar-top' },
      h('h1', {}, 'Timeline'),
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Show stages' }, STAGES.map(([key, label]) => {
        const chip = h('button', {
          class: `chip s-${key}`,
          'aria-pressed': String(!view.hidden.has(key)),
          onclick: () => {
            if (view.hidden.has(key)) view.hidden.delete(key); else view.hidden.add(key);
            chip.setAttribute('aria-pressed', String(!view.hidden.has(key)));
            draw();
          },
        }, label);
        return chip;
      })),
      h('label', { class: 'check' }, h('input', {
        type: 'checkbox', checked: view.mine, onchange: (e) => { view.mine = e.target.checked; draw(); },
      }), 'Only mine'),
      h('input', {
        type: 'search', class: 'search', placeholder: 'Search', 'aria-label': 'Search projects', value: view.search,
        oninput: (e) => { view.search = e.target.value; draw(); },
      }),
      h('div', { class: 'spacer' }),
      zoom,
      h('div', { class: 'group' },
        h('button', { class: 'btn', 'aria-label': 'Earlier', onclick: () => page(-1) }, '‹'),
        h('button', { class: 'btn', onclick: () => goTo(dayNumber(today()) - Math.round(280 / dw()), true) }, 'Today'),
        h('button', { class: 'btn', 'aria-label': 'Later', onclick: () => page(1) }, '›')),
      canEdit && h('button', { class: 'btn primary', onclick: () => create(null) }, 'New')),
    scroller, empty);

  let frame = 0;
  scroller.addEventListener('scroll', () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(drawVisible); });
  new ResizeObserver(() => { if (!dragging) draw(); }).observe(scroller);
  box.addEventListener('shown', draw);
  await load();
  if (args[0]) box.addEventListener('shown', () => openCard(Number(args[0]), { me, onChange: load }), { once: true });
  return load;
}
