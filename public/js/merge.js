// Joins what two people wrote in the same text at the same time. The page text is seen as one row of
// letters, with a marker where each block starts, so both people's changes to one line are kept.
import { MARKS, lengthOf, solid, textOf } from './text.js';

const MAX_STEPS = 800; // past this many differences, the changed part is taken as rewritten

// A row of photos is one piece that is only ever kept, added or taken out whole. It holds no letters.
const rowId = (type) => (type.p ? `photos ${type.p.map((x) => x.f).join(' ')}` : type.t === 'hr' ? 'divider' : type.t === 'page' ? `page ${type.id}` : null);

const whole = (blocks) => (blocks.length ? blocks : [{ t: 'p', s: [] }]);
function toTokens(blocks) {
  const out = [];
  for (const { s, ...type } of whole(blocks)) {
    out.push({ x: rowId(type), block: true, style: type, id: `${type.t} ${type.d || 0} ${type.n || 0} ${type.f || 0}` });
    for (const { x, ...style } of s) {
      const id = JSON.stringify(MARKS.map((m) => style[m] || 0));
      for (const c of x) out.push({ x: c, style, id });
    }
  }
  return out;
}
function toBlocks(tokens) {
  const out = [];
  let last = null;
  for (const { x, block, style, id } of tokens) {
    if (block) { out.push({ ...style, s: [] }); last = null; continue; }
    if (!out.length || solid(out.at(-1))) out.push({ t: 'p', s: [] }); // letters whose line is gone
    if (last === id) out.at(-1).s.at(-1).x += x;
    else { out.at(-1).s.push({ ...style, x }); last = id; }
  }
  return out;
}

// For each token of a: where it still is in b, or -1 when it was taken out. (Myers' method.)
function matches(a, b) {
  const found = new Int32Array(a.length).fill(-1);
  let head = 0;
  while (head < a.length && head < b.length && a[head].x === b[head].x) { found[head] = head; head++; }
  let [n, m] = [a.length, b.length];
  while (n > head && m > head && a[n - 1].x === b[m - 1].x) { n--; m--; found[n] = m; }
  n -= head;
  m -= head;
  if (!n || !m) return found;
  const max = Math.min(n + m, MAX_STEPS);
  const v = new Int32Array(2 * max + 3);
  const mid = max + 1;
  const trail = [];
  for (let d = 0; d <= max; d++) {
    trail.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[mid + k - 1] < v[mid + k + 1]) ? v[mid + k + 1] : v[mid + k - 1] + 1;
      while (x < n && x - k < m && a[head + x].x === b[head + x - k].x) x++;
      v[mid + k] = x;
      if (x < n || x - k < m) continue;
      let y = m;
      x = n;
      for (let e = d; e >= 0; e--) {
        const was = trail[e];
        const q = x - y;
        const from = q === -e || (q !== e && was[mid + q - 1] < was[mid + q + 1]) ? q + 1 : q - 1;
        const px = e ? was[mid + from] : 0;
        const py = e ? px - from : 0;
        while (x > px && y > py) { x--; y--; found[head + x] = head + y; }
        [x, y] = [px, py];
      }
      return found;
    }
  }
  return found;
}

const startsWith = (list, start) => start.length > 0 && start.length <= list.length && start.every((t, n) => t.x === list[n].x);

// Places in the text are { i: block, o: letters into it }.
function toIndex(tokens, { i, o }) {
  let n = 0;
  for (let block = -1; n < tokens.length; n++) if (tokens[n].block && ++block === i) break;
  if (n >= tokens.length) return tokens.length;
  n++;
  for (let left = o; left > 0 && n < tokens.length && !tokens[n].block; n++) left -= tokens[n].x.length;
  return n;
}
function toPlace(tokens, n) {
  let i = -1;
  let o = 0;
  let bare = true;
  for (const { x, block, style } of tokens.slice(0, Math.max(1, n))) {
    if (block) { i++; o = 0; bare = solid(style); continue; }
    if (bare) { i++; o = 0; bare = false; }
    o += x.length;
  }
  return { i, o };
}

// base is what both started from. mine(place) and theirs(place) tell where a place in either text ended up.
// unsure: a save of mine got no answer, so theirs may already hold some of my writing.
export function merge(base, mine, theirs, unsure = false) {
  const [b, m, t] = [base, mine, theirs].map(toTokens);
  const inM = matches(b, m);
  const inT = matches(b, t);
  const out = [];
  const atM = new Int32Array(m.length + 1);
  const atT = new Int32Array(t.length + 1);
  let mi = 0;
  let ti = 0;
  const nextIn = (found, from, end) => { for (let j = from; j < b.length; j++) if (found[j] >= 0) return found[j]; return end; };
  let [endM, endT] = [nextIn(inM, 0, m.length), nextIn(inT, 0, t.length)];
  for (let n = 0; n <= b.length; n++) {
    // What each added here. When unsure and one is the start of the other, it is the same writing seen twice.
    const addM = m.slice(mi, endM);
    const addT = t.slice(ti, endT);
    const start = out.length;
    if (unsure && (startsWith(addM, addT) || startsWith(addT, addM))) {
      out.push(...(addM.length >= addT.length ? addM : addT));
      addT.forEach((_, j) => { atT[ti + j + 1] = start + j + 1; });
      addM.forEach((_, j) => { atM[mi + j + 1] = start + j + 1; });
    } else {
      for (const x of addT) { out.push(x); atT[++ti] = out.length; }
      ti -= addT.length;
      for (const x of addM) { out.push(x); atM[++mi] = out.length; }
      mi -= addM.length;
    }
    mi = endM;
    ti = endT;
    if (n === b.length) break;
    const [keptM, keptT] = [inM[n] >= 0, inT[n] >= 0];
    if (keptM && keptT) out.push(m[mi].id === b[n].id ? t[ti] : m[mi]);
    if (keptM) { atM[++mi] = out.length; endM = nextIn(inM, n + 1, m.length); }
    if (keptT) { atT[++ti] = out.length; endT = nextIn(inT, n + 1, t.length); }
  }
  return {
    blocks: toBlocks(out),
    mine: (place) => toPlace(out, atM[toIndex(m, place)]),
    theirs: (place) => toPlace(out, atT[toIndex(t, place)]),
  };
}

// Where places in the old text are in the new one.
export const follow = (before, now) => merge(before, before, now).mine;

// The same for one line without styles, like a name.
export function mergeLine(base, mine, theirs) {
  const block = (x) => [{ t: 'p', s: x ? [{ x }] : [] }];
  const r = merge(block(base), block(mine), block(theirs));
  return { text: textOf(r.blocks[0].s), mine: (o) => Math.min(lengthOf(r.blocks[0].s), r.mine({ i: 0, o }).o) };
}
