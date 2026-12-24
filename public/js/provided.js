// The files a client and the studio give each other, in a column next to the client's main page, with a log under them.
// The team and the client get the same column. What each of them may do comes with the options.
import { attempt, avatar, dialog, h, motion, showDate, toast } from './util.js';
import { icon } from './pop.js';
import { asLink, createUploads, fileSize, shortLink } from './assets.js';

const LOG_SHUT = 'provided-log-shut';
const TOGETHER = 10 * 60_000; // files that one person added within this time are one line in the log
const GROUPS = 4; // how many lines the log shows at first
const localDay = (at) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export function ago(at, now = Date.now()) {
  const minutes = Math.floor((now - Date.parse(at)) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return showDate(localDay(at));
}
// Newest first, like the log itself.
export function groupLog(log) {
  const out = [];
  const who = (l) => l.by?.id ?? l.by;
  for (const l of log) {
    const last = out.at(-1);
    if (last && last.action === l.action && who(last) === who(l) && Date.parse(last.files.at(-1).at) - Date.parse(l.at) < TOGETHER) last.files.push(l);
    else out.push({ by: l.by, action: l.action, at: l.at, files: [l] });
  }
  return out;
}
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'Link'; } };
const nameOf = (x) => (/^https?:\/\//.test(x.name) ? shortLink(x.name).replace(/\/$/, '') : x.name);
const isLink = (x) => !!x.url || /^https?:\/\//.test(x.name);
const ending = (name) => /[^.]\.([^.]{1,5})$/.exec(name)?.[1].toUpperCase() ?? 'FILE';

const folder = () => {
  const t = document.createElement('template');
  t.innerHTML = '<svg class="provided-folder" viewBox="0 0 56 56" aria-hidden="true"><path d="M5 17a4 4 0 0 1 4-4h11l5 5h22a4 4 0 0 1 4 4v22H5z" fill="currentColor"/><path d="M5 17a4 4 0 0 1 4-4h11l5 5h22a4 4 0 0 1 4 4v22H5z" fill="#0006"/><rect x="13" y="7" width="22" height="28" rx="2" fill="#cfcfd4" transform="rotate(-7 24 21)"/><rect x="21" y="8" width="23" height="28" rx="2" fill="#f4f4f6" transform="rotate(5 32 22)"/><path d="M4 26a3.500 3.500 0 0 1 3.500-3.500h41A3.500 3.500 0 0 1 52 26l-1 19.500a4 4 0 0 1-4 3.500H9a4 4 0 0 1-4-3.500z" fill="currentColor"/><path d="M4 26a3.500 3.500 0 0 1 3.500-3.500h41A3.500 3.500 0 0 1 52 26l-.1 1.500H4.100z" fill="#ffffff40"/></svg>';
  return t.content.firstChild;
};

const RUN = 1100; // the line around the box takes at least this long for a whole round, also when a file is there at once
const CHEER = 1700; // how long it says that it worked
// The box to drop files in. While they upload, a line runs around it from the top, with the percentage on it.
// onadd: a click. foot: what stands under it in the same box. cheer(words) says that something else worked. show(uploads) is called whenever something about them changed.
function createZone({ onadd, said, foot }) {
  const NS = 'http://www.w3.org/2000/svg';
  const [track, line] = ['track', 'line'].map((cls) => { const p = document.createElementNS(NS, 'path'); p.setAttribute('class', cls); p.setAttribute('pathLength', '100'); return p; });
  const ring = document.createElementNS(NS, 'svg');
  ring.setAttribute('class', 'zone-ring');
  ring.setAttribute('aria-hidden', 'true');
  ring.append(track, line);
  const pill = h('span', { class: 'zone-pill', 'aria-hidden': 'true' });
  const layer = (cls, ...inside) => h('span', { class: `zone-layer ${cls}` }, ...inside);
  const [name, about, kind] = [h('span', { class: 'cut' }), h('span', { class: 'muted small' }), h('span')];
  const worked = h('span', {}, 'Uploaded successfully');
  const el = h('div', { class: 'provided-zone', data: { state: 'idle' } }, ring, pill, h('button', { class: 'zone-main', onclick: onadd },
    layer('idle', folder(), h('span', { class: 'provided-pick' }, h('b', {}, 'Choose a file'), ' or drag and drop'), h('span', { class: 'muted small' }, said)),
    layer('sending', h('span', { class: 'zone-doc' }, h('span', { class: 'doc' }, kind)), name, about),
    layer('done', h('span', { class: 'zone-check' }, icon('check')), worked)), foot);
  new ResizeObserver(() => {
    const [w, t, r] = [el.offsetWidth, el.offsetHeight, 11];
    if (!w) return;
    ring.setAttribute('viewBox', `0 0 ${w} ${t}`);
    const d = `M${w / 2} 1H${w - 1 - r}A${r} ${r} 0 0 1 ${w - 1} ${1 + r}V${t - 1 - r}A${r} ${r} 0 0 1 ${w - 1 - r} ${t - 1}H${1 + r}A${r} ${r} 0 0 1 1 ${t - 1 - r}V${1 + r}A${r} ${r} 0 0 1 ${1 + r} 1Z`;
    for (const p of [track, line]) p.setAttribute('d', d);
  }).observe(el);

  let batch = []; // what is uploading, and what came with it and is done already
  let shown = 0; // percent
  let running = false;
  let last = 0;
  let cheer = 0;
  const praise = (words) => {
    clearTimeout(cheer);
    worked.textContent = words;
    state('done');
    cheer = setTimeout(() => state('idle'), CHEER);
  };
  const state = (s) => { el.dataset.state = s; };
  const paint = () => { line.style.strokeDashoffset = String(100 - shown); pill.textContent = `${Math.floor(shown)}%`; };
  function step(at) {
    const all = batch.reduce((n, u) => n + u.size, 0) || 1;
    const real = (batch.reduce((n, u) => n + u.size * (u.over ? 100 : Math.min(u.done, 99)), 0) / all);
    const most = motion() ? ((at - last) / RUN) * 100 : 100;
    last = at;
    // It follows softly, so that jumps in the connection don't show.
    shown = real < shown ? real : Math.min(real, shown + Math.min(most, Math.max(0.3, (real - shown) * 0.2)));
    const on = batch.find((u) => !u.over) ?? batch.at(-1);
    name.textContent = on.name;
    kind.textContent = ending(on.name);
    about.textContent = batch.length > 1 ? `Uploading ${batch.indexOf(on) + 1} of ${batch.length}` : `Uploading ${fileSize(on.size)}`;
    paint();
    const over = batch.every((u) => u.over);
    if (!over || (shown < 100 && batch.some((u) => u.ok))) { requestAnimationFrame(step); return; }
    running = false;
    const fine = batch.some((u) => u.ok);
    batch = [];
    if (fine) praise('Uploaded successfully'); else state('idle');
  }
  return {
    el,
    cheer(words) { if (running) return; shown = 100; paint(); praise(words); },
    show(uploads) {
      batch.push(...uploads.filter((u) => !batch.includes(u)));
      if (!batch.length || running) return;
      clearTimeout(cheer);
      running = true;
      shown = 0;
      paint();
      state('sending');
      last = performance.now();
      requestAnimationFrame(step);
    },
  };
}

// from: where the files come from. to: where they are uploaded, or null in Client view, where nothing is.
// addLink(url) saves a link and answers whether that worked, or is null in Client view. client() is { name, mark() }. took(answer) gets the page as it is after an upload. menu(anchor, box, file) opens the menu of a file.
// canRemove(file) and remove(file): the bin next to it. most: how big a file can be.
export function createProvided({ from, to, addLink, client, took, menu, canRemove = () => false, remove, most, mostSaid }) {
  let now = { adds: false, provided: [], log: [] };
  let all = false; // the whole log
  let drawn = false;
  let shut = localStorage.getItem(LOG_SHUT) === '1';
  const el = h('aside', { class: 'provided', 'aria-label': 'Provided assets' });
  const pictures = new Map(); // kept, so they don't blink when this is drawn again
  const uploads = to ? createUploads({ to, took, draw: () => drawFiles(), most, mostSaid }) : null;
  const add = (list) => {
    if (!now.adds || !list.length) return;
    if (uploads) uploads.uploadAll(list); else toast('This is only a preview. The client can add files and links here.');
  };
  const input = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { add([...input.files]); input.value = ''; } });

  let over = 0; // the mouse goes in and out of what is inside the box
  const light = (on) => { over = on ? over : 0; zone.classList.toggle('over', on); };
  // A link, for what is too big or already online somewhere.
  const link = h('input', { type: 'text', inputMode: 'url', placeholder: 'Or paste a link', 'aria-label': 'Link', maxLength: 4000, autocomplete: 'off', oninput: () => { send.disabled = !link.value.trim(); } });
  const send = h('button', { class: 'zone-send', disabled: true, title: 'Add the link', 'aria-label': 'Add the link' }, icon('plus'));
  const foot = h('form', {
    class: 'zone-link',
    onsubmit: async (e) => {
      e.preventDefault();
      const url = asLink(link.value.trim());
      if (!url || send.disabled) return;
      if (!addLink) { add([null]); return; }
      send.disabled = true;
      const done = await attempt(() => addLink(url));
      if (done) { link.value = ''; box.cheer('Link added'); }
      send.disabled = !link.value.trim();
    },
  }, icon('link'), link, send);
  const box = createZone({ foot, onadd: () => { if (uploads) input.click(); else add([null]); }, said: `Any format, up to ${mostSaid}` });
  const zone = box.el;
  zone.addEventListener('dragenter', () => { over++; light(true); });
  zone.addEventListener('dragleave', () => { over--; if (over <= 0) light(false); });
  zone.addEventListener('drop', () => light(false));

  const linkBadge = (cls = '') => h('span', { class: `doc linked ${cls}` }, icon('link'));
  const badge = (a) => {
    if (a.url) return linkBadge();
    if (!a.picture) return h('span', { class: 'doc' }, h('span', {}, ending(a.name)));
    if (!pictures.has(a.id)) pictures.set(a.id, h('span', { class: 'doc shown' }, h('img', { src: from + a.id, alt: '', draggable: false, loading: 'lazy' })));
    return pictures.get(a.id);
  };
  const words = (name, ...more) => h('span', { class: 'provided-words' }, h('span', { class: 'cut' }, name), h('span', { class: 'muted small provided-more' }, more));
  const bar = () => h('i', { class: 'bar-line' });
  const born = new Map(); // when each file came, so that new ones come in with a movement, also when it is all drawn again meanwhile
  function fileRow(a) {
    const age = performance.now() - born.get(a.id);
    const row = h('div', { class: `provided-file ${age < motion() ? 'fresh' : ''}`, oncontextmenu: menu && ((e) => { e.preventDefault(); menu(e, row, a); }) },
      h('a', { href: a.url || from + a.id, target: '_blank', rel: 'noopener noreferrer', title: a.url || a.name, draggable: false }, badge(a),
        words(nameOf(a), a.url ? h('span', { class: 'cut' }, hostOf(a.url)) : fileSize(a.bytes), bar(), h('span', { class: 'done' }, icon('check')), showDate(localDay(a.added_at)), a.team_only && [bar(), 'Team only'])),
      canRemove(a) && h('button', {
        class: 'tool', title: 'Delete', 'aria-label': `Delete ${a.name}`,
        onclick: () => dialog({ title: a.url ? 'Delete this link?' : `Delete ${a.name}?`, text: 'It is gone for you and for the other side. It cannot be undone.', action: 'Delete', danger: true, onsubmit: () => remove(a) }),
      }, icon('trash')));
    if (age < motion()) row.style.animationDelay = `${-age}ms`;
    return row;
  }
  const waiting = (u) => {
    const row = h('div', { class: 'provided-file going-up' }, h('div', {}, h('span', { class: 'doc' }, h('span', {}, ending(u.name))), words(u.name, fileSize(u.size), bar(), icon('send'), `${u.done}%`)));
    row.style.setProperty('--done', `${u.done}%`);
    return row;
  };

  const people = { null: () => [client().mark(), client().name], studio: () => [h('span', { class: 'mark', style: { background: '#33343a' }, 'aria-hidden': 'true' }, 'E'), 'ELMNTL Studio'] };
  const counted = (list) => {
    const links = list.filter(isLink).length;
    const say = (n, one) => n > 0 && (n === 1 ? `a ${one}` : `${n} ${one}s`);
    return [say(list.length - links, 'file'), say(links, 'link')].filter(Boolean).join(' and ');
  };
  function logRow(g) {
    const [face, name] = people[g.by] ? people[g.by]() : [avatar(g.by), g.by.name];
    return h('div', { class: 'log-row' }, h('span', { class: 'log-face' }, face), h('div', { class: 'log-in' },
      h('div', { class: 'log-top' }, h('span', { class: 'cut' }, name), h('span', { class: 'muted small' }, ago(g.at))),
      h('div', { class: 'muted small' }, `${g.action === 'add' ? 'Added' : 'Deleted'} ${counted(g.files)}`),
      g.files.map((f) => h(f.here ? 'a' : 'div', { class: `log-file ${g.action === 'add' ? '' : 'gone'}`, title: f.name, ...(f.here ? { href: f.url || from + f.asset_id, target: '_blank', rel: 'noopener noreferrer' } : {}) },
        isLink(f) ? linkBadge('tiny') : h('span', { class: 'doc tiny' }, h('span', {}, ending(f.name))), h('span', { class: 'cut' }, nameOf(f)), !isLink(f) && h('span', { class: 'muted small' }, fileSize(f.bytes))))));
  }

  const filesBox = h('div', { class: 'provided-files' });
  const logBox = h('section', { class: 'provided-log' });
  const note = h('span', { class: 'muted small' }, 'Feel free to add more');
  const top = h('div', { class: 'provided-top' }, h('h2', {}, 'Provided assets'), note);
  function drawFiles() {
    if (uploads) box.show(uploads.uploads);
    filesBox.replaceChildren(...(uploads?.uploads ?? []).map(waiting), ...now.provided.map(fileRow));
    note.hidden = !now.adds;
  }
  function drawLog() {
    const groups = groupLog(now.log);
    logBox.hidden = !groups.length;
    const rows = h('div', { class: 'log-rows', inert: shut }, h('div', {}, groups.slice(0, all ? undefined : GROUPS).map(logRow),
      groups.length > GROUPS && h('button', { class: 'log-more', onclick: () => { all = !all; drawLog(); } }, all ? 'Show less' : 'Show all')));
    const head = h('button', {
      class: 'log-head', 'aria-expanded': String(!shut), title: shut ? 'Show the log' : 'Hide the log',
      onclick: () => {
        shut = !shut;
        try { localStorage.setItem(LOG_SHUT, shut ? '1' : '0'); } catch { /* full or blocked */ }
        head.setAttribute('aria-expanded', String(!shut));
        head.title = shut ? 'Show the log' : 'Hide the log';
        rows.inert = shut;
        logBox.classList.toggle('shut', shut);
      },
    }, 'Activity log', icon('down'));
    logBox.classList.toggle('shut', shut);
    logBox.replaceChildren(head, rows);
  }
  el.append(top, zone, input, filesBox, logBox);

  return {
    el,
    // Files can be dropped anywhere on the page.
    drop: (e) => { light(false); if (e.dataTransfer.files.length) add([...e.dataTransfer.files]); },
    draw(next) {
      now = next;
      el.hidden = !now.adds && !now.provided.length && !now.log.length;
      zone.hidden = !now.adds;
      const first = !born.size && !drawn;
      drawn = true;
      for (const a of now.provided) if (!born.has(a.id)) born.set(a.id, first ? -Infinity : performance.now());
      drawFiles();
      drawLog();
    },
  };
}
