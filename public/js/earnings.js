import { api, attempt, dayNumber, fadeOut, fromDayNumber, h, money, monthName, parseNumber, shiftMonth, swap, thisMonth, toast, today } from './util.js';
import { atMouse, closePop, icon, pageIcon, pop } from './pop.js';
import { newProject, openCard } from './card.js';
import { openFromEarnings } from './calculator.js';
import { createTalk } from './talk.js';
import { chooseMonth, choosePill, moneyCell, showSide, sideLayout, sizable } from './months.js';

const BALANCE_FROM = 2027; // the studio's balance adds up profits from this year on
const signed = (cents) => h('span', { class: cents < 0 ? 'loss' : '' }, money(cents));
export const STATUSES = { unfinished: ['Unfinished', 's-frozen'], waiting: ['Done & waiting', 's-in_review'], paid: ['Paid', 's-done'] };
export const statusPill = (s) => h('span', { class: `pill ${STATUSES[s][1]}` }, STATUSES[s][0]);
const METHODS = { Crypto: 'm-orange', FOP: 'm-purple', 'USD cash': 's-done', 'UAH cash': 's-done', PayPal: 's-in_progress' };
const methodPill = (m) => h('span', { class: `pill plain ${METHODS[m] || 's-not_started'}` }, h('span', { class: 'cut' }, m));

