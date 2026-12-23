// A client's own place: links, meetings, projects and files. The menu under the logo goes there and back.
import { PEOPLE_COLORS, api, attempt, avatar, h, showDate, stagePill, toast, today } from './util.js';
import { COLORS, atMouse, closePop, icon, pageIcon, pickIcon, pop } from './pop.js';
import { newProject, openCard } from './card.js';
import { asLink, createAssets, shortLink, teamOnly } from './assets.js';
import { askDelete } from './project.js';

export const TABS = [['overview', 'Overview'], ['links', 'Links'], ['meetings', 'Meetings'], ['projects', 'Projects'], ['files', 'Files']];
export const clientColor = (c) => COLORS[c.icon?.split(':')[2]] || PEOPLE_COLORS[c.id % PEOPLE_COLORS.length];
// The icon someone picked, or the first letter.
export const clientMark = (c) => (c.icon ? pageIcon(c.icon)
  : h('span', { class: 'mark', style: { background: clientColor(c) }, 'aria-hidden': 'true' }, [...c.name.trim()][0]?.toUpperCase() ?? '?'));

export const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, '') || url; } catch { return url; } };

const LATEST = 5; // meetings on the overview

export async function showClient(box, { me, args }) {
  const [id, asked, opened] = args;
  const tab = TABS.some(([k]) => k === asked) ? asked : 'overview';
  const p = await api('GET', `/clients/${id}`);
  let users = new Map();
  const canEdit = p.can_edit;
  const all = tab === 'overview';
  const page = h('div', { class: 'hub' });
  const tell = () => window.dispatchEvent(new Event('favorites')); // the menu shows clients too

  async function load() {
    const [now, people] = await Promise.all([api('GET', `/clients/${id}`), api('GET', '/users')]);
    Object.assign(p, now);
    users = new Map(people.map((u) => [u.id, u]));
    draw();
  }
  // Answers about links and files are the client's page without its lists.
  const took = async (answer) => { if (!answer) return false; Object.assign(p, answer); draw(); return true; };
  const assets = createAssets({ p, took, draw: () => draw(), canEdit });
  const save = async (change) => { const done = await took(await attempt(() => api('PATCH', `/projects/${p.id}`, change))); tell(); return done; };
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
    const turn = async (on) => { const now = await attempt(() => api('PUT', `/clients/${p.id}/share`, { on })); if (now) { p.share = now.share; draw(); } return !!now; };
    const copy = async () => {
      try { await navigator.clipboard.writeText(link()); toast('Link copied. Anyone who has it can look.'); } catch { toast('Could not copy. Select the link and press Ctrl+C.', 'error'); }
    };
    pop(e.currentTarget, (redraw) => h('div', { class: 'share-box' },
      h('p', { class: 'strong' }, 'View-only link'),
      h('p', { class: 'muted small' }, 'Whoever has it sees the links, meetings, projects and files here, without an account. They can’t change anything. Comments, people, hours and money are never shown, and of a project only its name, dates and status.'),
      h('p', { class: 'muted small' }, 'To keep something for the team, right-click it and choose “Hide from the client”.'),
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

  // ---------- the parts ----------
  const faces = (ids) => h('span', { class: 'faces' }, ids.map((x) => users.get(x)).filter(Boolean).slice(0, 5).map(avatar));
  const part = (key, name, add, label, content) => (all || tab === key) && h('section', { class: 'hub-part' },
    h('div', { class: 'hub-top' }, all ? h('a', { class: 'hub-title', href: `#/client/${p.id}/${key}` }, name) : h('h1', { class: 'hub-title' }, name),
      canEdit && h('button', { class: all ? 'tool' : 'btn', title: label, 'aria-label': label, onclick: add }, icon('plus'), !all && h('span', {}, label))),
    content);
  const none = (text) => h('p', { class: 'muted hub-none' }, text);

  function draw() {
    const links = p.assets.filter((a) => a.url);
    const files = p.assets.filter((a) => !a.url);
    const running = p.projects.filter((x) => !x.parent_id);
    const shownProjects = all ? running.filter((x) => !x.archived && x.stage !== 'done') : running;
    const meetings = all ? p.meetings.slice(0, LATEST) : p.meetings;

    const head = all && h('header', { class: 'hub-head' },
      h(canEdit ? 'button' : 'span', { class: 'hub-icon', 'aria-label': 'Icon', title: canEdit ? 'Change the icon' : undefined, onclick: canEdit && ((e) => pickIcon(e.currentTarget, p.icon, (v) => save({ icon: v }))) }, clientMark(p)),
      canEdit ? h('input', {
        class: 'hub-name', value: p.name, defaultValue: p.name, maxLength: 200, 'aria-label': 'Client name', data: { key: 'name' },
        onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
        onchange: (e) => { const name = e.target.value.trim(); if (name) save({ name }); else e.target.value = p.name; },
      }) : h('h1', { class: 'hub-name' }, p.name),
      canEdit && h('button', { class: `btn share-button ${p.share ? 'on' : ''}`, title: p.share ? 'The client’s link is on' : 'A view-only link for the client', onclick: share }, icon('link'), p.share ? 'Shared' : 'Share'),
      canEdit && h('button', { class: 'tool', title: 'More', 'aria-label': 'More', onclick: (e) => pop(e.currentTarget, () => h('div', { class: 'pop-list' }, h('button', {
        class: 'pop-item danger-text',
        onclick: () => {
          closePop();
          askDelete(p, 'Its links, files and meetings go along. Its projects stay on the timeline.',
            () => { location.hash = '#/timeline'; tell(); }, () => { tell(); location.hash = `#/client/${p.id}/overview`; });
        },
      }, icon('trash'), 'Delete client')), { label: 'More' }) }, icon('more')));

    const linkCard = (a) => {
      const card = h('div', { class: 'hub-link', oncontextmenu: (e) => { e.preventDefault(); assets.menuAt(e, card, a); } },
        h('a', { href: a.url, target: '_blank', rel: 'noopener noreferrer', title: a.url }, icon('link'),
          h('span', { class: 'hub-words' }, h('span', { class: 'cut' }, a.name === a.url ? shortLink(a.url) : a.name), h('span', { class: 'cut muted small' }, a.team_only ? 'Team only' : hostOf(a.url)))),
        canEdit && h('button', { class: 'tool', title: 'More', 'aria-label': `More: ${a.name}`, onclick: (e) => assets.menu(e.currentTarget, card, a) }, icon('more')));
      return card;
    };
    const meetingRow = (m) => h('button', { class: 'hub-row', onclick: () => open(m), oncontextmenu: hide(m) },
      m.icon ? pageIcon(m.icon) : icon('note'),
      h('span', { class: 'hub-words' }, h('span', { class: 'cut' }, m.name), m.first && h('span', { class: 'cut muted small' }, m.first)),
      m.team_only && teamOnly(),
      m.todos > 0 && h('span', { class: 'muted small hub-extra' }, `${m.todos} to-do${m.todos > 1 ? 's' : ''} left`),
      m.comments > 0 && h('span', { class: 'talk-count', title: 'Comments' }, icon('comment'), String(m.comments)),
      faces(m.members), h('span', { class: 'muted small' }, showDate(m.start)));
    const projectRow = (x) => h('button', { class: 'hub-row', onclick: () => open(x), oncontextmenu: hide(x) },
      pageIcon(x.icon), h('span', { class: 'hub-words' }, h('span', { class: 'cut' }, x.name), h('span', { class: 'cut muted small' }, `${showDate(x.start)} → ${showDate(x.end)}`)),
      x.team_only && teamOnly(), x.archived && h('span', { class: 'muted small hub-extra' }, 'In the archive'), faces([...new Set([x.lead_id, ...x.members])]), stagePill(x.stage));

    const old = page.contains(document.activeElement) && document.activeElement.dataset.key;
    const typed = old && document.activeElement.value;
    page.replaceChildren(...[
      head,
      part('links', 'Links', addLink, 'New link', links.length ? h('div', { class: 'hub-links' }, links.map(linkCard)) : none('Figma, Drive, Discord, brand kit: everything you keep looking for.')),
      part('meetings', 'Meetings', addMeeting, 'New meeting', meetings.length ? h('div', { class: 'hub-list' }, meetings.map(meetingRow),
        all && p.meetings.length > LATEST && h('a', { class: 'hub-more muted', href: `#/client/${p.id}/meetings` }, `All ${p.meetings.length} meetings`)) : none('No meetings yet. Each one is a page for what you talked about.')),
      part('projects', 'Projects', (e) => addProject(e.currentTarget), 'Add project', shownProjects.length ? h('div', { class: 'hub-list' }, shownProjects.map(projectRow)) : none(running.length ? 'Nothing is running right now.' : 'No projects yet.')),
      part('files', 'Files', () => assets.input.click(), 'Upload files', files.length || assets.uploads.length ? h('div', { class: 'assets' }, files.map(assets.card), assets.waiting()) : none(canEdit ? 'Logos, fonts, briefs. You can also drop files anywhere on this page.' : 'No files yet.')),
    ].filter(Boolean));
    if (old) {
      const el = page.querySelector(`[data-key="${old}"]`);
      if (el) { el.value = typed; el.focus(); }
    }
  }

  page.addEventListener('dragover', (e) => { if (canEdit && e.dataTransfer.types.includes('Files')) e.preventDefault(); });
  page.addEventListener('drop', (e) => { if (canEdit && e.dataTransfer.files.length) { e.preventDefault(); assets.uploadAll([...e.dataTransfer.files]); } });
  box.append(page, assets.input);
  await load();
  if (opened) box.addEventListener('shown', () => open({ id: Number(opened) }), { once: true });
  return load;
}
