// Parts that Reports and Earnings share: table fields, the month picker and the status menu.
import { MONTHS, attempt, fromDayNumber, h, money, monthName, motion, parseNumber, shiftMonth, showDate, thisMonth, toast, today } from './util.js';
import { closePop, icon, pop } from './pop.js';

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

// A calendar for one day. day is the chosen one, or null. month is what it opens at.
export function chooseDay(anchor, { day, month, pick, label }) {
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
        })));
  }, { label });
}

export function choosePill(anchor, { list, now, save, look, label }) {
  pop(anchor, () => list.map((s) => h('button', {
    class: 'pop-item', onclick: () => { closePop(); if (s !== now) attempt(() => save(s)); },
  }, look(s), h('span', { class: 'grow' }), s === now && icon('todo'))), { label });
}
