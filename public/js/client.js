// A client's own place: a main page with links to everything, pages inside pages, meeting notes, monthly reports, projects, links and files.
// The menu under the logo goes there and back.
import { PEOPLE_COLORS, api, attempt, avatar, h, money, monthName, num, numberInput, shiftMonth, showDate, stagePill, swap, thisMonth, toast, today } from './util.js';
import { COLORS, atMouse, closePop, icon, pageIcon, pop } from './pop.js';
import { newProject, openCard } from './card.js';
import { asLink, createAssets, shortLink, teamOnly } from './assets.js';
import { askDelete } from './project.js';
import { showCalculator } from './calculator.js';
import { showPreview, viewToggle } from './preview.js';

export const TABS = [['overview', 'Main page', 'list'], ['meetings', 'Meeting notes', 'note'], ['reports', 'Monthly reports', 'date'], ['projects', 'Projects', 'archive'], ['links', 'Links', 'link'], ['files', 'Files', 'file']];
export const clientColor = (c) => COLORS[c.icon?.split(':')[2]] || PEOPLE_COLORS[c.id % PEOPLE_COLORS.length];
// The icon someone picked, or the first letter.
export const clientMark = (c) => (c.icon ? pageIcon(c.icon)
  : h('span', { class: 'mark', style: { background: clientColor(c) }, 'aria-hidden': 'true' }, [...c.name.trim()][0]?.toUpperCase() ?? '?'));

// Meetings go by their day: 24.11, with the year once it is another one.
export const shortDay = (iso) => `${iso.slice(8)}.${iso.slice(5, 7)}${iso.slice(0, 4) === today().slice(0, 4) ? '' : `.${iso.slice(0, 4)}`}`;
export const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, '') || url; } catch { return url; } };

// The calculation of a client's month, in the client's own place.
export async function openCalculation(client, month) {
  const made = await attempt(() => api('POST', `/clients/${client}/months/${month}/quote`));
  if (made) location.hash = `#/client/${client}/calculation/${made.id}`;
}

