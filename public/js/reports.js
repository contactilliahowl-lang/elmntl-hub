import {
  MONTHS, api, attempt, h, money, monthName, num, numberInput, parseNumber, shiftMonth, swap, thisMonth, toast,
} from './util.js';
import { closePop, icon, pageIcon, pop } from './pop.js';
import { openCard } from './card.js';
import { createTalk } from './talk.js';

const isMonth = (m) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(m || '');
// status: name and colour. A whole month is only ever paid or not.
const STATUSES = { not_paid: ['Not paid', 's-frozen'], waiting: ['Waiting for client', 's-in_review'], paid: ['Paid', 's-done'] };
const statusPill = (s) => h('span', { class: `pill ${STATUSES[s][1]}` }, STATUSES[s][0]);
const paidPill = (paid) => statusPill(paid ? 'paid' : 'not_paid');
const reportName = (m) => `${m.slice(5)}/${m.slice(2, 4)} | Report`;

export async function showReports(box, { me, args }) {
  const one = /^\d+$/.test(args[0] || '');
  if (me.role === 'member' || one) return showOne(box, me, one ? Number(args[0]) : me.id, isMonth(args[1]) ? args[1] : null);
  return showAll(box, isMonth(args[0]) ? args[0] : thisMonth());
}

const monthNav = (href, month) => h('div', { class: 'group' },
  h('a', { class: 'btn', href: href(shiftMonth(month, -1)), 'aria-label': 'Previous month' }, '‹'),
  h('a', { class: 'btn', href: href(thisMonth()) }, 'This month'),
  h('a', { class: 'btn', href: href(shiftMonth(month, 1)), 'aria-label': 'Next month' }, '›'));

async function showAll(box, month) {
  const load = async () => {
    const list = await api('GET', `/payroll/${month}`);
    const total = list.reduce((s, r) => s + r.total, 0);
    const unpaid = list.reduce((s, r) => s + r.due, 0);
    swap(box,
      h('header', { class: 'bar-top' }, h('h1', {}, `Reports, ${monthName(month)}`), h('div', { class: 'spacer' }),
        monthNav((m) => `#/reports/${m}`, month)),
      h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Person'), h('th', { class: 'num' }, 'Rate'), h('th', { class: 'num' }, 'Projects'),
          h('th', { class: 'num' }, 'Hours'), h('th', { class: 'num' }, 'Total'), h('th', {}, 'Status'))),
        h('tbody', {}, list.map((r) => h('tr', {},
          h('td', {}, h('a', { class: 'strong', href: `#/reports/${r.user.id}/${month}` }, r.user.name),
            !r.user.active && h('span', { class: 'muted small' }, '  inactive')),
          h('td', { class: 'num' }, `${money(r.rate)}/hr`),
          h('td', { class: 'num' }, String(r.projects)),
          h('td', { class: 'num' }, num(r.hours)),
          h('td', { class: 'num' }, money(r.total)),
          h('td', {}, r.paid || r.total ? paidPill(r.paid) : h('span', { class: 'muted' }, 'Nothing yet'))))),
        h('tfoot', {}, h('tr', {}, h('td', { colSpan: 4 }, unpaid > 0 ? `${money(unpaid)} still to pay` : ''),
          h('td', { class: 'num' }, money(total)), h('td', {}))))));
  };
  await load();
  return load;
}

