// What a client's month comes to, at the end of its report. The numbers are written in the invoice, and are the same as in Earnings
// and in people's reports.
import { api, h, money, monthName, num, swap } from './util.js';
import { icon, pageIcon } from './pop.js';
import { invoiceHash } from './invoice.js';

export function createWork({ client, month }) {
  const el = h('section', { class: 'work' });
  let turn = 0;
  const load = async () => {
    const mine = ++turn;
    const now = await api('GET', `/clients/${client}/months/${month}`);
    if (mine === turn) draw(now);
  };
  const line = (picture, name, hours, cents, kind = '') => h('div', { class: `work-line ${kind}` }, picture, h('span', { class: 'grow cut' }, name),
    h('span', { class: 'muted' }, hours ? `${num(hours)}h` : ''), cents !== null && h('span', { class: 'work-money' }, money(cents)));

  function draw(now) {
    const done = now.projects.filter((p) => p.hours || p.money?.budget);
    const others = done.some((p) => !p.calculated); // projects of the client with numbers of their own this month
    const cents = (p) => (now.sees_all ? p.money?.budget ?? 0 : null);
    swap(el,
      ...(others ? done : []).map((p) => {
        const row = line(p.calculated ? icon('list') : pageIcon(p.icon), p.calculated ? 'Other work' : p.name, p.hours, cents(p));
        if (now.sees_all && !p.money && p.counts?.month) row.title = `What the client pays for it counts in ${monthName(p.counts.month)}, when it ends.`;
        return row;
      }),
      line(null, 'Total', done.reduce((s, p) => s + Math.round(p.hours * 100), 0) / 100, now.sees_all ? done.reduce((s, p) => s + cents(p), 0) : null, 'work-total'),
      now.meetings > 0 && h('p', { class: 'muted small work-note' }, `And ${num(now.meetings)}h of meetings.`),
      now.can_add ? h('div', {}, h('button', { class: 'btn', onclick: () => { location.hash = invoiceHash(client, month); } }, icon('list'), 'Open the invoice'))
        : h('p', { class: 'muted small work-note' }, 'You see the hours of the reports you can open.'));
  }
  return { el, load };
}
