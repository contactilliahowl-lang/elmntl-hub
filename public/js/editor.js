import { h, toast } from './util.js';
import { icon, place } from './pop.js';
import { locate as locateIn } from './live.js';
import { toTodos } from './lists.js';
import { follow, merge } from './merge.js';
import { IN_ROW, drawRow, isPhoto, readRow, rowsOf, viewPhoto } from './photos.js';
import { openPage, pageLine, pageNow, refreshLines } from './pages.js';
import { createTagMenu, drawTag, openTag, tagQuery } from './tags.js';
import { createFolds, sectionEnd, settleSections } from './fold.js';
import { BLOCKS, COLORS, as, DEEPEST, LISTS, SHORTCUTS, insert, lengthOf, linkify, restyle, slice, solid, tagAt, tagOf, textOf, tidy, typedStyle } from './text.js';

const TAGS = { c: 'code', s: 's', u: 'u', i: 'i', b: 'b' };
const isList = (b) => LISTS.includes(b?.t);
const STEP = 26; // px a level of a list goes in, the same as --step in style.css
const boxHit = (e, el, n = 0) => { const x = e.clientX - el.getBoundingClientRect().left - STEP * n; return x >= 0 && x < STEP; };

// ---------- text to page and back ----------
function drawSpans(spans) {
  const nodes = spans.map((s) => {
    let node = document.createTextNode(s.x);
    for (const [k, tag] of Object.entries(TAGS)) if (s[k]) node = h(tag, {}, node);
    if (s.k || s.g) node = h('mark', { class: `${s.k ? `k-${s.k}` : ''} ${s.g ? `g-${s.g}` : ''}`.trim(), data: { ...(s.k ? { k: s.k } : {}), ...(s.g ? { g: s.g } : {}) } }, node);
    const tag = tagOf(s.m);
    if (tag) return drawTag(tag, s.m, node);
    return s.a ? h('a', { href: s.a, target: '_blank', rel: 'noopener noreferrer', data: s.o ? { auto: '1' } : {} }, node) : node;
  });
  // An empty line, or one ending in a line break, needs this to have any height.
  if (!spans.length || spans.at(-1).x.endsWith('\n')) nodes.push(h('br'));
  return nodes;
}
const blockClass = (b) => `b b-${b.t}${b.d ? ' done' : ''}${b.n ? ` n${b.n}` : ''}${b.s.length ? '' : ' empty'}`;
const drawBlock = (b, edit) => {
  if (b.p) return drawRow(b, edit);
  if (b.t === 'page') return pageLine(b);
  if (b.t === 'hr') return h('div', { class: 'b b-hr', data: { t: 'hr', ...(b.f ? { f: '1' } : {}) } }, h('div', { class: 'rule', contentEditable: 'false' }));
  return h('div', { class: blockClass(b), data: { t: b.t, ...(b.n ? { n: String(b.n) } : {}), ...(b.f ? { f: '1' } : {}) } }, drawSpans(b.s));
};
const takeColors = (el, style) => { for (const k of ['k', 'g']) if (COLORS.includes(el.dataset[k])) style[k] = el.dataset[k]; };

function readSpans(el) {
  const out = [];
  const walk = (node, style) => {
    if (node.nodeType === Node.TEXT_NODE) { out.push({ ...style, x: node.data.replace(/\u00a0/g, ' ') }); return; }
    const next = { ...style };
    const tag = node.nodeName.toLowerCase();
    for (const [k, t] of Object.entries(TAGS)) if (t === tag) next[k] = 1;
    if (tag === 'a') { next.a = node.getAttribute('href'); if (node.dataset.auto) next.o = 1; }
    if (tag === 'mark') takeColors(node, next);
    if (node.dataset?.m) next.m = node.dataset.m;
    for (const c of node.childNodes) walk(c, next);
  };
  for (const c of el.childNodes) walk(c, {});
  return tidy(out);
}

// Text that is only shown. name: what folded sections are remembered under. onTick(line, words, done): to-dos can be ticked.
const shown = new WeakMap(); // the page part -> { blocks, folds }
export function showText(blocks, { name, onTick } = {}) {
  const el = h('div', { class: `text${onTick ? ' ticking' : ''}` });
  el.addEventListener('click', (e) => {
    const img = e.target.closest('.photo')?.querySelector('img');
    if (img) { viewPhoto(img, el); return; }
    const page = e.target.closest('.b-page');
    if (page) { openPage(Number(page.dataset.page)); return; }
    if (openTag(e)) return;
    const { blocks: now, folds } = shown.get(el);
    const line = e.target.closest('.b');
    const i = [...el.childNodes].indexOf(line);
    if (i < 0 || e.target.closest('a')) return;
    if (folds && now[i].t === 'fold' && getSelection().isCollapsed) { folds.toggle(now, i); folds.apply(el, now); }
    if (onTick && now[i].t === 'todo' && boxHit(e, line, now[i].n)) {
      const done = !now[i].d;
      line.classList.toggle('done', done);
      onTick(i, textOf(now[i].s), done);
    }
  });
  el.addEventListener('unfold', (e) => { const { blocks: now, folds } = shown.get(el); folds?.reveal(now, [...el.childNodes].indexOf(e.target)); folds?.apply(el, now); });
  shown.set(el, { folds: name && createFolds(name) });
  redrawText(el, blocks);
  return el;
}
export function redrawText(el, blocks) {
  const it = shown.get(el);
  it.blocks = blocks;
  el.replaceChildren(...blocks.map((b) => drawBlock(b)));
  it.folds?.apply(el, blocks);
}

// ---------- copying from other apps ----------
const SKIP = ['STYLE', 'SCRIPT', 'TITLE', 'META', 'LINK', 'NOSCRIPT', 'TEMPLATE'];
const OWN_LINE = /^(P|DIV|H[1-6]|LI|UL|OL|BLOCKQUOTE|PRE|TR|TABLE|SECTION|ARTICLE|HEADER|FOOTER|FIGURE|HR)$/;
function readHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out = [];
  let cur = null;
  const line = (t, n = 0) => { cur = { t, s: [], ...(n > 0 ? { n: Math.min(n, DEEPEST) } : {}) }; out.push(cur); };
  const walk = (node, style, type, pre) => {
    if (node.nodeType === Node.TEXT_NODE) {
      let x = pre ? node.data : node.data.replace(/[\s\u00a0]+/g, ' ');
      if (!cur) { if (!x.trim()) return; line(type); }
      if (!pre && (!cur.s.length || /\s$/.test(cur.s.at(-1).x))) x = x.trimStart();
      if (x) cur.s.push({ ...style, x });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || SKIP.includes(node.nodeName)) return;
    const row = node.dataset?.photos && readRow(node.dataset.photos);
    if (row) { out.push({ t: 'photos', s: [], p: row, ...(node.dataset.f ? { f: 1 } : {}) }); cur = null; return; }
    const page = Number(node.dataset?.page);
    if (page && pageNow(page)) { out.push({ t: 'page', s: [], id: page, ...(node.dataset.f ? { f: 1 } : {}) }); cur = null; return; }
    const tag = node.nodeName;
    if (tag === 'HR') { out.push({ t: 'hr', s: [], ...(node.dataset.f ? { f: 1 } : {}) }); cur = null; return; }
    if (tag === 'BR') { if (cur?.s.length) cur.s.push({ ...style, x: '\n' }); return; }
    if (tag === 'INPUT') { if (node.type === 'checkbox' && cur) { cur.t = 'todo'; if (node.checked) cur.d = 1; } return; }
    const next = { ...style };
    const heading = /^h[1-4]$/.test(type) || /^H[1-6]$/.test(tag);
    const { fontWeight, fontStyle, textDecoration = '' } = node.style;
    if (!heading && (/^(B|STRONG)$/.test(tag) || Number(fontWeight) >= 600 || fontWeight === 'bold')) next.b = 1;
    if (fontWeight === 'normal' || (fontWeight && Number(fontWeight) < 600)) delete next.b;
    if (/^(I|EM)$/.test(tag) || fontStyle === 'italic') next.i = 1;
    if (tag === 'U' || (tag !== 'A' && textDecoration.includes('underline'))) next.u = 1;
    if (/^(S|DEL|STRIKE)$/.test(tag) || textDecoration.includes('line-through')) next.s = 1;
    if (tag === 'CODE' && !pre) next.c = 1;
    if (tag === 'MARK') takeColors(node, next);
    if (tagOf(node.dataset?.m)?.x === node.textContent) next.m = node.dataset.m;
    if (tag === 'A' && /^(https?|mailto):/i.test(node.getAttribute('href') || '')) next.a = node.getAttribute('href');
    if (!OWN_LINE.test(tag)) { for (const c of node.childNodes) walk(c, next, type, pre); return; }
    const before = out.length;
    let t = type;
    if (/^H[1-6]$/.test(tag)) t = `h${Math.min(4, Number(tag[1]))}`;
    else if (tag === 'LI') t = node.parentNode.nodeName === 'OL' ? 'ol' : 'ul';
    else if (tag === 'BLOCKQUOTE') t = 'quote';
    else if (tag === 'P' && ['note', 'fold'].includes(node.dataset.t)) t = node.dataset.t;
    // A paragraph inside a list item or quote is still that item's own line.
    if (cur?.s.length || !cur || cur.t !== t) cur = null;
    if (tag === 'LI') { // lists inside lists
      let n = -1;
      for (let up = node.parentNode; up; up = up.parentNode) if (/^[OU]L$/.test(up.nodeName)) n++;
      line(t, n);
    }
    for (const c of node.childNodes) walk(c, next, t, pre || tag === 'PRE');
    if (node.dataset.f) for (const b of out.slice(before)) b.f = 1;
    cur = null;
  };
  walk(doc.body, {}, 'p', false);
  for (const b of out) {
    b.s = tidy(b.s);
    const last = b.s.at(-1);
    if (last) last.x = last.x.replace(/\s+$/, '');
    b.s = tidy(b.s);
  }
  return out.filter((b) => b.s.length || solid(b));
}
const readPlain = (text) => text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map((x) => ({ t: 'p', s: x ? [{ x }] : [] }));

