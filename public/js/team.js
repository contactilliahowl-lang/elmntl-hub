import { ROLES, api, attempt, avatar, copyText, dialog, field, h, monthName, num, options, parseNumber, showDate, thisMonth, toast } from './util.js';
import { closePop, icon, pop } from './pop.js';

export const ABOUT = {
  member: 'Sees projects and comments on them, and sees their own report.',
  lead: 'Can do exactly the same as a manager.',
  manager: "Edits projects and members' reports, and adds members. Does not see budgets or earnings.",
  owner: 'Sees and changes everything, marks reports as paid, and manages the team.',
};
export const roleName = (role) => ROLES.find(([k]) => k === role)[1];
const ONLINE = 150_000; // a hidden browser tab checks in about once a minute

function lastActive(at) {
  if (!at) return 'Not signed in yet';
  const min = Math.floor((Date.now() - at) / 60_000);
  if (Date.now() - at < ONLINE) return 'Active now';
  if (min < 60) return `${min} min ago`;
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days < 1) return `${Math.floor(min / 60)} h ago`;
  if (days === 1) return 'Yesterday';
  if (days < 30) return `${days} days ago`;
  const d = new Date(at);
  return showDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
}

// Without letters and numbers that look alike.
const newPassword = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
const passwordField = (label) => {
  const input = h('input', { name: 'password', type: 'text', required: true, minLength: 8, maxLength: 200, value: newPassword(), autocomplete: 'off', spellcheck: false });
  return h('div', { class: 'field' }, h('span', {}, label), h('div', { class: 'with-button' }, input,
    h('button', { class: 'btn', type: 'button', title: 'Another password', 'aria-label': 'Another password', onclick: () => { input.value = newPassword(); } }, icon('dice'))));
};