// Months on the left, the open month with its projects on the right.
export async function showEarnings(box, { me, args }) {
  box.classList.add('full', 'earn');
  let month = /^20\d{2}-(0[1-9]|1[0-2])$/.test(args[0] || '') ? args[0] : null;
  let months = [];
  let e = null; // the open month
  let talk = null;

  const left = h('div', { class: 'report-list' });
  const right = h('aside', { class: 'report-side', hidden: true, 'aria-label': 'Month' });
  box.append(sideLayout('earnings', left, right, () => open(month)));

  let turn = 0;
  const load = async () => {
    const mine = ++turn;
    const [list, one] = await Promise.all([api('GET', '/earnings/months'), month && api('GET', `/earnings/${month}`)]);
    if (mine !== turn) return; // another month was opened meanwhile
    months = list;
    e = one;
    draw();
  };
  const open = async (m) => {
    closePop();
    document.activeElement?.blur(); // saves what was being typed
    month = m === month ? null : m;
    talk = null;
    right.scrollTop = 0;
    const to = `#/earnings${month ? `/${month}` : ''}`;
    if (location.hash !== to) history.pushState(null, '', to);
    await attempt(load);
  };
  const change = async (method, path, body) => { await api(method, path, body); await attempt(load); return true; };

  const pickMonth = (ev) => chooseMonth(ev.currentTarget, {
    months, name: monthName,
    pick: async (m, there) => {
      if (!there && !await attempt(() => api('POST', '/earnings/months', { month: m }))) return;
      if (m === month) closePop(); else await open(m);
    },
  });

  function drawList() {
    const years = [...new Set(months.map((m) => m.month.slice(0, 4)))];
    const cells = ({ tax, ...x }, bold) => Object.entries({ ...x, people: x.people + tax }).filter(([k]) => ['budget', 'people', 'extra', 'profit'].includes(k)).map(([k, cents]) => h('td', { class: `num c-${k}${bold ? ' strong' : ''}` },
      cents ? signed(cents) : h('span', { class: 'muted' }, '–')));
    swap(left,
      h('div', { class: 'report-head' }, h('h1', {}, 'Studio Monthly Earnings')),
      h('div', { class: 'table-wrap' }, h('table', { class: 'months' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Month'), h('th', { class: 'num c-budget' }, 'Total budget'), h('th', { class: 'num c-people' }, 'Total cost'),
          h('th', { class: 'num c-extra' }, 'Total extra costs'), h('th', { class: 'num c-profit' }, 'Total profit'))),
        years.map((year) => {
          const list = months.filter((m) => m.month.startsWith(year));
          const sum = (k) => list.reduce((s, m) => s + m[k], 0);
          return h('tbody', {}, list.map((m) => h('tr', { class: m.month === month ? 'on' : '', onclick: () => open(m.month) },
            h('td', {}, h('button', {
              class: 'month-name', 'aria-expanded': String(m.month === month), data: { key: m.month }, onclick: (ev) => { ev.stopPropagation(); open(m.month); },
            }, pageIcon('i:money:yellow'), h('span', { class: 'grow' }, monthName(m.month)),
            h('span', { class: 'open-tag', 'aria-hidden': 'true' }, m.month === month ? 'CLOSE' : 'OPEN'))),
            cells(m))),
          h('tr', { class: 'year-sum' }, h('td', {}, `All of ${year}`), cells({ budget: sum('budget'), people: sum('people'), tax: sum('tax'), extra: sum('extra'), profit: sum('profit') }, true)));
        }))),
      h('button', { class: 'new-line', onclick: pickMonth }, icon('plus'), 'New month'),
      h('div', { class: 'balance' },
        h('span', { class: 'muted' }, 'Balance ', h('span', { class: 'small' }, `starting from ${BALANCE_FROM}`)),
        h('span', { class: 'balance-sum' }, signed(months.filter((m) => m.month >= `${BALANCE_FROM}-01`).reduce((s, m) => s + m.profit, 0)))));
  }

  function chooseMethod(ev, p) {
    const save = (m) => { closePop(); if (m !== p.method) attempt(() => change('PUT', `/projects/${p.id}/money`, { method: m })); };
    const list = [...new Set([...Object.keys(METHODS), ...e.methods])];
    const typed = h('input', {
      placeholder: 'Or type a new one', 'aria-label': 'New payment method', maxLength: 60,
      onkeydown: (k) => { if (k.key === 'Enter' && typed.value.trim()) save(typed.value.trim()); },
    });
    pop(ev.currentTarget, () => [typed, h('div', { class: 'pop-list' }, list.map((m) => h('button', { class: 'pop-item', onclick: () => save(m) },
      methodPill(m), h('span', { class: 'grow' }), m === p.method && icon('todo'))),
    p.method && h('button', { class: 'pop-item muted', onclick: () => save('') }, 'Clear'))], { label: 'Payment method' });
  }

  function projectCosts(p) {
    const shown = month;
    const list = h('div');
    const fill = async () => {
      const costs = await attempt(() => api('GET', `/projects/${p.id}/costs`));
      if (!costs) return;
      const [first, last] = [p.start.slice(0, 7), p.end.slice(0, 7)];
      const at = (m) => (m < first ? first : m > last ? last : m); // counted like this in server/money.js
      list.replaceChildren(costList(p.monthly ? costs.filter((c) => at(c.month) === shown) : costs, async () => { await fill(); await attempt(load); }, p.id, p.monthly ? shown : undefined));
    };
    const win = h('dialog', { onclose: () => fadeOut(win) }, h('h2', {}, `Extra costs, ${p.name}${p.monthly ? `, ${monthName(shown)}` : ''}`),
      h('p', { class: 'muted' }, 'Costs added in people\'s reports are counted too, but only listed there.'), list,
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => win.close() }, 'Close')));
    document.body.append(win);
    win.showModal();
    fill();
  }

  // A new project that ends in this month, so that it counts here.
  const addProject = () => newProject({
    me, onChange: load, start: month === thisMonth() ? today() : `${month}-01`, end: fromDayNumber(dayNumber(`${shiftMonth(month, 1)}-01`) - 1),
  });

  // A click opens the calculation, and the right button also offers the project.
  const openReport = async (p) => {
    const made = await attempt(() => api('POST', `/clients/${p.client}/months`, { month }));
    if (made) location.hash = `#/client/${p.client}/reports/${made.id}`;
  };
  const menuOf = (p) => (ev) => {
    if (ev.target.closest('input')) return; // a field keeps its own menu, to paste
    ev.preventDefault();
    const item = (picture, label, run) => h('button', { class: 'pop-item', onclick: () => { closePop(); run(); } }, icon(picture), label);
    pop(atMouse(ev), () => h('div', { class: 'pop-list' },
      item('list', 'Open calculation', () => openFromEarnings(p, month)),
      p.client ? item('note', 'View report', () => openReport(p)) : item('file', 'View project', () => openCard(p.id, { me, onChange: load }))), { label: p.name });
  };

  function drawMonth() {
    if (!month || !e) { showSide(box, right, null); return; }
    const t = e.totals;
    talk ??= createTalk({
      me,
      canSee: (u) => u.role === 'owner',
      post: (text) => attempt(() => change('POST', `/earnings/${month}/comments`, { text })),
      remove: (id) => change('DELETE', `/earning-comments/${id}`),
    });
    talk.draw(e.comments, `earnings/${month}`);
    const total = (label, cents, note) => h('div', { class: 'peek-prop' }, h('span', { class: 'prop-label' }, label),
      h('div', { class: 'value' }, signed(cents), note && h('span', { class: 'muted small' }, note)));
    const name = (p, tag) => h('button', { class: 'task-name', title: p.name, onclick: () => openFromEarnings(p, month) }, pageIcon(p.icon), h('span', { class: 'cut' }, p.name), tag);

    swap(right,
      h('div', { class: 'peek-top' },
        h('button', { class: 'tool', title: 'Close', 'aria-label': 'Close', onclick: () => open(month) }, '»'),
        h('button', { class: 'tool', title: 'Full page', 'aria-label': 'Full page', onclick: () => box.classList.toggle('side-full') }, icon('expand')),
        h('span', { class: 'grow' }),
        months.find((m) => m.month === month)?.can_remove && !e.comments.length && h('button', {
          class: 'tool', title: 'Remove this empty month', 'aria-label': 'Remove this empty month',
          onclick: () => attempt(async () => { await api('DELETE', `/earnings/months/${month}`); await open(month); }),
        }, icon('trash'))),
      h('div', { class: 'report-page' },
        h('div', { class: 'earn-icon' }, pageIcon('i:money:yellow')),
        h('h1', {}, monthName(month)),
        total('Total budget', t.budget),
        total('Total cost', t.people + t.tax, t.tax ? `${money(t.people)} people, ${money(t.tax)} taxes` : 'what people earned on these projects'),
        total('Total extra costs', t.extra + t.studio + t.subscriptions, t.studio + t.subscriptions > 0 && `${money(t.studio + t.subscriptions)} of it studio costs`),
        total('Total profit', t.profit),
        h('hr'),
        h('h3', {}, 'Projects'),
        h('div', { class: 'table-wrap' }, sizable('earnings', h('table', { class: 'tasks' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Project name'), h('th', { class: 'num' }, 'Budget'), h('th', { class: 'num' }, 'Cost'), h('th', { class: 'num' }, 'Extra costs'),
            h('th', { class: 'num' }, 'Profit'), h('th', {}, 'Payment method'), h('th', {}, 'Status'))),
          h('tbody', {},
            e.projects.map((p) => h('tr', { oncontextmenu: menuOf(p) },
              h('td', {}, name(p, p.monthly && h('span', { class: 'pay-tag', title: 'The client pays every month. A new budget counts from this month on.' }, 'Monthly'))),
              h('td', { class: 'num' }, moneyCell({
                cents: p.budget, key: `b${p.id}`, label: `Budget of ${p.name} in dollars${p.monthly ? ', from this month on' : ''}`,
                save: (n) => change('PUT', `/projects/${p.id}/budget`, { budget: n, month }),
              })),
              h('td', { class: 'num', title: p.tax ? `People ${money(p.people)}, taxes ${money(p.tax)}` : null }, money(p.people + p.tax)),
              h('td', { class: 'num' }, h('button', { class: 'link strong', title: 'See and add extra costs', 'aria-label': `Extra costs of ${p.name}`, onclick: () => projectCosts(p) }, money(p.extra))),
              h('td', { class: 'num strong' }, signed(p.profit)),
              h('td', {}, h('button', { class: 'pill-button', 'aria-label': `Payment method of ${p.name}`, onclick: (ev) => chooseMethod(ev, p) },
                p.method ? methodPill(p.method) : h('span', { class: 'empty-value' }, 'Empty'))),
              h('td', {}, h('button', {
                class: 'pill-button', 'aria-label': `Status of ${p.name}`,
                onclick: (ev) => choosePill(ev.currentTarget, {
                  list: Object.keys(STATUSES), now: p.status, look: statusPill, label: 'Status', save: (s) => change('PUT', `/projects/${p.id}/money`, { status: s, month }),
                }),
              }, statusPill(p.status))))),
            e.running.map((p) => h('tr', { class: 'later', oncontextmenu: menuOf(p) }, h('td', {}, name(p)),
              h('td', { colSpan: 6, class: 'muted' }, 'Still running, counts in ',
                h('button', { class: 'link', onclick: () => open(p.end.slice(0, 7)) }, monthName(p.end.slice(0, 7))))))),
          h('tfoot', {}, h('tr', {}, h('td', { colSpan: 7 }, h('button', { class: 'new-line', onclick: addProject }, icon('plus'), 'New project'))))))),
        h('section', { class: 'peek-part' }, h('h3', {}, 'Studio costs'),
          h('p', { class: 'muted small' }, 'Rent, software and other costs that belong to no single project.'),
          h('a', { class: 'subs-line', href: '#/subscriptions', title: 'Open the list' }, h('span', { class: 'grow' }, 'Subscriptions'), h('span', { class: 'num' }, money(t.subscriptions)), icon('right')),
          costList(e.studio, load, null, month)),
        talk.el));
    showSide(box, right, month);
  }

  function draw() { drawList(); drawMonth(); }

  await load();
  return load;
}

