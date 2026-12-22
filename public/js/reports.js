import {
  MONTHS, api, attempt, h, money, monthName, num, numberInput, options, parseNumber, shiftMonth, stagePill, swap, thisMonth, toast,
} from './util.js';

const isMonth = (m) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(m || '');
const paidPill = (paid, total) =>
  (paid ? h('span', { class: 'pill s-done' }, 'Paid')
    : total > 0 ? h('span', { class: 'pill s-in_review' }, 'Unpaid') : h('span', { class: 'muted' }, 'Nothing yet'));

export async function showReports(box, { me, args }) {
  if (me.role === 'member' || /^\d+$/.test(args[0] || '')) {
    const id = /^\d+$/.test(args[0] || '') ? Number(args[0]) : me.id;
    return showOne(box, me, id, isMonth(args[1]) ? args[1] : thisMonth());
  }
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
    const unpaid = list.filter((r) => !r.paid).reduce((s, r) => s + r.total, 0);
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
          h('td', {}, paidPill(r.paid, r.total))))),
        h('tfoot', {}, h('tr', {}, h('td', { colSpan: 4 }, unpaid > 0 ? `${money(unpaid)} still to pay` : ''),
          h('td', { class: 'num' }, money(total)), h('td', {}))))));
  };
  await load();
  return load;
}

