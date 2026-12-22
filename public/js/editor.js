import { h, toast } from './util.js';
import { icon, place } from './pop.js';
import { locate as locateIn } from './live.js';
import { toTodos } from './lists.js';
import { follow, merge } from './merge.js';
import { IN_ROW, drawRow, isPhoto, readRow, rowsOf, viewPhoto } from './photos.js';
import { BLOCKS, SHORTCUTS, insert, lengthOf, linkify, restyle, slice, textOf, tidy } from './text.js';

const TAGS = { c: 'code', s: 's', u: 'u', i: 'i', b: 'b' };
const LISTS = ['ul', 'ol', 'todo'];

// ---------- text to page and back ----------
function drawSpans(spans) {
  const nodes = spans.map((s) => {
    let node = document.createTextNode(s.x);
    for (const [k, tag] of Object.entries(TAGS)) if (s[k]) node = h(tag, {}, node);
    return s.a ? h('a', { href: s.a, target: '_blank', rel: 'noopener noreferrer', data: s.o ? { auto: '1' } : {} }, node) : node;
  });
  // An empty line, or one ending in a line break, needs this to have any height.
  if (!spans.length || spans.at(-1).x.endsWith('\n')) nodes.push(h('br'));
  return nodes;
}
const blockClass = (b) => `b b-${b.t}${b.d ? ' done' : ''}${b.s.length ? '' : ' empty'}`;
const drawBlock = (b, edit) => (b.p ? drawRow(b, edit) : h('div', { class: blockClass(b), data: { t: b.t } }, drawSpans(b.s)));

function readSpans(el) {
  const out = [];
  const walk = (node, style) => {
    if (node.nodeType === Node.TEXT_NODE) { out.push({ ...style, x: node.data.replace(/\u00a0/g, ' ') }); return; }
    const next = { ...style };
    const tag = node.nodeName.toLowerCase();
    for (const [k, t] of Object.entries(TAGS)) if (t === tag) next[k] = 1;
    if (tag === 'a') { next.a = node.getAttribute('href'); if (node.dataset.auto) next.o = 1; }
    for (const c of node.childNodes) walk(c, next);
  };
  for (const c of el.childNodes) walk(c, {});
  return tidy(out);
}

export const showText = (blocks) => {
  const el = h('div', { class: 'text', onclick: (e) => { const img = e.target.closest('.photo')?.querySelector('img'); if (img) viewPhoto(img, el); } }, blocks.map((b) => drawBlock(b)));
  return el;
};
export const redrawText = (el, blocks) => el.replaceChildren(...blocks.map((b) => drawBlock(b)));

// ---------- copying from other apps ----------
const SKIP = ['STYLE', 'SCRIPT', 'TITLE', 'META', 'LINK', 'NOSCRIPT', 'TEMPLATE'];
const OWN_LINE = /^(P|DIV|H[1-6]|LI|UL|OL|BLOCKQUOTE|PRE|TR|TABLE|SECTION|ARTICLE|HEADER|FOOTER|FIGURE|HR)$/;
function readHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out = [];
  let cur = null;
  const line = (t) => { cur = { t, s: [] }; out.push(cur); };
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
    if (row) { out.push({ t: 'photos', s: [], p: row }); cur = null; return; }
    const tag = node.nodeName;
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
    if (tag === 'A' && /^(https?|mailto):/i.test(node.getAttribute('href') || '')) next.a = node.getAttribute('href');
    if (!OWN_LINE.test(tag)) { for (const c of node.childNodes) walk(c, next, type, pre); return; }
    let t = type;
    if (/^H[1-6]$/.test(tag)) t = `h${Math.min(4, Number(tag[1]))}`;
    else if (tag === 'LI') t = node.parentNode.nodeName === 'OL' ? 'ol' : 'ul';
    else if (tag === 'BLOCKQUOTE') t = 'quote';
    // A paragraph inside a list item or quote is still that item's own line.
    if (cur?.s.length || !cur || cur.t !== t) cur = null;
    if (tag === 'LI') line(t);
    for (const c of node.childNodes) walk(c, next, t, pre || tag === 'PRE');
    cur = null;
  };
  walk(doc.body, {}, 'p', false);
  for (const b of out) {
    b.s = tidy(b.s);
    const last = b.s.at(-1);
    if (last) last.x = last.x.replace(/\s+$/, '');
    b.s = tidy(b.s);
  }
  return out.filter((b) => b.s.length || b.p);
}
const readPlain = (text) => text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map((x) => ({ t: 'p', s: x ? [{ x }] : [] }));

