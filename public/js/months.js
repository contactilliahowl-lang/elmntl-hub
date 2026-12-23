// Parts that Reports and Earnings share: table fields, the month picker and the status menu.
import { MONTHS, attempt, fromDayNumber, h, money, monthName, motion, parseNumber, shiftMonth, showDate, thisMonth, toast, today } from './util.js';
import { closePop, icon, pop, popIsOpen } from './pop.js';

// A text field in a table that saves when you leave it.
export function textCell({ value, key, label, placeholder, save, maxLength }) {
  let saved = value;
  const el = h('input', {
    type: 'text', defaultValue: value, placeholder, 'aria-label': label, title: value, maxLength, data: { key }, autocomplete: 'off',
    onkeydown: (e) => { if (e.key === 'Enter') el.blur(); },
    onchange: async () => {
      const v = el.value.trim();
      if (v === saved) return;
      const before = saved;
      saved = v;
      if (await attempt(() => save(v)) === undefined) saved = before; // (what was typed stays, to try again)
    },
  });
  return el;
}

// Shows $600.00, and turns into a plain number while you type in it.
export function moneyCell({ cents, key, label, save }) {
  let saved = cents;
  const shown = () => (saved ? money(saved) : '');
  const centsOf = () => Math.round(parseNumber(el.value) * 100);
  const el = h('input', {
    type: 'text', inputMode: 'decimal', class: 'num', defaultValue: shown(), placeholder: '$0', 'aria-label': label, data: { key }, autocomplete: 'off',
    onfocus: () => {
      if (el.value !== el.defaultValue) return;
      el.value = el.defaultValue = saved ? String(saved / 100) : '';
      el.select();
    },
    onblur: () => { if (centsOf() === saved) el.value = el.defaultValue = shown(); },
    onkeydown: (e) => { if (e.key === 'Enter') el.blur(); },
    onchange: async () => {
      const n = centsOf();
      if (n === saved) return;
      if (Number.isNaN(n)) { toast('Type a number.', 'error'); el.value = el.defaultValue = shown(); return; }
      const before = saved;
      saved = n;
      if (await attempt(() => save(n / 100)) === undefined) saved = before;
      el.value = el.defaultValue = shown();
    },
  });
  return el;
}

// months: the ones already in the list. pick(month, there) opens or adds one.
// The open month slides in from the right, and slides out still showing what it had.
export function showSide(box, right, month) {
  box.classList.toggle('with-side', !!month);
  right.inert = !month;
  if (month) {
    clearTimeout(right.going);
    right.going = null;
    right.hidden = false;
    const other = right.dataset.month && right.dataset.month !== month;
    if (other) right.lastElementChild.classList.add('appear');
    right.dataset.month = month;
  } else if (!right.hidden) {
    right.going ??= setTimeout(() => {
      right.going = null;
      right.hidden = true;
      right.replaceChildren();
      delete right.dataset.month;
    }, motion());
  }
}

// Puts the list and the panel at its right on the page. A click on free space in the list closes the panel, and its
// left edge can be dragged. The width is kept in this browser under name, as a share of the page.
const [LEAST_SIDE, LEAST_LIST] = [420, 340];
let hadPop = false; // that click only closes the pop-up
window.addEventListener('pointerdown', () => { hadPop = popIsOpen(); }, true);
export function sideLayout(name, left, right, close) {
  const key = `side:${name}`;
  const edge = h('div', { class: 'side-edge', title: 'Drag to change the width. Double-click to reset.' });
  const split = h('div', { class: 'report-split' }, left, right, edge);
  let share = Number(localStorage.getItem(key)) || null;
  const use = () => {
    const all = split.clientWidth;
    if (!all) return;
    if (share) split.style.setProperty('--wide', String(Math.min(100 - LEAST_LIST / all * 100, Math.max(LEAST_SIDE / all * 100, share))));
    else split.style.removeProperty('--wide');
  };
  new ResizeObserver(use).observe(split);
  left.addEventListener('click', (e) => {
    if (hadPop || right.inert || e.target.closest('table, button, a, input') || !getSelection().isCollapsed) return;
    close();
  });
  edge.addEventListener('dblclick', () => { share = null; localStorage.removeItem(key); use(); });
  edge.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault();
    edge.setPointerCapture(e.pointerId);
    const start = right.getBoundingClientRect().width;
    let moved = false;
    const move = (ev) => {
      if (!moved && Math.abs(ev.clientX - e.clientX) < 3) return;
      moved = true;
      const all = split.clientWidth;
      share = Math.min(all - LEAST_LIST, Math.max(LEAST_SIDE, start + e.clientX - ev.clientX)) / all * 100;
      use();
    };
    const stop = () => {
      edge.removeEventListener('pointermove', move);
      edge.removeEventListener('lostpointercapture', stop);
      document.body.classList.remove('sizing');
      if (moved) localStorage.setItem(key, share.toFixed(2));
    };
    edge.addEventListener('pointermove', move);
    edge.addEventListener('lostpointercapture', stop);
    document.body.classList.add('sizing');
  });
  return split;
}

