import { api, attempt, dayNumber, dialog, h, money, monthName, shiftMonth, showDate, swap, thisMonth, today } from './util.js';
import { atMouse, closePop, icon } from './pop.js';
import { chooseDay, chooseMonth, choosePill, moneyCell, sizable, textCell } from './months.js';

const EVERY = [1, 3, 4, 6, 12];
const everyName = (n) => (n === 1 ? 'Month' : `${n} months`);
const monthCount = (month) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5));
// How many months after this one it is paid again. 0 when it is paid in this one.
const until = (s, month) => (month < s.start ? monthCount(s.start) - monthCount(month) : (s.every - ((monthCount(month) - monthCount(s.start)) % s.every)) % s.every);

// It renews on the same day of the month, or on the last day of a month that is too short.
const onDay = (month, day) => {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(Math.min(day, new Date(Date.UTC(y, m, 0)).getUTCDate())).padStart(2, '0')}`;
};
// The next renewal from today on, or null when there is none. It counts on from the date someone chose, if any.
export function renewal(sub, now) {
  const s = sub.renews ? { ...sub, start: sub.renews.slice(0, 7), day: Number(sub.renews.slice(8)) } : sub;
  if (!s.day) return null;
  let month = shiftMonth(now.slice(0, 7), until(s, now.slice(0, 7)));
  if (onDay(month, s.day) < now) month = shiftMonth(month, s.every);
  return s.end && month > s.end ? null : onDay(month, s.day);
}
const inDays = (n) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);

// What the studio pays again and again. Earnings counts each one in the months it is paid.
export const showSubs = (box) => subsPage(box, {
  url: '/subscriptions', title: 'Studio subscriptions', table: 'subscriptions',
  about: 'What the studio pays regularly. Earnings counts each one in the months it is paid, under Studio costs.',
  gone: 'It also disappears from past months in Earnings. If you only stopped paying for it, set its last month instead.',
});
// The same for one person, who is the only one to see it.
export const showMySubs = (box) => subsPage(box, {
  url: '/my/subscriptions', title: 'Personal subscriptions', table: 'my subscriptions',
  about: 'What you pay regularly yourself. Only you can see this list, and it changes nothing in reports or Earnings.',
  gone: 'If you only stopped paying for it, set its last month instead.',
});

async function subsPage(box, { url, title, table, about, gone }) {
  let list = [];
  const load = async () => { list = await api('GET', url); draw(); };
  const change = async (method, path, body) => { const done = await api(method, `${url}${path}`, body); await attempt(load); return done; };
  const add = () => attempt(async () => {
    const { id } = await change('POST', '', {});
    box.querySelector(`[data-key="n${id}"]`)?.focus();
  });
  const pickStart = (e, s) => chooseDay(e.currentTarget, {
    day: s.day && onDay(s.start, s.day), month: s.start, label: 'Start date', pick: (d) => attempt(() => change('PATCH', `/${s.id}`, { start: d })),
  });
  const pickRenewal = (e, s) => {
    const next = renewal(s, today());
    chooseDay(e.currentTarget, {
      day: next, month: (next || today()).slice(0, 7), label: 'Next renewal', pick: (d) => { if (d !== next) attempt(() => change('PATCH', `/${s.id}`, { renews: d })); },
      extra: s.renews && h('button', { class: 'pop-item', onclick: () => { closePop(); attempt(() => change('PATCH', `/${s.id}`, { renews: null })); } }, icon('restore'), 'Count from the start date'),
    });
  };
  const pickEvery = (anchor, s) => choosePill(anchor, {
    list: EVERY, now: s.every, label: 'Renews every', look: (n) => (n === 1 ? 'Every month' : `Every ${n} months`), save: (n) => change('PATCH', `/${s.id}`, { every: n }),
  });
  // A right click opens the menu where the mouse is.
  const rightClick = (e, s) => {
    e.preventDefault();
    pickEvery(atMouse(e), s);
  };
  const pickEnd = (e, s) => chooseMonth(e.currentTarget, {
    months: s.end ? [{ month: s.end }] : [], name: monthName, hint: monthName,
    extra: s.end && h('button', { class: 'pop-item', onclick: () => { closePop(); attempt(() => change('PATCH', `/${s.id}`, { end: null })); } }, 'Still paying'),
    pick: (m) => { closePop(); attempt(() => change('PATCH', `/${s.id}`, { end: m })); },
  });
  const ended = (s) => (s.day || s.renews ? !renewal(s, today()) : !!s.end && s.end < thisMonth());
  const renews = (s) => {
    const next = renewal(s, today());
    if (next) return [showDate(next), h('span', { class: 'muted small' }, ` ${inDays(dayNumber(next) - dayNumber(today()))}`)];
    return h('span', { class: 'muted' }, ended(s) ? 'Ended' : '–');
  };
  const remove = (s) => dialog({
    title: `Delete ${s.name || 'this subscription'}?`,
    text: gone,
    action: 'Delete', danger: true, onsubmit: () => change('DELETE', `/${s.id}`),
  });

  function draw() {
    const now = thisMonth();
    const counts = (s) => s.day && s.start <= now && (!s.end || s.end >= now);
    const label = (s) => s.name || 'this subscription';
    swap(box,
      h('div', { class: 'report-head' }, h('h1', {}, title), h('button', { class: 'btn primary', onclick: add }, 'New')),
      h('p', { class: 'muted' }, `${about} One without a start date isn't counted. Right-click a line to change how often it renews.`),
      h('div', { class: 'subs-wrap' }, sizable(table, h('table', { class: 'tasks subs' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', { class: 'num' }, 'Price'), h('th', {}, 'Every'), h('th', {}, 'Start date'), h('th', {}, 'Renews'), h('th', {}, 'Last month'))),
        h('tbody', {}, list.map((s) => h('tr', { class: counts(s) ? '' : 'later', oncontextmenu: (e) => rightClick(e, s) },
          h('td', {}, h('div', { class: 'task-name' }, icon('file'),
            textCell({ value: s.name, key: `n${s.id}`, label: 'Subscription name', placeholder: 'Name', maxLength: 200, save: (v) => change('PATCH', `/${s.id}`, { name: v }) }),
            h('button', { class: 'tool', title: 'Delete', 'aria-label': `Delete ${label(s)}`, onclick: () => remove(s) }, icon('trash')))),
          h('td', { class: 'num', title: 'A new price counts from this month on' }, moneyCell({
            cents: s.cents, key: `p${s.id}`, label: `Price of ${label(s)} in dollars each time it renews, from this month on`, save: (n) => change('PATCH', `/${s.id}`, { price: n }),
          })),
          h('td', {}, h('button', { class: 'month-cell', 'aria-label': `How often ${label(s)} renews`, onclick: (e) => pickEvery(e.currentTarget, s) }, everyName(s.every))),
          h('td', {}, h('button', { class: 'month-cell', 'aria-label': `Start date of ${label(s)}`, onclick: (e) => pickStart(e, s) }, s.day ? showDate(onDay(s.start, s.day)) : h('span', { class: 'muted' }, 'Choose the date'))),
          h('td', {}, ended(s) || !(s.day || s.renews) ? h('span', { class: 'renews' }, renews(s)) : h('button', { class: 'month-cell', 'aria-label': `Next renewal of ${label(s)}`, onclick: (e) => pickRenewal(e, s) }, renews(s))),
          h('td', {}, h('button', {
            class: 'month-cell', 'aria-label': `Last month of ${label(s)}`,
            onclick: (e) => pickEnd(e, s),
          }, s.end ? monthName(s.end) : h('span', { class: 'muted' }, 'Still paying')))))),
        h('tfoot', {},
          h('tr', {}, h('td', { colSpan: 6 }, h('button', { class: 'new-line', onclick: add }, icon('plus'), 'New subscription'))),
          h('tr', { class: 'sums' }, h('td', {}, h('small', {}, 'THIS MONTH')),
            h('td', { class: 'num' }, money(list.filter((s) => s.paid).reduce((sum, s) => sum + s.cents, 0))), h('td', { colSpan: 4 })))), { fit: true })));
  }

  await load();
  return load;
}
