import { api, attempt, dialog, h, money, monthName, swap, thisMonth } from './util.js';
import { closePop, icon } from './pop.js';
import { chooseMonth, moneyCell, textCell } from './months.js';

// What the studio pays every month. Earnings counts the total in each month.
export async function showSubs(box) {
  let list = [];
  const load = async () => { list = await api('GET', '/subscriptions'); draw(); };
  const change = async (method, path, body) => { const done = await api(method, `/subscriptions${path}`, body); await attempt(load); return done; };
  const add = () => attempt(async () => {
    const { id } = await change('POST', '', {});
    box.querySelector(`[data-key="n${id}"]`)?.focus();
  });
  const pick = (e, s, key, extra) => chooseMonth(e.currentTarget, {
    months: s[key] ? [{ month: s[key] }] : [], name: monthName, extra, hint: monthName,
    pick: (m) => { closePop(); attempt(() => change('PATCH', `/${s.id}`, { [key]: m })); },
  });
  const remove = (s) => dialog({
    title: `Delete ${s.name || 'this subscription'}?`,
    text: 'It also disappears from past months in Earnings. If you only stopped paying for it, set its last month instead.',
    action: 'Delete', danger: true, onsubmit: () => change('DELETE', `/${s.id}`),
  });

  function draw() {
    const now = thisMonth();
    const counts = (s) => s.start <= now && (!s.end || s.end >= now);
    const label = (s) => s.name || 'this subscription';
    swap(box,
      h('div', { class: 'report-head' }, h('h1', {}, 'Subscriptions'), h('button', { class: 'btn primary', onclick: add }, 'New')),
      h('p', { class: 'muted' }, 'What the studio pays every month. The total is counted in Earnings, under Studio costs.'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'tasks subs' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', { class: 'num' }, 'Price per month'), h('th', {}, 'First month'), h('th', {}, 'Last month'))),
        h('tbody', {}, list.map((s) => h('tr', { class: counts(s) ? '' : 'later' },
          h('td', {}, h('div', { class: 'task-name' }, icon('file'),
            textCell({ value: s.name, key: `n${s.id}`, label: 'Subscription name', placeholder: 'Name', maxLength: 200, save: (v) => change('PATCH', `/${s.id}`, { name: v }) }),
            h('button', { class: 'tool', title: 'Delete', 'aria-label': `Delete ${label(s)}`, onclick: () => remove(s) }, icon('trash')))),
          h('td', { class: 'num', title: 'A new price counts from this month on' }, moneyCell({
            cents: s.cents, key: `p${s.id}`, label: `Price of ${label(s)} per month in dollars, from this month on`, save: (n) => change('PATCH', `/${s.id}`, { price: n }),
          })),
          h('td', {}, h('button', { class: 'month-cell', 'aria-label': `First month of ${label(s)}`, onclick: (e) => pick(e, s, 'start') }, monthName(s.start))),
          h('td', {}, h('button', {
            class: 'month-cell', 'aria-label': `Last month of ${label(s)}`,
            onclick: (e) => pick(e, s, 'end', s.end && h('button', {
              class: 'pop-item', onclick: () => { closePop(); attempt(() => change('PATCH', `/${s.id}`, { end: null })); },
            }, 'Still paying')),
          }, s.end ? monthName(s.end) : h('span', { class: 'muted' }, 'Still paying')))))),
        h('tfoot', {},
          h('tr', {}, h('td', { colSpan: 4 }, h('button', { class: 'new-line', onclick: add }, icon('plus'), 'New subscription'))),
          h('tr', { class: 'sums' }, h('td', {}, h('small', {}, 'THIS MONTH')),
            h('td', { class: 'num' }, money(list.filter(counts).reduce((sum, s) => sum + s.cents, 0))), h('td', { colSpan: 2 }))))));
  }

  await load();
  return load;
}
