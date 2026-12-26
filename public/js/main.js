import { PAGE, api, attempt, colorOf, dialog, field, h, setPeople, thisMonth, toast } from './util.js';
import { showTimeline } from './timeline.js';
import { showReports } from './reports.js';
import { showEarnings } from './earnings.js';
import { showMySubs, showSubs } from './subs.js';
import { showCalculator } from './calculator.js';
import { openSettings } from './settings.js';
import { showMentions } from './mentions.js';
import { TABS, clientMark, showClient } from './client.js';
import { paintTint } from './tint.js';
import { spotlight } from './tags.js';
import { closeCard, closePage, openCard, openCardId, refreshCard } from './card.js';
import { loadPages, makePage, openPage, pageHash, pageMenu, pagesIn, pathTo } from './pages.js';
import { closePop, icon, pageIcon, pop } from './pop.js';
import { onLive, startLive } from './live.js';

const app = document.getElementById('app');
// In the order of the menu, except Mentions: that is the bell next to the logo. group: the divider a page is under.
const PAGES = {
  timeline: { label: 'Timeline', roles: ['member', 'lead', 'manager', 'owner'], show: showTimeline },
  mentions: { label: 'Mentions', roles: ['member', 'lead', 'manager', 'owner'], show: showMentions },
  subscriptions: { label: 'Studio subscriptions', group: 'Studio', roles: ['owner'], show: showSubs },
  reports: { label: 'Reports', group: 'Studio', roles: ['member', 'lead', 'manager', 'owner'], show: showReports },
  earnings: { label: 'Earnings', group: 'Studio', roles: ['owner'], show: showEarnings },
  calculator: { label: 'Calculator', group: 'Studio', roles: ['lead', 'manager', 'owner'], show: showCalculator },
  'my-subscriptions': { label: 'Personal subscriptions', group: 'Personal', roles: ['member', 'lead', 'manager', 'owner'], show: showMySubs },
};

// The browser says when the Hub can be installed as an app. On the PC with the server, the server window does that.
let install = null;
const installRow = h('div', { class: 'settings-row', hidden: true }, h('div', { class: 'settings-words' }, h('span', {}, 'App for this PC'), h('span', { class: 'muted small' }, 'Its own window, and in your Windows search.')), h('button', {
  class: 'btn',
  onclick: async () => { const ask = install; install = null; installRow.hidden = true; await ask?.prompt(); },
}, 'Install app'));
window.addEventListener('beforeinstallprompt', (e) => {
  if (['localhost', '127.0.0.1'].includes(location.hostname)) return;
  e.preventDefault();
  install = e;
  installRow.hidden = false;
});
window.addEventListener('appinstalled', () => { installRow.hidden = true; });

function authScreen({ title, text, fields, action, submit }) {
  const error = h('p', { class: 'form-error', role: 'alert' });
  const button = h('button', { class: 'btn primary wide', type: 'submit' }, action);
  const form = h('form', {
    class: 'auth',
    onsubmit: async (e) => {
      e.preventDefault();
      button.disabled = true;
      error.textContent = '';
      try {
        await submit(Object.fromEntries(new FormData(form)));
        history.replaceState(null, '', '/');
        await start();
      } catch (err) { error.textContent = err.message; button.disabled = false; }
    },
  }, h('img', { class: 'auth-logo', src: '/icon-192.png', alt: '' }), h('h1', {}, title), text && h('p', { class: 'muted' }, text), fields, error, button);
  app.replaceChildren(h('main', { class: 'auth-page' }, form));
  form.querySelector('input')?.focus();
}

const loginField = () => field('Login', h('input', { name: 'login', required: true, autocomplete: 'username', maxLength: 80 }));
const newPassword = (label = 'Password, 8 characters or more') =>
  field(label, h('input', { name: 'password', type: 'password', required: true, minLength: 8, autocomplete: 'new-password' }));

