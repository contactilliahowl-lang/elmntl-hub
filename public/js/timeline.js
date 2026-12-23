import {
  MONTHS, STAGES, addDays, api, attempt, avatar, dayNumber, h, motion, options, showDate, stageName, stagePill, toast, today,
} from './util.js';
import { newProject, openCard, refreshCard } from './card.js';
import { clientMark } from './client.js';
import { atMouse, closePop, icon, pageIcon, pop } from './pop.js';
import { addressOf, askDelete, copyLink, offerUndo, replaced } from './project.js';
import { openTrash } from './trash.js';

// How long a new sub-item is, and where the line to sub-items leaves the project's bar.
const SUB_DAYS = 5;
const TRUNK = 13;
const GROW = 710; // how long bars take to grow in, with the wait before it (style.css has it too)

const ZOOMS = { days: 40, months: 16, year: 5 };
const ZOOM_LABELS = [['days', 'Days'], ['months', 'Months'], ['year', 'Year']];

// Kept while the app is open, so leaving the page and coming back does not lose your place.
const view = { zoom: 'days', leftDay: null, top: 0, open: new Set(), archive: false, hidden: new Set(), mine: false, search: '' };

// The zoom, the hidden stages and Only mine are kept in this browser, for each person.
const viewKey = (me) => `timeline-view-${me.id}`;
function recall(me) {
  try {
    const kept = JSON.parse(localStorage.getItem(viewKey(me))) || {};
    if (Object.hasOwn(ZOOMS, kept.zoom)) view.zoom = kept.zoom;
    view.hidden = new Set(STAGES.map(([s]) => s).filter((s) => kept.hidden?.includes(s)));
    view.mine = kept.mine === true;
  } catch { /* nothing kept, or not readable */ }
}
function keep(me) {
  try { localStorage.setItem(viewKey(me), JSON.stringify({ zoom: view.zoom, hidden: [...view.hidden], mine: view.mine })); } catch { /* full or blocked */ }
}

