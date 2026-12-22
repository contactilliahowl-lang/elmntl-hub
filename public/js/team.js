import { ROLES, api, attempt, dialog, field, h, options, parseNumber, swap, toast } from './util.js';

const ABOUT = [
  ['Member', 'Sees projects and comments on them, and sees their own report.'],
  ['Lead', 'Can do exactly the same as a manager.'],
  ['Manager', "Also edits projects and members' reports. Cannot see budgets or studio earnings, or change their own pay."],
  ['Owner', 'Sees and changes everything, marks reports as paid, and manages the team.'],
];

export async function showTeam(box, { me }) {
  const patch = async (u, change, message) => {
    const ok = await attempt(() => api('PATCH', `/users/${u.id}`, change));
    if (ok && message) toast(message);
    if (ok && u.id === me.id && 'role' in change) { location.reload(); return; }
    await attempt(load);
  };

  const add = () => dialog({
    title: 'Add a person',
    fields: [
      field('Name', h('input', { name: 'name', required: true, maxLength: 80, autocomplete: 'off' })),
      field('Login', h('input', { name: 'login', required: true, maxLength: 80, autocomplete: 'off' })),
      field('First password, 8 characters or more', h('input', { name: 'password', type: 'text', required: true, minLength: 8, autocomplete: 'off' })),
      field('Role', h('select', { name: 'role' }, options(ROLES, 'member'))),
      field('Rate, $ per hour', h('input', { name: 'rate', inputMode: 'decimal', placeholder: '0', autocomplete: 'off' })),
      field('Payment method', h('textarea', { name: 'payment', rows: 2, maxLength: 2000, placeholder: 'Card, IBAN, crypto wallet' })),
    ],
    action: 'Add person',
    onsubmit: async (v) => {
      const rate = parseNumber(v.rate);
      if (Number.isNaN(rate)) throw new Error('Rate must be a number.');
      await api('POST', '/users', { ...v, rate });
      toast('Person added. Send them their login and password.');
      await load();
    },
  });

  const rename = (u) => dialog({
    title: 'Rename', action: 'Save',
    fields: [field('Name', h('input', { name: 'name', value: u.name, required: true, maxLength: 80 }))],
    onsubmit: async (v) => { await api('PATCH', `/users/${u.id}`, v); await load(); },
  });
  const reset = (u) => dialog({
    title: `New password for ${u.name}`, text: 'This signs them out everywhere.', action: 'Set password',
    fields: [field('Password, 8 characters or more', h('input', { name: 'password', type: 'text', required: true, minLength: 8, autocomplete: 'off' }))],
    onsubmit: async (v) => { await api('PATCH', `/users/${u.id}`, v); toast('Password set.'); },
  });

  const load = async () => {
    const users = await api('GET', '/users');
    swap(box,
      h('header', { class: 'bar-top' }, h('h1', {}, 'Team'), h('div', { class: 'spacer' }),
        h('button', { class: 'btn primary', onclick: add }, 'Add person')),
      h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Login'), h('th', {}, 'Role'), h('th', {}, ''))),
        h('tbody', {}, users.map((u) => h('tr', { class: u.active ? '' : 'off' },
          h('td', {}, h('a', { class: 'strong', href: `#/reports/${u.id}` }, u.name), !u.active && h('span', { class: 'muted small' }, '  inactive')),
          h('td', { class: 'muted' }, u.login),
          h('td', {}, h('select', {
            'aria-label': `Role of ${u.name}`, disabled: !u.active, data: { key: `r${u.id}` },
            onchange: (e) => patch(u, { role: e.target.value }, 'Role changed.'),
          }, options(ROLES, u.role))),
          h('td', { class: 'row-actions' },
            h('button', { class: 'link', onclick: () => rename(u) }, 'Rename'),
            u.id !== me.id && h('button', { class: 'link', onclick: () => reset(u) }, 'Set password'),
            u.id !== me.id && h('button', { class: 'link', onclick: () => patch(u, { active: !u.active }) }, u.active ? 'Deactivate' : 'Reactivate'))))))),
      h('dl', { class: 'about' }, ABOUT.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))),
      h('p', { class: 'muted small' }, 'Deactivated people cannot sign in. Their past reports stay.'));
  };
  await load();
  return load;
}