export async function showClient(box, { me, args }) {
  const [id, asked, opened] = args;
  if (asked === 'calculation' && me.role !== 'member') return showCalculator(box, { me, args: [opened] });
  if (asked === 'preview' && me.role !== 'member') return showPreview(box, id);
  const inPage = asked === 'page';
  const tab = asked === 'calculation' ? 'reports' : inPage || TABS.some(([k]) => k === asked) ? asked : 'overview';
  const p = await api('GET', `/clients/${id}`);
  let users = new Map();
  let months = [];
  const canEdit = p.can_edit;
  const page = h('div', { class: 'hub' });
  const tell = () => window.dispatchEvent(new Event('favorites')); // the menu shows clients and their pages too

  async function load() {
    const [now, people, list] = await Promise.all([api('GET', `/clients/${id}`), api('GET', '/users'), tab === 'reports' ? api('GET', `/clients/${id}/months`) : []]);
    Object.assign(p, now);
    users = new Map(people.map((u) => [u.id, u]));
    months = list;
    draw();
  }
  // Answers about links and files are the client's page without its lists.
  const took = async (answer) => { if (!answer) return false; Object.assign(p, answer); draw(); return true; };
  const assets = createAssets({ p, took, draw: () => draw(), canEdit });
  const open = (x, fresh) => openCard(x.id, { me, onChange: load, fresh });

  // ---------- adding ----------
  const addLink = (e) => {
    const name = h('input', { placeholder: 'Name, like Figma', 'aria-label': 'Name', maxLength: 200, autocomplete: 'off' });
    const link = h('input', { placeholder: 'Paste a link', 'aria-label': 'Link', inputMode: 'url', maxLength: 4000, autocomplete: 'off' });
    const add = async () => {
      const url = asLink(link.value.trim());
      if (!url) { link.focus(); return; }
      if (await took(await attempt(() => api('POST', `/projects/${p.id}/links`, { url, name: name.value.trim() })))) closePop();
    };
    for (const el of [link, name]) el.addEventListener('keydown', (k) => { if (k.key === 'Enter') add(); });
    pop(e.currentTarget, () => h('div', { class: 'link-form' }, link, name, h('button', { class: 'btn primary wide', onclick: add }, 'Add link')), { label: 'New link' });
  };
  const addMeeting = async () => {
    const made = await attempt(() => api('POST', `/clients/${p.id}/meetings`, { day: today() }));
    if (made) await open(made, true);
    if (made) await attempt(load);
  };
  // A month opens in the calculator. What was written about it is a page of its own.
  const openMonth = (month) => (canEdit ? openCalculation(p.id, month) : openReport(month));
  const openReport = async (month) => {
    const m = months.find((x) => x.month === month);
    if (!m?.id && !canEdit) { toast('Nobody has written this report yet.'); return; }
    const made = m?.id ? m : await attempt(() => api('POST', `/clients/${p.id}/months`, { month }));
    if (made) await open(made);
    if (made && !m?.id) await attempt(load);
  };
  const addMonth = () => openMonth(months.length ? [shiftMonth(months[0].month, 1), thisMonth()].sort().at(-1) : thisMonth());
  const addProject = async (e) => {
    const rest = (await attempt(() => api('GET', '/projects')))?.filter((x) => !x.parent_id && x.client_id !== p.id);
    if (!rest) return;
    let q = '';
    pop(e, (redraw) => [
      h('button', { class: 'pop-item', onclick: () => { closePop(); newProject({ me, onChange: load, client: p.id }); } }, icon('plus'), 'New project'),
      rest.length > 0 && h('div', { class: 'pop-line' }),
      rest.length > 0 && h('input', { placeholder: 'Or find one you have', 'aria-label': 'Find a project', data: { key: 'q' }, value: q, autocomplete: 'off', oninput: (x) => { q = x.target.value; redraw(); } }),
      h('div', { class: 'pop-list' }, rest.filter((x) => x.name.toLowerCase().includes(q.trim().toLowerCase())).map((x) => h('button', {
        class: 'pop-item',
        onclick: async () => { closePop(); if (await attempt(() => api('PATCH', `/projects/${x.id}`, { client_id: p.id }))) await attempt(load); },
      }, pageIcon(x.icon), h('span', { class: 'cut' }, x.name))))], { label: 'Add a project' });
  };

  // ---------- what the client sees ----------
  const share = (e) => {
    const link = () => `${me.address || location.origin}/client#${p.share}`;
    const turn = async (on) => { const now = await attempt(() => api('PUT', `/clients/${p.id}/share`, { on })); if (now) { p.share = now.share; paintShare(); } return !!now; };
    const copy = async () => {
      try { await navigator.clipboard.writeText(link()); toast('Link copied. Anyone who has it can look.'); } catch { toast('Could not copy. Select the link and press Ctrl+C.', 'error'); }
    };
    pop(e.currentTarget, (redraw) => h('div', { class: 'share-box' },
      h('p', { class: 'strong' }, 'View-only link'),
      h('p', { class: 'muted small' }, 'Whoever has it sees this main page, its pages, meetings, links and files, without an account. They can’t change anything. Comments, people and money are never shown, and of a project only its name, dates and status.'),
      h('p', { class: 'muted small' }, 'Monthly reports stay hidden until you show them, one by one. To keep something else for the team, right-click it and choose “Hide from the client”.'),
      p.share ? [
        h('input', { readOnly: true, value: link(), 'aria-label': 'Link for the client', onfocus: (x) => x.target.select() }),
        !me.address && h('p', { class: 'small loss' }, 'This link only works in your own network right now.'),
        h('button', { class: 'btn primary wide', onclick: copy }, 'Copy link'),
        h('a', { class: 'pop-item', href: `/client#${p.share}`, target: '_blank', rel: 'noopener' }, icon('relation'), 'See what they see'),
        h('button', { class: 'pop-item danger-text', onclick: async () => { if (await turn(false)) { redraw(); toast('The link is off. Whoever has it sees nothing now.'); } } }, icon('close'), 'Turn the link off'),
      ] : h('button', { class: 'btn primary wide', onclick: async () => { if (await turn(true)) { redraw(); copy(); } } }, 'Make a link')), { label: 'Share with the client' });
  };
  // Right-click on a meeting or a project.
  const hide = (x) => canEdit && ((e) => {
    e.preventDefault();
    pop(atMouse(e), () => h('div', { class: 'pop-list' }, h('button', {
      class: 'pop-item', onclick: async () => { closePop(); if (await attempt(() => api('PATCH', `/projects/${x.id}`, { team_only: !x.team_only }))) await attempt(load); },
    }, icon('people'), x.team_only ? 'Show to the client' : 'Hide from the client')), { label: x.name });
  });

  const shareButton = canEdit && h('button', { class: 'btn share-button', onclick: share });
  function paintShare() {
    if (!shareButton) return;
    shareButton.classList.toggle('on', !!p.share);
    shareButton.title = p.share ? 'The client’s link is on' : 'A view-only link for the client';
    shareButton.replaceChildren(icon('link'), p.share ? 'Shared' : 'Share');
  }
  paintShare();

  // The main page, and the pages inside it, are written in like any other page.
  if (tab === 'overview' || inPage) {
    const home = !inPage && { view: () => canEdit && viewToggle(false, () => { location.hash = `#/client/${p.id}/preview`; }), buttons: () => shareButton || '', rows: () => TABS.slice(1).map(([key, name, look]) => [`#/client/${p.id}/${key}`, icon(look), name]) };
    const refresh = await openCard(inPage ? Number(opened) || 0 : p.id, { me, into: box, home, onChange: tell });
    if (!refresh) throw new Error('This page is not here anymore. It may be in the Trash.');
    return refresh;
  }

  // ---------- the parts ----------
  const faces = (ids) => h('span', { class: 'faces' }, ids.map((x) => users.get(x)).filter(Boolean).slice(0, 5).map(avatar));
  const part = (key, name, add, label, content) => tab === key && h('section', { class: 'hub-part' },
    h('div', { class: 'hub-top' }, h('h1', { class: 'hub-title' }, name),
      canEdit && h('button', { class: 'btn', 'aria-label': label, onclick: add }, icon('plus'), h('span', {}, label))),
    content());
  const none = (text) => h('p', { class: 'muted hub-none' }, text);
  const newLine = (label, run) => canEdit && h('button', { class: 'new-line', onclick: run }, icon('plus'), label);

  function draw() {
    if (tab === 'overview' || inPage) return;
    const links = p.assets.filter((a) => a.url);
    const files = p.assets.filter((a) => !a.url);
    const projects = p.projects.filter((x) => !x.parent_id);
    const linkCard = (a) => {
      const card = h('div', { class: 'hub-link', oncontextmenu: (e) => { e.preventDefault(); assets.menuAt(e, card, a); } },
        h('a', { href: a.url, target: '_blank', rel: 'noopener noreferrer', title: a.url }, icon('link'),
          h('span', { class: 'hub-words' }, h('span', { class: 'cut' }, a.name === a.url ? shortLink(a.url) : a.name), h('span', { class: 'cut muted small' }, a.team_only ? 'Team only' : hostOf(a.url)))),
        canEdit && h('button', { class: 'tool', title: 'More', 'aria-label': `More: ${a.name}`, onclick: (e) => assets.menu(e.currentTarget, card, a) }, icon('more')));
      return card;
    };
    const projectRow = (x) => h('button', { class: 'hub-row', onclick: () => open(x), oncontextmenu: hide(x) },
      pageIcon(x.icon), h('span', { class: 'hub-words' }, h('span', { class: 'cut' }, x.name), h('span', { class: 'cut muted small' }, `${showDate(x.start)} → ${showDate(x.end)}`)),
      x.team_only && teamOnly(), x.archived && h('span', { class: 'muted small hub-extra' }, 'In the archive'), faces([...new Set([x.lead_id, ...x.members])]), stagePill(x.stage));

    // Meetings: the day is the name, with what it was about after it.
    const meetingRow = (m) => h('tr', { onclick: (e) => { if (!e.target.closest('input')) open(m); }, oncontextmenu: hide(m) },
      h('td', {}, h('button', { class: 'month-name', data: { key: `m${m.id}` } }, m.icon ? pageIcon(m.icon) : icon('note'), h('span', {}, shortDay(m.start)),
        m.name !== 'Untitled' && h('span', { class: 'cut' }, m.name), m.name === 'Untitled' && m.first && h('span', { class: 'cut muted' }, m.first), m.team_only && teamOnly())),
      h('td', { class: 'hub-extra' }, faces(m.members)),
      h('td', { class: 'num muted hub-extra' }, m.todos > 0 ? `${m.todos} left` : ''),
      h('td', { class: 'num' }, canEdit ? numberInput({
        value: m.time, key: `t${m.id}`, label: `Hours of ${shortDay(m.start)}`,
        save: async (time) => { await api('PATCH', `/projects/${m.id}`, { time }); await attempt(load); return true; },
      }) : m.time ? num(m.time) : h('span', { class: 'muted' }, '–')));
    const meetings = () => [
      h('div', { class: 'table-wrap' }, h('table', { class: 'hub-table meetings' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Meeting date'), h('th', { class: 'hub-extra' }, 'People'), h('th', { class: 'num hub-extra' }, 'To-dos'), h('th', { class: 'num' }, 'Time, h'))),
        h('tbody', {}, p.meetings.map(meetingRow)),
        p.meetings.some((m) => m.time) && h('tfoot', {}, h('tr', {}, h('td', { class: 'muted' }, 'All together'), h('td', { class: 'hub-extra' }), h('td', { class: 'hub-extra' }), h('td', { class: 'num' }, `${num(p.meetings.reduce((s, m) => s + m.time, 0))}h`))))),
      !p.meetings.length && none('No meetings yet. Each one is a page for what you talked about.'), newLine('New page', addMeeting)];

    const owner = me.role === 'owner';
    const cents = (n) => (n ? h('span', { class: n < 0 ? 'loss' : '' }, money(n)) : h('span', { class: 'muted' }, '–'));
    const hours = (n) => (n ? `${num(n)}h` : h('span', { class: 'muted' }, '–'));
    const seen = (m) => h('button', { class: 'month-name', 'aria-label': `Report text of ${monthName(m.month)}`, onclick: (e) => { e.stopPropagation(); openReport(m.month); } },
      icon('note'), !m.id || (!m.first && m.team_only) ? h('span', { class: 'muted' }, canEdit ? 'Write' : 'Not written yet') : m.team_only ? 'Team only' : 'Client sees it');
    const monthRow = (m) => h('tr', { onclick: () => openMonth(m.month) },
      h('td', {}, h('button', { class: 'month-name', data: { key: m.month } }, icon('file'), h('span', {}, monthName(m.month)), m.first && h('span', { class: 'cut muted' }, m.first))),
      h('td', { class: 'hub-extra' }, seen(m)), h('td', { class: 'num' }, hours(m.hours)), h('td', { class: 'num hub-extra' }, hours(m.meetings)),
      owner && [h('td', { class: 'num' }, cents(m.money.budget)), h('td', { class: 'num' }, cents(m.money.profit))]);
    const reports = () => [
      h('div', { class: 'table-wrap' }, h('table', { class: `hub-table${owner ? ' reports' : ''}` },
        h('thead', {}, h('tr', {}, h('th', {}, 'Month'), h('th', { class: 'hub-extra' }, 'Report'), h('th', { class: 'num' }, 'Hours'), h('th', { class: 'num hub-extra' }, 'Meetings'),
          owner && [h('th', { class: 'num' }, 'Client pays'), h('th', { class: 'num' }, 'Profit')])),
        h('tbody', {}, months.map(monthRow)))),
      newLine('New month', addMonth)];

    swap(page,
      part('links', 'Links', addLink, 'New link', () => (links.length ? h('div', { class: 'hub-links' }, links.map(linkCard)) : none('Figma, Drive, Discord, brand kit: everything you keep looking for.'))),
      part('meetings', 'Meeting notes', addMeeting, 'New meeting', meetings),
      part('reports', 'Monthly reports', addMonth, 'New month', reports),
      part('projects', 'Projects', (e) => addProject(e.currentTarget), 'Add project', () => (projects.length ? h('div', { class: 'hub-list' }, projects.map(projectRow)) : none('No projects yet.'))),
      part('files', 'Files', () => assets.input.click(), 'Upload files', () => (files.length || assets.uploads.length ? h('div', { class: 'assets' }, files.map(assets.card), assets.waiting()) : none(canEdit ? 'Logos, fonts, briefs. You can also drop files anywhere on this page.' : 'No files yet.'))));
  }

  page.addEventListener('dragover', (e) => { if (canEdit && e.dataTransfer.types.includes('Files')) e.preventDefault(); });
  page.addEventListener('drop', (e) => { if (canEdit && e.dataTransfer.files.length) { e.preventDefault(); assets.uploadAll([...e.dataTransfer.files]); } });
  box.append(page, assets.input);
  await load();
  if (opened && asked === tab) box.addEventListener('shown', () => open({ id: Number(opened) }), { once: true });
  return load;
}
