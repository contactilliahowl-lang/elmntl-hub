// What a client sees behind their link: /client#key. It only shows, nothing here changes anything.
import { fadeOut, h, num, photoUrl, photosFrom, showDate, stagePill } from './util.js';
import { icon, pageIcon } from './pop.js';
import { redrawText, showText } from './editor.js';
import { TABS, clientColor, clientMark, hostOf, shortDay } from './client.js';
import { shortLink } from './assets.js';
import { pagesIn, pathTo, quickBox, setPages } from './pages.js';

const app = document.getElementById('app');
const key = /^#([0-9a-f]{64})$/.exec(location.hash)?.[1];
const from = `/api/share/${key}`;
photosFrom(`${from}/photos/`);

let drawn = '';
let now = null; // what the studio shows
let open = null; // the meeting or report being read: { id, fill, close }
// Where they are: { at: 'home' }, { at: 'page', id } or { at: 'meetings' } and so on. The address keeps the key, so this goes with the history.
let place = history.state?.at ? history.state : { at: 'home' };
const go = (to) => { history.pushState(to, ''); place = to; draw(); document.querySelector('.share')?.scrollTo(0, 0); };
addEventListener('popstate', () => { open?.close(); place = history.state?.at ? history.state : { at: 'home' }; if (now) draw(); });

const get = async () => {
  if (!key) return null;
  const answer = await fetch(from);
  if (answer.status === 404) return null;
  if (!answer.ok) throw new Error('The studio’s page can’t be reached right now. Try again in a few minutes.');
  return answer.json();
};
const says = (text) => app.replaceChildren(h('main', { class: 'share-empty' }, h('img', { src: '/logo.png', alt: 'ELMNTL Studio', width: 160 }), h('p', { class: 'muted' }, text)));

// Hours of a month, when the studio shows them.
const workList = (work) => (work && (work.projects.length || work.meetings) ? h('section', { class: 'work' }, h('h2', { class: 'work-title' }, 'Hours of work'),
  work.projects.map((p) => h('div', { class: 'work-head' }, pageIcon(p.icon), h('span', { class: 'cut' }, p.name), h('span', { class: 'work-hours' }, `${num(p.hours)}h`))),
  work.meetings > 0 && h('div', { class: 'work-head' }, icon('note'), h('span', {}, 'Meetings'), h('span', { class: 'work-hours' }, `${num(work.meetings)}h`))) : '');
const title = (m, meeting) => (meeting && m.name === 'Untitled' ? shortDay(m.start) : m.name);

function read(m, meeting) {
  const before = document.activeElement;
  const name = h('h1', { class: 'peek-title' });
  const day = h('p', { class: 'muted' });
  const text = showText(m.body, { name: `share-${m.id}` });
  const work = h('div');
  const fill = (x) => { name.textContent = title(x, meeting); day.textContent = meeting ? showDate(x.start) : ''; redrawText(text, x.body); work.replaceChildren(workList(x.work)); };
  const close = () => { open = null; removeEventListener('keydown', keys); fadeOut(wrap); before?.focus({ preventScroll: true }); };
  const keys = (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) close(); };
  const card = h('article', { class: 'peek', role: 'dialog', 'aria-modal': 'true', 'aria-label': m.name, tabIndex: -1 },
    h('div', { class: 'peek-top' }, h('span', { class: 'spacer' }), h('button', { class: 'tool', title: 'Close', 'aria-label': 'Close', onclick: close }, icon('close'))),
    h('div', { class: 'peek-scroll' }, h('div', { class: 'peek-page' }, name, day, h('hr'), h('div', { class: 'peek-text' }, text), work)));
  const wrap = h('div', { class: 'peek-wrap', onpointerdown: (e) => { if (e.target === wrap) close(); } }, card);
  fill(m);
  addEventListener('keydown', keys);
  document.body.append(wrap);
  card.focus({ preventScroll: true });
  open = { id: m.id, fill, close };
}

