// The project card: opens over the page, like a page in Notion. A client's main page and the pages inside it are drawn by the same code,
// but in the page itself (into) instead of over it.
import { MONTHS, PAGE, STAGES, api, attempt, avatar, dayNumber, fadeOut, fromDayNumber, h, num, numberInput, photoUrl, showDate, stagePill, swap, toast, today } from './util.js';
import { closePop, icon, pageIcon, pickIcon, pop, popIsOpen } from './pop.js';
import { asLink, createAssets, shortLink, teamOnly } from './assets.js';
import { clientMark } from './client.js';
import { clientColor, paintTint, pictureColors } from './tint.js';
import { meetPart } from './meet.js';
import { invoiceHash } from './invoice.js';
import { createEditor, redrawText, showText } from './editor.js';
import { createCursors, onLive } from './live.js';
import { follow, mergeLine } from './merge.js';
import { createTalk } from './talk.js';
import { isPhoto, savePhoto } from './photos.js';
import { addressOf, askDelete, copyLink, offerUndo, replaced } from './project.js';
import { makePage, newPageRow, pageHash, pageRows, pathTo, quickBox, quickRow } from './pages.js';
import { createWork } from './work.js';
import { createShare } from './sharebox.js';
import { createProvided } from './provided.js';

let current = null; // the open card
let below = null; // the page in the main area, when it is one of these
const front = () => current ?? below;
export const closeCard = () => current?.close();
export const closePage = () => below?.close() ?? true;
export const refreshCard = async () => { await below?.refresh(); await current?.refresh(); };
export const openCardId = () => current?.id ?? null;
onLive((e) => { below?.hear(e); current?.hear(e); });
window.addEventListener('pages', () => below?.pages());

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  if (popIsOpen()) closePop(); else closeCard();
});
window.addEventListener('beforeunload', (e) => { for (const it of [below, current]) if (it?.unsaved()) { it.save(); e.preventDefault(); } });