function toHtml(blocks) {
  const box = h('div');
  let lists = []; // the open ones, each inside the one before
  for (const b of blocks) {
    const f = b.f ? { f: '1' } : {};
    if (!isList(b)) lists = [];
    if (b.t === 'hr') box.append(h('hr', { data: f }));
    else if (b.t === 'page') box.append(h('p', { data: { page: String(b.id), ...f } }, pageNow(b.id)?.name ?? ''));
    else if (b.p) {
      box.append(h('div', { data: { photos: JSON.stringify(b.p), ...f } }, b.p.map((x) => h('img', { src: `${location.origin}/api/photos/${x.f}`, width: 300 }))));
    } else if (isList(b)) {
      const tag = b.t === 'ol' ? 'ol' : 'ul';
      const n = Math.min(b.n || 0, lists.length);
      lists.length = Math.min(lists.length, n + 1);
      if (lists[n]?.localName !== tag) {
        lists.length = n;
        const list = h(tag);
        (n ? lists[n - 1].lastChild : box).append(list);
        lists.push(list);
      }
      const check = h('input', { type: 'checkbox' });
      if (b.d) check.setAttribute('checked', '');
      lists[n].append(h('li', { data: f }, b.t === 'todo' && check, drawSpans(b.s)));
    } else {
      box.append(h({ quote: 'blockquote', note: 'p', fold: 'p' }[b.t] || b.t, { data: { ...(['note', 'fold'].includes(b.t) ? { t: b.t } : {}), ...f } }, drawSpans(b.s)));
    }
  }
  return box.innerHTML;
}

