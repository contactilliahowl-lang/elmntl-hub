// The pages of a client, each of which can hold more pages. This keeps the list, and draws the boxes and lines that lead to them.
import { api, attempt, h } from './util.js';
import { atMouse, closePop, icon, pageIcon, pop } from './pop.js';
import { teamOnly } from './assets.js';
import { askDelete } from './project.js';

let now = { client: null, list: [], open: () => {} };
export const setPages = (client, list, open) => { now = { client, list, open }; };
export const pageHash = (client, id) => `#/client/${client}/page/${id}`;
export async function loadPages(client) {
  const list = await api('GET', `/clients/${client}/pages`);
  setPages(client, list, (id) => { location.hash = pageHash(client, id); });
  window.dispatchEvent(new Event('pages'));
}
export const pageNow = (id) => now.list.find((p) => p.id === id);
export const pagesIn = (parent) => now.list.filter((p) => p.parent_id === parent);
export const openPage = (id) => { if (pageNow(id)) now.open(id); };
// The pages a page is in, the outermost first, and itself at the end.
export function pathTo(id) {
  const out = [];
  for (let p = pageNow(id); p; p = pageNow(p.parent_id)) out.unshift(p);
  return out;
}
const isInside = (p, id) => pathTo(p.id).some((x) => x.id === id);

export async function makePage(client, parent) {
  const made = await attempt(() => api('POST', `/clients/${client}/pages`, { parent_id: parent }));
  if (made) await attempt(() => loadPages(client));
  return made;
}

// ---------- a page as a line in a text ----------
// The name is not real text, so it can't be written into and never gets saved with the line.
const lineInside = (p) => h('div', {
  class: 'page-line', contentEditable: 'false', role: 'link', 'aria-label': p?.name ?? 'Deleted page', data: { name: p?.name ?? 'This page was deleted', icon: p?.icon ?? '' },
}, p ? pageIcon(p.icon) : icon('trash'));
export function pageLine(b) {
  const p = pageNow(b.id);
  return h('div', { class: `b b-page${p ? '' : ' missing'}`, data: { t: 'page', page: String(b.id), ...(b.f ? { f: '1' } : {}) } }, lineInside(p));
}
export function refreshLines(root) {
  for (const el of root.querySelectorAll('.b-page')) {
    const p = pageNow(Number(el.dataset.page));
    const old = el.firstChild;
    if (old && old.dataset.name === (p?.name ?? 'This page was deleted') && old.dataset.icon === (p?.icon ?? '')) continue;
    el.classList.toggle('missing', !p);
    el.replaceChildren(lineInside(p));
  }
}

// ---------- the box with links ----------
export const quickRow = (href, picture, name, more = {}, ...rest) => h('a', { class: 'quick-row', href, ...more }, picture, h('span', { class: 'quick-name cut' }, name), rest);
export const quickBox = (title, groups) => h('section', { class: 'quick' },
  h('div', { class: 'quick-top' }, icon('link'), title),
  groups.filter((g) => g && g.length).map((g) => h('div', { class: 'quick-group' }, g)));

export function pageMenu(e, p) {
  e.preventDefault();
  const again = () => attempt(() => loadPages(p.client_id ?? now.client));
  const item = (picture, label, run, cls = '') => h('button', { class: `pop-item ${cls}`, onclick: run }, icon(picture), label);
  const moveTo = async (parent) => { closePop(); if (await attempt(() => api('PUT', `/pages/${p.id}/place`, { parent_id: parent }))) await again(); };
  let moving = false;
  pop(atMouse(e), (redraw) => h('div', { class: 'pop-list' }, moving ? [
    h('div', { class: 'muted small menu-name' }, 'Move to'),
    p.parent_id && item('up', 'Main page', () => moveTo(null)),
    now.list.filter((x) => !isInside(x, p.id) && x.id !== p.parent_id).map((x) => h('button', { class: 'pop-item', onclick: () => moveTo(x.id) }, pageIcon(x.icon), h('span', { class: 'cut' }, pathTo(x.id).map((y) => y.name).join(' / ')))),
  ] : [
    item('people', p.team_only ? 'Show to the client' : 'Hide from the client', async () => { closePop(); if (await attempt(() => api('PATCH', `/projects/${p.id}`, { team_only: !p.team_only }))) await again(); }),
    now.list.length > 1 && item('relation', 'Move to…', () => { moving = true; redraw(); }),
    item('trash', 'Delete', () => { closePop(); askDelete(p, pagesIn(p.id).length > 0 && 'The pages inside it go along.', again, again); }, 'danger-text'),
  ]), { label: p.name });
}

// Pages in a box, without those that are already a line in the text. They can be dragged up and down.
let dragged = null;
export function pageRows({ parent, skip, canEdit }) {
  const mark = (el, side) => { el.classList.toggle('drop-top', side === 'top'); el.classList.toggle('drop-bottom', side === 'bottom'); };
  const side = (e) => { const box = e.currentTarget.getBoundingClientRect(); return e.clientY < box.top + box.height / 2 ? 'top' : 'bottom'; };
  const list = pagesIn(parent).filter((p) => !skip.has(p.id));
  return list.map((p, i) => quickRow(pageHash(now.client, p.id), pageIcon(p.icon), p.name, canEdit ? {
    draggable: true,
    oncontextmenu: (e) => pageMenu(e, p),
    ondragstart: (e) => { dragged = p; e.dataTransfer.effectAllowed = 'move'; },
    ondragend: () => { dragged = null; },
    ondragover: (e) => { if (dragged && dragged !== p && dragged.parent_id === parent) { e.preventDefault(); e.stopPropagation(); mark(e.currentTarget, side(e)); } },
    ondragleave: (e) => mark(e.currentTarget, null),
    ondrop: async (e) => {
      if (!dragged || dragged === p) return;
      e.preventDefault();
      e.stopPropagation();
      const before = side(e) === 'top' ? p.id : list.slice(i + 1).find((x) => x !== dragged)?.id ?? null;
      mark(e.currentTarget, null);
      const { id } = dragged;
      if (await attempt(() => api('PUT', `/pages/${id}/place`, { parent_id: parent, before }))) await attempt(() => loadPages(now.client));
    },
  } : {}, p.team_only && teamOnly()));
}
export const newPageRow = (client, parent) => h('button', {
  class: 'quick-row quick-new',
  onclick: async () => { const made = await makePage(client, parent); if (made) openPage(made.id); },
}, icon('plus'), 'New page');
