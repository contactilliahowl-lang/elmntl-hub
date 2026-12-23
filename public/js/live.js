// Hears from the app what others change, and shows where they are writing.
import { PAGE, h, initials } from './util.js';

const listeners = new Set();
export const onLive = (fn) => { listeners.add(fn); };
const tell = (event) => { for (const fn of listeners) fn(event); };

let source = null;
let again = 0;
function connect() {
  clearTimeout(again);
  if (source || document.hidden) return;
  source = new EventSource(`/api/live?page=${PAGE}`);
  source.onopen = () => tell({ type: 'open' });
  source.onmessage = (e) => tell(JSON.parse(e.data));
  // The browser tries again by itself, except when something in between answered with an error.
  source.onerror = () => { if (source?.readyState === EventSource.CLOSED) { source = null; again = setTimeout(connect, 5000); } };
}
// Hidden tabs let go: browsers allow only a few open lines at once, and you are not "here" in them.
let resting = 0;
export function startLive() {
  document.addEventListener('visibilitychange', () => {
    clearTimeout(resting);
    if (document.hidden) resting = setTimeout(() => { source?.close(); source = null; }, 5000);
    else connect();
  });
  connect();
}

// ---------- people ----------
const COLORS = ['#e5484d', '#3e8ef7', '#30a46c', '#f76b15', '#ab4aba', '#12a594', '#d6409f', '#c99a00', '#6e6ade', '#5a9a1f'];
export const colorOf = (id) => COLORS[id % COLORS.length];
export const face = (p) => h('span', { class: 'avatar', title: p.name, style: { background: colorOf(p.id) } }, initials(p.name));

// ---------- places in the text ----------
// Turns { i: block, o: letters into it } into a spot on the page. Each child of root is a block.
export function locate(root, { i, o }) {
  const el = root.childNodes[Math.min(i, root.childNodes.length - 1)];
  if (!el) return [root, 0];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let left = o;
  let last = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (left <= n.data.length) return [n, left];
    left -= n.data.length;
    last = n;
  }
  return last ? [last, last.data.length] : [el, 0];
}
function boxAt(root, place) {
  // In a folded section, the cursor shows at the section's name.
  let i = Math.min(place.i, root.childNodes.length - 1);
  while (root.childNodes[i]?.classList?.contains('away')) i--;
  const [node, offset] = locate(root, i < place.i && root.childNodes[place.i] ? { i, o: 1e6 } : place);
  const r = document.createRange();
  r.setStart(node, offset);
  const box = [...r.getClientRects()].at(-1);
  if (box?.height) return box;
  const el = node.nodeType === Node.TEXT_NODE ? node.parentElement : node; // an empty line
  const outer = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  return { left: outer.left + parseFloat(style.paddingLeft), top: outer.top + parseFloat(style.paddingTop), height: parseFloat(style.lineHeight) || 20 };
}

// Draws other people's cursors over root. They are never inside the text itself.
export function createCursors(root) {
  const layer = h('div', { class: 'cursors', 'aria-hidden': 'true' });
  const shown = new Map(); // page id -> { el, timer, key }
  return {
    el: layer,
    // list: [{ page, id, name, from, to }]
    draw(list) {
      const origin = layer.getBoundingClientRect();
      const marks = [];
      for (const [page, s] of shown) if (!list.some((p) => p.page === page)) { clearTimeout(s.timer); s.el.remove(); shown.delete(page); }
      for (const p of list) {
        let s = shown.get(p.page);
        if (!s) {
          s = { el: h('div', { class: 'cursor', style: { background: colorOf(p.id) } }, h('div', { class: 'cursor-who' }, face(p), h('span', { class: 'cursor-name', style: { background: colorOf(p.id) } }, p.name))) };
          shown.set(p.page, s);
          layer.append(s.el);
        }
        const box = boxAt(root, p.to);
        Object.assign(s.el.style, { left: `${box.left - origin.left}px`, top: `${box.top - origin.top}px`, height: `${box.height}px` });
        // The name shows while they write or move, then only the circle stays.
        const key = JSON.stringify([p.from, p.to]);
        if (key !== s.key) {
          s.key = key;
          s.el.classList.add('moving');
          clearTimeout(s.timer);
          s.timer = setTimeout(() => s.el.classList.remove('moving'), 2500);
        }
        if (p.from.i !== p.to.i || p.from.o !== p.to.o) {
          const r = document.createRange();
          r.setStart(...locate(root, p.from));
          r.setEnd(...locate(root, p.to));
          for (const b of r.getClientRects()) {
            if (b.width) marks.push(h('div', { class: 'picked', style: { background: colorOf(p.id), left: `${b.left - origin.left}px`, top: `${b.top - origin.top}px`, width: `${b.width}px`, height: `${b.height}px` } }));
          }
        }
      }
      for (const old of layer.querySelectorAll('.picked')) old.remove();
      layer.prepend(...marks);
    },
  };
}
