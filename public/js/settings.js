import { PEOPLE_COLORS, api, attempt, avatar, colorOf, dialog, fadeOut, field, h, setPeople, toast } from './util.js';
import { icon } from './pop.js';
import { showTeam } from './team.js';

const changePassword = () => dialog({
  title: 'Change password',
  fields: [
    field('Current password', h('input', { name: 'current', type: 'password', required: true, autocomplete: 'current-password' })),
    field('New password, 8 characters or more', h('input', { name: 'password', type: 'password', required: true, minLength: 8, autocomplete: 'new-password' })),
  ],
  action: 'Change password',
  onsubmit: async (v) => { await api('POST', '/password', v); toast('Password changed.'); },
});
const signOut = () => attempt(async () => { await api('POST', '/logout'); location.hash = ''; location.reload(); });

// install: the row with the install button, which hides itself. changed() runs after your name or color was saved.
export function openSettings({ me, install, tab = 'main', changed, onClose }) {
  if (document.querySelector('.settings:not(.leaving)')) return;
  const page = h('div', { class: 'settings-page', tabIndex: -1, autofocus: true }); // so opening it marks no button

  function showMain() {
    const face = h('div', { class: 'settings-face' });
    const custom = h('input', { type: 'color', 'aria-label': 'Another color', title: 'Another color', onchange: () => save({ color: custom.value }) });
    const swatches = PEOPLE_COLORS.map((c) => h('button', {
      type: 'button', class: 'swatch', style: { background: c }, 'aria-label': `Color ${c}`, onclick: () => save({ color: c }),
    }));
    const name = h('input', {
      value: me.name, maxLength: 80, autocomplete: 'off',
      onkeydown: (e) => { if (e.key === 'Enter') name.blur(); },
      onchange: async () => {
        const v = name.value.trim();
        if (v && v !== me.name) await save({ name: v });
        name.value = me.name;
      },
    });
    const draw = () => {
      const now = colorOf(me.id);
      face.replaceChildren(avatar(me));
      for (const [i, b] of swatches.entries()) b.setAttribute('aria-pressed', String(PEOPLE_COLORS[i] === now));
      custom.value = now;
      custom.classList.toggle('on', !PEOPLE_COLORS.includes(now));
    };
    async function save(change) {
      const done = await attempt(() => api('PATCH', '/me', change));
      if (!done) return;
      me.name = done.name;
      setPeople([done]);
      draw();
      changed();
    }
    draw();
    page.replaceChildren(h('h2', {}, 'Main settings'),
      h('div', { class: 'settings-you' }, face, field('Your name', name)),
      h('div', { class: 'field' }, h('span', {}, 'Your color'), h('div', { class: 'settings-colors' }, swatches, custom)),
      h('div', { class: 'settings-row' }, h('span', {}, 'Password'), h('button', { class: 'btn', onclick: changePassword }, 'Change password')),
      install,
      h('div', { class: 'settings-row' }, h('span', { class: 'muted' }, `Signed in as ${me.login}, ${me.role}`), h('button', { class: 'btn', onclick: signOut }, 'Sign out')),
      h('p', { class: 'muted small settings-credit' }, 'Icons: ', h('a', { href: 'https://icon-sets.iconify.design/solar/', target: '_blank', rel: 'noreferrer' }, 'Solar'), ' by 480 Design, ',
        h('a', { href: 'https://creativecommons.org/licenses/by/4.0/', target: '_blank', rel: 'noreferrer' }, 'CC BY 4.0')));
  }

  const tabs = [['main', 'Main settings', showMain], me.role !== 'member' && ['team', 'Team', async () => {
    const box = h('div', { class: 'settings-team' });
    await attempt(() => showTeam(box, { me }));
    if (buttons.team.ariaCurrent) page.replaceChildren(box); // another tab can be open by now
  }]].filter(Boolean);
  const show = (key) => {
    for (const [k, b] of Object.entries(buttons)) b.ariaCurrent = k === key ? 'page' : null;
    tabs.find(([k]) => k === key)[2]();
  };
  const buttons = Object.fromEntries(tabs.map(([key, label]) => [key, h('button', { onclick: () => show(key) }, label)]));

  const leave = () => box.close(); // for links to other pages
  let pressed = null;
  const box = h('dialog', {
    class: 'settings', 'aria-label': 'Settings',
    onpointerdown: (e) => { pressed = e.target; },
    onclick: (e) => { if (e.target === box && pressed === box) box.close(); },
    onclose: (e) => { if (e.target !== box) return; window.removeEventListener('hashchange', leave); fadeOut(box); onClose(); },
  }, h('nav', { 'aria-label': 'Settings' }, h('div', { class: 'settings-title' }, 'Settings'), Object.values(buttons)), page,
  h('button', { class: 'tool settings-close', 'aria-label': 'Close', title: 'Close', onclick: () => box.close() }, icon('close')));
  show(buttons[tab] ? tab : 'main');
  document.body.append(box);
  window.addEventListener('hashchange', leave);
  box.showModal();
}
