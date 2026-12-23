// What a client sees behind their link: /client#key. It only shows, nothing here changes anything.
import { fadeOut, h, showDate, stagePill } from './util.js';
import { icon, pageIcon } from './pop.js';
import { redrawText, showText } from './editor.js';
import { photosFrom } from './photos.js';
import { clientMark, hostOf } from './client.js';
import { shortLink } from './assets.js';

const app = document.getElementById('app');
const key = /^#([0-9a-f]{64})$/.exec(location.hash)?.[1];
const from = `/api/share/${key}`;
photosFrom(`${from}/photos/`);

let drawn = '';
let open = null; // the meeting being read: { id, redraw }

const get = async () => {
  if (!key) return null;
  const answer = await fetch(from);
  if (answer.status === 404) return null;
  if (!answer.ok) throw new Error('The studio’s page can’t be reached right now. Try again in a few minutes.');
  return answer.json();
};
const says = (text) => app.replaceChildren(h('main', { class: 'share-empty' }, h('img', { src: '/logo.png', alt: 'ELMNTL Studio', width: 160 }), h('p', { class: 'muted' }, text)));

function read(m) {
  const before = document.activeElement;
  const title = h('h1', { class: 'peek-title' });
  const day = h('p', { class: 'muted' });
  const text = showText(m.body, { name: `share-${m.id}` });
  const fill = (now) => { title.textContent = now.name; day.textContent = showDate(now.start); redrawText(text, now.body); };
  const close = () => { open = null; removeEventListener('keydown', keys); fadeOut(wrap); before?.focus({ preventScroll: true }); };
  const keys = (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) close(); };
  const card = h('article', { class: 'peek', role: 'dialog', 'aria-modal': 'true', 'aria-label': m.name, tabIndex: -1 },
    h('div', { class: 'peek-top' }, h('span', { class: 'spacer' }), h('button', { class: 'tool', title: 'Close', 'aria-label': 'Close', onclick: close }, icon('close'))),
    h('div', { class: 'peek-scroll' }, h('div', { class: 'peek-page' }, title, day, h('hr'), h('div', { class: 'peek-text' }, text))));
  const wrap = h('div', { class: 'peek-wrap', onpointerdown: (e) => { if (e.target === wrap) close(); } }, card);
  fill(m);
  addEventListener('keydown', keys);
  document.body.append(wrap);
  card.focus({ preventScroll: true });
  open = { id: m.id, fill, close };
}

function draw(c) {
  document.title = `${c.name} · ELMNTL Studio`;
  const part = (name, content) => h('section', { class: 'hub-part' }, h('div', { class: 'hub-top' }, h('h2', { class: 'hub-title' }, name)), content);
  const out = { target: '_blank', rel: 'noopener noreferrer' };
  const parts = [
    c.links.length > 0 && part('Links', h('div', { class: 'hub-links' }, c.links.map((a) => h('div', { class: 'hub-link' }, h('a', { href: a.url, title: a.url, ...out }, icon('link'),
      h('span', { class: 'hub-words' }, h('span', { class: 'cut' }, a.name === a.url ? shortLink(a.url) : a.name), h('span', { class: 'cut muted small' }, hostOf(a.url)))))))),
    c.projects.length > 0 && part('Projects', h('div', { class: 'hub-list' }, c.projects.map((p) => h('div', { class: 'hub-row still' }, pageIcon(p.icon),
      h('span', { class: 'hub-words' }, h('span', { class: 'cut' }, p.name), h('span', { class: 'cut muted small' }, `${showDate(p.start)} → ${showDate(p.end)}`)), stagePill(p.stage))))),
    c.meetings.length > 0 && part('Meetings', h('div', { class: 'hub-list' }, c.meetings.map((m) => h('button', { class: 'hub-row', onclick: () => read(m) }, m.icon ? pageIcon(m.icon) : icon('note'),
      h('span', { class: 'hub-words' }, h('span', { class: 'cut' }, m.name), m.first && h('span', { class: 'cut muted small' }, m.first)), h('span', { class: 'muted small' }, showDate(m.start)))))),
    c.files.length > 0 && part('Files', h('div', { class: 'assets' }, c.files.map((a) => h('div', { class: `asset ${a.picture ? 'with-picture' : ''}` },
      h('a', { class: 'asset-in', href: `${from}/files/${a.id}`, title: a.name, ...(a.picture ? out : { download: a.name }) },
        a.picture ? h('img', { src: `${from}/files/${a.id}`, alt: '' }) : icon('file'), h('span', { class: 'cut' }, a.name)))))),
  ].filter(Boolean);
  app.replaceChildren(h('div', { class: 'share' }, h('main', { class: 'hub' },
    h('header', { class: 'hub-head' }, h('span', { class: 'hub-icon' }, clientMark(c)), h('h1', { class: 'hub-name' }, c.name), h('img', { class: 'share-logo', src: '/logo.png', alt: 'ELMNTL Studio' })),
    parts.length ? parts : h('p', { class: 'muted' }, 'Nothing here yet.'))));
}

async function load() {
  let c;
  try { c = await get(); } catch (e) { if (!drawn) says(e.message); return; } // what is shown stays until it works again
  if (!c) { drawn = ''; open?.close(); says('This link doesn’t work anymore. Ask the studio for a new one.'); return; }
  const now = JSON.stringify(c);
  if (now === drawn) return;
  drawn = now;
  draw(c);
  if (open) { const m = c.meetings.find((x) => x.id === open.id); if (m) open.fill(m); else open.close(); }
}
addEventListener('focus', load);
addEventListener('hashchange', () => location.reload());
setInterval(() => { if (!document.hidden) load(); }, 60_000);
load();