// Leads and managers see who is here and can add members. Owners can change everything.
export async function showTeam(box, { me }) {
  const owner = me.role === 'owner';
  let users = [];
  let off = false; // the people who can't sign in any more
  let role = null;
  let q = '';
  let sort = 'name';

  const patch = async (u, change, message) => {
    const ok = await attempt(() => api('PATCH', `/users/${u.id}`, change));
    if (ok && message) toast(message);
    if (ok && u.id === me.id && 'role' in change) { location.reload(); return; }
    await attempt(load);
  };

  // What someone needs to get in, ready to send. The password can't be seen again later.
  const handOver = (name, login, password) => {
    const text = `ELMNTL Hub: ${me.address || location.origin}\nLogin: ${login}\nPassword: ${password}`;
    dialog({
      title: `${name} can sign in now`, text: 'Send them this. The password is not shown again.',
      fields: [h('pre', { class: 'sign-in' }, text)], action: 'Copy', cancel: 'Close',
      onsubmit: async () => { copyText(text); toast('Copied. They can change the password in Settings.'); },
    });
  };
  const add = () => {
    const login = h('input', { name: 'login', required: true, maxLength: 80, autocomplete: 'off', spellcheck: false, oninput: () => { own = true; } });
    let own = false; // the login follows the name until someone types one
    const about = h('p', { class: 'muted small' }, ABOUT.member);
    dialog({
      title: owner ? 'Add a person' : 'Add a member',
      text: !owner && 'Only owners can add leads, managers and owners.',
      fields: [
        h('div', { class: 'field-pair' },
          field('Name', h('input', { name: 'name', required: true, maxLength: 80, autocomplete: 'off', oninput: (e) => { if (!own) login.value = e.target.value.toLowerCase().replace(/[^a-z0-9]/g, ''); } })),
          field('Login', login)),
        passwordField('First password'),
        owner && h('div', { class: 'field-more' }, field('Role', h('select', { name: 'role', onchange: (e) => { about.textContent = ABOUT[e.target.value]; } }, options(ROLES, 'member'))), about),
        field('Rate, $ per hour', h('input', { name: 'rate', inputMode: 'decimal', placeholder: '0', autocomplete: 'off' })),
        field('Payment method', h('textarea', { name: 'payment', rows: 2, maxLength: 2000, placeholder: 'Card, IBAN, crypto wallet' })),
      ],
      action: 'Add person',
      onsubmit: async (v) => {
        const rate = parseNumber(v.rate);
        if (Number.isNaN(rate)) throw new Error('Rate must be a number.');
        await api('POST', '/users', { role: 'member', ...v, rate });
        handOver(v.name.trim(), v.login.trim(), v.password);
        await attempt(load);
      },
    });
  };
  const rename = (u) => dialog({
    title: 'Rename', action: 'Save',
    fields: [field('Name', h('input', { name: 'name', value: u.name, required: true, maxLength: 80 }))],
    onsubmit: async (v) => { await api('PATCH', `/users/${u.id}`, v); await load(); },
  });
  const reset = (u) => dialog({
    title: `New password for ${u.name}`, text: 'This signs them out everywhere.', action: 'Set password',
    fields: [passwordField('Password, 8 characters or more')],
    onsubmit: async (v) => { await api('PATCH', `/users/${u.id}`, v); handOver(u.name, u.login, v.password); },
  });
  const changeRate = (u) => dialog({
    title: `Rate of ${u.name}`, text: `Counts from ${monthName(thisMonth())} on. Earlier months stay as they are.`, action: 'Save',
    fields: [field('$ per hour', h('input', { name: 'rate', inputMode: 'decimal', value: u.rate ? String(u.rate / 100) : '', placeholder: '0', autocomplete: 'off' }))],
    onsubmit: async (v) => {
      const rate = parseNumber(v.rate);
      if (Number.isNaN(rate)) throw new Error('Rate must be a number.');
      await api('PUT', `/reports/${u.id}/${thisMonth()}/rate`, { rate });
      await load();
    },
  });

  const telegram = (u) => dialog({
    title: `Telegram of ${u.name}`, action: 'Save',
    text: 'The bot writes to them here when they are tagged. They have to open the bot once and press Start, because Telegram lets no bot write first.',
    fields: [field('Telegram name', h('input', { name: 'tag', value: u.telegram.tag && `@${u.telegram.tag}`, placeholder: '@name', maxLength: 60, autocomplete: 'off', spellcheck: false }))],
    onsubmit: async (v) => { await api('PUT', `/users/${u.id}/telegram`, v); await load(); },
  });

  // ---------- menus ----------
  const item = (name, label, run, cls = '') => h('button', { class: `pop-item ${cls}`, onclick: () => { closePop(); run(); } }, icon(name), label);
  const lastOwner = (u) => u.role === 'owner' && users.filter((x) => x.role === 'owner' && x.active).length === 1;
  const seesReport = (u) => owner || u.role === 'member' || u.id === me.id;
  const more = (e, u) => pop(e.currentTarget, () => [
    seesReport(u) && item('note', 'Open report', () => { location.hash = `#/reports/${u.id}`; }),
    owner && item('rename', 'Rename', () => rename(u)),
    owner && u.active && item('cash', 'Change rate', () => changeRate(u)),
    owner && u.active && item('telegram', 'Telegram name', () => telegram(u)),
    owner && u.active && u.id !== me.id && item('key', 'New password', () => reset(u)),
    owner && u.id !== me.id && h('div', { class: 'pop-line' }),
    owner && u.id !== me.id && (u.active ? item('lock', 'Deactivate', () => patch(u, { active: false }, `${u.name} can’t sign in any more. Their reports stay.`), 'danger-text')
      : item('restore', 'Reactivate', () => patch(u, { active: true }, `${u.name} can sign in again.`)))], { label: u.name });
  const chooseRole = (e, u) => pop(e.currentTarget, () => h('div', { class: 'role-list' }, ROLES.map(([k, name]) => h('button', {
    class: 'pop-item', 'aria-current': String(k === u.role), onclick: () => { closePop(); if (k !== u.role) patch(u, { role: k }, `${u.name} is ${k === 'owner' ? 'an' : 'a'} ${name.toLowerCase()} now.`); },
  }, h('span', { class: 'grow' }, h('span', {}, name), h('span', { class: 'muted small' }, ABOUT[k])), k === u.role && icon('check')))), { label: `Role of ${u.name}` });
  const filter = (e) => pop(e.currentTarget, () => [[null, 'All roles'], ...ROLES].map(([k, name]) => h('button', {
    class: 'pop-item', 'aria-current': String(k === role), onclick: () => { closePop(); role = k; draw(); },
  }, h('span', { class: 'grow' }, name), k === role && icon('check'))), { label: 'Show' });

  // ---------- the table ----------
  const seen = (u) => {
    const now = u.last_seen && Date.now() - u.last_seen < ONLINE;
    return h('span', { class: `seen ${now ? 'now' : u.last_seen ? '' : 'never'}` }, lastActive(u.last_seen));
  };
  const row = (u) => h('tr', {},
    h('td', {}, h('div', { class: 'person' }, avatar(u), h('div', { class: 'person-words' },
      h('span', { class: 'person-name' }, h('span', { class: 'cut' }, u.name), u.id === me.id && h('span', { class: 'you' }, 'You')),
      u.login && h('span', { class: 'cut muted small' }, u.login)))),
    h('td', {}, !owner || !u.active || lastOwner(u) ? h('span', { class: 'role-still', title: owner && u.active ? 'The studio needs at least one owner.' : undefined }, owner && u.active && icon('lock'), roleName(u.role))
      : h('button', { class: 'btn role-pick', 'aria-label': `Role of ${u.name}: ${roleName(u.role)}`, data: { key: `r${u.id}` }, onclick: (e) => chooseRole(e, u) }, roleName(u.role), icon('down'))),
    owner && h('td', { class: 'wide-only' }, u.rate ? `$${num(u.rate / 100)}/h` : h('span', { class: 'muted' }, '–')),
    owner && h('td', { class: 'wide-only' }, h('button', { class: 'person-telegram', 'aria-label': `Telegram of ${u.name}`, data: { key: `t${u.id}` }, disabled: !u.active, onclick: () => telegram(u) },
      h('span', { class: 'cut' }, u.telegram.tag ? `@${u.telegram.tag}` : u.telegram.on ? 'Connected' : 'Add'),
      u.telegram.tag && h('span', { class: 'cut muted small' }, u.telegram.on ? 'Connected' : 'Has to press Start'))),
    h('td', { class: 'mid-only' }, seen(u)),
    h('td', { class: 'people-more' }, (owner || seesReport(u)) && h('button', { class: 'btn', title: 'More', 'aria-label': `More: ${u.name}`, data: { key: `m${u.id}` }, onclick: (e) => more(e, u) }, icon('more'))));

  const tabs = h('div', { class: 'people-tabs' });
  const roles = h('button', { class: 'btn role-pick', 'aria-haspopup': 'dialog', onclick: filter });
  const search = h('input', { type: 'search', class: 'people-search', placeholder: 'Search', 'aria-label': 'Search people', autocomplete: 'off', oninput: () => { q = search.value.trim().toLowerCase(); draw(); } });
  const body = h('tbody');
  const by = (key, label) => h('button', { class: 'sort', data: { sort: key }, onclick: () => { sort = key; draw(); } }, label, icon('down'));
  const head = h('tr', {}, h('th', {}, by('name', 'Person')), h('th', {}, 'Role'), owner && h('th', { class: 'wide-only' }, 'Rate'), owner && h('th', { class: 'wide-only' }, 'Telegram'), h('th', { class: 'mid-only' }, by('seen', 'Last active')), h('th', { 'aria-label': 'More' }));

  function draw() {
    const count = (is) => users.filter((u) => u.active === is).length;
    if (off && !count(false)) off = false;
    tabs.replaceChildren(...[[false, 'People', count(true)], [true, 'Deactivated', count(false)]].filter(([k, , n]) => !k || n).map(([k, name, n]) => h('button', { 'aria-pressed': String(k === off), onclick: () => { off = k; draw(); } }, name, h('span', {}, String(n)))));
    roles.replaceChildren(role ? roleName(role) : 'All roles', icon('down'));
    for (const b of head.querySelectorAll('.sort')) b.classList.toggle('on', b.dataset.sort === sort);
    const list = users.filter((u) => u.active === !off && (!role || u.role === role) && `${u.name}\n${u.login ?? ''}`.toLowerCase().includes(q));
    // You come first, as long as nothing else was asked for.
    list.sort(sort === 'seen' ? (a, b) => b.last_seen - a.last_seen : (a, b) => (b.id === me.id) - (a.id === me.id) || a.name.localeCompare(b.name));
    const key = body.contains(document.activeElement) && document.activeElement.dataset.key;
    body.replaceChildren(...(list.length ? list.map(row) : [h('tr', {}, h('td', { colSpan: 6, class: 'muted people-none' }, 'Nobody here.'))]));
    if (key) body.querySelector(`[data-key="${key}"]`)?.focus();
  }

  const load = async () => {
    users = await api('GET', '/users');
    draw();
  };
  await load();
  box.replaceChildren(
    h('header', { class: 'settings-head' }, h('h2', {}, 'Team'), h('button', { class: 'btn primary', onclick: add }, icon('plus'), 'Add person')),
    h('div', { class: 'people-card' },
      h('div', { class: 'people-top' }, tabs, h('div', { class: 'spacer' }), roles, h('label', { class: 'people-find' }, icon('search'), search)),
      h('table', { class: 'people-table' }, h('thead', {}, head), body)));
  return load;
}