// ---------- the editor ----------
// name is what folded sections are remembered under.
// makePage: for texts that can hold pages. It answers the number of a new one.
export function createEditor({ blocks: start, onChange, onCaret, label, savePhoto, onUpload, me, name, makePage }) {
  const folds = createFolds(name);
  const fresh = (list) => (list.length ? structuredClone(list) : [{ t: 'p', s: [] }]);
  let blocks = fresh(start);
  let pending = null; // styles switched on with nothing selected, for the next typed letters
  let composing = false;
  let past = [];
  let future = [];
  let lastKind = '';
  let lastTime = 0;

  const root = h('div', {
    class: 'text editing', contentEditable: 'true', spellcheck: true, role: 'textbox', 'aria-multiline': 'true', 'aria-label': label,
  });

  // ---------- caret ----------
  const point = (node, offset) => {
    if (node === root) {
      if (offset >= root.childNodes.length) return { i: blocks.length - 1, o: lengthOf(blocks.at(-1).s) };
      return { i: offset, o: 0 };
    }
    let el = node;
    while (el.parentNode !== root) el = el.parentNode;
    const r = document.createRange();
    r.setStart(el, 0);
    r.setEnd(node, offset);
    const i = [...root.childNodes].indexOf(el);
    return { i, o: solid(blocks[i]) ? 0 : r.toString().length };
  };
  const selection = () => {
    const s = getSelection();
    if (!s.rangeCount || !root.contains(s.anchorNode) || !root.contains(s.focusNode)) return null;
    const r = s.getRangeAt(0);
    const from = point(r.startContainer, r.startOffset);
    const to = r.collapsed ? from : point(r.endContainer, r.endOffset);
    return { from, to, empty: from.i === to.i && from.o === to.o };
  };
  const locate = (at) => locateIn(root, at);
  const select = (from, to = from) => {
    const [a, b] = [locate(from), locate(to)];
    getSelection().setBaseAndExtent(a[0], a[1], b[0], b[1]);
  };

  // ---------- drawing and undo ----------
  const redraw = (from, to = from) => {
    // Photos that stay are not drawn again, so they don't blink.
    const kept = [...root.querySelectorAll('.b-photos')];
    root.replaceChildren(...blocks.map((b) => {
      const n = b.p ? kept.findIndex((el) => el.dataset.p === JSON.stringify(b.p)) : -1;
      return n < 0 ? drawBlock(b, true) : kept.splice(n, 1)[0];
    }));
    if (from) for (const { i } of [from, to]) folds.reveal(blocks, i); // never write in what can't be seen
    folds.apply(root, blocks);
    if (from) { select(from, to); root.childNodes[to.i]?.scrollIntoView({ block: 'nearest' }); }
  };
  // Each step keeps the text before and after it. Undo takes back only that difference, never what others wrote.
  const remember = (kind) => {
    const time = Date.now();
    if (kind === 'type' && lastKind === 'type' && time - lastTime < 1000) { lastTime = time; return; }
    [lastKind, lastTime] = [kind, time];
    const now = structuredClone(blocks);
    if (past.length) past.at(-1).after ??= now;
    past.push({ blocks: now, sel: selection() });
    if (past.length > 300) past.shift();
    future = [];
  };
  const travel = (from, to) => {
    const step = from.pop();
    if (!step) return;
    const now = structuredClone(blocks);
    const r = merge(step.after ?? now, step.blocks, now);
    to.push({ blocks: now, sel: selection(), after: structuredClone(r.blocks) });
    blocks = r.blocks;
    lastKind = '';
    const [a, b] = [step.sel?.from ?? { i: 0, o: 0 }, step.sel?.to ?? step.sel?.from ?? { i: 0, o: 0 }];
    redraw(r.mine(a), r.mine(b));
    changed();
  };
  const changed = () => { offer = null; folds.apply(root, blocks); onChange(); updateTools(); };

  // ---------- what others write ----------
  // base is the text both sides started from. own: there is writing here that is not in theirs yet.
  const join3 = (base, theirs, own, unsure) => {
    const sel = document.activeElement === root ? selection() : null;
    if (past.length) past.at(-1).after ??= structuredClone(blocks);
    lastKind = '';
    const r = merge(base, blocks, theirs, unsure);
    const next = own ? r.blocks.map((b) => ({ ...b, s: linkify(b.s) })) : fresh(theirs);
    // Only the lines that differ are drawn again.
    const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
    const most = Math.min(blocks.length, next.length);
    let head = 0;
    while (head < most && same(blocks[head], next[head])) head++;
    let tail = 0;
    while (tail < most - head && same(blocks.at(-1 - tail), next.at(-1 - tail))) tail++;
    const old = [...root.childNodes].slice(head, blocks.length - tail);
    const after = root.childNodes[blocks.length - tail] ?? null;
    for (const b of next.slice(head, next.length - tail)) root.insertBefore(drawBlock(b, true), after);
    for (const n of old) n.remove();
    blocks = next;
    folds.apply(root, blocks);
    dropLift();
    if (offer) offer = { ...offer, from: r.mine({ i: offer.from, o: 0 }).i, to: r.mine({ i: offer.to, o: 0 }).i };
    if (linkFor) linkFor = { ...linkFor, from: r.mine(linkFor.from), to: r.mine(linkFor.to) };
    if (sel) {
      const [from, to] = [r.mine(sel.from), r.mine(sel.to)];
      const now = selection();
      if (!now || !same([now.from, now.to], [from, to])) select(from, to);
    }
    updateTools();
  };

  // ---------- editing ----------
  // Takes out what is selected and returns where the caret is left.
  const removeRange = ({ from, to }) => {
    const [a, b] = [blocks[from.i], blocks[to.i]];
    if (a === b && solid(a)) return { ...from };
    // A row of photos at either end of what is selected goes too.
    const { p, ...kind } = !solid(a) ? a : solid(b) ? { t: 'p' } : b;
    blocks[from.i] = { ...kind, s: tidy([...(solid(a) ? [] : slice(a.s, 0, from.o)), ...(solid(b) ? [] : slice(b.s, to.o))]) };
    blocks.splice(from.i + 1, to.i - from.i);
    return { i: from.i, o: solid(a) ? 0 : from.o };
  };
  // Writing at a row of photos goes on a new line under it.
  const under = (at) => {
    if (!solid(blocks[at.i])) return at;
    blocks.splice(at.i + 1, 0, { t: 'p', s: [] });
    return { i: at.i + 1, o: 0 };
  };
  const end = (i) => ({ i, o: lengthOf(blocks[i].s) });
  const relink = (i) => { blocks[i].s = linkify(blocks[i].s); };
  // A point can only be one level deeper than the one above it.
  const settle = () => {
    let most = 0;
    for (const b of blocks) {
      if (!isList(b)) { most = 0; continue; }
      setLevel(b, Math.min(b.n || 0, most));
      most = Math.min((b.n || 0) + 1, DEEPEST);
    }
    settleSections(blocks);
  };
  const setLevel = (b, n) => { if (n > 0) b.n = Math.min(n, DEEPEST); else delete b.n; };
  const finish = (caret, end = caret) => {
    settle();
    for (const i of new Set([caret.i, end.i])) relink(i);
    redraw(caret, end);
    changed();
  };
  const styleAt = (i, o) => {
    const { a, m, o: auto, ...rest } = slice(blocks[i].s, Math.max(0, o - 1), Math.max(1, o))[0] || {};
    delete rest.x;
    return rest;
  };
  const write = (sel, x) => {
    const style = { ...styleAt(sel.from.i, sel.from.o), ...pending };
    for (const k of Object.keys(style)) if (!style[k]) delete style[k];
    const at = under(removeRange(sel));
    blocks[at.i].s = insert(blocks[at.i].s, at.o, [{ ...style, x }]);
    pending = null;
    finish({ i: at.i, o: at.o + x.length });
  };
  const newLine = (sel) => {
    const at = removeRange(sel);
    const b = blocks[at.i];
    if (solid(b)) { finish(under(at)); return; }
    if (!b.s.length && b.n) { setLevel(b, b.n - 1); finish(at); return; }
    if (!b.s.length && b.t !== 'p') { blocks[at.i] = as(b, 'p'); finish(at); return; }
    if (!b.s.length && b.f && !blocks[at.i + 1]?.f) { delete b.f; finish(at); return; } // out of the section
    const rest = slice(b.s, at.o);
    const stays = isList(b) || b.t === 'note';
    if (at.o === 0 && b.s.length && !stays) blocks.splice(at.i, 0, { t: 'p', s: [] });
    else {
      b.s = slice(b.s, 0, at.o);
      blocks.splice(at.i + 1, 0, { t: stays ? b.t : 'p', s: rest, ...(b.n ? { n: b.n } : {}), ...(b.f || b.t === 'fold' ? { f: 1 } : {}) });
      folds.reveal(blocks, at.i + 1);
    }
    relink(at.i);
    finish({ i: at.i + 1, o: 0 });
  };
  const join = (i) => { // block i goes up into the one before it
    const o = lengthOf(blocks[i - 1].s);
    finish(removeRange({ from: { i: i - 1, o }, to: { i, o: 0 } }));
  };
  // Answers the first and last line of what was put in.
  const paste = (sel, added) => {
    if (!added.length) return null;
    const at = under(removeRange(sel));
    const b = blocks[at.i];
    const tail = slice(b.s, at.o);
    const head = slice(b.s, 0, at.o);
    if (b.f || (b.t === 'fold' && head.length)) added = added.map((x) => (x.t === 'fold' ? x : { ...x, f: 1 }));
    if (added.some(solid)) {
      blocks.splice(at.i, 1, ...(head.length ? [{ ...b, s: head }] : []), ...added, ...(tail.length ? [{ ...b, s: tail }] : []));
      const last = at.i + (head.length ? 1 : 0) + added.length - 1;
      for (let i = at.i; i <= last; i++) relink(i);
      finish(end(last));
      return { from: at.i + (head.length ? 1 : 0), to: last };
    }
    const lastAdded = added.at(-1);
    const o = lengthOf(lastAdded.s);
    const first = head.length || (added.length === 1 && added[0].t === 'p') ? { ...b, s: tidy([...head, ...added[0].s]) } : added[0];
    const list = [first, ...added.slice(1)];
    const caret = { i: at.i + list.length - 1, o: list.length === 1 ? lengthOf(head) + o : o };
    list[list.length - 1] = { ...list.at(-1), s: tidy([...list.at(-1).s, ...tail]) };
    blocks.splice(at.i, 1, ...list);
    for (let i = at.i; i <= caret.i; i++) relink(i);
    finish(caret);
    return { from: at.i, to: caret.i };
  };

  // Calls fn(block index, from, to) for the selected part of each block.
  const eachPart = ({ from, to }, fn) => {
    for (let i = from.i; i <= to.i; i++) fn(i, i === from.i ? from.o : 0, i === to.i ? to.o : lengthOf(blocks[i].s));
  };
  const hasMark = (sel, k) => {
    if (sel.empty) return !!(pending && k in pending ? pending[k] : styleAt(sel.from.i, sel.from.o)[k]);
    let all = true;
    let any = false;
    eachPart(sel, (i, a, b) => { for (const s of slice(blocks[i].s, a, b)) { any = true; if (!s[k]) all = false; } });
    return any && all;
  };
  const toggleMark = (k, sel = selection()) => {
    if (!sel) return;
    const on = !hasMark(sel, k);
    if (sel.empty) { pending = { ...pending, [k]: on ? 1 : 0 }; return; }
    remember('style');
    eachPart(sel, (i, a, b) => { blocks[i].s = restyle(blocks[i].s, a, b, (s) => { if (on) s[k] = 1; else delete s[k]; }); });
    finish(sel.from, sel.to);
  };
  const clearMarks = (sel = selection()) => {
    if (!sel || sel.empty) return;
    remember('style');
    eachPart(sel, (i, a, b) => { blocks[i].s = restyle(blocks[i].s, a, b, (s) => { for (const k of [...Object.keys(TAGS), 'k', 'g']) delete s[k]; if (!s.o) delete s.a; }); });
    finish(sel.from, sel.to);
  };
  // k colors the letters and g what is behind them. No color takes it off.
  const setColor = (k, color, sel = selection()) => {
    if (!sel) return;
    if (sel.empty) { pending = { ...pending, [k]: color }; return; }
    remember('style');
    eachPart(sel, (i, a, b) => { blocks[i].s = restyle(blocks[i].s, a, b, (s) => { if (color) s[k] = color; else delete s[k]; }); });
    finish(sel.from, sel.to);
  };
  const setLink = (sel, address) => {
    const text = address.trim();
    const href = !text ? null : /^(https?:|mailto:)/i.test(text) ? text : `https://${text}`;
    if (href && !URL.canParse(href)) return;
    remember('style');
    eachPart(sel, (i, a, b) => { blocks[i].s = restyle(blocks[i].s, a, b, (s) => { delete s.o; if (href) s.a = href; else delete s.a; }); });
    finish(sel.from, sel.to);
  };
  const setType = (t, sel = selection()) => {
    if (!sel) return;
    remember('style');
    for (let i = sel.from.i; i <= sel.to.i; i++) if (!solid(blocks[i])) blocks[i] = as(blocks[i], t);
    finish(sel.from, sel.to);
  };

  // ---------- moving lines, and points inside points ----------
  const hidden = (i) => !!root.childNodes[i]?.classList.contains('away');
  // What goes along with line i: the points inside it, or everything in it when it is a section.
  const unitEnd = (i) => {
    if (blocks[i].t === 'fold') return sectionEnd(blocks, i);
    let k = i;
    if (isList(blocks[i])) while (isList(blocks[k + 1]) && (blocks[k + 1].n || 0) > (blocks[i].n || 0)) k++;
    return k;
  };
  const chosen = (sel) => {
    let to = sel.to.i;
    if (to > sel.from.i && sel.to.o === 0) to--; // a selection that only touches the start of the next line
    let last = to;
    for (let i = sel.from.i; i <= to; i++) last = Math.max(last, unitEnd(i));
    return { from: sel.from.i, to: last };
  };
  // Lines from..to go in front of line at. level: how deep the first one should be there.
  const moveLines = (from, to, at, level) => {
    const whole = blocks.slice(from, to + 1).some((b) => b.t === 'fold');
    if (whole) while (blocks[at]?.f) at++; // a section can't be in another one
    if (at >= from && at <= to + 1) return;
    const inside = !whole && !!(blocks[at]?.f || (blocks[from].f && blocks[at - 1]?.f));
    const sel = document.activeElement === root ? selection() : null;
    remember('move');
    const part = blocks.splice(from, to - from + 1);
    const put = at > to ? at - part.length : at;
    const above = blocks[put - 1];
    if (isList(part[0])) {
      const most = isList(above) ? (above.n || 0) + 1 : 0;
      const by = Math.min(level ?? (part[0].n || 0), most) - (part[0].n || 0);
      for (const b of part) { if (!isList(b)) break; setLevel(b, (b.n || 0) + by); }
    }
    if (!whole) for (const b of part) if (inside) b.f = 1; else delete b.f;
    blocks.splice(put, 0, ...part);
    const moved = (x) => ({ i: Math.max(put, Math.min(put + part.length - 1, x.i + put - from)), o: x.o });
    if (sel) finish(moved(sel.from), sel.empty ? moved(sel.from) : moved(sel.to)); else finish({ i: put, o: 0 });
    const lines = [...root.childNodes].slice(put, put + part.length);
    for (const el of lines) el.classList.add('landed');
    setTimeout(() => { for (const el of lines) el.classList.remove('landed'); }, 500);
  };
  const nudge = (down) => {
    const sel = selection();
    if (!sel) return;
    const { from, to } = chosen(sel);
    const deep = isList(blocks[from]) ? blocks[from].n || 0 : 0;
    if (down) {
      const next = to + 1;
      // At the end of a section, the first press only takes it out.
      if (blocks[from].f && !blocks[next]?.f) { indentSection(from, to, false); return; }
      if (!blocks[next]) return;
      if (blocks[next].t === 'fold' && blocks[from].t !== 'fold' && !folds.closedAt(blocks, next) && blocks[next + 1]?.f) { moveLines(from, to, next + 1); return; }
      // Past a point one level up, it becomes the first one inside it.
      const into = isList(blocks[next]) && (blocks[next].n || 0) < deep;
      moveLines(from, to, (into ? next : unitEnd(next)) + 1);
      return;
    }
    let k = from - 1;
    if (k < 0) return;
    while (hidden(k) || (blocks[from].t === 'fold' && blocks[k].f)) k--;
    while (isList(blocks[k]) && (blocks[k].n || 0) > deep && isList(blocks[k - 1])) k--;
    moveLines(from, to, k);
  };
  // Puts lines in the section above them, or takes them out of its end.
  const indentSection = (from, to, into) => {
    const above = blocks[from - 1];
    if (into ? blocks[from].f || !(above?.f || above?.t === 'fold') : !blocks[from].f || blocks[to + 1]?.f) return;
    const sel = selection();
    remember('style');
    for (let i = from; i <= to; i++) if (into && blocks[i].t !== 'fold') blocks[i].f = 1; else delete blocks[i].f;
    finish(sel.from, sel.to);
  };
  const indent = (by) => {
    const sel = selection();
    if (!sel) return;
    const { from, to } = chosen(sel);
    const n = blocks[from].n || 0;
    const no = !isList(blocks[from]) || (by > 0 ? n >= DEEPEST || n >= (isList(blocks[from - 1]) ? (blocks[from - 1].n || 0) + 1 : 0) : !n);
    if (no) { indentSection(from, to, by > 0); return; }
    remember('style');
    for (let i = from; i <= to; i++) if (isList(blocks[i])) setLevel(blocks[i], (blocks[i].n || 0) + by);
    finish(sel.from, sel.to);
  };

  // The handle left of the line under the mouse.
  const grip = h('div', { class: 'grip', title: 'Drag to move, click to select', 'aria-hidden': 'true' }, icon('grip'));
  let gripAt = -1;
  let lift = null; // the lines being dragged: { from, to, y, x, on, at, level }
  const lineAt = (y) => {
    const lines = [...root.childNodes];
    let best = -1;
    for (const [i, el] of lines.entries()) {
      if (hidden(i)) continue;
      best = i;
      if (y < el.getBoundingClientRect().bottom) break;
    }
    return best;
  };
  const showGrip = (y) => {
    const i = lineAt(y);
    const el = root.childNodes[i];
    if (!el || y < el.getBoundingClientRect().top - 4 || y > el.getBoundingClientRect().bottom + 4) { grip.classList.remove('on'); return; }
    gripAt = i;
    const style = getComputedStyle(el);
    const row = parseFloat(style.lineHeight) || 24;
    const top = solid(blocks[i]) ? Math.min(el.offsetHeight / 2 - 12, 10) : parseFloat(style.paddingTop) + (row - 24) / 2;
    Object.assign(grip.style, { top: `${el.offsetTop + top}px`, left: `${el.offsetLeft - 24 + STEP * (blocks[i].n || 0)}px` });
    grip.classList.add('on');
  };
  function dropLift() {
    if (!lift) return;
    cancelAnimationFrame(lift.frame);
    lift = null;
    root.classList.remove('lifting');
    for (const el of root.querySelectorAll('.lifted')) el.classList.remove('lifted');
    showSpot(null);
  }
  const aim = () => {
    const box = root.closest('.peek-scroll')?.getBoundingClientRect();
    if (box) { const over = lift.y > box.bottom - 50 ? lift.y - box.bottom + 50 : lift.y < box.top + 50 ? lift.y - box.top - 50 : 0; root.closest('.peek-scroll').scrollTop += over / 5; }
    const i = lineAt(lift.y);
    const r = root.childNodes[i].getBoundingClientRect();
    const top = lift.y < r.top + r.height / 2;
    const at = top ? i : folds.closedAt(blocks, i) ? unitEnd(i) + 1 : i + 1;
    const stays = at >= lift.from && at <= lift.to + 1;
    lift.at = stays ? null : at;
    lift.level = isList(blocks[at]) ? blocks[at].n || 0 : isList(blocks[at - 1]) ? Math.min(blocks[lift.from].n || 0, blocks[at - 1].n || 0) : 0;
    showSpot(stays ? null : { i, where: top ? 'top' : 'bottom' });
    lift.frame = requestAnimationFrame(aim);
  };
  grip.addEventListener('pointerdown', (e) => {
    if (e.button || !blocks[gripAt]) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const sel = document.activeElement === root ? selection() : null;
    const many = sel && !sel.empty && chosen(sel);
    lift = { ...(many && many.from <= gripAt && gripAt <= many.to ? many : { from: gripAt, to: unitEnd(gripAt) }), y: e.clientY, start: e.clientY, on: false };
  });
  grip.addEventListener('pointermove', (e) => {
    if (!lift) return;
    lift.y = e.clientY;
    if (lift.on || Math.abs(e.clientY - lift.start) < 4) return;
    lift.on = true;
    root.classList.add('lifting');
    for (let i = lift.from; i <= lift.to; i++) root.childNodes[i].classList.add('lifted');
    aim();
  });
  grip.addEventListener('pointerup', () => {
    const it = lift;
    dropLift();
    if (!it) return;
    if (!it.on) { root.focus({ preventScroll: true }); select({ i: it.from, o: 0 }, end(it.to)); updateTools(); return; }
    if (it.at !== null) moveLines(it.from, it.to, it.at, it.level);
    grip.classList.remove('on');
  });
  grip.addEventListener('pointercancel', dropLift);
  // Called with the part of the page the text is in.
  const hover = (box) => {
    box.append(grip);
    box.addEventListener('mousemove', (e) => { if (!lift && !e.buttons && !grip.contains(e.target)) showGrip(e.clientY); });
    box.addEventListener('mouseleave', () => { if (!lift) grip.classList.remove('on'); });
  };

  // ---------- photos ----------
  let gone = false;
  let lastJob = null;
  const picker = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => { const list = [...picker.files]; picker.value = ''; addFiles(list, pickFor); } });
  let pickFor = null;
  const choosePhotos = (spot) => { pickFor = spot; picker.click(); };

  // was is the text when the photos were given, and spot the place in it: { i, o }, or { i, where: 'top', 'bottom' or 'row', n }.
  const putPhotos = (photos, { was, spot }) => {
    const at = follow(was, blocks)({ i: spot.i, o: spot.o ?? 0 });
    const sel = document.activeElement === root ? selection() : null;
    const here = sel?.empty && sel.from.i === at.i && sel.from.o === at.o;
    remember('photos');
    const b = blocks[at.i];
    let rest = photos;
    let from = at.i + (spot.where === 'top' ? 0 : 1);
    let out = 0;
    if (b.p && (spot.where ?? 'row') === 'row') {
      const n = spot.n ?? b.p.length;
      const room = IN_ROW - b.p.length;
      rest = photos.slice(room);
      if (room) blocks[at.i] = { ...b, p: [...b.p.slice(0, n), ...photos.slice(0, room), ...b.p.slice(n)] };
    } else if (!b.p && b.t === 'p' && !b.s.length) { from = at.i; out = 1; }
    const rows = rowsOf(rest).map((x) => (b.f ? { ...x, f: 1 } : x));
    blocks.splice(from, out, ...rows);
    const put = { i: rows.length ? from + rows.length - 1 : at.i, o: 0 };
    const moved = (x) => (x.i >= from ? { i: x.i + rows.length - out, o: x.o } : x);
    if (here || (!sel && !document.activeElement?.matches('input, textarea'))) redraw(put);
    else if (sel) redraw(moved(sel.from), moved(sel.to));
    else redraw();
    changed();
    return { was: structuredClone(blocks), spot: put };
  };
  function addFiles(list, spot) {
    const sel = selection();
    const caret = JSON.stringify(sel?.to);
    const start = { was: structuredClone(blocks), spot: spot ?? sel?.to ?? end(blocks.length - 1) };
    const before = lastJob;
    // Pasting again before the last photo has arrived puts both in one row.
    const along = !spot && before?.busy && before.caret === caret;
    const job = { caret, busy: true };
    lastJob = job;
    job.run = (async () => {
      await before?.run;
      const photos = [];
      for (const [n, file] of list.entries()) {
        const tell = (done) => onUpload(`Adding photo${list.length > 1 ? ` ${n + 1} of ${list.length}` : ''} ${done}%`);
        tell(0);
        try { photos.push(await savePhoto(file, tell)); } catch (e) { toast(e.message, 'error'); }
      }
      if (photos.length && !gone) job.put = putPhotos(photos, (along && before.put) || start);
      job.busy = false;
      if (lastJob === job) onUpload('');
    })();
    return job.run;
  }
  const dropRow = (i, line) => { // line: leave an empty line to write on
    remember('delete');
    blocks.splice(i, 1, ...(line || blocks.length === 1 ? [as({ ...blocks[i], s: [] }, 'p')] : []));
    finish(end(Math.min(i, blocks.length - 1)));
  };
  const dropPhoto = (i, n) => {
    if (blocks[i].p.length === 1) { dropRow(i); return; }
    remember('delete');
    blocks[i] = { ...blocks[i], p: blocks[i].p.filter((_, k) => k !== n) };
    finish({ i, o: 0 });
  };
  const movePhoto = (i, n, spot) => {
    const [from, to] = [blocks[i], blocks[spot.i]];
    const photo = from.p[n];
    const copy = { ...photo };
    remember('move');
    const next = [];
    for (const b of blocks) {
      if (b === to && spot.where === 'top') next.push(...rowsOf([copy]).map((x) => (b.f ? { ...x, f: 1 } : x)));
      let { p } = b;
      if (b === to && spot.where === 'row') p = [...p.slice(0, spot.n), copy, ...p.slice(spot.n)];
      if (b === from) p = p.filter((x) => x !== photo);
      if (p === b.p) next.push(b); else if (p.length) next.push({ ...b, p });
      if (b === to && spot.where === 'bottom') next.push(...rowsOf([copy]).map((x) => (b.f ? { ...x, f: 1 } : x)));
    }
    blocks = next;
    finish({ i: blocks.findIndex((b) => b.p?.includes(copy)), o: 0 });
  };

  // Where something dragged over the text would land: next to a photo, or between two lines.
  const indexOf = (el) => [...root.childNodes].indexOf(el.closest('.b'));
  let dragged = null;
  const spotAt = (e) => {
    const lines = [...root.childNodes];
    let i = lines.findIndex((el) => e.clientY < el.getBoundingClientRect().bottom);
    if (i < 0) i = lines.length - 1;
    const box = lines[i].getBoundingClientRect();
    const y = (e.clientY - box.top) / box.height;
    const b = blocks[i];
    const fits = b.p && (b.p.length < IN_ROW || (dragged && lines[i].contains(dragged)));
    if (!fits || y < 0.15 || y > 0.85) return { i, where: y < 0.5 ? 'top' : 'bottom' };
    const photos = [...lines[i].querySelectorAll('.photo')];
    const n = photos.findIndex((el) => { const r = el.getBoundingClientRect(); return e.clientX < r.left + r.width / 2; });
    return { i, where: 'row', n: n < 0 ? photos.length : n };
  };
  const MARKED = ['at-top', 'at-bottom', 'at-left', 'at-right'];
  const showSpot = (spot) => {
    for (const el of root.querySelectorAll(MARKED.map((c) => `.${c}`).join())) el.classList.remove(...MARKED);
    if (!spot) return;
    const line = root.childNodes[spot.i];
    if (spot.where !== 'row') { line.classList.add(`at-${spot.where}`); return; }
    const photos = line.querySelectorAll('.photo');
    if (spot.n < photos.length) photos[spot.n].classList.add('at-left'); else photos[spot.n - 1].classList.add('at-right');
  };
  root.addEventListener('dragstart', (e) => {
    dragged = e.target.closest?.('.photo') ?? null;
    if (!dragged) { e.preventDefault(); return; }
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/x-hub-photo', '1');
  });
  root.addEventListener('dragover', (e) => {
    if (!dragged && !e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    showSpot(spotAt(e));
  });
  root.addEventListener('dragleave', (e) => { if (!root.contains(e.relatedTarget)) showSpot(null); });
  root.addEventListener('dragend', () => { dragged = null; showSpot(null); });
  // Files that are not photos are left to the card, which puts them under Assets.
  root.addEventListener('drop', (e) => {
    e.preventDefault();
    const spot = spotAt(e);
    showSpot(null);
    const photo = dragged;
    dragged = null;
    if (photo) {
      e.stopPropagation();
      if (root.contains(photo)) movePhoto(indexOf(photo), [...photo.parentNode.querySelectorAll('.photo')].indexOf(photo), spot);
      return;
    }
    const photos = [...e.dataTransfer.files].filter(isPhoto);
    if (photos.length) addFiles(photos, spot);
  });

  root.addEventListener('beforeinput', (e) => {
    const sel = selection();
    if (!sel) return;
    const type = e.inputType;
    if (type === 'historyUndo') { e.preventDefault(); travel(past, future); return; }
    if (type === 'historyRedo') { e.preventDefault(); travel(future, past); return; }
    const mark = { formatBold: 'b', formatItalic: 'i', formatUnderline: 'u', formatStrikeThrough: 's' }[type];
    if (mark) { e.preventDefault(); toggleMark(mark, sel); return; }
    if (/^(format|insertFrom|insertOrdered|insertUnordered|insertHorizontal|insertLink|deleteByDrag|deleteByCut)/.test(type)) { e.preventDefault(); return; }
    if (type === 'insertParagraph') { e.preventDefault(); remember('line'); newLine(sel); return; }
    if (type === 'insertLineBreak') { e.preventDefault(); remember('line'); write(sel, '\n'); return; }
    if (type.startsWith('delete')) {
      const { i, o } = sel.from;
      if (!sel.empty) { e.preventDefault(); remember('delete'); finish(removeRange(sel)); return; }
      if (solid(blocks[i])) { e.preventDefault(); dropRow(i, true); return; }
      const back = type.endsWith('Backward');
      // A tag goes as one piece.
      const tag = tagAt(blocks[i].s, back ? o : o + 1);
      if (tag) { e.preventDefault(); remember('delete'); finish(removeRange({ from: { i, o: tag[0] }, to: { i, o: tag[1] } })); return; }
      // Next to a row of photos, the first press only goes to the row.
      const near = type.endsWith('Backward') ? o === 0 && blocks[i].t === 'p' && i - 1 : type.endsWith('Forward') && o === lengthOf(blocks[i].s) && i + 1;
      if (near !== false && solid(blocks[near])) {
        e.preventDefault();
        if (blocks[i].s.length) { select({ i: near, o: 0 }); return; }
        remember('delete');
        blocks.splice(i, 1);
        finish({ i: Math.min(i, near), o: 0 });
        return;
      }
      if (type.endsWith('Backward') && o === 0) {
        e.preventDefault();
        remember('delete');
        if (blocks[i].n) { indent(-1); return; }
        if (blocks[i].t !== 'p') { blocks[i] = as(blocks[i], 'p'); finish(sel.from); } else if (blocks[i].f && !blocks[i + 1]?.f) { delete blocks[i].f; finish(sel.from); } else if (i) join(i);
        return;
      }
      if (type.endsWith('Forward') && o === lengthOf(blocks[i].s)) {
        e.preventDefault();
        if (i + 1 < blocks.length) { remember('delete'); join(i + 1); }
        return;
      }
      remember('type');
      return; // the browser deletes, then "input" reads it back
    }
    if (type === 'insertText' && !composing) {
      const b = blocks[sel.from.i];
      const start = textOf(slice(b.s, 0, sel.from.o));
      if (e.data === ' ' && sel.empty && b.t === 'p' && SHORTCUTS[start]) {
        e.preventDefault();
        remember('style');
        blocks[sel.from.i] = as(b, SHORTCUTS[start], slice(b.s, start.length));
        finish({ i: sel.from.i, o: 0 });
        return;
      }
      if (e.data === '-' && sel.empty && b.t === 'p' && textOf(b.s) === '--' && sel.from.o === 2) {
        e.preventDefault();
        remember('style');
        putRule(sel.from.i);
        return;
      }
      if (pending || solid(b) || sel.from.i !== sel.to.i) { e.preventDefault(); remember('type'); write(sel, e.data ?? ''); return; }
    }
    remember('type');
  });

  // Line i becomes a divider, with a line to go on writing under it.
  const putRule = (i) => {
    const f = blocks[i].f ? { f: 1 } : {};
    blocks.splice(i, 1, { t: 'hr', s: [], ...f }, ...(blocks[i + 1] && !solid(blocks[i + 1]) ? [] : [{ t: 'p', s: [], ...f }]));
    finish({ i: i + 1, o: 0 });
  };

  // Plain typing is left to the browser. This reads the changed line back.
  const readBack = (typed) => {
    const good = root.childNodes.length === blocks.length && [...root.childNodes].every((n) => n.classList?.contains('b'));
    if (!good) {
      blocks = fresh([...root.childNodes].map((n) => (n.dataset?.p ? { ...rowsOf(readRow(n.dataset.p))[0], ...(n.dataset.f ? { f: 1 } : {}) } : n.dataset?.page ? { t: 'page', s: [], id: Number(n.dataset.page), ...(n.dataset.f ? { f: 1 } : {}) } : { t: n.dataset?.t || 'p', ...(n.dataset?.n ? { n: Number(n.dataset.n) } : {}), ...(n.dataset?.f ? { f: 1 } : {}), s: linkify(readSpans(n.nodeType === Node.TEXT_NODE ? h('p', {}, n.cloneNode()) : n)) })));
      redraw({ i: blocks.length - 1, o: lengthOf(blocks.at(-1).s) });
      changed();
      return;
    }
    const sel = selection();
    if (!sel) return;
    if (solid(blocks[sel.from.i])) { redraw(sel.from); return; }
    const el = root.childNodes[sel.from.i];
    const read = readSpans(el);
    const b = blocks[sel.from.i];
    // The same shortcuts for text that arrives in one go: phone keyboards, dictation.
    const short = /^(#{1,4}|[-*>]|1\.|\[ ?\]) /;
    const [, mark] = (b.t === 'p' && !short.test(textOf(b.s)) && short.exec(textOf(read))) || [];
    if (mark) {
      blocks[sel.from.i] = as(b, SHORTCUTS[mark], slice(read, mark.length + 1));
      finish({ i: sel.from.i, o: Math.max(0, sel.from.o - mark.length - 1) });
      return;
    }
    folds.renamed(blocks, sel.from.i, () => { b.s = linkify(read); });
    const style = typed && sel.empty && typedStyle(b.s, sel.from.o);
    if (style) {
      lastKind = '';
      remember('style'); // so Ctrl+Z brings the signs back
      b.s = style.s;
      pending = { [style.k]: 0 };
      finish({ i: sel.from.i, o: style.o });
      return;
    }
    if (JSON.stringify(b.s) !== JSON.stringify(read) || !b.s.length || el.querySelector('span:not(.tag), font')) {
      el.replaceChildren(...drawSpans(b.s));
      select(sel.from);
    }
    el.className = blockClass(b);
    changed();
  };
  root.addEventListener('input', (e) => { grip.classList.remove('on'); if (!composing) readBack(e.inputType === 'insertText'); });
  root.addEventListener('compositionstart', () => {
    composing = true;
    const sel = selection();
    if (sel && (sel.from.i !== sel.to.i || solid(blocks[sel.from.i]))) { const at = under(removeRange(sel)); redraw(at); }
  });
  root.addEventListener('compositionend', () => { composing = false; readBack(true); });

  const picked = (sel) => {
    const out = [];
    eachPart(sel, (i, a, b) => out.push({ ...blocks[i], s: slice(blocks[i].s, a, b) }));
    return out;
  };
  const copy = (e) => {
    const sel = selection();
    if (!sel || (sel.empty && !solid(blocks[sel.from.i]))) return null;
    const part = picked(sel);
    e.preventDefault();
    e.clipboardData.setData('text/plain', part.map((b) => (b.t === 'hr' ? '---' : b.t === 'page' ? pageNow(b.id)?.name ?? '' : textOf(b.s))).join('\n'));
    e.clipboardData.setData('text/html', part.length === 1 && !solid(part[0]) ? h('div', {}, h('span', {}, drawSpans(part[0].s))).innerHTML : toHtml(part));
    return sel;
  };
  root.addEventListener('copy', copy);
  root.addEventListener('cut', (e) => {
    const sel = copy(e);
    if (sel?.empty) dropRow(sel.from.i);
    else if (sel) { remember('delete'); finish(removeRange(sel)); }
  });
  root.addEventListener('paste', (e) => {
    e.preventDefault();
    const sel = selection();
    if (!sel) return;
    const plain = e.clipboardData.getData('text/plain');
    const html = e.clipboardData.getData('text/html');
    // Some apps send a picture of copied text along with the text itself. Then the text is meant.
    const photos = [...e.clipboardData.files].filter(isPhoto);
    if (photos.length && !plain.trim()) { addFiles(photos); return; }
    // An address pasted over selected words links them.
    if (!sel.empty && sel.from.i === sel.to.i && /^https?:\/\/\S+$/.test(plain.trim())) { setLink(sel, plain); return; }
    remember('paste');
    const rich = html ? readHtml(html) : [];
    const put = paste(sel, rich.length ? rich : readPlain(plain));
    if (put && toTodos(blocks.slice(put.from, put.to + 1)).points > 1) { offer = put; updateTools(); }
  });

  root.addEventListener('click', (e) => {
    const row = e.target.closest('.b-photos');
    if (row) {
      const i = indexOf(row);
      const act = e.target.closest('[data-act]')?.dataset.act;
      const photo = e.target.closest('.photo');
      root.focus({ preventScroll: true });
      select({ i, o: 0 });
      if (act === 'add') choosePhotos({ i, where: 'row' });
      else if (act === 'remove') dropPhoto(i, [...row.querySelectorAll('.photo')].indexOf(photo));
      else if (photo) viewPhoto(photo.querySelector('img'), root);
      return;
    }
    const rule = e.target.closest('.b-hr');
    if (rule) { root.focus({ preventScroll: true }); select({ i: indexOf(rule), o: 0 }); return; }
    const page = e.target.closest('.b-page');
    if (page) { if (e.target.closest('.page-line')) openPage(Number(page.dataset.page)); return; }
    if (getSelection().isCollapsed && openTag(e)) return;
    const head = e.target.closest('.b-fold');
    if (head && boxHit(e, head)) {
      const i = indexOf(head);
      folds.toggle(blocks, i);
      folds.apply(root, blocks);
      const sel = selection();
      if (sel && hidden(sel.to.i)) select(end(i));
      onFold();
      return;
    }
    const link = e.target.closest('a');
    if (link && getSelection().isCollapsed) { e.preventDefault(); window.open(link.href, '_blank', 'noopener,noreferrer'); return; }
    const el = e.target.closest('.b-todo');
    if (el && boxHit(e, el, blocks[indexOf(el)].n)) {
      const i = indexOf(el);
      remember('style');
      if (blocks[i].d) delete blocks[i].d; else blocks[i].d = 1;
      el.className = blockClass(blocks[i]);
      changed();
    }
  });

  root.addEventListener('unfold', (e) => { folds.reveal(blocks, indexOf(e.target)); folds.apply(root, blocks); });
  const onFold = () => window.dispatchEvent(new Event('folded')); // others' cursors move along

  // ---------- the toolbar over selected text ----------
  const keep = (e) => e.preventDefault(); // pressing a button must not lose the selection
  const tool = (name, title, run) => h('button', { type: 'button', class: 'tool', title, 'aria-label': title, data: { mark: name }, onmousedown: keep, onclick: run }, icon(name));
  const typeName = h('span', { class: 'grow' });
  const typeList = h('div', { class: 'pop-list', hidden: true }, BLOCKS.map(([t, name]) => h('button', {
    type: 'button', class: 'pop-item', data: { t }, onmousedown: keep, onclick: () => { typeList.hidden = true; setType(t); },
  }, icon(t), name)));
  const linkInput = h('input', {
    placeholder: 'Paste a link', 'aria-label': 'Link address',
    onkeydown: (e) => {
      if (e.key === 'Enter') { e.preventDefault(); const s = linkFor; linkFor = null; root.focus(); setLink(s, linkInput.value); }
      if (e.key === 'Escape') { e.stopPropagation(); const s = linkFor; linkFor = null; root.focus(); select(s.from, s.to); updateTools(); }
    },
    onblur: () => { linkFor = null; updateTools(); },
  });
  let linkFor = null;
  const askLink = () => {
    const sel = selection();
    if (!sel || sel.empty) return;
    linkFor = sel;
    linkInput.value = slice(blocks[sel.from.i].s, sel.from.o, sel.from.o + 1)[0]?.a || '';
    linkRow.hidden = false;
    linkInput.focus();
    linkInput.select();
  };
  const swatches = (k, label, none) => h('div', { class: 'swatches' }, h('div', { class: 'muted small menu-name' }, label),
    h('div', {}, ['', ...COLORS].map((c) => h('button', {
      type: 'button', class: `swatch ${c ? `${k}-${c}` : ''}`, title: c ? c[0].toUpperCase() + c.slice(1) : none, 'aria-label': `${label}: ${c || none}`, data: { k, c },
      onmousedown: keep, onclick: () => setColor(k, c),
    }, 'E'))));
  const colorRows = h('div', { class: 'color-rows', hidden: true }, swatches('k', 'Text color', 'Normal'), swatches('g', 'Highlight', 'None'));
  const linkRow = h('div', { class: 'link-row', hidden: true }, linkInput);
  const tools = h('div', { class: 'pop tools', hidden: true, role: 'toolbar', 'aria-label': 'Text style' },
    h('button', {
      type: 'button', class: 'pop-item', 'aria-label': 'Text size and type', onmousedown: keep,
      onclick: () => { typeList.hidden = !typeList.hidden; updateTools(); },
    }, icon('text'), typeName, icon('right')),
    typeList,
    h('div', { class: 'tool-row' },
      tool('b', 'Bold (Ctrl+B)', () => toggleMark('b')), tool('i', 'Italic (Ctrl+I)', () => toggleMark('i')),
      tool('u', 'Underline (Ctrl+U)', () => toggleMark('u')), tool('s', 'Strikethrough (Ctrl+Shift+S)', () => toggleMark('s'))),
    h('div', { class: 'tool-row' },
      tool('link', 'Link (Ctrl+K)', askLink), tool('c', 'Code (Ctrl+E)', () => toggleMark('c')),
      tool('color', 'Color and highlight (Ctrl+Shift+H for yellow)', () => { colorRows.hidden = !colorRows.hidden; updateTools(); }), tool('clear', 'Clear style', () => clearMarks())),
    colorRows,
    linkRow);

  // ---------- the / menu ----------
  // The last word of each is only for finding it.
  const MORE = [['hr', 'Divider', 'line'], ['date', 'Today’s date', "today's"], ['photos', 'Photos', 'images'], ...(makePage ? [['page', 'Page', 'new sub-page inside']] : [])];
  const ALSO = { note: 'callout', fold: 'toggle', todo: 'checklist tasks', p: 'text' };
  const slash = h('div', { class: 'pop pop-list', hidden: true, role: 'listbox', 'aria-label': 'Turn into' });
  let slashAt = 0;
  let slashOff = false; // closed with Esc, until the line changes
  const slashQuery = (sel) => {
    if (!sel?.empty) return null;
    const m = /(?:^|\s)\/((?:[\p{L}\d][\p{L}\d' ]{0,14})?)$/u.exec(textOf(slice(blocks[sel.from.i].s, 0, sel.from.o)));
    return m ? m[1].toLowerCase() : null;
  };
  const pickSlash = (t) => {
    const sel = selection();
    slash.hidden = true;
    const q = slashQuery(sel);
    if (q === null) return;
    remember('style');
    const at = removeRange({ from: { i: sel.from.i, o: sel.from.o - q.length - 1 }, to: sel.from });
    const { i } = at;
    if (t === 'date') {
      const x = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
      write({ from: at, to: at }, `${x} `);
      return;
    }
    if (t === 'hr') {
      if (blocks[i].s.length) { blocks.splice(i + 1, 0, as({ ...blocks[i], s: [] }, 'p')); putRule(i + 1); } else putRule(i);
      return;
    }
    if (t === 'page') { finish(at); putPage(i); return; }
    if (t !== 'photos') { finish(at); setTypeAt(i, t); redraw(at); changed(); return; }
    if (!blocks[i].s.length) blocks[i] = as(blocks[i], 'p');
    finish(at);
    choosePhotos({ i, o: at.o });
  };
  // A new page as a line of its own, and then straight into it.
  const putPage = async (line) => {
    const was = structuredClone(blocks);
    const id = await makePage();
    if (!id) return;
    if (gone) { openPage(id); return; }
    const { i } = follow(was, blocks)({ i: line, o: 0 });
    const b = blocks[i];
    const full = solid(b) || b.s.length > 0;
    remember('page');
    blocks.splice(full ? i + 1 : i, full ? 0 : 1, { t: 'page', s: [], id, ...(b.f ? { f: 1 } : {}) });
    const put = full ? i + 1 : i;
    if (!blocks[put + 1]) blocks.push({ t: 'p', s: [] });
    finish({ i: put, o: 0 });
    openPage(id);
  };
  const setTypeAt = (i, t) => { blocks[i] = as(blocks[i], t); settle(); };
  const drawSlash = (sel) => {
    const q = slashQuery(sel);
    if (q === null) slashOff = false;
    const list = q === null || slashOff ? [] : [...BLOCKS, ...MORE].filter(([t, name, also = ALSO[t] ?? '']) => name.toLowerCase().includes(q) || t.startsWith(q) || also.includes(q));
    slash.hidden = !list.length;
    if (!list.length) return;
    slashAt = Math.min(slashAt, list.length - 1);
    slash.replaceChildren(...list.map(([t, name], n) => h('button', {
      type: 'button', class: 'pop-item', role: 'option', 'aria-selected': String(n === slashAt), data: { t }, onmousedown: keep, onclick: () => pickSlash(t),
    }, icon(t), name)));
    place(slash, caretBox(sel));
    slash.children[slashAt].scrollIntoView({ block: 'nearest' });
  };
  const caretBox = (sel) => {
    const line = root.childNodes[sel.from.i].getBoundingClientRect();
    const box = getSelection().rangeCount && [...getSelection().getRangeAt(0).getClientRects()].at(-1);
    return box?.height ? box : line;
  };

  // ---------- the @ menu ----------
  const findTag = (sel) => {
    if (!sel?.empty || solid(blocks[sel.from.i])) return null;
    const { s } = blocks[sel.from.i];
    const found = tagQuery(textOf(slice(s, 0, sel.from.o)));
    return found && !slice(s, found.from, found.from + 1).some((x) => x.m || x.c || x.a) ? found : null;
  };
  const tagMenu = createTagMenu({
    me,
    pick: ({ kind, id, name: who }) => {
      const sel = selection();
      const found = findTag(sel);
      if (!found) return;
      remember('tag');
      const { i } = sel.from;
      const { c, ...style } = styleAt(i, found.from);
      const x = `@${who}`;
      const rest = slice(blocks[i].s, sel.from.o);
      const space = textOf(rest).startsWith(' ') ? [] : [{ ...style, x: ' ' }];
      blocks[i].s = tidy([...slice(blocks[i].s, 0, found.from), { ...style, x, m: `${kind}${id} ${x}` }, ...space, ...rest]);
      finish({ i, o: found.from + x.length + 1 });
    },
  });

  // ---------- "Make to-dos?" after pasting a list ----------
  let offer = null; // the lines that were pasted: { from, to }
  const makeTodos = (from = 0, to = blocks.length - 1) => {
    const r = toTodos(blocks.slice(from, to + 1));
    if (!r.points) return r;
    remember('lists');
    blocks.splice(from, to - from + 1, ...r.blocks.map((b) => (solid(b) ? b : { ...b, s: linkify(b.s) })));
    settle();
    redraw();
    root.focus({ preventScroll: true }); // so Ctrl+Z takes it back
    select(end(from + r.first));
    changed();
    return r;
  };
  const offerText = h('span');
  const offerBox = h('div', { class: 'pop offer', hidden: true },
    h('button', { type: 'button', class: 'pop-item', onmousedown: keep, onclick: () => { const { from, to } = offer; offer = null; makeTodos(from, to); } }, icon('todo'), offerText),
    h('button', { type: 'button', class: 'tool', title: 'Leave as it is', 'aria-label': 'Leave as it is', onmousedown: keep, onclick: () => { offer = null; updateTools(); } }, icon('close')));
  const drawOffer = (sel) => {
    const n = offer && sel ? toTodos(blocks.slice(offer.from, offer.to + 1)).points : 0;
    offerBox.hidden = !n;
    if (!n) return;
    offerText.textContent = `Make ${n} to-dos?`;
    place(offerBox, root.childNodes[offer.to].getBoundingClientRect());
  };
  // These stay at their place in the text when the page is scrolled.
  const onScroll = (e) => {
    if (!e.target.contains?.(root)) return;
    const sel = document.activeElement === root ? selection() : null;
    drawOffer(sel);
    if (sel && !slash.hidden) place(slash, caretBox(sel));
    if (sel) tagMenu.show(findTag(sel), caretBox(sel));
    if (!tools.hidden && !linkFor) place(tools, getSelection().getRangeAt(0).getBoundingClientRect());
  };
  document.addEventListener('scroll', onScroll, true);

  let mouseDown = false;
  function updateTools() {
    if (!root.isConnected) return;
    const at = document.activeElement === root ? selection() : null;
    for (const [i, el] of root.childNodes.entries()) if (solid(blocks[i])) el.classList.toggle('on', !!at && at.from.i <= i && i <= at.to.i);
    if (linkFor) return;
    linkRow.hidden = true;
    const sel = document.activeElement === root ? selection() : null;
    drawSlash(sel);
    tagMenu.show(findTag(sel), sel && caretBox(sel));
    drawOffer(sel);
    const on = !!sel && !sel.empty && !mouseDown;
    if (!on) { tools.hidden = true; typeList.hidden = true; colorRows.hidden = true; return; }
    const { t } = blocks[sel.from.i];
    typeName.textContent = BLOCKS.find(([k]) => k === t)?.[1] ?? (t === 'hr' ? 'Divider' : t === 'page' ? 'Page' : 'Photos');
    const now = slice(blocks[sel.from.i].s, sel.from.o, sel.from.o + 1)[0] ?? {};
    for (const b of colorRows.querySelectorAll('.swatch')) b.setAttribute('aria-pressed', String((now[b.dataset.k] ?? '') === b.dataset.c));
    // Highlights show their letter in the text's own color, as a preview.
    for (const b of colorRows.querySelectorAll('[data-k=g]')) b.className = ['swatch', b.dataset.c && `g-${b.dataset.c}`, now.k && `k-${now.k}`].filter(Boolean).join(' ');
    for (const b of tools.querySelectorAll('[data-mark]')) b.setAttribute('aria-pressed', String(b.dataset.mark in TAGS && hasMark(sel, b.dataset.mark)));
    for (const b of typeList.children) b.setAttribute('aria-current', String(b.dataset.t === t));
    tools.hidden = false;
    place(tools, getSelection().getRangeAt(0).getBoundingClientRect());
  }
  const onSelect = () => { if (document.activeElement === root) { updateTools(); onCaret(); } };
  const onUp = () => { if (mouseDown) { mouseDown = false; setTimeout(updateTools); } };
  root.addEventListener('mousedown', () => { mouseDown = true; });
  root.addEventListener('blur', () => { pending = null; setTimeout(updateTools); onCaret(); });
  document.addEventListener('selectionchange', onSelect);
  document.addEventListener('mouseup', onUp);

  // The arrow keys stop at a row of photos. Past the first or last one they make a line to write on.
  const walk = (e) => {
    const sel = selection();
    if (!sel?.empty) return;
    const { i, o } = sel.from;
    const back = e.key === 'ArrowUp' || e.key === 'ArrowLeft';
    const next = back ? i - 1 : i + 1;
    if (solid(blocks[i])) {
      e.preventDefault();
      if (blocks[next]) { select(back ? end(next) : { i: next, o: 0 }); return; }
      remember('line');
      blocks.splice(back ? 0 : next, 0, { t: 'p', s: [] });
      finish({ i: back ? 0 : next, o: 0 });
      return;
    }
    if (!solid(blocks[next]) || hidden(next)) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { if (o !== (back ? 0 : lengthOf(blocks[i].s))) return; } else {
      const line = getSelection().getRangeAt(0).getClientRects()[0];
      const box = root.childNodes[i].getBoundingClientRect();
      if (line && (back ? line.top - box.top : box.bottom - line.bottom) > line.height) return;
    }
    e.preventDefault();
    select({ i: next, o: 0 });
  };

  root.addEventListener('keydown', (e) => {
    if (tagMenu.key(e)) return;
    if (!slash.hidden) {
      const n = slash.children.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        slashAt = (slashAt + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
        drawSlash(selection());
        return;
      }
      if (e.key === 'Enter') { e.preventDefault(); const { t } = slash.children[slashAt].dataset; slashAt = 0; pickSlash(t); return; }
      if (e.key === 'Escape') { e.stopPropagation(); slashOff = true; slash.hidden = true; return; }
    }
    if (e.key === 'Escape' && offer) { e.stopPropagation(); offer = null; updateTools(); return; }
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey) { e.preventDefault(); indent(e.shiftKey ? -1 : 1); return; }
    if (e.altKey && !e.ctrlKey && !e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); nudge(e.key === 'ArrowDown'); return; }
    if (e.key === 'Escape' && !tools.hidden) { e.stopPropagation(); getSelection().collapseToEnd(); return; }
    if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') pending = null;
    if (!(e.ctrlKey || e.metaKey)) { if (!e.shiftKey && !e.altKey && e.key.startsWith('Arrow')) walk(e); return; }
    const k = e.code;
    const act = {
      KeyZ: () => (e.shiftKey ? travel(future, past) : travel(past, future)),
      KeyY: () => travel(future, past),
      KeyB: () => toggleMark('b'),
      KeyI: () => toggleMark('i'),
      KeyU: () => toggleMark('u'),
      KeyE: () => toggleMark('c'),
      KeyK: askLink,
      ...(e.shiftKey ? { KeyH: () => { const sel = selection(); if (sel) setColor('g', slice(blocks[sel.from.i].s, sel.from.o, sel.from.o + 1)[0]?.g ? '' : 'yellow', sel); } } : {}),
      KeyS: () => { if (e.shiftKey) toggleMark('s'); },
      ...(e.altKey || e.shiftKey ? { Digit0: () => setType('p'), Digit1: () => setType('h1'), Digit2: () => setType('h2'), Digit3: () => setType('h3'), Digit4: () => setType('h4') } : {}),
    }[k];
    if (act) { e.preventDefault(); act(); }
  });

  redraw();
  return {
    el: root,
    popups: [tools, slash, offerBox, picker],
    hover,
    addPhotos: (list) => addFiles(list, { i: blocks.length - 1, where: blocks.at(-1).p ? 'row' : 'bottom' }),
    uploading: () => !!lastJob?.busy,
    settled: () => lastJob?.run,
    pages: () => refreshLines(root),
    get: () => (blocks.length === 1 && !blocks[0].s.length && blocks[0].t === 'p' ? [] : structuredClone(blocks)),
    join: join3,
    // Half-written letters (phone keyboards, accents) must not be disturbed.
    composing: () => composing,
    // Lists in the text become to-dos. Answers how many.
    makeTodos: () => makeTodos(),
    caret: () => { const sel = document.activeElement === root ? selection() : null; return sel && { in: 'text', from: sel.from, to: sel.to }; },
    focus: () => { root.focus(); select({ i: 0, o: 0 }); },
    destroy: () => { gone = true; tagMenu.hide(); dropLift(); document.removeEventListener('scroll', onScroll, true); document.removeEventListener('selectionchange', onSelect); document.removeEventListener('mouseup', onUp); },
  };
}
