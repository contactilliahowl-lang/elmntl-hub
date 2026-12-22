import { h } from './util.js';
import { icon, place } from './pop.js';
import { locate as locateIn } from './live.js';
import { merge } from './merge.js';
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
const drawBlock = (b) => h('div', { class: blockClass(b), data: { t: b.t } }, drawSpans(b.s));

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

export const showText = (blocks) => h('div', { class: 'text' }, blocks.map(drawBlock));
export const redrawText = (el, blocks) => el.replaceChildren(...blocks.map(drawBlock));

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
  return out.filter((b) => b.s.length);
}
const readPlain = (text) => text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map((x) => ({ t: 'p', s: x ? [{ x }] : [] }));

function toHtml(blocks) {
  const box = h('div');
  let list = null;
  for (const b of blocks) {
    if (LISTS.includes(b.t)) {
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
export function createEditor({ blocks: start, onChange, onCaret, label }) {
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
    root.replaceChildren(...blocks.map(drawBlock));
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
    for (const b of next.slice(head, next.length - tail)) root.insertBefore(drawBlock(b), after);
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
    blocks[from.i] = { ...blocks[from.i], s: tidy([...slice(blocks[from.i].s, 0, from.o), ...slice(blocks[to.i].s, to.o)]) };
    blocks.splice(from.i + 1, to.i - from.i);
    return { ...from };
  };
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
    const at = removeRange(sel);
    blocks[at.i].s = insert(blocks[at.i].s, at.o, [{ ...style, x }]);
    pending = null;
    finish({ i: at.i, o: at.o + x.length });
  };
  const newLine = (sel) => {
    const at = removeRange(sel);
    const b = blocks[at.i];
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
    const at = removeRange(sel);
    const b = blocks[at.i];
    const tail = slice(b.s, at.o);
    const head = slice(b.s, 0, at.o);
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
    for (let i = sel.from.i; i <= sel.to.i; i++) blocks[i] = { t, s: blocks[i].s };
    finish(sel.from, sel.to);
  };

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
      if (pending || sel.from.i !== sel.to.i) { e.preventDefault(); remember('type'); write(sel, e.data ?? ''); return; }
    }
    remember('type');
  });

  // Plain typing is left to the browser. This reads the changed line back.
  const readBack = () => {
    const good = root.childNodes.length === blocks.length && [...root.childNodes].every((n) => n.classList?.contains('b'));
    if (!good) {
      blocks = fresh([...root.childNodes].map((n) => ({ t: n.dataset?.t || 'p', s: linkify(readSpans(n.nodeType === Node.TEXT_NODE ? h('p', {}, n.cloneNode()) : n)) })));
      redraw({ i: blocks.length - 1, o: lengthOf(blocks.at(-1).s) });
      changed();
      return;
    }
    const sel = selection();
    if (!sel) return;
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
    if (sel && sel.from.i !== sel.to.i) { const at = removeRange(sel); redraw(at); }
  });
  root.addEventListener('compositionend', () => { composing = false; readBack(); });

  const picked = (sel) => {
    const out = [];
    eachPart(sel, (i, a, b) => out.push({ ...blocks[i], s: slice(blocks[i].s, a, b) }));
    return out;
  };
  const copy = (e) => {
    const sel = selection();
    if (!sel || sel.empty) return null;
    const part = picked(sel);
    e.preventDefault();
    e.clipboardData.setData('text/plain', part.map((b) => textOf(b.s)).join('\n'));
    e.clipboardData.setData('text/html', part.length === 1 ? h('div', {}, h('span', {}, drawSpans(part[0].s))).innerHTML : toHtml(part));
    return sel;
  };
  root.addEventListener('copy', copy);
  root.addEventListener('cut', (e) => {
    const sel = copy(e);
    if (sel) { remember('delete'); finish(removeRange(sel)); }
  });
  root.addEventListener('paste', (e) => {
    e.preventDefault();
    const sel = selection();
    if (!sel) return;
    const plain = e.clipboardData.getData('text/plain');
    const html = e.clipboardData.getData('text/html');
    // An address pasted over selected words links them.
    if (!sel.empty && sel.from.i === sel.to.i && /^https?:\/\/\S+$/.test(plain.trim())) { setLink(sel, plain); return; }
    remember('paste');
    const rich = html ? readHtml(html) : [];
    paste(sel, rich.length ? rich : readPlain(plain));
  });
  root.addEventListener('dragstart', (e) => e.preventDefault());
  root.addEventListener('drop', (e) => { if (!e.dataTransfer.files.length) e.preventDefault(); });

  root.addEventListener('click', (e) => {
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
    blocks[sel.from.i] = { t, s: [] };
    finish({ i: sel.from.i, o: 0 });
  };
  const drawSlash = (sel) => {
    const q = slashQuery(sel);
    if (q === null) slashOff = false;
    const list = q === null || slashOff ? [] : BLOCKS.filter(([t, name]) => name.toLowerCase().includes(q) || t.startsWith(q));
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
    if (linkFor) return;
    linkRow.hidden = true;
    const sel = document.activeElement === root ? selection() : null;
    drawSlash(sel);
    const on = !!sel && !sel.empty && !mouseDown;
    if (!on) { tools.hidden = true; typeList.hidden = true; return; }
    const { t } = blocks[sel.from.i];
    typeName.textContent = BLOCKS.find(([k]) => k === t)[1];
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
    if (!(e.ctrlKey || e.metaKey)) return;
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
    popups: [tools, slash],
    get: () => (blocks.length === 1 && !blocks[0].s.length && blocks[0].t === 'p' ? [] : structuredClone(blocks)),
    join: join3,
    // Half-written letters (phone keyboards, accents) must not be disturbed.
    composing: () => composing,
    caret: () => { const sel = document.activeElement === root ? selection() : null; return sel && { in: 'text', from: sel.from, to: sel.to }; },
    focus: () => { root.focus(); select({ i: 0, o: 0 }); },
    destroy: () => { document.removeEventListener('selectionchange', onSelect); document.removeEventListener('mouseup', onUp); },
  };
}
