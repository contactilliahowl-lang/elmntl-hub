// What a client pays for one month: every project with a price of its own, the other work, and the total.
import { api, attempt, h, money, monthName, num, swap } from './util.js';
import { atMouse, closePop, icon, pageIcon, pop } from './pop.js';
import { openCard } from './card.js';
import { clientMark } from './client.js';
import { choosePill } from './months.js';
import { STATUSES, chooseMethod, methodPill, statusPill } from './paid.js';

export const invoiceHash = (client, month, earned = '') => `#/client/${client}/invoice/${month}${earned ? '/earnings' : ''}`;
// The calculation of one line. earned is the month in Earnings to go back to.
export async function openLine({ client, month, id, other, earned = '' }) {
  const made = await attempt(() => (other ? api('POST', `/clients/${client}/months/${month}/quote`) : api('POST', `/projects/${id}/quote`, { month })));
  if (made) location.hash = `#/client/${client}/calculation/${made.id}${earned ? `/${earned}` : ''}`;
}
export async function openMonthReport(client, month) {
  const made = await attempt(() => api('POST', `/clients/${client}/months`, { month }));
  if (made) location.hash = `#/client/${client}/reports/${made.id}`;
}
// The right button on a line.
export const lineMenu = (e, name, calculate, look) => {
  if (e.target.closest('input')) return; // a field keeps its own menu, to paste
  e.preventDefault();
  const item = (picture, label, run) => h('button', { class: 'pop-item', onclick: () => { closePop(); run(); } }, icon(picture), label);
  pop(atMouse(e), () => h('div', { class: 'pop-list' }, item('list', 'Open calculation', calculate), look && item('file', 'View project', look)), { label: name });
};

export async function showInvoice(box, { me, client, month, earned, addProject }) {
  const owner = me.role === 'owner';
  const page = h('div', { class: 'hub' });
  box.append(page);
  const load = async () => draw(await api('GET', `/clients/${client}/months/${month}`));
  const pay = (change) => attempt(async () => { await api('PUT', `/clients/${client}/months/${month}/money`, change); await load(); });

  function draw(now) {
    const cents = (n, strong) => h('td', { class: `num${strong ? ' strong' : ''}` }, n ? h('span', { class: n < 0 ? 'loss' : '' }, money(n)) : h('span', { class: 'muted' }, '$0'));
    const hours = (n) => h('td', { class: 'num' }, n ? `${num(n)}h` : h('span', { class: 'muted' }, '–'));
    const sums = (m) => [cents(m.budget), cents(m.people + m.tax), cents(m.extra), cents(m.profit, true)];
    const priced = now.projects.filter((p) => !p.calculated && !p.counts);
    const later = now.projects.filter((p) => !p.calculated && p.counts);
    const other = now.projects.find((p) => p.calculated && (p.hours || p.money || p.costs?.length));
    const all = [...priced, ...(other ? [other] : [])];
    const total = (key) => all.reduce((s, p) => s + (p.money?.[key] ?? 0), 0);
    const line = (p) => {
      const calculate = () => openLine({ client, month, id: p.id, other: p.calculated });
      return h('tr', { onclick: calculate, oncontextmenu: (e) => lineMenu(e, p.name, calculate, !p.calculated && (() => openCard(p.id, { me, onChange: load }))) },
        h('td', {}, h('button', { class: 'month-name', data: { key: `l${p.id}` } }, p.calculated ? icon('list') : pageIcon(p.icon), h('span', { class: 'cut' }, p.calculated ? 'Other work' : p.name))),
        hours(p.hours), owner && sums(p.money ?? { budget: 0, people: 0, tax: 0, extra: 0, profit: 0 }));
    };
    const prop = (label, value) => h('div', { class: 'peek-prop' }, h('span', { class: 'prop-label' }, label), h('div', { class: 'value' }, value));

    swap(page,
      h('a', { class: 'link quote-back', href: earned ? `#/earnings/${month}` : `#/client/${client}/reports` }, earned ? `‹ Earnings, ${monthName(month)}` : '‹ Monthly reports'),
      h('div', { class: 'report-head' }, h('h1', { class: 'quote-month' }, clientMark({ id: client, ...now.client }), h('span', {}, `${now.client.name} - ${monthName(month)}`)),
        h('button', { class: 'btn quote-link', onclick: () => openMonthReport(client, month) }, icon('note'), 'Report')),
      owner && all.length > 0 && h('div', { class: 'invoice-props' },
        prop('Status', h('button', { class: 'pill-button', 'aria-label': 'Status of the invoice', onclick: (e) => choosePill(e.currentTarget, {
          list: Object.keys(STATUSES), now: now.invoice.status, look: statusPill, label: 'Status', save: (status) => pay({ status }),
        }) }, statusPill(now.invoice.status))),
        prop('Payment method', h('button', { class: 'pill-button', 'aria-label': 'Payment method of the invoice', onclick: (e) => chooseMethod(e.currentTarget, { now: now.invoice.method, used: now.methods, save: (method) => pay({ method }) }) },
          now.invoice.method ? methodPill(now.invoice.method) : h('span', { class: 'empty-value' }, 'Empty')))),
      h('div', { class: 'table-wrap' }, h('table', { class: `hub-table invoice${owner ? ' paid' : ''}` },
        h('thead', {}, h('tr', {}, h('th', {}, 'Project'), h('th', { class: 'num' }, 'Hours'),
          owner && ['Client pays', 'Cost', 'Extra costs', 'Profit'].map((x) => h('th', { class: 'num' }, x)))),
        h('tbody', {}, all.map(line),
          later.map((p) => h('tr', { class: 'later', onclick: () => openLine({ client, month: p.counts.month ?? month, id: p.id }) },
            h('td', {}, h('button', { class: 'month-name' }, pageIcon(p.icon), h('span', { class: 'cut' }, p.name), !owner && p.counts.month && h('span', { class: 'cut muted' }, `counts in ${monthName(p.counts.month)}`))), hours(p.hours),
            owner && h('td', { class: 'muted', colSpan: 4 }, p.counts.month ? `Still running, counts in ${monthName(p.counts.month)}` : '')))),
        h('tfoot', {}, h('tr', { class: 'invoice-total' }, h('td', {}, 'Total'), hours(all.reduce((s, p) => s + Math.round(p.hours * 100), 0) / 100),
          owner && sums({ budget: total('budget'), people: total('people'), tax: total('tax'), extra: total('extra'), profit: total('profit') }))))),
      h('button', { class: 'new-line', onclick: (e) => addProject(e, load) }, icon('plus'), 'Add project'),
      !other && h('button', { class: 'new-line', title: 'Work in this month that belongs to none of the projects', onclick: () => openLine({ client, month, other: true }) }, icon('plus'), 'Other work'));
  }
  await load();
  return load;
}