function toHtml(blocks) {
  const box = h('div');
  let list = null;
  for (const b of blocks) {
    if (b.p) {
      list = null;
      box.append(h('div', { data: { photos: JSON.stringify(b.p) } }, b.p.map((x) => h('img', { src: `${location.origin}/api/photos/${x.f}`, width: 300 }))));
    } else if (LISTS.includes(b.t)) {
      const tag = b.t === 'ol' ? 'ol' : 'ul';
      if (list?.localName !== tag) { list = h(tag); box.append(list); }
      const check = h('input', { type: 'checkbox' });
      if (b.d) check.setAttribute('checked', '');
      list.append(h('li', {}, b.t === 'todo' && check, drawSpans(b.s)));
    } else {
      list = null;
      box.append(h({ quote: 'blockquote' }[b.t] || b.t, {}, drawSpans(b.s)));
    }
  }
  return box.innerHTML;
}

// ---------- the editor ----------
export function createEditor({ blocks: start, onChange, onCaret, label, savePhoto, onUpload }) {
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
    return { i: [...root.childNodes].indexOf(el), o: r.toString().length };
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
  const changed = () => { onChange(); updateTools(); };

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
    if (a === b && a.p) return { ...from };
    // A row of photos at either end of what is selected goes too.
    const { p, ...kind } = !a.p ? a : b.p ? { t: 'p' } : b;
    blocks[from.i] = { ...kind, s: tidy([...(a.p ? [] : slice(a.s, 0, from.o)), ...(b.p ? [] : slice(b.s, to.o))]) };
    blocks.splice(from.i + 1, to.i - from.i);
    return { i: from.i, o: a.p ? 0 : from.o };
  };
  // Writing at a row of photos goes on a new line under it.
  const under = (at) => {
    if (!blocks[at.i].p) return at;
    blocks.splice(at.i + 1, 0, { t: 'p', s: [] });
    return { i: at.i + 1, o: 0 };
  };
  const end = (i) => ({ i, o: lengthOf(blocks[i].s) });
  const relink = (i) => { blocks[i].s = linkify(blocks[i].s); };
  const finish = (caret, end = caret) => {
    for (const i of new Set([caret.i, end.i])) relink(i);
    redraw(caret, end);
    changed();
  };
  const styleAt = (i, o) => {
    const { a, o: auto, ...rest } = slice(blocks[i].s, Math.max(0, o - 1), Math.max(1, o))[0] || {};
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
    if (b.p) { finish(under(at)); return; }
    if (!b.s.length && b.t !== 'p') { blocks[at.i] = { t: 'p', s: [] }; finish(at); return; }
    const rest = slice(b.s, at.o);
    if (at.o === 0 && b.s.length && !LISTS.includes(b.t)) blocks.splice(at.i, 0, { t: 'p', s: [] });
    else {
      b.s = slice(b.s, 0, at.o);
      blocks.splice(at.i + 1, 0, { t: LISTS.includes(b.t) ? b.t : 'p', s: rest });
    }
    relink(at.i);
    finish({ i: at.i + 1, o: 0 });
  };
  const join = (i) => { // block i goes up into the one before it
    const o = lengthOf(blocks[i - 1].s);
    finish(removeRange({ from: { i: i - 1, o }, to: { i, o: 0 } }));
  };
  const paste = (sel, added) => {
    if (!added.length) return;
    const at = under(removeRange(sel));
    const b = blocks[at.i];
    const tail = slice(b.s, at.o);
    const head = slice(b.s, 0, at.o);
    if (added.some((x) => x.p)) {
      blocks.splice(at.i, 1, ...(head.length ? [{ ...b, s: head }] : []), ...added, ...(tail.length ? [{ ...b, s: tail }] : []));
      const last = at.i + (head.length ? 1 : 0) + added.length - 1;
      for (let i = at.i; i <= last; i++) relink(i);
      finish(end(last));
      return;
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
    eachPart(sel, (i, a, b) => { blocks[i].s = restyle(blocks[i].s, a, b, (s) => { for (const k of Object.keys(TAGS)) delete s[k]; if (!s.o) delete s.a; }); });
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
    for (let i = sel.from.i; i <= sel.to.i; i++) if (!blocks[i].p) blocks[i] = { t, s: blocks[i].s };
    finish(sel.from, sel.to);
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
    const rows = rowsOf(rest);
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
    blocks.splice(i, 1, ...(line || blocks.length === 1 ? [{ t: 'p', s: [] }] : []));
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
      if (b === to && spot.where === 'top') next.push(...rowsOf([copy]));
      let { p } = b;
      if (b === to && spot.where === 'row') p = [...p.slice(0, spot.n), copy, ...p.slice(spot.n)];
      if (b === from) p = p.filter((x) => x !== photo);
      if (p === b.p) next.push(b); else if (p.length) next.push({ ...b, p });
      if (b === to && spot.where === 'bottom') next.push(...rowsOf([copy]));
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
      if (blocks[i].p) { e.preventDefault(); dropRow(i, true); return; }
      // Next to a row of photos, the first press only goes to the row.
      const near = type.endsWith('Backward') ? o === 0 && blocks[i].t === 'p' && i - 1 : type.endsWith('Forward') && o === lengthOf(blocks[i].s) && i + 1;
      if (near !== false && blocks[near]?.p) {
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
        if (blocks[i].t !== 'p') { blocks[i] = { t: 'p', s: blocks[i].s }; finish(sel.from); } else if (i) join(i);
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
        blocks[sel.from.i] = { t: SHORTCUTS[start], s: slice(b.s, start.length) };
        finish({ i: sel.from.i, o: 0 });
        return;
      }
      if (pending || b.p || sel.from.i !== sel.to.i) { e.preventDefault(); remember('type'); write(sel, e.data ?? ''); return; }
    }
    remember('type');
  });

  // Plain typing is left to the browser. This reads the changed line back.
  const readBack = () => {
    const good = root.childNodes.length === blocks.length && [...root.childNodes].every((n) => n.classList?.contains('b'));
    if (!good) {
      blocks = fresh([...root.childNodes].map((n) => (n.dataset?.p ? rowsOf(readRow(n.dataset.p))[0] : { t: n.dataset?.t || 'p', s: linkify(readSpans(n.nodeType === Node.TEXT_NODE ? h('p', {}, n.cloneNode()) : n)) })));
      redraw({ i: blocks.length - 1, o: lengthOf(blocks.at(-1).s) });
      changed();
      return;
    }
    const sel = selection();
    if (!sel) return;
    if (blocks[sel.from.i].p) { redraw(sel.from); return; }
    const el = root.childNodes[sel.from.i];
    const read = readSpans(el);
    const b = blocks[sel.from.i];
    // The same shortcuts for text that arrives in one go: phone keyboards, dictation.
    const short = /^(#{1,4}|[-*>]|1\.|\[ ?\]) /;
    const [, mark] = (b.t === 'p' && !short.test(textOf(b.s)) && short.exec(textOf(read))) || [];
    if (mark) {
      blocks[sel.from.i] = { t: SHORTCUTS[mark], s: slice(read, mark.length + 1) };
      finish({ i: sel.from.i, o: Math.max(0, sel.from.o - mark.length - 1) });
      return;
    }
    b.s = linkify(read);
    if (JSON.stringify(b.s) !== JSON.stringify(read) || !b.s.length || el.querySelector('span, font')) {
      el.replaceChildren(...drawSpans(b.s));
      select(sel.from);
    }
    el.className = blockClass(b);
    changed();
  };
  root.addEventListener('input', () => { if (!composing) readBack(); });
  root.addEventListener('compositionstart', () => {
    composing = true;
    const sel = selection();
    if (sel && (sel.from.i !== sel.to.i || blocks[sel.from.i].p)) { const at = under(removeRange(sel)); redraw(at); }
  });
  root.addEventListener('compositionend', () => { composing = false; readBack(); });

  const picked = (sel) => {
    const out = [];
    eachPart(sel, (i, a, b) => out.push({ ...blocks[i], s: slice(blocks[i].s, a, b) }));
    return out;
  };
  const copy = (e) => {
    const sel = selection();
    if (!sel || (sel.empty && !blocks[sel.from.i].p)) return null;
    const part = picked(sel);
    e.preventDefault();
    e.clipboardData.setData('text/plain', part.map((b) => textOf(b.s)).join('\n'));
    e.clipboardData.setData('text/html', part.length === 1 && !part[0].p ? h('div', {}, h('span', {}, drawSpans(part[0].s))).innerHTML : toHtml(part));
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
    paste(sel, rich.length ? rich : readPlain(plain));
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
    const link = e.target.closest('a');
    if (link && getSelection().isCollapsed) { e.preventDefault(); window.open(link.href, '_blank', 'noopener,noreferrer'); return; }
    const el = e.target.closest('.b-todo');
    if (el && e.clientX - el.getBoundingClientRect().left < 26) {
      const i = [...root.childNodes].indexOf(el);
      remember('style');
      if (blocks[i].d) delete blocks[i].d; else blocks[i].d = 1;
      el.className = blockClass(blocks[i]);
      changed();
    }
  });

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
      tool('clear', 'Clear style', () => clearMarks())),
    linkRow);

  // ---------- the / menu ----------
  const slash = h('div', { class: 'pop pop-list', hidden: true, role: 'listbox', 'aria-label': 'Turn into' });
  let slashAt = 0;
  let slashOff = false; // closed with Esc, until the line changes
  const slashQuery = (sel) => {
    if (!sel?.empty) return null;
    return /^\/([\p{L}\d ]{0,14})$/u.exec(textOf(blocks[sel.from.i].s))?.[1].toLowerCase() ?? null;
  };
  const pickSlash = (t) => {
    const sel = selection();
    slash.hidden = true;
    if (!sel) return;
    remember('style');
    blocks[sel.from.i] = { t: t === 'photos' ? 'p' : t, s: [] };
    finish({ i: sel.from.i, o: 0 });
    if (t === 'photos') choosePhotos({ i: sel.from.i, o: 0 });
  };
  const drawSlash = (sel) => {
    const q = slashQuery(sel);
    if (q === null) slashOff = false;
    const list = q === null || slashOff ? [] : [...BLOCKS, ['photos', 'Photos']].filter(([t, name]) => name.toLowerCase().includes(q) || t.startsWith(q));
    slash.hidden = !list.length;
    if (!list.length) return;
    slashAt = Math.min(slashAt, list.length - 1);
    slash.replaceChildren(...list.map(([t, name], n) => h('button', {
      type: 'button', class: 'pop-item', role: 'option', 'aria-selected': String(n === slashAt), data: { t }, onmousedown: keep, onclick: () => pickSlash(t),
    }, icon(t), name)));
    place(slash, root.childNodes[sel.from.i].getBoundingClientRect());
  };

  let mouseDown = false;
  function updateTools() {
    if (!root.isConnected) return;
    const at = document.activeElement === root ? selection() : null;
    for (const [i, el] of root.childNodes.entries()) if (blocks[i]?.p) el.classList.toggle('on', !!at && at.from.i <= i && i <= at.to.i);
    if (linkFor) return;
    linkRow.hidden = true;
    const sel = document.activeElement === root ? selection() : null;
    drawSlash(sel);
    const on = !!sel && !sel.empty && !mouseDown;
    if (!on) { tools.hidden = true; typeList.hidden = true; return; }
    const { t } = blocks[sel.from.i];
    typeName.textContent = BLOCKS.find(([k]) => k === t)?.[1] ?? 'Photos';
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
    if (blocks[i].p) {
      e.preventDefault();
      if (blocks[next]) { select(back ? end(next) : { i: next, o: 0 }); return; }
      remember('line');
      blocks.splice(back ? 0 : next, 0, { t: 'p', s: [] });
      finish({ i: back ? 0 : next, o: 0 });
      return;
    }
    if (!blocks[next]?.p) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { if (o !== (back ? 0 : lengthOf(blocks[i].s))) return; } else {
      const line = getSelection().getRangeAt(0).getClientRects()[0];
      const box = root.childNodes[i].getBoundingClientRect();
      if (line && (back ? line.top - box.top : box.bottom - line.bottom) > line.height) return;
    }
    e.preventDefault();
    select({ i: next, o: 0 });
  };

  root.addEventListener('keydown', (e) => {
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
      KeyS: () => { if (e.shiftKey) toggleMark('s'); },
      ...(e.altKey || e.shiftKey ? { Digit0: () => setType('p'), Digit1: () => setType('h1'), Digit2: () => setType('h2'), Digit3: () => setType('h3'), Digit4: () => setType('h4') } : {}),
    }[k];
    if (act) { e.preventDefault(); act(); }
  });

  redraw();
  return {
    el: root,
    popups: [tools, slash, picker],
    addPhotos: (list) => addFiles(list, { i: blocks.length - 1, where: blocks.at(-1).p ? 'row' : 'bottom' }),
    uploading: () => !!lastJob?.busy,
    settled: () => lastJob?.run,
    get: () => (blocks.length === 1 && !blocks[0].s.length && blocks[0].t === 'p' ? [] : structuredClone(blocks)),
    join: join3,
    // Half-written letters (phone keyboards, accents) must not be disturbed.
    composing: () => composing,
    // Lists in the text become to-dos. Answers how many.
    makeTodos: () => {
      const r = toTodos(blocks);
      if (!r.points) return r;
      remember('lists');
      blocks = r.blocks.map((b) => (b.p ? b : { ...b, s: linkify(b.s) }));
      redraw();
      root.focus({ preventScroll: true }); // so Ctrl+Z takes it back
      select(end(r.first));
      changed();
      return r;
    },
    caret: () => { const sel = document.activeElement === root ? selection() : null; return sel && { in: 'text', from: sel.from, to: sel.to }; },
    focus: () => { root.focus(); select({ i: 0, o: 0 }); },
    destroy: () => { gone = true; document.removeEventListener('selectionchange', onSelect); document.removeEventListener('mouseup', onUp); },
  };
}