// extra: something to show under the months. hint: what pointing at one says.
export function chooseMonth(anchor, { months, name, pick, extra, hint }) {
  let year = Number((months[0]?.month ?? thisMonth()).slice(0, 4));
  pop(anchor, (draw) => h('div', { class: 'month-pick' },
    h('div', { class: 'cal-top' },
      h('button', { class: 'tool', 'aria-label': 'Previous year', onclick: () => { year--; draw(); } }, '‹'),
      h('b', { class: 'grow' }, String(year)),
      h('button', { class: 'tool', 'aria-label': 'Next year', onclick: () => { year++; draw(); } }, '›')),
    h('div', { class: 'month-grid' }, MONTHS.map((label, i) => {
      const m = `${year}-${String(i + 1).padStart(2, '0')}`;
      const there = months.some((x) => x.month === m);
      return h('button', {
        class: there ? 'there' : '', title: hint ? hint(m) : there ? 'Already in the list, opens it' : `Add ${name(m)}`, onclick: () => pick(m, there),
      }, label.slice(0, 3));
    })), extra), { label: 'Choose a month' });
}

// Lets people drag the column edges of a table. The widths are kept in this browser under name.
// A double click on an edge puts all columns back.
// fit: the table is always as wide as its place, so a column takes its width from the next one.
const NARROWEST = 50;
const onScreen = new Map(); // name -> sets the widths of the table that is on the page now
export function sizable(name, table, { fit } = {}) {
  const key = `columns:${name}`;
  const heads = [...table.tHead.rows[0].cells];
  const use = (widths) => {
    table.classList.toggle('sized', !!widths);
    const all = widths?.reduce((sum, w) => sum + w, 0);
    heads.forEach((th, i) => { th.style.width = !widths ? '' : fit ? `${widths[i] / all * 100}%` : `${widths[i]}px`; });
    table.style.width = widths && !fit ? `${all}px` : '';
  };
  onScreen.set(name, use);
  // The page can be drawn again in the middle of a drag, so this never holds on to one table.
  const show = (widths) => onScreen.get(name)(widths);
  const keep = (widths) => { try { if (widths) localStorage.setItem(key, JSON.stringify(widths)); else localStorage.removeItem(key); } catch { /* storage is off */ } };
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(saved) && saved.length === heads.length && saved.every((w) => w >= NARROWEST && w < 5000)) use(saved);
  } catch { /* nothing usable was kept */ }
  heads.forEach((th, i) => {
    if (fit && i === heads.length - 1) return; // nothing after it to take from
    const edge = h('span', { class: 'col-edge', title: 'Drag to change the width. Double-click to reset.' });
    edge.addEventListener('dblclick', () => { show(null); keep(null); });
    edge.addEventListener('pointerdown', (e) => {
      if (e.button) return;
      e.preventDefault();
      const start = heads.map((x) => Math.max(NARROWEST, Math.round(x.getBoundingClientRect().width)));
      let widths = null;
      const move = (ev) => {
        let by = Math.round(ev.clientX - e.clientX);
        if (!widths && Math.abs(by) < 3) return; // only a click
        if (fit) by = Math.max(NARROWEST - start[i], Math.min(start[i + 1] - NARROWEST, by));
        widths = start.map((w, n) => (fit && n === i + 1 ? w - by : n === i ? Math.min(4000, Math.max(NARROWEST, w + by)) : w));
        show(widths);
      };
      const stop = () => {
        for (const type of ['pointerup', 'pointercancel']) document.removeEventListener(type, stop);
        document.removeEventListener('pointermove', move);
        document.body.classList.remove('sizing');
        if (widths) { show(widths); keep(widths); }
      };
      document.addEventListener('pointermove', move);
      for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, stop);
      document.body.classList.add('sizing');
    });
    th.append(edge);
  });
  return table;
}

// A calendar for one day. day is the chosen one, or null. month is what it opens at.
export function chooseDay(anchor, { day, month, pick, label, extra }) {
  let at = month;
  pop(anchor, (draw) => {
    const [y, m] = at.split('-').map(Number);
    const first = Date.UTC(y, m - 1, 1) / 86400000;
    const from = first - ((new Date(first * 86400000).getUTCDay() + 6) % 7);
    const go = (n) => () => { at = shiftMonth(at, n); draw(); };
    return h('div', { class: 'cal' },
      h('div', { class: 'cal-top' }, h('b', { class: 'grow' }, monthName(at)),
        h('button', { class: 'tool', 'aria-label': 'Earlier month', onclick: go(-1) }, icon('left')), h('button', { class: 'tool', 'aria-label': 'Later month', onclick: go(1) }, icon('right'))),
      h('div', { class: 'cal-grid' }, ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => h('span', { class: 'muted small' }, d)),
        Array.from({ length: 42 }, (_, n) => {
          const d = fromDayNumber(from + n);
          return h('button', {
            class: `day ${d === day ? 'edge-day' : ''} ${d.slice(0, 7) === at ? '' : 'out'} ${d === today() ? 'now' : ''}`, 'aria-label': showDate(d),
            onclick: () => { closePop(); pick(d); },
          }, String(Number(d.slice(8))));
        })), extra);
  }, { label });
}

export function choosePill(anchor, { list, now, save, look, label }) {
  pop(anchor, () => list.map((s) => h('button', {
    class: 'pop-item', onclick: () => { closePop(); if (s !== now) attempt(() => save(s)); },
  }, look(s), h('span', { class: 'grow' }), s === now && icon('todo'))), { label });
}