function draw() {
  const c = now;
  setPages(null, c.pages, (id) => go({ at: 'page', id }));
  if (place.at === 'page' && !c.pages.some((p) => p.id === place.id)) place = { at: 'home' };
  document.title = `${c.name} · ELMNTL Studio`;
  const out = { target: '_blank', rel: 'noopener noreferrer' };
  const row = (to, picture, name) => h('button', { class: 'quick-row', onclick: () => go(to) }, picture, h('span', { class: 'quick-name cut' }, name));
  const inside = (body, parent) => { const placed = new Set(body.filter((b) => b.t === 'page').map((b) => b.id)); return pagesIn(parent).filter((p) => !placed.has(p.id)).map((p) => row({ at: 'page', id: p.id }, pageIcon(p.icon), p.name)); };
  const list = (rows) => h('div', { class: 'hub-list' }, rows);
  const words = (name, more) => h('span', { class: 'hub-words' }, h('span', { class: 'cut' }, name), more && h('span', { class: 'cut muted small' }, more));
  const parts = {
    meetings: () => list(c.meetings.map((m) => h('button', { class: 'hub-row', onclick: () => read(m, true) }, m.icon ? pageIcon(m.icon) : icon('note'), words(title(m, true), m.first), h('span', { class: 'muted small' }, showDate(m.start))))),
    reports: () => list(c.reports.map((m) => h('button', { class: 'hub-row', onclick: () => read(m) }, m.icon ? pageIcon(m.icon) : icon('date'), words(m.name, m.first)))),
    projects: () => list(c.projects.map((p) => h('div', { class: 'hub-row still' }, pageIcon(p.icon), words(p.name, `${showDate(p.start)} → ${showDate(p.end)}`), stagePill(p.stage)))),
    links: () => h('div', { class: 'hub-links' }, c.links.map((a) => h('div', { class: 'hub-link' }, h('a', { href: a.url, title: a.url, ...out }, icon('link'), words(a.name === a.url ? shortLink(a.url) : a.name, hostOf(a.url)))))),
    files: () => h('div', { class: 'assets' }, c.files.map((a) => h('div', { class: `asset ${a.picture ? 'with-picture' : ''}` },
      h('a', { class: 'asset-in', href: `${from}/files/${a.id}`, title: a.name, ...(a.picture ? out : { download: a.name }) },
        a.picture ? h('img', { src: `${from}/files/${a.id}`, alt: '' }) : icon('file'), h('span', { class: 'cut' }, a.name))))),
  };
  const tabs = TABS.filter(([key]) => c[key]?.length);
  if (parts[place.at] && !c[place.at]?.length) place = { at: 'home' };
  const home = place.at === 'home';
  const page = home ? c : c.pages.find((p) => p.id === place.id);
  const crumb = (to, picture, name) => h('button', { class: 'crumb', onclick: () => go(to) }, picture, h('span', { class: 'cut' }, name));
  const top = h('div', { class: 'peek-top' }, h('nav', { class: 'crumbs' }, crumb({ at: 'home' }, clientMark(c), c.name),
    place.at === 'page' && pathTo(place.id).map((x) => [h('span', { class: 'muted' }, '/'), crumb({ at: 'page', id: x.id }, pageIcon(x.icon), x.name)])),
  h('span', { class: 'grow' }), h('img', { class: 'share-logo', src: '/logo.png', alt: 'ELMNTL Studio' }));
  const cover = page && (page.cover || home) && h('div', { class: 'cover' }, page.cover && h('img', { src: photoUrl(page.cover), alt: '' }));
  if (cover && home) cover.style.setProperty('--tint', clientColor(c));
  const rows = page && inside(page.body, home ? null : page.id);
  const content = page ? h('main', { class: `peek-page${cover ? ' with-cover' : ''}${page.icon || home ? ' with-icon' : ''}` },
    (page.icon || home) && h('div', { class: 'page-icon' }, home ? clientMark(c) : pageIcon(page.icon)),
    h('h1', { class: 'peek-title' }, page.name),
    page.body.length > 0 && h('div', { class: 'peek-text' }, showText(page.body, { name: `share-${page.id ?? 'home'}` })),
    (rows.length || (home && tabs.length)) ? h('div', { class: 'quick-box' }, quickBox(home ? 'Quick Links' : 'Pages', [rows, home && tabs.map(([key, name, look]) => row({ at: key }, icon(look), name))]))
      : home && !page.body.length && h('p', { class: 'muted' }, 'Nothing here yet.'))
    : h('main', { class: 'hub' }, h('section', { class: 'hub-part' }, h('h1', { class: 'hub-title' }, TABS.find(([key]) => key === place.at)[1]), parts[place.at]()));
  app.replaceChildren(h('div', { class: 'share' }, h('div', { class: 'peek inline' }, top, h('div', { class: 'peek-scroll' }, cover, content))));
}

async function load() {
  let c;
  try { c = await get(); } catch (e) { if (!drawn) says(e.message); return; } // what is shown stays until it works again
  if (!c) { drawn = ''; open?.close(); says('This link doesn’t work anymore. Ask the studio for a new one.'); return; }
  const text = JSON.stringify(c);
  if (text === drawn) return;
  drawn = text;
  now = c;
  draw();
  if (open) { const m = [...c.meetings, ...c.reports].find((x) => x.id === open.id); if (m) open.fill(m); else open.close(); }
}
addEventListener('focus', load);
addEventListener('hashchange', () => location.reload());
setInterval(() => { if (!document.hidden) load(); }, 60_000);
load();
