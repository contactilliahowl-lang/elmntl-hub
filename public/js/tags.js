// Tagging people and projects: the menu that opens after @, and tags in comments.
import { api, avatar, h } from './util.js';
import { colorOf } from './live.js';
import { pageIcon, place } from './pop.js';
import { linkify } from './text.js';

let known = { at: 0, people: [], projects: [] };
let loading = null;
async function load() {
  if (Date.now() - known.at < 20_000) return;
  loading ??= Promise.all([api('GET', '/users'), api('GET', '/projects')])
    .then(([users, projects]) => { known = { at: Date.now(), people: users.filter((u) => u.active), projects }; })
    .finally(() => { loading = null; });
  await loading;
}

// What is being typed after @ in the text before the cursor: { q, from }, or null.
export function tagQuery(text) {
  const m = /(?:^|[\s(«"'/,])@((?:[\p{L}\d][^@\n]{0,40})?)$/u.exec(text);
  return m && { q: m[1].toLowerCase(), from: text.length - m[1].length - 1 };
}

// pick({ kind: 'u' or 'p', id, name }) puts the tag in. canSee(user) leaves out who can't open this place.
export function createTagMenu({ me, canSee = () => true, pick }) {
  const box = h('div', { class: 'pop pop-list tag-menu', role: 'listbox', 'aria-label': 'Tag' });
  let list = [];
  let at = 0;
  let last = null; // what the menu is open for: { q, rect }
  let off = null; // closed with Esc, for this @
  const find = (q) => {
    const rank = (name) => { const n = name.toLowerCase(); return n.startsWith(q) ? 0 : n.includes(` ${q}`) ? 1 : n.includes(q) ? 2 : 3; };
    const best = (all, most) => all.map((x) => [rank(x.name), x]).filter(([r]) => r < 3).sort((a, b) => a[0] - b[0]).slice(0, most).map(([, x]) => x);
    return [
      ...best(known.people.filter((u) => u.id !== me?.id && canSee(u)), 7).map((u) => ({ kind: 'u', id: u.id, name: u.name })),
      ...best(known.projects.filter((p) => p.name.trim()), q ? 7 : 4).map((p) => ({ kind: 'p', id: p.id, name: p.name.trim(), icon: p.icon })),
    ];
  };
  const hide = () => { last = null; list = []; at = 0; box.remove(); };
  const choose = (x) => { hide(); pick(x); };
  const draw = () => {
    if (!last) return;
    list = find(last.q);
    if (!list.length) { box.remove(); return; }
    at = Math.min(at, list.length - 1);
    box.replaceChildren(...list.flatMap((x, n) => [
      x.kind !== list[n - 1]?.kind && h('div', { class: 'muted small menu-name' }, x.kind === 'u' ? 'People' : 'Projects'),
      h('button', {
        type: 'button', class: 'pop-item', role: 'option', 'aria-selected': String(n === at), onmousedown: (e) => e.preventDefault(), onclick: () => choose(x),
      }, x.kind === 'u' ? avatar(x) : pageIcon(x.icon), h('span', { class: 'cut' }, x.name)),
    ]).filter(Boolean));
    if (!box.isConnected) document.body.append(box);
    place(box, last.rect);
    box.querySelector('[aria-selected=true]').scrollIntoView({ block: 'nearest' });
  };
  return {
    hide,
    // found is what tagQuery answered, and rect where on the screen it is.
    show(found, rect) {
      if (!found) { off = null; if (last) hide(); return; }
      if (off === found.from) return;
      if (found.q !== last?.q) at = 0;
      last = { q: found.q, from: found.from, rect };
      draw();
      load().then(draw, () => {});
    },
    // Answers true when the key was for the menu.
    key(e) {
      if (!box.isConnected) return false;
      const n = list.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { at = (at + (e.key === 'ArrowDown' ? 1 : n - 1)) % n; draw(); } else if (e.key === 'Enter' || e.key === 'Tab') choose(list[at]);
      else if (e.key === 'Escape') { off = last.from; hide(); } else return false;
      e.preventDefault();
      e.stopPropagation();
      return true;
    },
  };
}

// ---------- tags on the page ----------
export const drawTag = ({ kind, id }, m, inside) => h('span', {
  class: `tag tag-${kind}`, data: { m }, style: kind === 'u' ? { color: `color-mix(in srgb, ${colorOf(id)} 62%, white)`, background: `${colorOf(id)}33` } : {},
}, inside);
// A click on a project's tag opens that project.
export function openTag(e) {
  const id = /^p(\d+) /.exec(e.target.closest('.tag')?.dataset.m ?? '')?.[1];
  if (id) window.dispatchEvent(new CustomEvent('open-project', { detail: Number(id) }));
  return !!id;
}

// ---------- tags in comments ----------
// A comment is plain text where a tag is written as @[Kate](u3).
const TAG = /@\[([^\]\n]{1,200})\]\(([up]\d{1,9})\)/g;
export function commentSpans(text) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(TAG)) {
    out.push({ x: text.slice(at, m.index) }, { x: `@${m[1]}`, m: `${m[2]} @${m[1]}` });
    at = m.index + m[0].length;
  }
  return linkify([...out, { x: text.slice(at) }].filter((s) => s.x));
}
const safeName = (name) => name.replace(/[\]\n]/g, ' ');
const plain = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Picked tags show as @Kate while the comment is written, and get their full form when it is sent.
export function withTags(text, picks) {
  const names = [...picks.keys()].sort((a, b) => b.length - a.length);
  if (!names.length) return text;
  const look = new RegExp(`@(${names.map(plain).join('|')})(?![\\p{L}\\d])`, 'gu');
  return text.replace(look, (_, name) => `@[${safeName(name)}](${picks.get(name)})`);
}

// ---------- going to where you were tagged ----------
export function spotlight({ source, text }, me) {
  const started = Date.now();
  const look = () => {
    const el = source === 'text'
      ? (() => {
        const all = [...document.querySelectorAll(`.peek-text .tag[data-m^="u${me.id} "]`)].map((t) => t.closest('.b'));
        return all.find((b) => b.textContent.trim() === text.trim()) ?? all[0];
      })()
      : document.querySelector(`[data-comment="${source.split(' ')[1]}"]`);
    if (!el) { if (Date.now() - started < 4000) setTimeout(look, 100); return; }
    if (el.classList.contains('away')) el.dispatchEvent(new CustomEvent('unfold', { bubbles: true }));
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('found');
    setTimeout(() => el.classList.remove('found'), 2600);
  };
  look();
}
