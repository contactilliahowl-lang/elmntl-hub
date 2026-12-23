import { api, attempt, dayNumber, fadeOut, fromDayNumber, h, money, monthName, parseNumber, shiftMonth, swap, thisMonth, toast, today } from './util.js';
import { atMouse, closePop, icon, pageIcon, pop } from './pop.js';
import { STATUSES, chooseMethod, methodPill, statusPill } from './paid.js';
import { invoiceHash, lineMenu, openLine, openMonthReport } from './invoice.js';
import { newProject, openCard } from './card.js';
import { clientMark } from './client.js';
import { openFromEarnings } from './calculator.js';
import { createTalk } from './talk.js';
import { chooseMonth, choosePill, moneyCell, showSide, sideLayout, sizable } from './months.js';

const BALANCE_FROM = 2027; // the studio's balance adds up profits from this year on
const signed = (cents) => h('span', { class: cents < 0 ? 'loss' : '' }, money(cents));

// Months on the left, the open month with its projects on the right.
export async function showEarnings(box, { me, args }) {
  box.classList.add('full', 'earn');
  let month = /^20\d{2}-(0[1-9]|1[0-2])$/.test(args[0] || '') ? args[0] : null;
  let months = [];
  let e = null; // the open month
  let talk = null;
  const unfolded = new Set(); // the invoices whose projects are shown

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

  // A click opens the calculation, and the right button also offers the project. A client's month opens as an invoice.
  const calculate = (p) => (p.client ? openLine({ client: p.client, month, id: p.id, other: p.other, earned: month }) : openFromEarnings(p, month));
  const menuOf = (p) => (ev) => lineMenu(ev, p.name, () => calculate(p), !p.other && (() => openCard(p.id, { me, onChange: load })));
  const invoiceMenu = (x) => (ev) => {
    ev.preventDefault();
    const item = (picture, label, run) => h('button', { class: 'pop-item', onclick: () => { closePop(); run(); } }, icon(picture), label);
    pop(atMouse(ev), () => h('div', { class: 'pop-list' },
      item('list', 'Open invoice', () => { location.hash = invoiceHash(x.client, month, true); }), item('note', 'View report', () => openMonthReport(x.client, month))), { label: x.name });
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
    const name = (p, tag) => h('button', { class: 'task-name', title: p.name, onclick: () => calculate(p) }, p.client && p.other ? icon('list') : pageIcon(p.icon), h('span', { class: 'cut' }, p.client && p.other ? 'Other work' : p.name), tag);
    const methodCell = (method, label, save) => h('td', {}, h('button', { class: 'pill-button', 'aria-label': `Payment method of ${label}`, onclick: (ev) => chooseMethod(ev.currentTarget, { now: method, used: e.methods, save: (m) => attempt(() => save(m)) }) },
      method ? methodPill(method) : h('span', { class: 'empty-value' }, 'Empty')));
    const statusCell = (status, label, save) => h('td', {}, h('button', {
      class: 'pill-button', 'aria-label': `Status of ${label}`,
      onclick: (ev) => choosePill(ev.currentTarget, { list: Object.keys(STATUSES), now: status, look: statusPill, label: 'Status', save }),
    }, statusPill(status)));
    const costCell = (x) => h('td', { class: 'num', title: x.tax ? `People ${money(x.people)}, taxes ${money(x.tax)}` : null }, money(x.people + x.tax));
    // One project. Inside an invoice it has no status and method: those are the invoice's.
    const projectRow = (p) => h('tr', { class: p.client ? 'inside' : '', oncontextmenu: menuOf(p) },
      h('td', {}, name(p, p.monthly && !p.client && h('span', { class: 'pay-tag', title: 'The client pays every month. A new budget counts from this month on.' }, 'Monthly'))),
      h('td', { class: 'num' }, moneyCell({
        cents: p.budget, key: `b${p.id}`, label: `Budget of ${p.name} in dollars${p.monthly ? ', from this month on' : ''}`,
        save: (n) => change('PUT', `/projects/${p.id}/budget`, { budget: n, month }),
      })),
      costCell(p),
      h('td', { class: 'num' }, h('button', { class: 'link strong', title: 'See and add extra costs', 'aria-label': `Extra costs of ${p.name}`, onclick: () => projectCosts(p) }, money(p.extra))),
      h('td', { class: 'num strong' }, signed(p.profit)),
      p.client ? h('td', { colSpan: 2 }) : [
        methodCell(p.method, p.name, (method) => change('PUT', `/projects/${p.id}/money`, { method })),
        statusCell(p.status, p.name, (status) => change('PUT', `/projects/${p.id}/money`, { status, month }))]);
    const invoiceRows = (x) => {
      const shown = unfolded.has(x.client);
      const title = `${x.name} - ${monthName(month)}`;
      const save = (body) => change('PUT', `/clients/${x.client}/months/${month}/money`, body);
      return [h('tr', { class: 'invoice-row', oncontextmenu: invoiceMenu(x) },
        h('td', {}, h('div', { class: 'invoice-name' },
          h('button', { class: `tree-fold${shown ? ' on' : ''}`, 'aria-expanded': String(shown), 'aria-label': `Projects in ${title}`, onclick: () => { if (!unfolded.delete(x.client)) unfolded.add(x.client); drawMonth(); } }, icon('right')),
          h('button', { class: 'task-name', title, onclick: () => { location.hash = invoiceHash(x.client, month, true); } }, clientMark({ ...x, id: x.client }), h('span', { class: 'cut' }, title)))),
        h('td', { class: 'num' }, money(x.budget)), costCell(x), h('td', { class: 'num strong' }, money(x.extra)), h('td', { class: 'num strong' }, signed(x.profit)),
        methodCell(x.method, title, (method) => save({ method })), statusCell(x.status, title, (status) => save({ status }))),
      shown && e.projects.filter((p) => p.client === x.client).sort((a, b) => Number(!!a.other) - Number(!!b.other)).map(projectRow)];
    };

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
            e.projects.filter((p) => !p.client).map(projectRow),
            e.invoices.map(invoiceRows),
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
