import { ROLES, api, attempt, avatar, dialog, field, h, options, parseNumber, swap, toast } from './util.js';

const ABOUT = [
  ['Member', 'Sees projects and comments on them, and sees their own report.'],
  ['Lead', 'Can do exactly the same as a manager.'],
  ['Manager', "Also edits projects and members' reports. Can add members to the team. Cannot see budgets or studio earnings, or change their own pay."],
  ['Owner', 'Sees and changes everything, marks reports as paid, and manages the team.'],
];

// Leads and managers see who is here and can add members. Owners can change everything.
export async function showTeam(box, { me }) {
  const owner = me.role === 'owner';
  const patch = async (u, change, message) => {
    const ok = await attempt(() => api('PATCH', `/users/${u.id}`, change));
    if (ok && message) toast(message);
    if (ok && u.id === me.id && 'role' in change) { location.reload(); return; }
    await attempt(load);
  };

  const add = () => dialog({
    title: owner ? 'Add a person' : 'Add a member',
    text: !owner && 'Only owners can add leads, managers and owners.',
    fields: [
      field('Name', h('input', { name: 'name', required: true, maxLength: 80, autocomplete: 'off' })),
      field('Login', h('input', { name: 'login', required: true, maxLength: 80, autocomplete: 'off' })),
      field('First password, 8 characters or more', h('input', { name: 'password', type: 'text', required: true, minLength: 8, autocomplete: 'off' })),
      owner && field('Role', h('select', { name: 'role' }, options(ROLES, 'member'))),
      field('Rate, $ per hour', h('input', { name: 'rate', inputMode: 'decimal', placeholder: '0', autocomplete: 'off' })),
      field('Payment method', h('textarea', { name: 'payment', rows: 2, maxLength: 2000, placeholder: 'Card, IBAN, crypto wallet' })),
    ],
    action: 'Add person',
    onsubmit: async (v) => {
      const rate = parseNumber(v.rate);
      if (Number.isNaN(rate)) throw new Error('Rate must be a number.');
      await api('POST', '/users', { role: 'member', ...v, rate });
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
      h('header', { class: 'bar-top' }, h('h2', {}, 'Team'), h('div', { class: 'spacer' }),
        h('button', { class: 'btn primary', onclick: add }, 'Add person')),
      h('div', { class: 'table-wrap' }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Name'), owner && h('th', {}, 'Login'), h('th', {}, 'Role'), owner && h('th', {}, ''))),
        h('tbody', {}, users.map((u) => h('tr', { class: u.active ? '' : 'off' },
          h('td', {}, h('div', { class: 'team-name' }, avatar(u), owner || u.role === 'member' || u.id === me.id ? h('a', { class: 'strong', href: `#/reports/${u.id}` }, u.name) : h('span', {}, u.name), !u.active && h('span', { class: 'muted small' }, 'inactive'))),
          owner && h('td', { class: 'muted' }, u.login),
          h('td', {}, !owner ? ROLES.find(([k]) => k === u.role)[1] : h('select', {
            'aria-label': `Role of ${u.name}`, disabled: !u.active, data: { key: `r${u.id}` },
            onchange: (e) => patch(u, { role: e.target.value }, 'Role changed.'),
          }, options(ROLES, u.role))),
          owner && h('td', { class: 'row-actions' },
            h('button', { class: 'link', onclick: () => rename(u) }, 'Rename'),
            u.id !== me.id && h('button', { class: 'link', onclick: () => reset(u) }, 'Set password'),
            u.id !== me.id && h('button', { class: 'link', onclick: () => patch(u, { active: !u.active }) }, u.active ? 'Deactivate' : 'Reactivate'))))))),
      owner && h('dl', { class: 'about' }, ABOUT.map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))),
      owner && h('p', { class: 'muted small' }, 'Deactivated people cannot sign in. Their past reports stay.'));
  };
  await load();
  return load;
}