// Cost lines with an add row. projectId null means a studio cost of that month.
function costList(list, reload, projectId = null, month = thisMonth()) {
  const form = h('form', {
    class: 'add-line',
    onsubmit: async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(form));
      const amount = parseNumber(v.amount);
      if (!(amount > 0)) { toast('Type an amount.', 'error'); return; }
      const ok = await attempt(() => api('POST', '/costs', { label: v.label, amount, month, project_id: projectId }));
      if (ok) await reload();
    },
  },
  h('input', { name: 'label', placeholder: projectId ? 'Assets, fonts, travel' : 'Rent, software', 'aria-label': 'Cost name', required: true, maxLength: 200 }),
  h('input', { name: 'amount', class: 'num', placeholder: '$0', inputMode: 'decimal', 'aria-label': 'Amount in dollars', required: true, autocomplete: 'off' }),
  h('button', { class: 'btn', type: 'submit' }, 'Add'));
  return h('div', {}, h('ul', { class: 'plain-list' }, list.map((c) => h('li', {},
    h('span', { class: 'grow' }, c.label || 'No name', c.user_name && h('span', { class: 'muted small' }, `  ${c.user_name}'s report`)),
    h('span', { class: 'num' }, money(c.cents)),
    c.user_id ? h('span', { class: 'x-space' }) : h('button', {
      class: 'x', 'aria-label': `Remove ${c.label}`,
      onclick: async () => { if (await attempt(() => api('DELETE', `/costs/${c.id}`))) await reload(); },
    }, '×')))), form);
}