// A text field in a table that saves when you leave it.
function textCell({ value, key, label, placeholder, save, maxLength }) {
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
function moneyCell({ cents, key, label, save }) {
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

// One person: their months on the left, the open month on the right.
async function showOne(box, me, id, month) {
  box.classList.add('full');
  const base = `/reports/${id}`;
  let months = [];
  let r = null; // the open month
  let projects = [];
  let who = null;
  let talk = null;

  const left = h('div', { class: 'report-list' });
  const right = h('aside', { class: 'report-side', 'aria-label': 'Report' });
  box.append(h('div', { class: 'report-split' }, left, right));

  const setAddress = () => {
    const to = `#/reports/${id}${month ? `/${month}` : ''}`;
    if (location.hash !== to) history.pushState(null, '', to);
  };

  let turn = 0;
  const load = async () => {
    const mine = ++turn;
    const [list, one, all, people] = await Promise.all([
      api('GET', `${base}/months`), month && api('GET', `${base}/${month}`), api('GET', '/projects'), who ? null : api('GET', '/users')]);
    if (mine !== turn) return; // another month was opened meanwhile
    months = list;
    r = one;
    projects = all.filter((p) => !p.parent_id);
    who ??= people.find((u) => u.id === id) ?? me;
    draw();
  };

  const open = async (m) => {
    closePop();
    document.activeElement?.blur(); // saves what was being typed
    month = m === month ? null : m;
    talk = null;
    right.scrollTop = 0;
    setAddress();
    await attempt(load);
  };

  // Every save answers with the whole report.
  const change = async (method, path, body) => {
    const at = month;
    const next = await api(method, `${base}/${at}${path}`, body);
    const list = await api('GET', `${base}/months`);
    months = list;
    if (month === at) r = next;
    draw();
    return next;
  };

  function pickMonth(e) {
    let year = Number((months[0]?.month ?? thisMonth()).slice(0, 4));
    pop(e.currentTarget, (draw2) => h('div', { class: 'month-pick' },
      h('div', { class: 'cal-top' },
        h('button', { class: 'tool', 'aria-label': 'Previous year', onclick: () => { year--; draw2(); } }, '‹'),
        h('b', { class: 'grow' }, String(year)),
        h('button', { class: 'tool', 'aria-label': 'Next year', onclick: () => { year++; draw2(); } }, '›')),
      h('div', { class: 'month-grid' }, MONTHS.map((name, i) => {
        const m = `${year}-${String(i + 1).padStart(2, '0')}`;
        const there = months.some((x) => x.month === m);
        return h('button', {
          class: there ? 'there' : '', title: there ? 'Already in the list, opens it' : `Add ${reportName(m)}`,
          onclick: async () => {
            if (!there && !await attempt(() => api('POST', `${base}/months`, { month: m }))) return;
            if (m === month) closePop(); else await open(m);
          },
        }, name.slice(0, 3));
      }))), { label: 'Choose a month' });
  }

  function drawList() {
    const canAdd = me.role === 'owner' || (me.role === 'manager' && who.role === 'member');
    swap(left,
      h('div', { class: 'report-head' }, h('h1', {}, h('span', { class: 'emoji' }, '💵'), ` ${who.name} | report`),
        canAdd && h('button', { class: 'btn primary', onclick: pickMonth }, 'New')),
      h('table', { class: 'months' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Status'), h('th', { class: 'num' }, 'Total'))),
        h('tbody', {}, months.map((m) => h('tr', { class: m.month === month ? 'on' : '', onclick: () => open(m.month) },
          h('td', {}, h('button', {
            class: 'month-name', 'aria-expanded': String(m.month === month), title: monthName(m.month), data: { key: m.month },
            onclick: (e) => { e.stopPropagation(); open(m.month); },
          }, icon('file'), h('span', { class: 'grow' }, reportName(m.month)),
          h('span', { class: 'open-tag', 'aria-hidden': 'true' }, m.month === month ? 'CLOSE' : 'OPEN'))),
          h('td', {}, paidPill(m.paid)),
          h('td', { class: 'num' }, m.total ? money(m.total) : h('span', { class: 'muted' }, '–')))))),
      canAdd && h('button', { class: 'new-line', onclick: pickMonth }, icon('plus'), 'New report'));
  }

  function chooseStatus(e, list, now, save) {
    pop(e.currentTarget, () => list.map((s) => h('button', {
      class: 'pop-item', onclick: () => { closePop(); if (s !== now) attempt(() => save(s)); },
    }, statusPill(s), h('span', { class: 'grow' }), s === now && icon('todo'))), { label: 'Status' });
  }

  function chooseProject(e, x) {
    const set = (pid) => { closePop(); if (pid !== x.project_id) attempt(() => change('PATCH', `/extras/${x.id}`, { project_id: pid })); };
    pop(e.currentTarget, () => [h('div', { class: 'muted small pop-note' }, 'Which project pays for this?'),
      h('div', { class: 'pop-list' }, [[null, 'No project, a studio cost'], ...projects.map((p) => [p.id, p.name])].map(([pid, name]) =>
        h('button', { class: 'pop-item', 'aria-current': String(pid === x.project_id), onclick: () => set(pid) }, h('span', { class: 'cut' }, name))))],
    { label: 'Project of this task' });
  }

  const addTask = () => attempt(async () => {
    const next = await change('POST', '/extras', {});
    right.querySelector(`[data-key="t${next.added}"]`)?.focus();
  });

  function drawReport() {
    right.hidden = !month;
    box.classList.toggle('with-side', !!month);
    if (!month || !r) { right.replaceChildren(); return; }
    const edit = r.can_edit && !r.paid;
    talk ??= createTalk({
      me,
      post: (text) => attempt(() => change('POST', '/comments', { text })),
      remove: async (cid) => { r = await api('DELETE', `/report-comments/${cid}`); draw(); },
    });
    talk.draw(r.comments);
    const prop = (ico, label, ...value) => h('div', { class: 'peek-prop' }, h('span', { class: 'prop-label' }, icon(ico), label), h('div', { class: 'value' }, value));
    const pill = paidPill(r.paid);
    const payment = edit
      ? h('textarea', {
        rows: Math.min(6, Math.max(1, r.payment.split('\n').length)), defaultValue: r.payment, placeholder: 'Card, IBAN, crypto wallet', 'aria-label': 'Payment method',
        maxLength: 2000, data: { key: 'payment' }, onchange: () => attempt(() => change('PUT', '/payment', { payment: payment.value })),
      })
      : h('div', { class: 'pay-text' }, r.payment || h('span', { class: 'empty-value' }, 'Empty'));
    const removable = edit && months.find((m) => m.month === month)?.can_remove;
    const count = r.rows.length + r.extras.filter((x) => x.label).length;
    const note = (x, key, save) => (edit
      ? textCell({ value: x.note, key, label: `Shortly about ${x.name || x.label || 'this task'}`, maxLength: 1000, save })
      : x.note);
    // Managers cannot say what is paid, so a paid line is fixed for them.
    const status = (x, save) => (edit && (r.can_pay || x.status !== 'paid')
      ? h('button', {
        class: 'pill-button', 'aria-label': `Change status of ${x.name || x.label || 'this task'}`,
        onclick: (e) => chooseStatus(e, ['not_paid', 'waiting', ...(r.can_pay ? ['paid'] : [])], x.status, save),
      }, statusPill(x.status))
      : statusPill(x.status));

    swap(right,
      h('div', { class: 'peek-top' },
        h('button', { class: 'tool', title: 'Close', 'aria-label': 'Close', onclick: () => open(month) }, '»'),
        h('button', { class: 'tool', title: 'Full page', 'aria-label': 'Full page', onclick: () => box.classList.toggle('side-full') }, icon('expand')),
        h('span', { class: 'grow' }),
        removable && h('button', {
          class: 'tool', title: 'Remove this empty report', 'aria-label': 'Remove this empty report',
          onclick: () => attempt(async () => { await api('DELETE', `${base}/months/${month}`); await open(month); }),
        }, icon('trash'))),
      h('div', { class: 'report-page' },
        h('h1', {}, reportName(month)),
        prop('status', 'Status', r.can_pay ? h('button', {
          class: 'pill-button', 'aria-label': 'Change status of the month',
          onclick: (e) => chooseStatus(e, ['not_paid', 'paid'], r.paid ? 'paid' : 'not_paid', (s) => change('PUT', '/paid', { paid: s === 'paid' })),
        }, pill) : pill,
          r.paid_at && h('span', { class: 'muted small' }, `on ${new Date(r.paid_at).toLocaleDateString('en-GB')}`)),
        prop('date', 'Rate', edit
          ? [numberInput({
            value: r.rate / 100, key: 'rate', label: 'Hourly rate in dollars', prefix: '$', save: (n) => change('PUT', '/rate', { rate: n }),
          }), h('span', { class: 'muted small' }, 'per hour, from this month on')]
          : `${money(r.rate)} per hour`),
        prop('text', 'Payment', payment),
        talk.el,
        h('hr'),
        h('div', { class: 'table-wrap' }, h('table', { class: 'tasks' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Task'), h('th', { class: 'num' }, 'Hours'), h('th', { class: 'num' }, 'Price'), h('th', {}, 'Shortly about'), h('th', {}, 'Status'))),
          h('tbody', {},
            r.rows.map((x) => h('tr', {},
              h('td', {}, h('button', { class: 'task-name', title: x.name, onclick: () => openCard(x.project_id, { me, onChange: load }) }, pageIcon(x.icon), h('span', { class: 'cut' }, x.name))),
              h('td', { class: 'num' }, edit ? numberInput({
                value: x.hours, key: `h${x.project_id}`, label: `Hours on ${x.name}`, save: (n) => change('PUT', '/hours', { project_id: x.project_id, hours: n }),
              }) : x.hours ? num(x.hours) : ''),
              h('td', { class: 'num' }, edit ? moneyCell({
                cents: x.price, key: `p${x.project_id}`, label: `Price of ${x.name} in dollars`, save: (n) => change('PUT', '/line', { project_id: x.project_id, price: n }),
              }) : money(x.price)),
              h('td', {}, note(x, `n${x.project_id}`, (v) => change('PUT', '/line', { project_id: x.project_id, note: v }))),
              h('td', {}, status(x, (s) => change('PUT', '/line', { project_id: x.project_id, status: s }))))),
            r.extras.map((x) => h('tr', {},
              h('td', {}, h('div', { class: 'task-name', title: x.project_name ? `Charged to ${x.project_name}` : null }, icon('file'), edit
                ? textCell({ value: x.label, key: `t${x.id}`, label: 'Task name', placeholder: 'Task name', maxLength: 200, save: (v) => change('PATCH', `/extras/${x.id}`, { label: v }) })
                : h('span', { class: 'cut' }, x.label), edit && [
                  h('button', { class: `tool${x.project_id ? ' linked' : ''}`, title: x.project_name ? `Charged to ${x.project_name}` : 'Charged to the studio. Click to choose a project', 'aria-label': 'Choose the project that pays for this', onclick: (e) => chooseProject(e, x) }, icon('relation')),
                  h('button', { class: 'tool', title: 'Remove', 'aria-label': `Remove ${x.label || 'this task'}`, onclick: () => attempt(() => change('DELETE', `/extras/${x.id}`)) }, icon('trash'))])),
              h('td', {}),
              h('td', { class: 'num' }, edit ? moneyCell({
                cents: x.cents, key: `e${x.id}`, label: `Price of ${x.label || 'this task'} in dollars`, save: (n) => change('PATCH', `/extras/${x.id}`, { amount: n }),
              }) : money(x.cents)),
              h('td', {}, note(x, `m${x.id}`, (v) => change('PATCH', `/extras/${x.id}`, { note: v }))),
              h('td', {}, status(x, (s) => change('PATCH', `/extras/${x.id}`, { status: s })))))),
          h('tfoot', {},
            edit && h('tr', {}, h('td', { colSpan: 5 }, h('button', { class: 'new-line', onclick: addTask }, icon('plus'), 'New task'))),
            h('tr', { class: 'sums' },
              h('td', {}, h('small', {}, 'TASKS'), ` ${count}`),
              h('td', { class: 'num' }, r.hours ? num(r.hours) : ''),
              h('td', { class: 'num' }, h('small', {}, 'SUM'), ` ${money(r.total)}`), h('td', { colSpan: 2 }))))),
        !r.rows.length && !r.extras.length && h('p', { class: 'muted small' }, 'Projects this person is tagged on in the timeline appear here by themselves.')));
  }

  function draw() { drawList(); drawReport(); }

  await load();
  return load;
}