// fresh: just made with "New". It goes away again if it's closed without being touched.
// into: the part of the page to draw in, with home: { buttons, rows } for a client's main page.
export async function openCard(id, { me, onChange, fresh = false, into = null, home = null }) {
  if (!into && current && !(await current.close())) return;
  const loaded = await attempt(() => Promise.all([api('GET', `/projects/${id}`), api('GET', '/projects'), api('GET', '/users'), api('GET', '/clients')]));
  // The address names the open card, so refreshing the page opens it again. Closing puts back what was there.
  // In a client's place it stays there. Its pages have an address of their own already.
  const hub = /^#\/client\/\d+\/\w+/.exec(location.hash)?.[0];
  const own = into || /^#\/client\/\d+(\/(overview|page\b.*))?$/.test(location.hash);
  const here = own ? location.hash : hub ? `${hub}/${id}` : `#/project/${id}`;
  const back = own ? here : hub || (/^#\/project\//.test(location.hash) ? '#/timeline' : location.hash || '#/timeline');
  const leave = () => { if (location.hash === here) history.replaceState(null, '', back); };
  if (!loaded) leave();
  if (!loaded || (!into && current)) return;
  let [p, projects, userList, clients] = loaded;
  const isMeeting = p.kind === 'meeting';
  const isReport = p.kind === 'report';
  const isHome = p.kind === 'client';
  const isPage = p.kind === 'page' || isHome;
  const isProject = p.kind === 'project';
  if (p.for_month && p.client_id) { // calculated for a client's month
    if (me.role === 'member') location.hash = `#/client/${p.client_id}/reports`; else location.hash = invoiceHash(p.client_id, p.for_month);
    return;
  }
  if (isPage && !into) { // someone followed a tag into a page
    const there = `#/${addressOf(p)}`;
    if (location.hash !== there) location.hash = there;
    return;
  }
  history.replaceState(null, '', here);
  const word = isProject ? 'project' : isHome ? 'client' : p.kind;
  let users = new Map(userList.map((u) => [u.id, u]));
  const canEdit = p.can_edit;
  let touched = !fresh;
  let shown = false; // a new page only goes away by itself when it could be seen
  const before = document.activeElement;

  // ---------- saving ----------
  const took = async (answer) => {
    if (!answer) return false;
    touched = true;
    const { rev, body, ...rest } = answer; // the text has its own saving
    Object.assign(p, rest);
    draw();
    await attempt(async () => { projects = await api('GET', '/projects'); draw(); await onChange?.(); });
    return true;
  };
  // After an Undo, when this card may be closed already.
  const showAgain = async () => { await onChange?.(); await refreshCard(); window.dispatchEvent(new Event('favorites')); };
  const save = async (change) => {
    touched = true;
    const old = replaced(p, change);
    const done = await took(await attempt(() => api('PATCH', `/projects/${p.id}`, change)));
    if (done && old) offerUndo(p, old, change, showAgain);
    return done;
  };

  // Only owners get p.monthly, because only they see the money.
  const payChoice = () => h('div', { class: 'switch', role: 'group', 'aria-label': 'Client pays' }, [[false, 'One time'], [true, 'Monthly']].map(([monthly, label]) => h('button', {
    'aria-pressed': String(p.monthly === monthly), data: { pay: String(monthly) },
    onclick: async (e) => {
      if (p.monthly === monthly) return;
      for (const b of e.currentTarget.parentElement.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
      touched = true;
      const done = await attempt(() => api('PUT', `/projects/${p.id}/money`, { monthly }));
      if (!done) { draw(); return; }
      p.monthly = done.monthly;
      await attempt(async () => onChange?.());
    },
  }, label)));

  // ---------- pop-ups ----------
  const searchBox = (key, placeholder, get, set, onEnter) => h('input', {
    placeholder, 'aria-label': placeholder, data: { key }, value: get(), autocomplete: 'off',
    oninput: (e) => set(e.target.value), onkeydown: (e) => { if (e.key === 'Enter') onEnter?.(); },
  });
  const pickPeople = (anchor, label, isOn, toggle, single) => {
    let q = '';
    pop(anchor, (redraw) => [
      searchBox('q', 'Search people', () => q, (v) => { q = v; redraw(); }),
      h('div', { class: 'pop-list' }, [...users.values()].filter((u) => (u.active || isOn(u.id)) && u.name.toLowerCase().includes(q.toLowerCase())).map((u) => h('button', {
        class: 'pop-item', 'aria-pressed': String(isOn(u.id)),
        onclick: async () => { await toggle(u.id); if (single) closePop(); else redraw(); },
      }, avatar(u), h('span', { class: 'grow' }, u.name), isOn(u.id) && icon('todo'))))], { label });
  };
  const flip = (list, x) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

  const pickStage = (e) => pop(e.currentTarget, () => h('div', { class: 'pop-list' }, STAGES.map(([s]) => h('button', {
    class: 'pop-item', 'aria-pressed': String(s === p.stage), onclick: () => { closePop(); save({ stage: s }); },
  }, stagePill(s)))), { label: 'Status' });

  const pickDates = (e) => {
    let { start, end } = p;
    let half = false; // the first day is chosen, waiting for the second
    let [y, m] = start.split('-').map(Number);
    const send = () => { if (start !== p.start || end !== p.end) save({ start, end }); };
    const typed = (key) => h('input', {
      value: showDate(key === 'start' ? start : end), inputMode: 'numeric', maxLength: 10, 'aria-label': key === 'start' ? 'Start date, day/month/year' : 'End date, day/month/year',
      onkeydown: (ev) => { if (ev.key === 'Enter') ev.target.blur(); },
      onchange: (ev) => {
        const [, d, mo, yr] = /^(\d{1,2})[./-](\d{1,2})[./-](20\d{2})$/.exec(ev.target.value.trim()) || [];
        const v = d && `${yr}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
        if (!v || Number.isNaN(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) { toast('Type a date like 22/11/2026.', 'error'); repaint(); return; }
        if (key === 'start') { start = v; if (end < v || isMeeting) end = v; } else { end = v; if (start > v) start = v; }
        half = false;
        [y, m] = v.split('-').map(Number);
        repaint();
      },
    });
    let repaint;
    pop(e.currentTarget, (redraw) => {
      repaint = redraw;
      const first = Date.UTC(y, m - 1, 1) / 86400000;
      const from = first - ((new Date(first * 86400000).getUTCDay() + 6) % 7);
      const go = (n) => () => { m += n; if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; } redraw(); };
      return h('div', { class: 'cal' },
        h('div', { class: 'cal-in' }, typed('start'), !isMeeting && typed('end')),
        h('div', { class: 'cal-top' }, h('b', { class: 'grow' }, `${MONTHS[m - 1]} ${y}`),
          h('button', { class: 'tool', 'aria-label': 'Earlier month', onclick: go(-1) }, icon('left')), h('button', { class: 'tool', 'aria-label': 'Later month', onclick: go(1) }, icon('right'))),
        h('div', { class: 'cal-grid' }, ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => h('span', { class: 'muted small' }, d)),
          Array.from({ length: 42 }, (_, n) => {
            const d = fromDayNumber(from + n);
            const cls = [d === start || d === end ? 'edge-day' : d > start && d < end ? 'in' : '', Number(d.slice(5, 7)) === m ? '' : 'out', d === today() ? 'now' : ''].join(' ');
            return h('button', {
              class: `day ${cls}`, 'aria-label': showDate(d),
              onclick: () => {
                if (isMeeting) { start = end = d; closePop(); return; }
                if (!half) { start = d; end = d; half = true; } else { [start, end] = [start, d].sort(); half = false; }
                redraw();
              },
            }, String(Number(d.slice(8))));
          })),
        !isMeeting && h('p', { class: 'muted small' }, half ? 'Now choose the last day.' : `${dayNumber(end) - dayNumber(start) + 1} days`));
    }, { label: 'Dates', onClose: send });
  };

  // A picture of one's own, as the icon or across the top.
  const choosePicture = (key) => h('input', {
    type: 'file', accept: 'image/*',
    onchange: async (e) => {
      const [file] = e.target.files;
      if (!file) return;
      const saved = await attempt(() => savePhoto(p.id, file, (n) => showSaved(`Adding the picture ${n}%`)));
      showSaved('');
      if (saved) await save({ [key]: key === 'icon' ? `f:${saved.f}` : saved.f, ...(isHome && key === 'icon' ? { tint: '' } : {}) }); // the color comes from the new picture
    },
  }).click();
  // Without its icon a client keeps the color it had.
  const chooseIcon = (e) => pickIcon(e.currentTarget, p.icon, (icon) => save({ icon, ...(isHome ? { tint: icon ? '' : clientColor(p) } : {}) }), isPage && (() => choosePicture('icon')),
    isHome && { now: p.tint || (p.icon ? '' : clientColor(p)), set: (tint) => save({ tint }), fromPicture: () => pictureColors(p) });
  const chooseCover = (e) => {
    if (!p.cover) { choosePicture('cover'); return; }
    pop(e.currentTarget, () => h('div', { class: 'pop-list' },
      h('button', { class: 'pop-item', onclick: () => { closePop(); choosePicture('cover'); } }, icon('photos'), 'Another picture'),
      h('button', { class: 'pop-item', onclick: () => { closePop(); save({ cover: '' }); } }, icon('trash'), 'Remove')), { label: 'Cover' });
  };

  const pickClient = (e) => {
    const set = (client_id) => { closePop(); if (client_id !== p.client_id) save({ client_id }); };
    pop(e.currentTarget, () => h('div', { class: 'pop-list' },
      p.client_id && h('a', { class: 'pop-item', href: `#/client/${p.client_id}/overview`, onclick: () => closePop() }, icon('relation'), 'Go to this client'),
      p.client_id && h('button', { class: 'pop-item', onclick: () => set(null) }, icon('close'), 'No client'),
      p.client_id && h('div', { class: 'pop-line' }),
      clients.length ? clients.map((c) => h('button', { class: 'pop-item', 'aria-current': String(c.id === p.client_id), onclick: () => set(c.id) }, clientMark(c), h('span', { class: 'cut' }, c.name)))
        : h('div', { class: 'muted small pop-note' }, 'No clients yet. Add one in the menu under the logo.')), { label: 'Client' });
  };
  const more = (e) => pop(e.currentTarget, () => h('div', { class: 'pop-list' },
    h('button', { class: 'pop-item', onclick: () => { closePop(); copyLink(me, p); } }, icon('link'), 'Copy link'),
    isPage && !isHome && canEdit && [
      h('button', { class: 'pop-item', onclick: () => { closePop(); save({ team_only: !p.team_only }); } }, icon('people'), p.team_only ? 'Show to the client' : 'Hide from the client'),
      h('button', { class: 'pop-item', onclick: () => { closePop(); assets.input.click(); } }, icon('file'), 'Add files')],
    canEdit && !p.parent_id && isProject && h('button', {
      class: 'pop-item', onclick: () => { closePop(); save({ archived: !p.archived }); },
    }, icon(p.archived ? 'restore' : 'archive'), p.archived ? 'Restore from archive' : 'Archive'),
    canEdit && h('button', {
      class: 'pop-item danger-text',
      onclick: () => {
        closePop();
        if (isHome) { askDelete(p, 'Its pages, links, meetings and reports go along. Its projects stay on the timeline.', () => { remove(); location.hash = '#/timeline'; window.dispatchEvent(new Event('favorites')); }, async () => { window.dispatchEvent(new Event('favorites')); location.hash = here; }); return; }
        if (isPage) { askDelete(p, 'The pages inside it go along.', () => { const up = p.parent_id; remove(); location.hash = up ? pageHash(p.client_id, up) : `#/client/${p.client_id}/overview`; }, async () => { location.hash = here; }); return; }
        askDelete(p, projects.some((x) => x.parent_id === p.id) && 'Its sub-items go along.', async () => { remove(); await attempt(async () => onChange?.()); }, showAgain);
      },
    }, icon('trash'), isHome ? 'Delete client' : 'Delete')), { label: 'More' });

  // ---------- the link for a client ----------
  const setShare = async (change) => { touched = true; Object.assign(p, await api('PUT', `/projects/${p.id}/share`, change)); return true; };
  const share = isProject && canEdit && createShare({
    me, key: () => p.share, turn: (on) => setShare({ on }),
    about: ['Whoever has it sees this project without an account: name, status, dates and the text with its to-dos. They can’t change anything. People, comments and money are never shown.'],
    extra: (redraw) => h('label', { class: 'share-files' }, h('input', { type: 'checkbox', checked: p.share_files, onchange: async (e) => { if (!(await attempt(() => setShare({ files: e.target.checked })))) redraw(); } }), 'Assets and export drive'),
  });

  // ---------- parts of the page ----------
  const person = (uid) => { const u = users.get(uid); return u && h('span', { class: 'who' }, avatar(u), u.name); };
  const value = (content, edit, label) => {
    const inside = content.filter(Boolean);
    const shown = inside.length ? inside : h('span', { class: 'empty-value' }, 'Empty');
    if (!canEdit || !edit) return h('div', { class: 'value' }, shown);
    return h('div', {
      class: 'value can', role: 'button', tabIndex: 0, 'aria-label': `${label}: change`,
      onclick: edit,
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); edit(e); } },
    }, shown);
  };

  const top = h('div', { class: 'peek-top' });
  const head = h('div');
  const coverBox = h('div');
  const linksBox = h('div', { class: 'quick-box' });
  const propsBox = h('div');
  const assetsBox = h('section', { class: 'peek-part' });
  const masterBox = h('section', { class: 'peek-part' });

  // The name is saved while it is typed. nameBase is the name others have.
  const shownName = (n) => (n === 'Untitled' ? '' : n);
  let nameBase = shownName(p.name);
  let nameDirty = false;
  let nameTimer = 0;
  let nameBusy = null;
  const sendName = async () => {
    clearTimeout(nameTimer);
    nameTimer = 0;
    while (nameBusy) await nameBusy;
    if (!nameDirty) return;
    nameDirty = false;
    const sent = title.value;
    nameBusy = attempt(() => api('PATCH', `/projects/${p.id}`, { name: sent }));
    const answer = await nameBusy;
    nameBusy = null;
    if (answer) { p.name = answer.name; nameBase = sent; if (into) onChange?.(); }
  };
  const nameLater = () => { nameTimer ||= setTimeout(sendName, 350); };
  const hearName = (name) => {
    p.name = name;
    const now = shownName(name);
    if (!canEdit || isReport) { title.textContent = name; drawCursors(); return; }
    if (now === nameBase.trim()) return;
    const own = nameDirty || !!nameBusy;
    const { text, mine } = mergeLine(nameBase, title.value, now);
    const next = own ? text : now;
    nameBase = now;
    if (next === title.value) return;
    const [from, to] = [mine(title.selectionStart), mine(title.selectionEnd)];
    title.value = next;
    if (document.activeElement === title) title.setSelectionRange(from, to);
    fit(title);
    if (own) { nameDirty = true; nameLater(); }
    drawCursors();
  };
  const title = canEdit && !isReport
    ? h('textarea', {
      class: 'peek-title', rows: 1, maxLength: 200, 'aria-label': isProject ? 'Project name' : 'Name', placeholder: isMeeting ? 'What was it about?' : 'New page', value: shownName(p.name),
      oninput: () => { touched = true; nameDirty = true; fit(title); nameLater(); tellCaret(); drawCursors(); },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); title.blur(); if (editor) editor.focus(); } },
      onblur: () => { sendName(); tellCaret(); },
      onfocus: () => tellCaret(), onkeyup: () => tellCaret(), onclick: () => tellCaret(), onselect: () => tellCaret(),
    })
    : h('h1', { class: 'peek-title' }, p.name);
  // The same name, laid out the same way but not visible: a text box can't say where its letters are.
  const mirrorLine = h('div');
  const nameMirror = h('div', { class: 'peek-title name-mirror', 'aria-hidden': 'true' }, mirrorLine);
  const nameCursors = createCursors(nameMirror);
  const fit = (el) => { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; };

  const meetBox = h('div', { class: 'meet-place' });
  function draw() {
    share?.paint?.();
    const client = clients.find((c) => c.id === (isHome ? p.id : p.client_id));
    const crumb = (href, picture, name) => h('a', { class: 'crumb', href }, picture, h('span', { class: 'cut' }, name));
    top.replaceChildren(
      isHome ? home?.view?.() || '' : into ? h('nav', { class: 'crumbs', 'aria-label': 'Where this page is' }, client && crumb(`#/client/${client.id}/overview`, clientMark(client), client.name),
        pathTo(p.id).map((x) => [h('span', { class: 'muted' }, '/'), crumb(pageHash(p.client_id, x.id), pageIcon(x.icon), x.name)]))
        : h('button', { class: 'tool', title: 'Full page', 'aria-label': 'Full page', onclick: () => { wrap.classList.toggle('full'); fit(title); } }, icon('expand')),
      h('span', { class: 'grow' }),
      isPage && p.team_only ? teamOnly() : '',
      h('span', { class: 'muted small saved' }, savedText),
      hereBox,
      home?.buttons?.() ?? '',
      share ? share.button : '',
      isProject && h('button', {
        class: `tool ${p.favorite ? 'starred' : ''}`, title: p.favorite ? 'Remove from favorites' : 'Add to favorites', 'aria-label': 'Favorite', 'aria-pressed': String(p.favorite),
        onclick: async () => {
          if (!(await attempt(() => api('PUT', `/projects/${p.id}/favorite`, { on: !p.favorite })))) return;
          p.favorite = !p.favorite;
          draw();
          window.dispatchEvent(new Event('favorites'));
        },
      }, icon('star')) || '',
      h('button', { class: 'tool', title: 'More', 'aria-label': 'More', onclick: more }, icon('more')),
      into ? '' : h('button', { class: 'tool close-card', title: 'Close', 'aria-label': 'Close', onclick: () => closeCard() }, icon('close')));

    if (isPage) {
      const shown = p.cover || isHome;
      coverBox.className = shown ? 'cover' : '';
      if (isHome) paintTint(coverBox, { ...p });
      coverBox.replaceChildren(...[p.cover && h('img', { src: photoUrl(p.cover), alt: '' }),
        shown && canEdit && h('button', { class: 'cover-tool', onclick: chooseCover }, icon('photos'), p.cover ? 'Change cover' : 'Add a cover')].filter(Boolean));
    }

    head.replaceChildren(...[p.archived && h('div', { class: 'archived-note' }, icon('archive'), h('span', { class: 'grow' }, 'This project is in the archive.'),
      canEdit && h('button', { class: 'btn', onclick: () => save({ archived: false }) }, 'Restore')), p.icon || isHome
      ? h(canEdit ? 'button' : 'div', { class: 'page-icon', 'aria-label': isHome ? 'Picture of the client' : 'Icon', title: isHome && canEdit ? 'Change picture' : undefined, onclick: canEdit && chooseIcon },
        isHome ? clientMark(p) : pageIcon(p.icon), isHome && canEdit && h('span', { class: 'icon-tool', 'aria-hidden': 'true' }, icon('photos')))
      : canEdit && h('button', { class: 'add-icon', onclick: chooseIcon }, icon('smile'), 'Add icon'),
      canEdit && isPage && !isHome && !p.cover && h('button', { class: 'add-icon add-cover', onclick: chooseCover }, icon('photos'), 'Add cover')].filter(Boolean));
    if (isHome) meetBox.replaceChildren(...[meetPart({ url: p.meet, canEdit, save: (meet) => save({ meet }) })].filter(Boolean));
    page.classList.toggle('with-cover', isPage && !!(p.cover || isHome));
    page.classList.toggle('with-icon', !!(p.icon || isHome));

    const lead = p.lead_id && person(p.lead_id);
    const LINK = ['Hidden, only for the team', 'The text', 'The text and the hours'];
    const seen = p.team_only ? 0 : isReport && p.hours_shared ? 2 : 1;
    const pickLink = (e) => pop(e.currentTarget, () => h('div', { class: 'pop-list' }, LINK.map((label, n) => h('button', {
      class: 'pop-item', 'aria-current': String(n === seen), onclick: () => { closePop(); save({ team_only: n === 0, hours_shared: n === 2 }); },
    }, label)), h('p', { class: 'muted small pop-note' }, 'What people cost and what the client pays is never shown.')), { label: 'What the client sees' });
    const rows = isReport ? [['Client sees', [LINK[seen]], pickLink, 'link']] : isMeeting ? [
      ['Time, h', [canEdit ? numberInput({ value: p.time, key: 'time', label: 'Hours it took', save: (time) => save({ time }) }) : p.time ? num(p.time) : null], null, 'status'],
      ['People', p.members.map(person), (e) => pickPeople(e.currentTarget, 'People', (u) => p.members.includes(u), (u) => save({ members: flip(p.members, u) }))],
      ['Client link', [p.team_only ? 'Hidden, only for the team' : 'Visible to the client'], () => save({ team_only: !p.team_only }), 'link'],
    ] : [
      ['Task Lead', [lead], (e) => pickPeople(e.currentTarget, 'Task Lead', (u) => u === p.lead_id, (u) => save({ lead_id: u === p.lead_id ? null : u }), true)],
      ['Makers', p.members.map(person), (e) => pickPeople(e.currentTarget, 'Makers', (u) => p.members.includes(u), (u) => save({ members: flip(p.members, u) }))],
      ...(!p.parent_id && (canEdit || client) ? [['Client', [client && h('span', { class: 'who' }, clientMark(client), client.name)], pickClient, 'star']] : []),
    ];
    if (!isPage) swap(propsBox,
      !isReport && h('div', { class: 'peek-main' },
        !isMeeting && h('div', {}, h('div', { class: 'prop-top' }, icon('status'), 'Status'),
          h(canEdit ? 'button' : 'div', { class: 'main-value', onclick: canEdit && pickStage, 'aria-label': 'Status' }, stagePill(p.stage))),
        h('div', {}, h('div', { class: 'prop-top' }, icon('date'), isMeeting ? 'Date' : 'Start date'),
          h(canEdit ? 'button' : 'div', { class: 'main-value', onclick: canEdit && pickDates, 'aria-label': 'Dates' }, isMeeting ? showDate(p.start) : `${showDate(p.start)} → ${showDate(p.end)}`)),
        p.monthly !== undefined && h('div', {}, h('div', { class: 'prop-top' }, 'Client pays'), payChoice())),
      h('div', { class: 'peek-part' }, isProject && h('div', { class: 'part-name' }, 'Properties'),
        rows.map(([label, content, edit, picture = 'people']) => h('div', { class: 'peek-prop' },
          h('div', { class: 'prop-label' }, icon(picture), label), value(content, edit, label)))));

    // A client's links have a page of their own, and other pages show theirs once there are any.
    assetsBox.hidden = isHome || (!isProject && !isMeeting && !p.assets.length && !assets.uploads.length);
    assetsBox.replaceChildren(...[
      h('div', { class: 'part-name' }, icon('assets'), isPage ? 'Files' : 'Assets'),
      p.assets.length || assets.uploads.length
        ? h('div', { class: 'assets' }, p.assets.map(assets.card), assets.waiting(),
          canEdit && h('button', { class: 'asset asset-add', onclick: assets.add, 'aria-label': 'Add a file or link', title: 'Add a file or link' }, icon('plus')))
        : canEdit ? h('button', { class: 'empty-button', onclick: assets.add }, 'Empty') : h('span', { class: 'empty-value pad' }, 'Empty')]);
    if (isProject) drawMaster();
    drawPages();
    if (provided) provided.draw({ ...p, adds: canEdit });

    talk.draw(p.comments, `project/${p.id}`);
  }
  // The pages inside this one. A page that is a line in the text is not listed again, and comes back here when the line is deleted.
  let placed = '';
  const inText = () => new Set((editor ? editor.get() : base).filter((b) => b.t === 'page').map((b) => b.id));
  function drawPages() {
    if (!isPage) return;
    const skip = inText();
    placed = [...skip].join();
    const parent = isHome ? null : p.id;
    const list = pageRows({ parent, skip, canEdit });
    const add = canEdit && newPageRow(isHome ? p.id : p.client_id, parent);
    linksBox.replaceChildren(...[isHome ? quickBox('Quick Links', [[...list, add].filter(Boolean), home?.rows?.().map(([href, picture, name]) => quickRow(href, picture, name))])
      : list.length ? quickBox('Pages', [[...list, add].filter(Boolean)]) : add].filter(Boolean));
  }

  // ---------- assets ----------
  const assets = createAssets({ p, took, draw: () => draw(), canEdit });
  // What the client and the studio give each other, next to the client's main page.
  const provided = isHome && createProvided({
    from: '/api/files/', to: `/api/clients/${p.id}/provided`, took, client: () => ({ name: p.name, mark: () => clientMark(p) }),
    addLink: async (url) => took(await api('POST', `/clients/${p.id}/provided/links`, { url })),
    menu: (e, box, a) => assets.menuAt(e, box, a), canRemove: () => canEdit, remove: async (a) => took(await api('DELETE', `/assets/${a.id}`)),
    most: 1024 ** 3, mostSaid: '1 GB',
  });
  // The link to the final exports. While it is being typed, nothing else draws over it.
  let masterOpen = false;
  function drawMaster(edit = false) {
    if (masterOpen) return;
    masterOpen = edit;
    const input = canEdit && (edit || !p.master) && h('input', {
      value: p.master, placeholder: 'Paste a link', 'aria-label': 'Master export drive', inputMode: 'url', autocomplete: 'off', maxLength: 4000,
      onfocus: () => { masterOpen = true; },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } },
      onpaste: () => { if (!input.value) setTimeout(() => input.blur()); },
      onblur: async () => {
        const master = asLink(input.value.trim());
        if (master !== p.master && !(await save({ master }))) return; // what was typed stays, to correct it
        masterOpen = false;
        drawMaster();
      },
    });
    masterBox.replaceChildren(
      h('div', { class: 'part-name' }, icon('archive'), 'Master export drive'),
      input ? h('div', { class: 'master' }, icon('link'), input)
        : p.master ? h('div', { class: 'master' }, icon('link'),
          h('a', { href: p.master, target: '_blank', rel: 'noopener noreferrer', class: 'cut', title: p.master }, shortLink(p.master)),
          canEdit && h('button', { class: 'tool', title: 'Change the link', 'aria-label': 'Change the master export link', onclick: () => drawMaster(true) }, icon('rename')))
          : h('span', { class: 'empty-value pad' }, 'Empty'));
    if (edit) { input.focus(); input.select(); }
  }

  // ---------- comments ----------
  const talk = createTalk({
    me,
    post: async (text) => took(await attempt(() => api('POST', `/projects/${p.id}/comments`, { text }))),
    remove: async (cid) => took(await api('DELETE', `/comments/${cid}`)),
  });

  // ---------- the text ----------
  // base is the newest text the app is known to have, and p.rev its number. What is written here goes out
  // a few times a second. When someone else was first, both texts are joined and it goes out again.
  let base = p.body;
  let savedText = '';
  let dirty = false;
  let busy = null;
  let timer = 0;
  let sending = null;
  let unsure = false; // a save got no answer, so it may or may not have arrived
  let waiting = null; // news that came in the middle of a half-written letter
  const showSaved = (t) => { savedText = t; const el = top.querySelector('.saved'); if (el) el.textContent = t; };
  const newBase = (rev, body) => {
    const move = follow(base, body);
    for (const o of others) if (o.caret?.in === 'text') o.caret = { ...o.caret, from: move(o.caret.from), to: move(o.caret.to) };
    base = body;
    p.rev = rev;
  };
  const saved = (rev) => { if (sending && rev === p.rev + 1) newBase(rev, sending); };
  const hearText = (rev, body) => {
    if (rev <= p.rev) return;
    if (!editor) { newBase(rev, body); redrawText(textEl, body); drawPages(); return; }
    if (editor.composing()) { waiting = { rev, body }; return; }
    waiting = null;
    editor.join(base, body, dirty || !!busy, unsure);
    unsure = false;
    newBase(rev, body);
    if (isPage && [...inText()].join() !== placed) drawPages();
    tellCaret();
  };
  const saveLater = (ms = Math.max(250, JSON.stringify(base).length / 200)) => { timer ||= setTimeout(saveText, ms); };
  // Answers true when it should be sent again right away.
  const sendText = async () => {
    sending = editor.get();
    dirty = false;
    try {
      const { rev } = await api('PUT', `/projects/${p.id}/body`, { rev: p.rev, body: sending, caret: editor.caret() });
      saved(rev);
      unsure = false;
      if (!editor.uploading()) showSaved('');
      return false;
    } catch (e) {
      dirty = true;
      if (e.status === 409) { hearText(e.data.rev, e.data.body); return !waiting; }
      unsure ||= !e.status;
      if (savedText !== 'Not saved') toast(e.message, 'error');
      showSaved('Not saved');
      saveLater(5000);
      return false;
    } finally { sending = null; }
  };
  const saveText = async () => {
    clearTimeout(timer);
    timer = 0;
    while (busy) await busy;
    for (let more = true; more && dirty && !editor.composing();) {
      busy = sendText();
      more = await busy;
      busy = null;
    }
    if (dirty) saveLater();
  };
  const editor = canEdit && createEditor({
    blocks: p.body,
    me,
    name: String(p.id),
    label: isProject ? 'Project text' : 'Text',
    makePage: isPage && (async () => (await makePage(isHome ? p.id : p.client_id, isHome ? null : p.id))?.id),
    savePhoto: (file, progress) => savePhoto(p.id, file, progress),
    onUpload: (t) => { touched = true; showSaved(t); },
    onChange: () => {
      touched = true;
      dirty = true;
      if (waiting) hearText(waiting.rev, waiting.body);
      saveLater();
      drawCursors();
      if (isPage && [...inText()].join() !== placed) drawPages();
    },
    onCaret: () => tellCaret(),
  });
  // Those who can't write can still tick to-dos.
  const tick = async (i, text, done) => {
    const answer = await attempt(() => api('POST', `/projects/${p.id}/tick`, { i, text, done }));
    if (answer) hearText(answer.rev, answer.body); else redrawText(textEl, base);
  };
  const textEl = editor ? editor.el : showText(p.body, { name: String(p.id), onTick: tick });
  const textCursors = createCursors(textEl);
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const makeTodos = () => {
    if (editor.composing()) return;
    const { lists, points } = editor.makeTodos();
    toast(points ? `Made ${count(lists, 'to-do list')} with ${count(points, 'point')}. Ctrl+Z takes it back.` : 'No lists found. Points start with 1), 1. or -');
  };
  const todoButton = canEdit && h('button', { class: 'text-tool', title: 'Find the lists in the text and turn them into to-dos', onclick: makeTodos }, icon('todo'), 'Make to-do lists');
  const textBox = h('div', { class: 'peek-text' }, todoButton, textEl, textCursors.el);
  if (editor) editor.hover(textBox);

  // ---------- who else is here ----------
  let others = []; // [{ page, id, name, caret }], with carets as places in base
  const hereBox = h('span', { class: 'here' });
  let frame = 0;
  function drawCursors() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const at = (where) => others.filter((o) => o.caret?.in === where).map(({ caret, ...o }) => ({ ...o, from: caret.from, to: caret.to }));
      const inText = at('text');
      const move = inText.length && editor && (dirty || busy) ? follow(base, editor.get()) : (x) => x;
      textCursors.draw(inText.map((o) => ({ ...o, from: move(o.from), to: move(o.to) })));
      mirrorLine.textContent = title.value ?? p.name;
      nameCursors.draw(at('name'));
    });
  }
  const sizes = new ResizeObserver(drawCursors);
  sizes.observe(textEl);
  window.addEventListener('folded', drawCursors);
  sizes.observe(title);
  const setOthers = (people) => {
    // A cursor that was not moved by its owner has already been moved along with the text here.
    const known = new Map(others.map((o) => [o.page, o]));
    others = people.filter((o) => o.page !== PAGE).map((o) => {
      const told = JSON.stringify(o.caret);
      const old = known.get(o.page);
      return { ...o, told, caret: old?.told === told ? old.caret : o.caret };
    });
    const faces = new Map(others.filter((o) => o.id !== me.id).map((o) => [o.id, o]));
    hereBox.replaceChildren(...[...faces.values()].map((p) => avatar(p)));
    drawCursors();
  };
  // Unsent writing takes the cursor along with it, so it is only sent by itself when all is saved.
  const myCaret = () => {
    if (!canEdit) return null;
    if (document.activeElement !== title) return editor.caret();
    return { in: 'name', from: { i: 0, o: title.selectionStart }, to: { i: 0, o: title.selectionEnd } };
  };
  let caretTimer = 0;
  let lastCaret = 'null';
  const tellHere = async () => {
    lastCaret = JSON.stringify(myCaret());
    const r = await api('POST', '/live/here', { project: p.id, caret: JSON.parse(lastCaret) }).catch(() => null);
    if (r?.rev > p.rev && !busy && alive) await attempt(self.refresh);
  };
  function tellCaret() {
    caretTimer ||= setTimeout(() => {
      caretTimer = 0;
      if (front() !== self || JSON.stringify(myCaret()) === lastCaret) return;
      if (dirty || busy) tellCaret(); else tellHere();
    }, 120);
  }

  // ---------- putting it together ----------
  const work = isReport && createWork({ client: p.client_id, month: p.start.slice(0, 7), onChange });
  let alive = true;
  const nameBox = h('div', { class: 'name-box' }, title, nameMirror, nameCursors.el);
  const page = h('div', { class: `peek-page of-${p.kind}` }, head, isHome ? h('div', { class: 'name-row' }, nameBox, meetBox) : nameBox, isPage ? [textBox, linksBox, assetsBox, !isHome && h('section', { class: 'page-talk' }, talk.el)]
    : isReport ? [propsBox, h('hr'), textBox, work.el, assetsBox, talk.el]
      : [propsBox, assetsBox, isProject && masterBox, talk.el, h('hr'), textBox]);
  const card = h('article', {
    class: into ? 'peek inline' : 'peek', ...(into ? {} : { role: 'dialog', 'aria-modal': 'true' }), 'aria-label': p.name, tabIndex: -1,
    ondragover: (e) => { if (canEdit && e.dataTransfer.types.includes('Files')) e.preventDefault(); },
    ondrop: (e) => { if (canEdit && e.dataTransfer.files.length) { e.preventDefault(); if (isHome) { if (!textEl.contains(e.target)) provided.drop(e); } else assets.uploadAll([...e.dataTransfer.files].filter((f) => !textEl.contains(e.target) || !isPhoto(f))); } },
    onpaste: (e) => { // with nothing being written, a pasted photo goes to the end of the text
      const photos = [...e.clipboardData.files].filter(isPhoto);
      if (!editor || !photos.length || e.target.closest('input, textarea, .text')) return;
      e.preventDefault();
      editor.addPhotos(photos);
    },
  }, top, h('div', { class: 'peek-scroll', onscroll: () => { closePop(); } }, isPage && coverBox, provided ? h('div', { class: 'with-provided' }, h('div', { class: 'beside' }, page, provided.el)) : page), assets.input);
  const wrap = into ? h('div', { class: 'page-wrap' }, card, editor && editor.popups)
    : h('div', { class: 'peek-wrap', onpointerdown: (e) => { if (e.target === wrap && !popIsOpen()) closeCard(); } }, card, editor && editor.popups);

  const remove = () => {
    if (!alive) return;
    alive = false;
    closePop();
    for (const t of [timer, nameTimer, caretTimer]) clearTimeout(t);
    cancelAnimationFrame(frame);
    sizes.disconnect();
    window.removeEventListener('folded', drawCursors);
    if (!current || !below) api('POST', '/live/here', { project: null }).catch(() => {});
    editor?.destroy?.();
    if (into) { below = null; wrap.inert = true; return; } // it stays to be seen until the next page is there
    fadeOut(wrap);
    current = null;
    below?.here();
    leave();
    window.dispatchEvent(new Event('card'));
    if (before?.isConnected) before.focus({ preventScroll: true });
  };
  const self = {
    pages: () => { if (alive && isPage) { if (editor) editor.pages(); else redrawText(textEl, base); draw(); } },
    here: () => tellHere(),
    unsaved: () => editor?.uploading?.() || dirty || !!busy || nameDirty,
    save: () => { sendName(); saveText(); },
    // Answers false when the text could not be saved, and then the card stays.
    async close() {
      closePop();
      if (card.contains(document.activeElement)) document.activeElement.blur(); // leaving the name saves it
      if (canEdit) { await sendName(); await editor.settled(); await saveText(); }
      if (dirty) { toast(`The text is not saved yet, so the ${into ? 'page' : 'card'} stays open.`, 'error'); return false; }
      if (!alive) return true;
      const unused = shown && !touched && !assets.uploads.length;
      remove();
      if (unused) { await attempt(() => api('DELETE', `/projects/${p.id}`)); await attempt(async () => onChange?.()); }
      return true;
    },
    async refresh() {
      if (!alive) return;
      let news;
      try { news = await Promise.all([api('GET', `/projects/${p.id}`), api('GET', '/projects'), api('GET', '/users')]); } catch (e) {
        if (e.status !== 404 || !alive) throw e;
        dirty = false;
        remove();
        toast(`This ${word} was deleted.`);
        if (into) location.hash = isHome ? '#/timeline' : `#/client/${p.client_id}/overview`;
        return;
      }
      const [now, list, people] = news;
      if (!alive) return;
      if (work) attempt(work.load);
      [projects, users] = [list, new Map(people.map((u) => [u.id, u]))];
      const { rev, body, name, ...rest } = now;
      Object.assign(p, rest);
      if (!nameDirty && !nameBusy) hearName(name);
      unsure ||= !!busy;
      hearText(rev, body);
      drawSoon();
    },
    hear(e) {
      if (e.type === 'open') { if (front() === self) tellHere(); refreshSoon(); }
      if (work && e.type === 'change' && e.by !== PAGE) workSoon(); // hours, costs and budgets are changed in other places
      if (e.project !== p.id) return;
      if (e.type === 'here') setOthers(e.people);
      if (e.type === 'text') {
        if (e.by === PAGE) { saved(e.rev); return; }
        hearText(e.rev, e.body);
        const who = others.find((o) => o.page === e.by);
        if (who && !waiting) Object.assign(who, { caret: e.caret, told: JSON.stringify(e.caret) });
        drawCursors();
      }
      if (e.type === 'change' && e.by !== PAGE) { if (e.name !== undefined) hearName(e.name); refreshSoon(); }
    },
    id: p.id,
  };
  if (into) below = self; else current = self;
  let workTimer = 0;
  const workSoon = () => { workTimer ||= setTimeout(() => { workTimer = 0; if (alive) attempt(work.load); }, 500); };
  // Several changes in a row are fetched once, and an open menu is left alone until it closes.
  let refreshTimer = 0;
  const refreshSoon = () => { refreshTimer ||= setTimeout(() => { refreshTimer = 0; if (alive) attempt(self.refresh); }, 300); };
  const drawSoon = () => { if (!alive) return; if (popIsOpen()) setTimeout(drawSoon, 400); else draw(); };
  if (work) await attempt(work.load);
  if (!alive) return; // closed again already
  draw();
  if (into) {
    into.classList.add('full');
    into.append(wrap);
    into.addEventListener('shown', () => { if (canEdit) { fit(title); if (p.name === 'Untitled' && p.can_edit && !p.body.length) title.focus(); } tellHere(); }, { once: true });
    return self.refresh;
  }
  document.body.append(wrap);
  shown = true;
  window.dispatchEvent(new Event('card'));
  if (canEdit) fit(title);
  if (fresh && canEdit && !isReport) title.focus(); else card.focus({ preventScroll: true });
  tellHere();
}

export async function newProject({ me, onChange, parent = null, start = parent?.start ?? today(), end, client = null }) {
  const made = await attempt(() => api('POST', '/projects', {
    start, end: end || fromDayNumber(dayNumber(start) + 6), parent_id: parent?.id ?? null, ...(client ? { client_id: client } : {}),
  }));
  if (!made) return;
  await openCard(made.id, { me, onChange, fresh: true });
  await attempt(async () => onChange?.());
}