export async function showTimeline(box, { me, args }) {
  const canEdit = me.role !== 'member';
  recall(me);
  let projects = [];
  let clients = []; // each is one big project here, with that client's projects inside
  let order = []; // the ids of the clients and the projects without one
  let trashed = 0; // how many projects are in the Trash
  let users = new Map();
  let first = 0;
  let last = 0;
  let rows = [];
  let passing = []; // lines of a client that go past the open project of another
  let dragging = false;
  let missed = false; // others changed something during a drag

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
    if (now >= from && now <= to) cells.push(h('i', { class: 'today-dot', style: { left: `${nw + (now - first) * w + w / 2}px` } }));
    days.replaceChildren(...cells);
    shade.replaceChildren(...bands);
    for (const r of rows) {
      const a = xOf(r.p.start);
      const b = xOf(r.p.end) + w;
      r.back.hidden = !(a < left);
      r.next.hidden = !(b > left + width);
      // Keep the name readable beside the arrow while any part of the bar is showing.
      r.bar.style.setProperty('--shift', `${a < left ? left - a + 24 : 0}px`);
      r.label.hidden = b <= left;
      r.back.style.left = `${nw + left + 8}px`;
      r.next.style.left = `${nw + left + width - 30}px`;
    }
  }

  function place(bar, start, end) {
    bar.style.left = `${nameWidth() + xOf(start)}px`;
    bar.style.width = `${(dayNumber(end) - dayNumber(start) + 1) * dw()}px`;
  }

  // A bar is filled up to the line of today. Done is full, and what has not started stays empty, also when it should have.
  function fill(bar, stage, start, end) {
    const days = dayNumber(end) - dayNumber(start) + 1;
    const gone = stage === 'done' ? days : stage === 'not_started' ? 0 : Math.max(0, Math.min(days, dayNumber(today()) - dayNumber(start) + 0.5));
    bar.style.setProperty('--fill', `${gone * dw()}px`);
    bar.classList.toggle('going', gone > 0 && gone < days && stage !== 'frozen');
  }

  // A client is as long as the projects inside. Its edges can be pulled further out, and then they stay there.
  const isClient = (p) => p.kind === 'client';
  function sized(c, list) {
    const fit = { start: list.map((p) => p.start).sort()[0], end: list.map((p) => p.end).sort().at(-1) };
    return { fit, start: c.from_day && c.from_day < fit.start ? c.from_day : fit.start, end: c.to_day && c.to_day > fit.end ? c.to_day : fit.end };
  }
  function stageOf(list) {
    const all = new Set(list.map((p) => p.stage));
    if (all.size === 1) return list[0].stage;
    if (all.has('in_progress') || all.has('not_started')) return 'in_progress';
    return all.has('in_review') ? 'in_review' : 'frozen'; // what is left when the rest is done
  }
  const asProject = (c, list) => ({
    id: c.id, kind: 'client', name: c.name, icon: c.icon, parent_id: null, client_id: null, archived: false, comments: 0, from_day: c.from_day, to_day: c.to_day,
    projects: list, stage: stageOf(list), members: [...new Set(list.flatMap((p) => p.members))], ...sized(c, list),
  });
  // Everything that is inside this row, right below it.
  const below = (el) => {
    const out = [];
    for (let n = el.nextElementSibling; Number(n?.dataset.depth) > Number(el.dataset.depth); n = n.nextElementSibling) out.push(n);
    return out;
  };

  // Bars are uncovered from left to right when the timeline opens, and sub-items when their project does.
  // Only the part on the screen counts, or a long bar would be there at once.
  let growing = { at: -Infinity };
  function grow() {
    const gone = performance.now() - growing.at;
    if (gone > GROW) return;
    const left = scroller.scrollLeft;
    const right = left + scroller.clientWidth - nameWidth();
    const list = rows.filter((r) => !growing.id || r.up?.p.id === growing.id).map((r) => {
      const a = xOf(r.p.start);
      const from = Math.max(0, left - a);
      const to = Math.min(right - a, Math.max(r.bar.offsetWidth, r.label.offsetLeft + r.label.offsetWidth + (from && from + 24)));
      return [r.bar, from, to];
    }).filter(([, from, to]) => to > from);
    for (const [bar, from, to] of list) {
      bar.style.setProperty('--from', `${from}px`);
      bar.style.setProperty('--to', `${to}px`);
      bar.style.setProperty('--gone', `${-Math.round(gone)}ms`);
      bar.classList.add('grow');
    }
  }

  // The lines from an open project down to each of its sub-items.
  function placeWires() {
    const left = (r) => parseFloat(r.bar.style.left);
    for (const r of rows) {
      if (!r.up) continue;
      const x = left(r.up) + TRUNK;
      const gap = left(r) - 2 - x;
      r.trunk.style.left = r.wire.style.left = `${x}px`;
      r.wire.style.width = `${Math.max(0, gap)}px`;
      r.wire.hidden = gap < 8;
    }
    for (const { el, up } of passing) el.style.left = `${left(up) + TRUNK}px`;
  }

  let resized = false; // the click at the end of a drag opens nothing
  function startDrag(e, p, bar, dates, up) {
    if (!canEdit || e.button !== 0 || (isClient(p) && !e.target.dataset.edge)) return;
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
      if (isClient(p)) { // never shorter than what is inside
        if (start > p.fit.start) start = p.fit.start;
        if (end < p.fit.end) end = p.fit.end;
      }
      place(bar, start, end);
      fill(bar, p.stage, start, end);
      if (up && isClient(up.p)) {
        const now = sized(up.p, up.p.projects.map((x) => (x === p ? { start, end } : x)));
        place(up.bar, now.start, now.end);
        fill(up.bar, up.p.stage, now.start, now.end);
        up.dates.textContent = `${showDate(now.start)} → ${showDate(now.end)}`;
      }
      placeWires();
      dates.textContent = `${showDate(start)} → ${showDate(end)}`;
      bar.classList.toggle('dragging', moved);
    };
    const finish = async (ev) => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', finish);
      bar.removeEventListener('pointercancel', finish);
      dragging = false;
      if (missed) { missed = false; attempt(load); }
      if (ev.type === 'pointercancel') { draw(); return; }
      if (!moved) { if (!isClient(p)) open(p); return; }
      resized = true;
      setTimeout(() => { resized = false; });
      if (isClient(p)) {
        const change = mode === 'start' ? { from_day: start < p.fit.start ? start : null } : { to_day: end > p.fit.end ? end : null };
        await resize(p, change);
        return;
      }
      if (start !== p.start || end !== p.end) {
        const old = replaced(p, { start, end });
        const saved = await attempt(() => api('PATCH', `/projects/${p.id}`, { start, end }));
        if (saved) { Object.assign(p, saved); offerUndo(p, old, { start, end }, showAgain); }
      }
      draw();
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', finish);
    bar.addEventListener('pointercancel', finish);
  }

  async function resize(p, change) {
    const set = (to) => api('PUT', `/clients/${p.id}/span`, to);
    const c = clients.find((x) => x.id === p.id);
    const old = Object.fromEntries(Object.keys(change).map((k) => [k, c[k]]));
    if (Object.keys(change).every((k) => change[k] === old[k])) { draw(); return; }
    if (await attempt(() => set(change))) {
      Object.assign(c, change);
      const now = sized(c, p.projects);
      toast(`${p.name}: ${showDate(now.start)} → ${showDate(now.end)}`, 'info', async () => { await set(old); await load(); });
    }
    draw();
  }

  // Rows can be dragged up and down by their name: a project or a client with everything under it, what is inside only among its neighbours.
  function startLift(e, p, self) {
    if (e.button !== 0 || dragging || (e.pointerType !== 'mouse' && !e.target.closest('.row-grip'))) return;
    const from = e.clientY;
    const top = scroller.scrollTop;
    let y = from;
    let blocks = null;
    let mine = 0; // which block is dragged
    let to = 0; // where it would land
    let frame = 0;
    const shift = (b, px) => { for (const el of b.els) el.style.translate = `0 ${px}px`; };
    const lift = () => {
      const all = rows.filter((r) => r.up === self.up && !(r.p.archived && !p.parent_id));
      blocks = all.map((r) => {
        const els = [r.el, ...below(r.el)];
        return { p: r.p, els, top: r.el.offsetTop, height: els.reduce((s, el) => s + el.offsetHeight, 0) };
      });
      mine = to = blocks.findIndex((b) => b.p.id === p.id);
      if (mine < 0) { stop(); return; }
      dragging = true;
      body.classList.add('sorting');
      for (const el of blocks[mine].els) el.classList.add('lifted');
      scroll();
    };
    const follow = () => {
      const me = blocks[mine];
      const end = blocks.at(-1);
      const by = Math.max(blocks[0].top - me.top, Math.min(end.top + end.height - me.top - me.height, y - from + scroller.scrollTop - top));
      shift(me, by);
      to = mine;
      blocks.forEach((b, i) => {
        if (i === mine) return;
        const middle = b.top + b.height / 2;
        const passed = i < mine ? me.top + by < middle : me.top + me.height + by > middle;
        if (passed) to += i < mine ? -1 : 1;
        shift(b, passed ? (i < mine ? me.height : -me.height) : 0);
      });
    };
    // Near the top or bottom the list goes on by itself.
    const scroll = () => {
      const area = scroller.getBoundingClientRect();
      const over = y < area.top + 90 ? y - area.top - 90 : y > area.bottom - 40 ? y - area.bottom + 40 : 0;
      if (over) { scroller.scrollTop += Math.max(-12, Math.min(12, over / 4)); follow(); }
      frame = requestAnimationFrame(scroll);
    };
    const move = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      y = ev.clientY;
      if (!blocks && Math.abs(y - from) > 5) lift();
      if (blocks && mine >= 0) follow();
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('keydown', escape, true);
    };
    const finish = async (ev) => {
      if (ev.pointerId !== undefined && ev.pointerId !== e.pointerId) return;
      stop();
      if (!blocks) return;
      if (ev.type === 'pointerup') { // it was a drag, so nothing opens
        const quiet = (c) => { c.preventDefault(); c.stopPropagation(); };
        window.addEventListener('click', quiet, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', quiet, true));
      } else to = mine;
      // It slides into its place, and then everything is drawn there.
      const me = blocks[mine];
      const others = blocks.filter((b) => b !== me);
      for (const el of me.els) el.classList.add('landing');
      shift(me, blocks.slice(Math.min(mine, to), Math.max(mine, to) + 1).reduce((s, b) => s + (b === me ? 0 : b.height), 0) * Math.sign(to - mine));
      if (to === mine) for (const b of others) shift(b, 0);
      await new Promise((r) => { setTimeout(r, motion()); });
      dragging = false;
      body.classList.remove('sorting');
      if (to !== mine) {
        const after = to > 0;
        const by = others[after ? to - 1 : 0].p;
        const near = self.up ? projects.filter((x) => x.parent_id === p.parent_id && x.client_id === p.client_id).map((x) => x.id) : order;
        const was = near.indexOf(p.id); // where Undo puts it back
        const back = was > 0 ? { by: near[was - 1], after: true } : { by: near[1], after: false };
        if (self.up) {
          projects = projects.filter((x) => x !== p);
          projects.splice(projects.indexOf(by) + (after ? 1 : 0), 0, p);
        } else {
          order = order.filter((id) => id !== p.id);
          order.splice(order.indexOf(by.id) + (after ? 1 : 0), 0, p.id);
        }
        draw();
        const saved = await attempt(() => api('PUT', `/projects/${p.id}/place`, { by: by.id, after }));
        if (saved) toast(`${p.name} moved.`, 'info', async () => { await api('PUT', `/projects/${p.id}/place`, back); await showAgain(); });
        missed = true; // also when it failed: then it goes back
      } else draw();
      if (missed) { missed = false; attempt(load); }
    };
    const escape = (ev) => { if (ev.key === 'Escape' && blocks) { ev.preventDefault(); ev.stopPropagation(); finish(ev); } };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('keydown', escape, true);
  }

  const open = (p) => { if (isClient(p)) location.hash = `#/${addressOf(p)}`; else openCard(p.id, { me, onChange: load }); };
  const create = (parent, start) => newProject({
    me, onChange: load, ...(parent && isClient(parent) ? { client: parent.id } : { parent }), start, end: start && addDays(start, SUB_DAYS - 1),
  });
  // Sub-items unfold when their project opens, and fold away before the redraw when it closes.
  let unfolding = null;
  const flip = (p) => {
    if (view.open.has(p.id)) {
      view.open.delete(p.id);
      const { el } = rows.find((r) => r.p.id === p.id);
      for (const t of el.querySelectorAll('.twist')) t.classList.remove('open');
      for (const n of below(el)) n.classList.add('fold');
      setTimeout(() => { if (!dragging) draw(); }, motion());
    } else {
      view.open.add(p.id);
      unfolding = p.id;
      growing = { at: performance.now(), id: p.id };
      draw();
      unfolding = null;
    }
  };

  // Also the open project and the starred ones in the sidebar.
  const showAgain = async () => { await load(); await refreshCard(); window.dispatchEvent(new Event('favorites')); };
  const change = (p, what) => attempt(async () => {
    const old = replaced(p, what);
    await api('PATCH', `/projects/${p.id}`, what);
    offerUndo(p, old, what, showAgain);
    await showAgain();
  });
  const star = (p) => attempt(async () => {
    await api('PUT', `/projects/${p.id}/favorite`, { on: !p.favorite });
    await showAgain();
  });

  // The menu of a right click on a project's name or bar.
  function rightClick(e, p) {
    if (dragging || !e.target.closest('.tl-name, .bar')) return;
    e.preventDefault();
    const item = (picture, label, act, cls = '') => h('button', { class: `pop-item ${cls}`, onclick: () => { closePop(); act(); } }, picture, label);
    if (isClient(p)) {
      pop(atMouse(e), () => h('div', { class: 'pop-list' },
        item(icon('right'), 'Open the client', () => open(p)),
        item(icon('link'), 'Copy link', () => copyLink(me, p)),
        canEdit && (p.start < p.fit.start || p.end > p.fit.end) && item(icon('restore'), 'Fit to its projects', () => resize(p, { from_day: null, to_day: null }))), { label: p.name });
      return;
    }
    pop(atMouse(e), () => h('div', { class: 'pop-list' },
      canEdit && [STAGES.map(([s]) => h('button', {
        class: 'pop-item', 'aria-current': String(s === p.stage), onclick: () => { closePop(); if (s !== p.stage) change(p, { stage: s }); },
      }, stagePill(s))), h('div', { class: 'pop-line' })],
      item(icon('star'), p.favorite ? 'Remove star' : 'Star', () => star(p), p.favorite ? 'starred' : ''),
      item(icon('link'), 'Copy link', () => copyLink(me, p)),
      canEdit && !p.parent_id && item(icon(p.archived ? 'restore' : 'archive'), p.archived ? 'Restore from archive' : 'Archive', () => change(p, { archived: !p.archived })),
      canEdit && item(icon('trash'), 'Delete', () => askDelete(p, projects.some((x) => x.parent_id === p.id) && 'Its sub-items go along.', showAgain, showAgain), 'danger-text')), { label: p.name });
  }

  let unrolling = false;
  const flipArchive = () => {
    view.archive = !view.archive;
    if (view.archive) {
      unrolling = true;
      draw();
      unrolling = false;
      // Opened near the bottom of the screen, the list would grow out of sight.
      setTimeout(() => {
        const at = body.querySelector('.archive-row')?.getBoundingClientRect();
        const area = scroller.getBoundingClientRect();
        if (at && at.top > area.top + area.height / 2) scroller.scrollBy({ top: at.top - area.top - area.height / 3, behavior: 'smooth' });
      }, motion() + 30);
    } else {
      const head = body.querySelector('.archive-row');
      head.querySelector('button').setAttribute('aria-expanded', 'false');
      for (let n = head.nextElementSibling; n && !n.matches('.trash-tab-row'); n = n.nextElementSibling) n.classList.add('fold');
      setTimeout(() => { if (!dragging) draw(); }, motion());
    }
  };

  // lit: [the line to this sub-item, the line past it to the next ones] is reached.
  // past: the client whose line goes on below this project.
  function row(p, children, up = null, isLast = false, lit = [], past = null) {
    const archived = p.archived || !!up?.p.archived;
    const depth = up ? up.depth + 1 : 0;
    const client = isClient(p);
    const canMove = canEdit && !archived;
    const isOpen = view.open.has(p.id);
    const people = p.members.map((id) => users.get(id)).filter(Boolean);
    const toggle = p.parent_id ? null : h('button', {
      class: `twist ${isOpen ? 'open' : ''} ${children.length ? '' : 'none'}`,
      'aria-expanded': String(isOpen),
      'aria-label': `Sub-items of ${p.name}`,
      onclick: () => flip(p),
    }, '▶');
    const dates = h('span', { class: 'dates' }, `${showDate(p.start)} → ${showDate(p.end)}`);
    const bar = h('div', {
      class: `bar s-${p.stage} ${canMove && !client ? 'editable' : ''}`,
      title: `${p.name}\n${stageName(p.stage)}${people.length ? `\n${people.map((u) => u.name).join(', ')}` : ''}`,
      onpointerdown: canMove && ((e) => startDrag(e, p, bar, dates, up)),
      onclick: () => { if (!resized && (!canMove || client)) open(p); },
    },
    h('i', { class: 'fill' }),
    canMove && h('i', { class: 'edge left', data: { edge: 'start' } }),
    h('span', { class: 'label' }, !p.parent_id && h('button', {
      class: `twist ${isOpen ? 'open' : ''} ${children.length ? '' : 'none'}`,
      tabIndex: -1,
      'aria-hidden': 'true',
      onpointerdown: (e) => e.stopPropagation(),
      onclick: (e) => { e.stopPropagation(); flip(p); },
    }, '▶'), client && clientMark(p), h('span', { class: 'what' }, h('b', {}, p.name), dates), people.slice(0, 4).map(avatar),
      people.length > 4 && h('span', { class: 'dates' }, `+${people.length - 4}`)),
    canMove && h('i', { class: 'edge right', data: { edge: 'end' } }));
    const back = h('button', { class: 'jump', 'aria-label': `Go to the start of ${p.name}`, onclick: () => goTo(dayNumber(p.start) - 1, true) }, '←');
    const next = h('button', {
      class: 'jump',
      'aria-label': `Go to the end of ${p.name}`,
      onclick: () => goTo(dayNumber(p.end) + 2 - (scroller.clientWidth - nameWidth()) / dw(), true),
    }, '→');
    const wire = up && h('i', { class: `wire s-${up.p.stage} ${lit[0] ? 'lit' : ''}` });
    const trunk = up && h('i', { class: `trunk s-${up.p.stage} ${lit[1] ? 'lit' : ''}`, hidden: isLast });
    const r = { p, bar, back, next, up, wire, trunk, dates, depth, label: bar.querySelector('.label') };
    rows.push(r);
    r.el = h('div', { class: `tl-row ${up ? 'sub' : ''} ${up && !p.parent_id ? 'of-client' : ''} ${depth > 1 ? 'deep' : ''} ${archived ? 'archived' : ''}`, data: { depth: String(depth) }, oncontextmenu: (e) => rightClick(e, p) },
      h('div', { class: `tl-name s-${p.stage}`, onpointerdown: canMove && ((e) => startLift(e, p, r)) },
        canMove && h('i', { class: 'row-grip', title: 'Drag to move', 'aria-hidden': 'true' }, icon('grip')), toggle,
        (client || p.icon) && h('span', { class: 'row-icon' }, client ? clientMark(p) : pageIcon(p.icon)),
        h('button', { class: 'name', title: p.name, onclick: () => open(p) }, p.name),
        p.comments > 0 && h('span', { class: 'talk-count', title: 'Comments' }, icon('comment'), String(p.comments)),
        canEdit && !p.parent_id && !client && h('button', {
          class: 'to-archive', title: archived ? 'Restore from archive' : 'Archive', 'aria-label': `${archived ? 'Restore' : 'Archive'} ${p.name}`,
          onclick: () => change(p, { archived: !archived }),
        }, icon(archived ? 'restore' : 'archive'))),
      past && pass(past), trunk, wire, bar, back, next);
    return r;
  }

  const pass = ({ up, lit }) => {
    const el = h('i', { class: `trunk s-${up.p.stage} ${lit ? 'lit' : ''}` });
    passing.push({ el, up });
    return el;
  };

  // Pointing at this row shows where the new sub-item would go, and a click puts it there.
  function newSubRow(p, up, empty, past) {
    let day = null;
    const ghost = h('i', { class: 'ghost', hidden: true });
    const wire = h('i', { class: `wire tall ${empty ? 'only' : ''}`, hidden: true });
    const hide = () => { day = null; ghost.hidden = wire.hidden = true; };
    const point = (e) => {
      if (e.pointerType !== 'mouse' || e.target.closest('.tl-name')) { hide(); return; }
      const x = e.clientX - inner.getBoundingClientRect().left - nameWidth();
      day = addDays(p.start, first + Math.floor(x / dw()) - dayNumber(p.start));
      place(ghost, day, addDays(day, SUB_DAYS - 1));
      const from = parseFloat(up.bar.style.left) + TRUNK;
      const gap = parseFloat(ghost.style.left) - 2 - from;
      wire.style.left = `${from}px`;
      wire.style.width = `${Math.max(0, gap)}px`;
      ghost.hidden = false;
      wire.hidden = gap < 8;
    };
    const now = today();
    return h('div', {
      class: `tl-row new-sub ${up.depth ? 'deep' : ''}`, data: { depth: String(up.depth + 1) },
      onpointermove: point,
      onpointerleave: hide,
      // Works out the day again: a redraw under a resting mouse makes a new row that has not seen it move.
      onclick: (e) => { point(e); if (day) create(p, day); },
    }, h('div', { class: 'tl-name plain' }, h('button', {
      class: 'name muted',
      onclick: (e) => { e.stopPropagation(); create(p, isClient(p) || (now >= p.start && now <= p.end) ? now : p.start); },
    }, isClient(p) ? '+ New project' : '+ New sub-item')), past && pass(past), wire, ghost);
  }

  const visible = (p) => !view.hidden.has(p.stage);

  function draw() {
    const now = today();
    // The archive only makes the timeline longer while it is open.
    const away = new Set(projects.filter((p) => p.archived).map((p) => p.id));
    const inUse = projects.filter((p) => view.archive || !away.has(p.parent_id ?? p.id));
    const starts = inUse.map((p) => p.start).concat(now, clients.map((c) => c.from_day).filter(Boolean)).sort();
    const ends = inUse.map((p) => p.end).concat(now, clients.map((c) => c.to_day).filter(Boolean)).sort();
    first = dayNumber(starts[0]) - 60;
    last = dayNumber(ends.at(-1)) + 180;
    // The light on the bars goes on where it was, also when everything is drawn again.
    inner.style.setProperty('--beat', `${-Math.round(performance.now() % 3000)}ms`);
    inner.style.setProperty('--days', `${(last - first + 1) * dw()}px`);
    rows = [];
    passing = [];
    const kids = Map.groupBy(projects.filter((p) => p.parent_id), (p) => p.parent_id);
    const q = view.search.trim().toLowerCase();
    const out = [];
    const named = new Map(clients.map((c) => [c.id, c.name]));
    const shown = projects.filter((p) => {
      if (p.parent_id || !visible(p)) return false;
      const family = [p, ...(kids.get(p.id) || [])];
      if (q && named.get(p.client_id)?.toLowerCase().includes(q)) return !view.mine || family.some((x) => x.lead_id === me.id || x.members.includes(me.id));
      return (!view.mine || family.some((x) => x.lead_id === me.id || x.members.includes(me.id))) && (!q || family.some((x) => x.name.toLowerCase().includes(q)));
    });
    const litOf = (p, children) => children.map((c) => !p.archived && (c.stage === 'done' || (c.stage !== 'not_started' && c.start <= now)));
    const add = (p, over = null, isLast = false, lit = []) => {
      const children = isClient(p) ? shown.filter((x) => x.client_id === p.id && !x.archived) : kids.get(p.id) || [];
      const up = row(p, children, over, isLast, lit);
      const past = over && !isLast ? { up: over, lit: lit[1] } : null;
      out.push(up.el);
      const at = out.length;
      if (view.open.has(p.id)) {
        const reached = litOf(p, children);
        children.forEach((c, i) => {
          const last = i === children.length - 1;
          const line = [reached[i], reached.includes(true, i + 1)];
          if (isClient(p)) add(c, up, last, line); else out.push(row(c, [], up, last, line, past).el);
        });
        if (canEdit && !p.archived) {
          out.push(newSubRow(p, up, !children.length, past));
        } else if (!children.length) {
          out.push(h('div', { class: `tl-row sub ${over ? 'deep' : ''}`, data: { depth: String(up.depth + 1) } }, h('div', { class: 'tl-name plain muted' }, 'No sub-items'), past && pass(past)));
        }
        if (unfolding === p.id) {
          for (const n of out.slice(at)) n.classList.add('unfold');
          for (const t of up.el.querySelectorAll('.twist')) t.classList.add('turn');
        }
      }
    };
    // A client's size and stage come from all its projects, also those that are filtered out.
    const byClient = Map.groupBy(projects.filter((p) => p.client_id && !p.parent_id && !p.archived), (p) => p.client_id);
    const listed = new Map(shown.filter((p) => !p.archived).map((p) => [p.id, p]));
    for (const id of order) {
      const c = byClient.has(id) && clients.find((x) => x.id === id);
      if (c) { if (byClient.get(id).some((p) => listed.has(p.id))) add(asProject(c, byClient.get(id))); } else if (listed.has(id)) add(listed.get(id));
    }
    const none = !rows.length;
    if (canEdit) {
      out.push(h('div', { class: 'tl-row' }, h('div', { class: 'tl-name plain' },
        h('button', { class: 'name muted', onclick: () => create(null) }, '+ New'))));
    }
    if (canEdit || away.size) {
      // Last finished first.
      const list = shown.filter((p) => p.archived).sort((a, b) => b.end.localeCompare(a.end) || b.id - a.id);
      out.push(h('div', { class: 'tl-row archive-row' }, h('button', { class: `archive-tab ${away.size ? '' : 'bare'}`, 'aria-expanded': String(view.archive), onclick: flipArchive },
        icon('archive'), h('span', { class: 'grow' }, 'Archive'), h('span', { class: 'small' }, String(list.length)), icon('down'))));
      const at = out.length;
      if (view.archive) {
        for (const p of list) add(p);
        if (!list.length) {
          out.push(h('div', { class: 'tl-row' }, h('div', { class: 'tl-name plain' },
            h('span', { class: 'name muted none-here' }, away.size ? 'None match these filters' : 'Nothing here yet'))));
        }
      }
      if (unrolling) for (const n of out.slice(at)) n.classList.add('unfold');
    }
    if (trashed) {
      out.push(h('div', { class: 'tl-row trash-tab-row' }, h('button', { class: 'archive-tab', onclick: () => openTrash({ me, onChange: () => attempt(load) }) },
        icon('trash'), h('span', { class: 'grow' }, 'Trash'), h('span', { class: 'small' }, String(trashed)), icon('right'))));
    }
    body.replaceChildren(...out);
    empty.hidden = !none || view.archive;
    empty.textContent = projects.some((p) => !p.parent_id && !p.archived) ? 'No projects match these filters.'
      : away.size ? 'All projects are in the archive.'
      : canEdit ? 'No projects yet. Click New to add the first one.' : 'No projects yet.';
    if (!scroller.clientWidth) return;
    for (const r of rows) { place(r.bar, r.p.start, r.p.end); fill(r.bar, r.p.stage, r.p.start, r.p.end); }
    // Where the name starts in its bar, to change its color right where the fill ends.
    const names = rows.map((r) => r.label.querySelector('.what').offsetLeft);
    rows.forEach((r, i) => r.bar.style.setProperty('--what', `${names[i]}px`));
    placeWires();
    goTo(view.leftDay ?? dayNumber(now) - Math.round(280 / dw()));
    scroller.scrollTop = view.top;
    drawVisible();
    grow();
  }

  async function load() {
    if (dragging) { missed = true; return; }
    const [line, u, t] = await Promise.all([api('GET', '/timeline'), api('GET', '/users'), canEdit ? api('GET', '/trash') : []]);
    if (dragging) { missed = true; return; }
    ({ projects, clients, top: order } = line);
    trashed = t.length;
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
      keep(me);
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
            keep(me);
            draw();
          },
        }, label);
        return chip;
      })),
      h('label', { class: 'check' }, h('input', {
        type: 'checkbox', checked: view.mine, onchange: (e) => { view.mine = e.target.checked; keep(me); draw(); },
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
  box.addEventListener('shown', () => { growing = { at: performance.now() }; draw(); });
  await load();
  if (args[0]) box.addEventListener('shown', () => openCard(Number(args[0]), { me, onChange: load }), { once: true });
  return load;
}