function showLogin() {
  authScreen({
    title: 'ELMNTL Studio',
    fields: [loginField(),
      field('Password', h('input', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' }))],
    action: 'Sign in',
    submit: (v) => api('POST', '/login', v),
  });
}

function showSetup() {
  const code = /^#\/setup\/(\w+)/.exec(location.hash)?.[1];
  if (!code) {
    window.onhashchange = () => location.reload();
    app.replaceChildren(h('main', { class: 'auth-page' }, h('div', { class: 'auth' },
      h('h1', {}, 'Almost ready'),
      h('p', { class: 'muted' }, 'Open the setup link shown in the app window on the computer that runs it. It creates the owner account.'))));
    return;
  }
  authScreen({
    title: 'Set up your studio',
    text: 'This creates the owner account. You add everyone else in Settings, under Team.',
    fields: [field('Your name', h('input', { name: 'name', required: true, maxLength: 80, autocomplete: 'name' })), loginField(), newPassword()],
    action: 'Create studio',
    submit: (v) => api('POST', '/setup', { ...v, code }),
  });
}

let refresh = null;
let knowPeople = Promise.resolve(); // done once everyone's color is known
async function start() {
  const { needs_setup: needsSetup, me, dev, address } = await api('GET', '/me');
  if (me) me.address = address; // where the team opens it, for copied links
  if (needsSetup) return showSetup();
  if (!me) return showLogin();
  // ---------- people ----------
  const myName = h('span', { class: 'account-name' }, me.name);
  const account = h('div', { class: 'account' }, myName, h('button', { class: 'tool', 'aria-label': 'Settings', title: 'Settings', onclick: () => settings() }, icon('settings')));
  const drawMe = () => { myName.textContent = me.name; account.style.setProperty('--me', colorOf(me.id)); };
  const loadPeople = () => {
    knowPeople = api('GET', '/users').then((users) => {
      setPeople(users);
      me.name = users.find((u) => u.id === me.id).name;
      drawMe();
    }).catch(() => {});
    return knowPeople;
  };
  onLive((e) => { if (e.people || e.type === 'open') loadPeople(); });
  await loadPeople();
  const settings = (tab) => openSettings({
    me, tab, install: installRow, changed: drawMe,
    onClose: () => { if (refresh) attempt(refresh); attempt(async () => refreshCard()); window.dispatchEvent(new Event('favorites')); },
  });

  const page = h('main', { id: 'page' });
  const links = Object.entries(PAGES).filter(([, p]) => p.roles.includes(me.role))
    .map(([key, p]) => h('a', { href: `#/${key}`, data: { page: key } }, p.label));
  links.find((a) => a.dataset.page === 'timeline').title = 'Timeline (`)';
  // ---------- where you were tagged ----------
  const count = h('span', { class: 'count', hidden: true });
  const bell = links.splice(links.findIndex((a) => a.dataset.page === 'mentions'), 1)[0];
  bell.className = 'bell';
  bell.title = 'Mentions';
  bell.setAttribute('aria-label', 'Mentions');
  bell.replaceChildren(icon('bell'), count);
  let newest = null; // the last mention this page knows of
  const drawCount = async () => {
    const list = await api('GET', '/mentions');
    const n = list.filter((m) => !m.seen).length;
    count.hidden = !n;
    count.textContent = n > 99 ? '99+' : String(n);
    bell.setAttribute('aria-label', n ? `Mentions, ${n} new` : 'Mentions');
    if (newest !== null) for (const m of list.filter((x) => x.id > newest && !x.seen).slice(0, 3)) toast(`${m.by_name} tagged you in ${m.title}`);
    newest = list[0]?.id ?? 0;
  };
  onLive((e) => {
    if (e.type !== 'mentions' && e.type !== 'open') return;
    drawCount().catch(() => {});
    if (e.type === 'mentions' && location.hash === '#/mentions') refresh?.();
  });
  drawCount().catch(() => {});
  const openMention = async (m) => {
    api('POST', '/mentions/seen', { place: m.place }).catch(() => {});
    const [kind, id] = m.place.split('/');
    if (kind === 'project') await openCard(Number(id), { me, onChange: () => refresh?.() });
    else location.hash = `#/${m.place}`;
    spotlight(m, me);
  };
  window.addEventListener('open-project', (e) => openCard(e.detail, { me, onChange: () => refresh?.() }));

  // Projects you starred, with their sub-items. Which ones are folded is kept in this browser.
  const favorites = h('div', { class: 'favorites' });
  const FOLDED = 'folded-favorites';
  const folded = new Set(JSON.parse(localStorage.getItem(FOLDED) || '[]'));
  let drawn = '';
  const markOpen = () => {
    for (const b of favorites.querySelectorAll('[data-id]')) if (Number(b.dataset.id) === openCardId()) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  };
  const drawFavorites = async () => {
    const all = await api('GET', '/projects');
    const starred = all.filter((p) => p.favorite);
    // A starred sub-item is already there when its project is starred too.
    const list = starred.filter((p) => !starred.some((x) => x.id === p.parent_id)).map((p) => [p, all.filter((x) => x.parent_id === p.id)]);
    const same = JSON.stringify(list.map(([p, kids]) => [p, ...kids].map((x) => [x.id, x.name, x.icon, x.comments])));
    if (same === drawn) return;
    drawn = same;
    const line = (p, cls) => h('button', { class: cls, data: { id: p.id }, title: p.name, onclick: () => openCard(p.id, { me, onChange: () => refresh?.() }) },
      pageIcon(p.icon), h('span', { class: 'cut' }, p.name), p.comments > 0 && h('span', { class: 'fav-count', title: 'Comments' }, String(p.comments)));
    favorites.replaceChildren(...(list.length ? [h('div', { class: 'links-group' }, 'Focus')] : []), ...list.map(([p, kids]) => {
      const group = h('div', { class: `fav ${folded.has(p.id) ? 'folded' : ''}` });
      const kidsBox = kids.length > 0 && h('div', { class: 'fav-kids', inert: folded.has(p.id) }, h('div', {}, kids.map((k) => line(k, 'fav-kid'))));
      const fold = kidsBox && h('button', {
        class: 'fav-fold', 'aria-label': `Sub-items of ${p.name}`, 'aria-expanded': String(!folded.has(p.id)),
        onclick: () => {
          if (!folded.delete(p.id)) folded.add(p.id);
          localStorage.setItem(FOLDED, JSON.stringify([...folded]));
          const shut = folded.has(p.id);
          group.classList.toggle('folded', shut);
          kidsBox.inert = shut;
          fold.setAttribute('aria-expanded', String(!shut));
        },
      }, icon('up'));
      group.append(...[h('div', { class: 'fav-head' }, line(p, 'fav-name'), fold), kidsBox].filter(Boolean));
      return group;
    }));
    markOpen();
  };
  // Under Reports, one page per person, for those who run them.
  const people = h('div', { class: 'people' });
  const markPerson = () => {
    const [, key, id] = location.hash.split('/');
    for (const a of people.children) {
      if (key === 'reports' && a.dataset.user === id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
  };
  const drawPeople = async () => {
    if (me.role === 'member') return;
    const list = await api('GET', `/payroll/${thisMonth()}`);
    people.replaceChildren(...list.filter((r) => r.user.active).map((r) => h('a', { href: `#/reports/${r.user.id}`, title: r.user.name, data: { user: String(r.user.id) } },
      pageIcon('i:cash:green'), h('span', { class: 'cut' }, `${r.user.name} | report`))));
    markPerson();
  };
  // ---------- the studio or one of its clients ----------
  // The menu under the logo changes the whole sidebar. The address says where you are: #/client/3/meetings.
  let clients = [];
  const inClient = () => Number(/^#\/client\/(\d+)/.exec(location.hash)?.[1]) || null;
  const studioLinks = h('div', { class: 'links' });
  const clientLinks = h('div', { class: 'links', hidden: true });
  const space = h('button', { class: 'space', 'aria-haspopup': 'dialog', title: 'Studio and clients' });
  const side = h('nav', { class: 'side', 'aria-label': 'Main' });
  const newClient = () => dialog({
    title: 'New client', text: 'A main page, meeting notes, monthly reports, projects and links.',
    fields: [field('Name', h('input', { name: 'name', required: true, maxLength: 200, autocomplete: 'off' }))], action: 'Add client',
    onsubmit: async ({ name }) => { const { id } = await api('POST', '/clients', { name }); await loadClients(); location.hash = `#/client/${id}/overview`; },
  });
  const check = () => h('span', { class: 'space-on' }, icon('check'));
  space.addEventListener('click', () => pop(space, () => {
    const now = inClient();
    const go = (hash) => () => { closePop(); if (location.hash !== hash) location.hash = hash; };
    return h('div', { class: 'pop-list space-list' },
      h('button', { class: 'pop-item', 'aria-current': String(!now), onclick: go('#/timeline') }, h('img', { src: '/icon-32.png', alt: '', width: 18, height: 18 }), h('span', { class: 'grow' }, 'Studio'), !now && check()),
      h('div', { class: 'links-group' }, 'Clients'),
      clients.map((c) => h('button', { class: 'pop-item', 'aria-current': String(c.id === now), onclick: go(`#/client/${c.id}/overview`) }, clientMark(c), h('span', { class: 'grow cut' }, c.name), c.id === now && check())),
      me.role !== 'member' ? h('button', { class: 'pop-item muted', onclick: () => { closePop(); newClient(); } }, icon('plus'), 'New client')
        : !clients.length && h('div', { class: 'muted small pop-note' }, 'No clients yet.'));
  }, { label: 'Studio and clients' }));
  let shownSpace = '';
  const drawSpace = () => {
    const [, , , tab] = location.hash.split('/');
    const c = clients.find((x) => x.id === inClient());
    const same = JSON.stringify(c ?? null);
    if (same !== shownSpace) {
      shownSpace = same;
      space.replaceChildren(...(c ? [clientMark(c), h('span', { class: 'cut' }, c.name)] : [h('img', { src: '/logo.png', alt: 'ELMNTL Studio', width: 1592, height: 222 })]), icon('down'));
      paintTint(side, c);
      clientLinks.replaceChildren(...(c ? TABS.map(([key, label]) => h('a', { href: `#/client/${c.id}/${key}`, data: { tab: key } }, label)) : []));
      clientLinks.hidden = !c;
      studioLinks.hidden = !!c;
    }
    for (const a of clientLinks.children) if (a.dataset.tab === (tab === 'calculation' || tab === 'invoice' ? 'reports' : tab ?? 'overview')) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  };
  // The pages of the client, each with the ones inside it. Which ones are open is kept in this browser.
  const tree = h('div', { class: 'page-tree' });
  const OPENED = 'opened-pages';
  const opened = new Set(JSON.parse(localStorage.getItem(OPENED) || '[]'));
  const keepOpened = () => localStorage.setItem(OPENED, JSON.stringify([...opened]));
  const pageInHash = () => Number(/^#\/client\/\d+\/page\/(\d+)/.exec(location.hash)?.[1]) || null;
  const drawTree = () => {
    const client = inClient();
    const canEdit = me.role !== 'member';
    if (!client) { tree.replaceChildren(); return; }
    const row = (p, deep) => {
      const kids = pagesIn(p.id);
      const on = opened.has(p.id);
      return [h('div', { class: 'tree-row', style: { paddingLeft: `${deep * 14}px` } },
        kids.length ? h('button', {
          class: `tree-fold ${on ? 'on' : ''}`, 'aria-label': `Pages in ${p.name}`, 'aria-expanded': String(on), onclick: () => { if (!opened.delete(p.id)) opened.add(p.id); keepOpened(); drawTree(); },
        }, icon('right')) : h('span', { class: 'tree-fold' }),
        h('a', { href: pageHash(client, p.id), title: p.name, 'aria-current': p.id === pageInHash() ? 'page' : undefined, oncontextmenu: canEdit && ((e) => pageMenu(e, p)) }, pageIcon(p.icon), h('span', { class: 'cut' }, p.name))),
      on && kids.map((k) => row(k, deep + 1))];
    };
    const list = pagesIn(null);
    tree.replaceChildren(...(list.length || canEdit ? [h('div', { class: 'links-group' }, 'Pages', canEdit && h('button', {
      class: 'tree-new', title: 'New page', 'aria-label': 'New page', onclick: async () => { const made = await makePage(client, null); if (made) openPage(made.id); },
    }, icon('plus')))] : []), ...list.flatMap((p) => row(p, 0)).flat(Infinity).filter(Boolean));
  };
  // The way to the page you are on is always open.
  const showInTree = () => { for (const p of pathTo(pageInHash()).slice(0, -1)) opened.add(p.id); keepOpened(); drawTree(); };
  window.addEventListener('pages', drawTree);
  const loadClients = async () => {
    clients = await api('GET', '/clients');
    drawSpace();
    const now = inClient();
    if (now && clients.some((c) => c.id === now)) await loadPages(now);
  };
  const drawSide = () => { attempt(drawFavorites); attempt(drawPeople); attempt(loadClients); };
  window.addEventListener('favorites', drawSide);
  // A project was opened or closed. Its name or sub-items may have changed meanwhile.
  window.addEventListener('card', () => { markOpen(); attempt(drawFavorites); });
  drawSpace();
  await attempt(loadClients);
  drawSide();
  side.append(
      h('div', { class: 'brand' }, space, dev && h('span', { class: 'dev-tag' }, 'DEV'), bell),
      h('div', { class: 'side-main' }, studioLinks, h('div', { class: 'client-side' }, clientLinks, tree)),
      account);
  studioLinks.append(...links.flatMap((a, i) => {
        const group = PAGES[a.dataset.page].group;
        return [group === 'Personal' && favorites, group && group !== PAGES[links[i - 1]?.dataset.page]?.group && h('div', { class: 'links-group' }, group), a, a.dataset.page === 'reports' && people];
      }).filter(Boolean));
  app.replaceChildren(h('div', { class: 'shell' }, side, page));

  let run = 0;
  let shownAt = location.hash;
  const go = async () => {
    // Writing that can't be saved right now is not left behind.
    if (!(await closePage())) { history.replaceState(null, '', shownAt); return; }
    shownAt = location.hash;
    let [, key = 'timeline', ...rest] = location.hash.split('/');
    if (key === 'team') { history.replaceState(null, '', '#/timeline'); setTimeout(() => settings('team')); } // where it used to be
    if (key === 'mention') { // the button in a Telegram message: #/mention/<which>/<project>
      history.replaceState(null, '', '#/timeline');
      const [which, project] = rest.map(Number);
      setTimeout(() => attempt(async () => {
        const m = (await api('GET', '/mentions')).find((x) => x.id === which && x.place === `project/${project}`);
        if (m) await openMention(m); else await openCard(project, { me, onChange: () => refresh?.() });
      }));
      key = 'timeline'; rest = [];
    }
    if (key === 'project') key = 'timeline'; else if (key === 'timeline') rest = []; // #/project/12 opens that card
    const clientId = inClient();
    if (clientId && !clients.some((c) => c.id === clientId)) await attempt(loadClients); // just made by someone
    const client = clients.find((c) => c.id === clientId);
    if (clientId && !client) { toast('That client is not here anymore.', 'error'); location.hash = '#/timeline'; return; }
    drawSpace();
    if (client) await attempt(() => loadPages(clientId));
    showInTree();
    const def = client ? { label: client.name, show: showClient } : PAGES[key]?.roles.includes(me.role) ? PAGES[key] : PAGES.timeline;
    if (!client && def !== PAGES[key]) rest = []; // a page this person can't open: what followed its name means nothing on the timeline
    for (const a of [bell, ...links]) {
      if (PAGES[a.dataset.page] === def) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
    markPerson();
    document.title = `${def.label} · ELMNTL Studio`;
    await closeCard();
    refresh = null;
    const mine = ++run;
    // Each page draws into its own box, so a slow page cannot land on top of a newer one.
    const box = h('div', { class: 'page-box' });
    try {
      const again = await def.show(box, { me, args: rest, openMention });
      if (mine !== run) return;
      page.replaceChildren(box);
      box.dispatchEvent(new Event('shown'));
      refresh = again;
    } catch (e) {
      if (mine === run) page.replaceChildren(h('div', { class: 'empty' }, h('p', {}, e.message), h('button', { class: 'btn', onclick: go }, 'Try again')));
    }
  };
  window.onhashchange = go;
  // The key left of 1 goes to the timeline of the studio, in every keyboard language. Not while something is typed, or a form is open.
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Backquote' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.repeat || e.isComposing) return;
    const at = document.activeElement;
    if (at?.isContentEditable || at?.matches('input:not([type=checkbox]), textarea, select')) return;
    const open = [...document.querySelectorAll('dialog[open]')];
    if (open.some((d) => !d.matches('.settings'))) return;
    e.preventDefault();
    closePop();
    for (const d of open) d.close();
    // A card over the timeline only has to close.
    if (/^#\/(project|timeline)\b/.test(location.hash) && page.querySelector('.tl')) closeCard(); else location.hash = '#/timeline';
  });
  startLive();
  await go();
}

// Shows you as online in the server panel, and signs this page out if you were removed.
let signedIn = false;
setInterval(async () => {
  const state = await api('GET', '/me').catch(() => null);
  if (state?.me) signedIn = true;
  else if (state && signedIn) location.reload();
}, 60_000);

// Teammates' changes show up as they happen, a few at a time. A page where you are filling something in waits.
let soon = 0;
const catchUp = async () => {
  soon = 0;
  const busy = document.querySelector('dialog[open]')
    || (!document.querySelector('.tl') && document.activeElement?.matches('#page :is(input, textarea):not(.peek-title)'));
  await knowPeople;
  if (busy) { soon = setTimeout(catchUp, 2000); return; }
  if (refresh) await attempt(refresh);
  window.dispatchEvent(new Event('favorites'));
};
onLive((e) => {
  const behindCard = document.querySelector('.tl, .report-split, .hub, .page-wrap'); // (the card saves small changes without asking these to refresh)
  if (e.type === 'open' || (e.type === 'change' && (e.by !== PAGE || behindCard))) soon ||= setTimeout(catchUp, 300);
});

// Picks up teammates' changes when you come back to the window.
window.addEventListener('focus', () => { if (refresh) attempt(refresh); attempt(async () => refreshCard()); });

start().catch((e) => app.replaceChildren(h('main', { class: 'auth-page' }, h('div', { class: 'auth' },
  h('p', {}, e.message), h('button', { class: 'btn', onclick: () => location.reload() }, 'Try again')))));