async function showOne(box, me, id, month) {
  const year = month.slice(0, 4);
  const url = `/reports/${id}/${month}`;
  let projects = [];

  const draw = (r, months) => {
    const edit = r.can_edit && !r.paid;
    const change = async (fn) => {
      const next = await fn();
      draw(next, await api('GET', `/reports/${id}/year/${year}`));
      return true;
    };

    const payment = edit
      ? h('textarea', {
        rows: 2, defaultValue: r.payment, placeholder: 'Card, IBAN, crypto wallet', 'aria-label': 'Payment method',
        maxLength: 2000, data: { key: 'payment' },
        onchange: () => attempt(() => change(() => api('PUT', `${url}/payment`, { payment: payment.value }))),
      })
      : h('div', { class: 'pre' }, r.payment || h('span', { class: 'muted' }, 'Not set'));

    const addExtra = h('form', {
      id: 'add-extra',
      onsubmit: async (e) => {
        e.preventDefault();
        const v = Object.fromEntries(new FormData(addExtra));
        const amount = parseNumber(v.amount);
        if (!(amount > 0)) { toast('Type an amount.', 'error'); return; }
        await attempt(() => change(() => api('POST', `${url}/extras`,
          { label: v.label, amount, project_id: v.project ? Number(v.project) : null })));
      },
    });
    const inForm = (el) => { el.setAttribute('form', 'add-extra'); return el; };

    swap(box,
      h('header', { class: 'bar-top' },
        me.role !== 'member' && h('a', { class: 'btn', href: `#/reports/${month}` }, 'All reports'),
        h('h1', {}, `${r.user.name} | ${month.slice(5)}/${month.slice(2, 4)}`),
        h('div', { class: 'spacer' }),
        monthNav((m) => `#/reports/${id}/${m}`, month)),
      h('div', { class: 'year' }, h('a', { class: 'btn', href: `#/reports/${id}/${Number(year) - 1}-12`, 'aria-label': `Go to ${Number(year) - 1}` }, year),
        months.map((m, i) => h('a', {
          href: `#/reports/${id}/${m.month}`, class: `month ${m.paid ? 'paid' : m.total ? 'due' : ''}`,
          'aria-current': m.month === month ? 'page' : null,
        }, h('span', {}, MONTHS[i].slice(0, 3)), h('small', {}, m.total ? `$${Math.round(m.total / 100).toLocaleString('en-US')}` : '–')))),
      h('div', { class: 'props' },
        h('div', { class: 'prop' }, h('span', { class: 'prop-name' }, 'Status'), h('div', { class: 'inline' }, paidPill(r.paid, r.total),
          r.paid_at && h('span', { class: 'muted small' }, `on ${new Date(r.paid_at).toLocaleDateString('en-GB')}`),
          r.can_pay && (r.paid || r.total > 0) && h('button', {
            class: r.paid ? 'btn' : 'btn primary',
            onclick: () => attempt(() => change(() => api('PUT', `${url}/paid`, { paid: !r.paid }))),
          }, r.paid ? 'Unlock' : 'Mark as paid'))),
        h('div', { class: 'prop' }, h('span', { class: 'prop-name' }, 'Rate'), h('div', { class: 'inline' }, edit
          ? [numberInput({
            value: r.rate / 100, key: 'rate', label: 'Hourly rate in dollars', prefix: '$',
            save: (n) => change(() => api('PUT', `${url}/rate`, { rate: n })),
          }), h('span', { class: 'muted small' }, 'per hour, from this month on')]
          : `${money(r.rate)}/hr`)),
        h('div', { class: 'prop' }, h('span', { class: 'prop-name' }, 'Payment'), payment)),
      addExtra,
      h('div', { class: 'table-wrap' }, h('table', { class: 'report' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Project'), h('th', {}, 'Stage'), h('th', { class: 'num' }, 'Hours'), h('th', { class: 'num' }, 'Price'), h('th', { class: 'end' }))),
        h('tbody', {},
          r.rows.map((x) => h('tr', {},
            h('td', { class: 'strong' }, x.name), h('td', {}, stagePill(x.stage)),
            h('td', { class: 'num' }, edit ? numberInput({
              value: x.hours, key: `h${x.project_id}`, label: `Hours on ${x.name}`,
              save: (n) => change(() => api('PUT', `${url}/hours`, { project_id: x.project_id, hours: n })),
            }) : num(x.hours)),
            h('td', { class: 'num' }, money(x.price)), h('td', {}))),
          r.extras.map((x) => h('tr', {},
            h('td', { class: 'strong' }, x.label), h('td', { class: 'muted' }, x.project_name ? `Extra, ${x.project_name}` : 'Extra'),
            h('td', {}), h('td', { class: 'num' }, money(x.cents)),
            h('td', {}, edit && h('button', {
              class: 'x', 'aria-label': `Remove ${x.label}`,
              onclick: () => attempt(() => change(() => api('DELETE', `${url}/extras/${x.id}`))),
            }, '×')))),
          !r.rows.length && !r.extras.length && h('tr', {}, h('td', { colSpan: 5, class: 'muted' },
            'No projects this month. Tag this person on a project in the timeline and it appears here.')),
          edit && h('tr', { class: 'add-row' },
            h('td', {}, inForm(h('input', { name: 'label', placeholder: 'Add an extra, like Figma', 'aria-label': 'Extra name', required: true, maxLength: 200 }))),
            h('td', {}, inForm(h('select', { name: 'project', 'aria-label': 'Charge to' },
              options([['', 'Studio cost'], ...projects.map((p) => [String(p.id), p.name])], '')))),
            h('td', {}),
            h('td', { class: 'num' }, inForm(h('input', { name: 'amount', class: 'num', placeholder: '$0', inputMode: 'decimal', 'aria-label': 'Extra amount in dollars', required: true, autocomplete: 'off' }))),
            h('td', {}, inForm(h('button', { class: 'btn', type: 'submit' }, 'Add'))))),
        h('tfoot', {}, h('tr', {}, h('td', { colSpan: 2 }, 'Total'), h('td', { class: 'num' }, num(r.hours)),
          h('td', { class: 'num' }, money(r.total)), h('td', {}))))));
  };

  const load = async () => {
    const [r, months, all] = await Promise.all([
      api('GET', url), api('GET', `/reports/${id}/year/${year}`), api('GET', '/projects')]);
    projects = all.filter((p) => !p.parent_id);
    draw(r, months);
  };
  await load();
  return load;
}
