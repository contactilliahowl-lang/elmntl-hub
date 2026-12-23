// The part of a client's monthly report that fills itself: hours from people's reports, meetings, extra costs and, for owners, the money
// from Earnings. A number changed here is changed there, because it is the same number.
import { api, attempt, h, money, monthName, num, numberInput, parseNumber, swap, toast } from './util.js';
import { closePop, icon, pageIcon, pop } from './pop.js';
import { teamOnly } from './assets.js';
import { STATUSES, statusPill } from './earnings.js';

export function createWork({ client, month, onChange }) {
  const el = h('section', { class: 'work' });
  let turn = 0;
  const load = async () => {
    const mine = ++turn;
    const now = await api('GET', `/clients/${client}/months/${month}`);
    if (mine === turn) draw(now);
  };
  const change = async (method, path, body) => {
    await api(method, path, body);
    await attempt(async () => { await load(); await onChange?.(); });
    return true;
  };

  const addCost = (e, p) => {
    const label = h('input', { placeholder: 'What for', 'aria-label': 'What for', maxLength: 200, autocomplete: 'off' });
    const amount = h('input', { placeholder: '$ 0', 'aria-label': 'Amount', inputMode: 'decimal', autocomplete: 'off' });
    const add = async () => {
      const n = parseNumber(amount.value);
      if (!label.value.trim()) { label.focus(); return; }
      if (!(n > 0)) { toast('Type a number.', 'error'); amount.focus(); return; }
      if (await attempt(() => change('POST', '/costs', { project_id: p.id, month, label: label.value.trim(), amount: n }))) closePop();
    };
    for (const x of [label, amount]) x.addEventListener('keydown', (k) => { if (k.key === 'Enter') add(); });
    pop(e.currentTarget, () => h('div', { class: 'link-form' }, label, amount, h('button', { class: 'btn primary wide', onclick: add }, 'Add extra cost')), { label: 'Extra cost' });
  };
  const chooseStatus = (e, p) => pop(e.currentTarget, () => h('div', { class: 'pop-list' }, Object.keys(STATUSES).map((s) => h('button', {
    class: 'pop-item', 'aria-pressed': String(s === p.money.status), onclick: () => { closePop(); attempt(() => change('PUT', `/projects/${p.id}/money`, { status: s, month })); },
  }, statusPill(s)))), { label: 'Status' });

  const line = (name, ...rest) => h('div', { class: 'work-line' }, h('span', { class: 'work-name cut' }, name), rest);
  const hoursOf = (n) => `${num(n)}h`;
  const sumCell = (label, content) => h('div', {}, h('span', { class: 'muted small' }, label), h('div', {}, content));
  const sums = (m, budget = money(m.budget)) => [
    sumCell('Client pays', budget), sumCell('People', money(m.people)), sumCell('Taxes', money(m.tax)), sumCell('Extra', money(m.extra)),
    sumCell('Profit', h('span', { class: m.profit < 0 ? 'loss' : 'gain' }, money(m.profit)))];

  function draw(now) {
    const block = (p) => h('div', { class: 'work-project' },
      h('div', { class: 'work-head' }, pageIcon(p.icon), h('span', { class: 'cut' }, p.name), p.team_only && teamOnly(), h('span', { class: 'work-hours' }, hoursOf(p.hours))),
      p.people.map((x) => line(x.name,
        x.can_edit ? h('span', { class: 'work-input' }, numberInput({
          value: x.hours, key: `h${p.id}-${x.id}`, label: `Hours of ${x.name} on ${p.name}`,
          save: (hours) => change('PUT', `/reports/${x.id}/${month}/hours`, { project_id: p.id, hours }),
        }), 'h') : h('span', { class: 'work-input', title: x.paid ? 'This month is paid already' : undefined }, hoursOf(x.hours)),
        h('span', { class: 'work-money muted' }, money(x.price)))),
      p.costs?.map((c) => line([c.label, c.by && h('span', { class: 'muted small' }, ` in ${c.by}’s report`)],
        h('span', { class: 'work-money' }, money(c.cents)),
        now.can_add && !c.by && h('button', { class: 'tool', title: 'Remove', 'aria-label': `Remove ${c.label}`, onclick: () => attempt(() => change('DELETE', `/costs/${c.id}`)) }, icon('close')))),
      now.can_add && h('button', { class: 'empty-button', onclick: (e) => addCost(e, p) }, icon('plus'), 'Extra cost'),
      p.money && h('div', { class: 'work-sums' },
        sums(p.money, numberInput({ value: p.money.budget / 100, key: `b${p.id}`, label: `Client pays for ${p.name}`, prefix: '$', save: (budget) => change('PUT', `/projects/${p.id}/budget`, { budget, month }) })),
        h('button', { class: 'main-value', 'aria-label': 'Payment status', onclick: (e) => chooseStatus(e, p) }, statusPill(p.money.status))),
      now.sees_all && !p.money && p.counts?.month && h('p', { class: 'muted small work-note' }, `Its budget counts in Earnings in ${monthName(p.counts.month)}, when it ends.`));
    const paid = now.projects.map((p) => p.money).filter(Boolean);
    const all = paid.reduce((s, m) => { for (const k of Object.keys(s)) s[k] += m[k]; return s; }, { budget: 0, people: 0, tax: 0, extra: 0, profit: 0 });
    swap(el,
      h('h2', { class: 'work-title' }, 'Hours of work'),
      now.projects.length ? h('div', { class: 'work-list' }, now.projects.map(block)) : h('p', { class: 'muted' }, 'No project of this client ran this month.'),
      h('a', { class: 'work-head work-meetings', href: `#/client/${client}/meetings` }, icon('note'), h('span', {}, 'Meetings'), h('span', { class: 'work-hours' }, hoursOf(now.meetings))),
      paid.length > 1 && h('div', { class: 'work-sums work-all' }, h('span', { class: 'work-title' }, 'All together'), sums(all)),
      h('p', { class: 'muted small work-note' }, now.sees_all ? 'These numbers come from people’s reports, Meeting notes and Earnings. What you change here changes there too.'
        : 'These numbers come from people’s reports and Meeting notes. You see the hours of the reports you can open.'));
  }
  return { el, load };
}
