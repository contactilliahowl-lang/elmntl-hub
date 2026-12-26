// A client's hub as the client sees it: behind their link, and in Client view. It only shows, except that the client can add files.
import { fadeOut, h, num, photoUrl, showDate, stagePill } from './util.js';
import { icon, pageIcon } from './pop.js';
import { redrawText, showText } from './editor.js';
import { TABS, clientMark, hostOf, shortDay } from './client.js';
import { paintTint } from './tint.js';
import { meetLink } from './meet.js';
import { shortLink } from './assets.js';
import { createProvided } from './provided.js';
import { createRoadmap, roadmapPart } from './roadmap.js';
import { pagesIn, pathTo, quickBox, setPages } from './pages.js';

// Hours of a month, when the studio shows them.
const workList = (work) => (work && (work.projects.length || work.meetings) ? h('section', { class: 'work' }, h('h2', { class: 'work-title' }, 'Hours of work'),
  work.projects.map((p) => h('div', { class: 'work-head' }, pageIcon(p.icon), h('span', { class: 'cut' }, p.name), h('span', { class: 'work-hours' }, `${num(p.hours)}h`))),
  work.meetings > 0 && h('div', { class: 'work-head' }, icon('note'), h('span', {}, 'Meetings'), h('span', { class: 'work-hours' }, `${num(work.meetings)}h`))) : '');
const title = (m, meeting) => (meeting && m.name === 'Untitled' ? shortDay(m.start) : m.name);

const tabName = (at) => { const [, name, , long] = TABS.find(([key]) => key === at); return long ?? name; };

// el gets the page. show(c) draws what the server says the client may see. files: what createProvided needs to know about the files.
export function createShared(el, files) {
  let now = null; // what the studio shows
  let drawn = '';
  let shownAt = '';
  let open = null; // the meeting or report being read: { id, fill, close }
  // Where they are: { at: 'home' }, { at: 'page', id } or { at: 'meetings' } and so on. The address stays the same, so this goes with the history.
  const placeNow = () => (history.state?.at ? history.state : { at: 'home' });
  let place = placeNow();
  const go = (to) => { history.pushState(to, ''); place = to; draw(); };
  const back = () => { open?.close(); place = placeNow(); if (now) draw(); };
  addEventListener('popstate', back);
  const provided = createProvided({ ...files, client: () => ({ name: now.name, mark: () => clientMark(now) }), most: 500 * 1024 ** 2, mostSaid: '500 MB' });
  let roadmap = null;
  const hubParts = (at, content) => [at === 'projects' && roadmapPart(roadmap),
    h('section', { class: 'hub-part' }, h('div', { class: 'hub-top' }, h('h1', { class: 'hub-title' }, at === 'projects' ? 'Projects' : tabName(at)), at === 'meetings' && now.meet && meetLink(now.meet)), content)];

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
      projects: () => {
        roadmap ??= createRoadmap({ mark: () => clientMark(now) });
        roadmap.show({ client: c, projects: c.projects });
        return list(c.projects.map((p) => h('div', { class: 'hub-row still' }, pageIcon(p.icon), words(p.name, `${showDate(p.start)} → ${showDate(p.end)}`), stagePill(p.stage))));
      },
      links: () => h('div', { class: 'hub-links' }, c.links.map((a) => h('div', { class: 'hub-link' }, h('a', { href: a.url, title: a.url, ...out }, icon('link'), words(a.name === a.url ? shortLink(a.url) : a.name, hostOf(a.url)))))),
    };
    const tabs = TABS.filter(([key]) => c[key]?.length);
    if (parts[place.at] && !c[place.at]?.length) place = { at: 'home' };
    if (place.at !== 'projects') roadmap = null;
    const spot = JSON.stringify(place);
    const scrolled = spot === shownAt ? el.querySelector('.peek-scroll')?.scrollTop ?? 0 : 0; // news don't move what is being read
    shownAt = spot;
    const home = place.at === 'home';
    const page = home ? c : c.pages.find((p) => p.id === place.id);
    const crumb = (to, picture, name) => h('button', { class: 'crumb', onclick: () => go(to) }, picture, h('span', { class: 'cut' }, name));
    const top = h('div', { class: 'peek-top' }, h('img', { class: 'share-logo', src: '/logo.png', alt: 'ELMNTL Studio' }), h('nav', { class: 'crumbs' }, crumb({ at: 'home' }, clientMark(c), c.name),
      place.at === 'page' && pathTo(place.id).map((x) => [h('span', { class: 'muted' }, '/'), crumb({ at: 'page', id: x.id }, pageIcon(x.icon), x.name)])));
    const cover = page && (page.cover || home) && h('div', { class: 'cover' }, page.cover && h('img', { src: photoUrl(page.cover), alt: '' }));
    if (cover && home) paintTint(cover, c);
    const rows = page && inside(page.body, home ? null : page.id);
    const content = page ? h('main', { class: `peek-page${cover ? ' with-cover' : ''}${page.icon || home ? ' with-icon' : ''}` },
      (page.icon || home) && h('div', { class: 'page-icon' }, home ? clientMark(c) : pageIcon(page.icon)),
      h('div', { class: 'name-row' }, h('h1', { class: 'peek-title' }, page.name), home && c.meet && meetLink(c.meet)),
      page.body.length > 0 && h('div', { class: 'peek-text' }, showText(page.body, { name: `share-${page.id ?? 'home'}` })),
      (rows.length || (home && tabs.length)) ? h('div', { class: 'quick-box' }, quickBox(home ? 'Quick Links' : 'Pages', [rows, home && tabs.map(([key, name, look, long]) => row({ at: key }, icon(look), long ?? name))]))
        : home && !page.body.length && h('p', { class: 'muted' }, 'Nothing here yet.'))
      : h('main', { class: `hub${place.at === 'projects' ? ' wide' : ''}` }, hubParts(place.at, parts[place.at]()));
    if (home) provided.draw(c);
    const scroll = h('div', { class: 'peek-scroll' }, cover, home ? h('div', { class: 'with-provided' }, h('div', { class: 'beside' }, content, provided.el)) : content);
    // A file that is dropped next to the box would open instead of the page.
    const drag = (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); };
    const typing = provided.el.contains(document.activeElement) && document.activeElement; // news don't take the field away
    el.replaceChildren(h('div', { class: 'share', ondragover: drag, ondrop: (e) => { drag(e); if (home) provided.drop(e); } }, h('div', { class: 'peek inline' }, top, scroll)));
    if (typing) typing.focus({ preventScroll: true });
    scroll.scrollTop = scrolled;
  }

  return {
    show(c) {
      const text = JSON.stringify(c);
      if (text === drawn) return;
      drawn = text;
      now = c;
      draw();
      if (open) { const m = [...c.meetings, ...c.reports].find((x) => x.id === open.id); if (m) open.fill(m); else open.close(); }
    },
    keepPages: () => { if (now) setPages(null, now.pages, (id) => go({ at: 'page', id })); },
    clear: () => { drawn = ''; now = null; open?.close(); },
    isShown: () => !!drawn,
    where: () => place,
    leave: () => { open?.close(); removeEventListener('popstate', back); },
  };
}
