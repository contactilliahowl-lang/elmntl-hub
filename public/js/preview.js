// Client view: a client's hub exactly as the client sees it, before or after the link is sent.
import { api, h } from './util.js';
import { pageHash } from './pages.js';
import { createShared } from './shared.js';

export const viewToggle = (on, change) => h('label', { class: 'view-toggle', title: on ? 'Back to editing' : 'See it the way the client does' },
  h('input', { type: 'checkbox', checked: on, onchange: () => setTimeout(change, 220) }), 'Client view'); // (it slides first)

export async function showPreview(box, id) {
  const el = h('div', { class: 'preview-in' });
  const hub = createShared(el, { from: '/api/files/', to: null, addLink: null });
  const note = h('span', { class: 'muted small cut' });
  // Back to the same page, in the team's version.
  const leave = () => {
    const { at, id: page } = hub.where();
    location.hash = at === 'page' ? pageHash(id, page) : `#/client/${id}/${at === 'home' ? 'overview' : at}`;
  };
  const load = async () => {
    const { link_on: on, ...c } = await api('GET', `/clients/${id}/preview`);
    note.textContent = on ? 'What the client sees' : 'What the client will see. The link is off.';
    hub.show(c);
  };
  window.addEventListener('pages', hub.keepPages); // the team's list was loaded anew
  window.addEventListener('hashchange', () => { hub.leave(); window.removeEventListener('pages', hub.keepPages); }, { once: true });
  await load();
  box.classList.add('full');
  box.append(h('div', { class: 'preview' }, h('div', { class: 'preview-bar' }, viewToggle(true, leave), note), el));
  return load;
}
