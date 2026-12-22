// Finds the lists in a project's text and turns their points into to-dos. Everything else stays as it is.
import { slice, textOf, tidy } from './text.js';

const NUMBER = /^\s*(\d{1,2})(?:\s?(\))\s*|(\.)\s+|\uFE0F?(\u20E3)\s*)(?=\S)/u;
const LETTER = /^\s*\p{L}\)\s+(?=\S)/u;
const CHECK = /^\s*(?:\[( |x|х)?\]|([☐☑✔✅])\uFE0F?)\s*(?=\S)/iu;
const BULLET = /^\s*[-*•·▪◦●‣➤→]\s+(?=\S)/u;
// These also start lines that are not points, so one alone is not a list.
const MAYBE = /^\s*(?:[–—]\s*|[-•*](?=\p{L}))(?=\S)/u;
// A note after a list is not a part of its last point.
const NOTE = /^\s*(?:важно|внимание|примечани|прим\.|также|p\.?\s?s\b|з\.?\s?ы|n\.?b\b|note|important|please|увага|важливо|примітк)/iu;

function markOf(text) {
  let m = NUMBER.exec(text);
  if (m) return { kind: m[2] || m[3] || m[4], n: Number(m[1]), cut: m[0].length };
  m = CHECK.exec(text);
  if (m) return { kind: '-', cut: m[0].length, done: /[xх☑✔✅]/iu.test(m[0]) };
  m = LETTER.exec(text) || BULLET.exec(text);
  if (m) return { kind: '-', cut: m[0].length };
  m = MAYBE.exec(text);
  return m && { kind: '-', cut: m[0].length, maybe: true };
}

// One entry per line. Text pasted from some apps is one block with line breaks in it.
function linesOf(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.t === 'ul' || b.t === 'ol') { out.push({ b, s: b.s, mark: b.s.length ? { kind: b.t, cut: 0 } : null }); continue; }
    if (b.t !== 'p') { out.push({ b, other: true }); continue; }
    const text = textOf(b.s);
    const parts = text.split('\n');
    if (parts.length === 1 || !parts.some(markOf)) { out.push({ b, s: b.s, text, mark: parts.length === 1 ? markOf(text) : null }); continue; }
    let at = 0;
    for (const x of parts) {
      out.push({ b: null, s: slice(b.s, at, at + x.length), text: x, mark: markOf(x) });
      at += x.length + 1;
    }
  }
  return out;
}

function trimmed(spans) {
  const text = textOf(spans);
  return tidy(slice(spans, text.length - text.trimStart().length, text.trimEnd().length));
}

// Returns the new blocks, how many lists and points were made, and the block of the first one.
export function toTodos(blocks) {
  const lines = linesOf(blocks);
  const blank = (l) => !l.other && !l.mark && !textOf(l.s).trim();
  const near = (i, step) => { let k = i + step; while (lines[k] && blank(lines[k])) k += step; return lines[k]; };
  // A number is a point when it starts a list or goes on with one: "24. December" alone is not.
  const last = {};
  for (const [i, l] of lines.entries()) {
    const m = l.mark;
    if (!m) continue;
    if (m.maybe && !near(i, -1)?.mark?.maybe && !near(i, 1)?.mark?.maybe) l.mark = null;
    if (!m.n) continue;
    const before = last[m.kind];
    const next = lines.slice(i + 1).find((x) => x.mark?.n && x.mark.kind === m.kind);
    if (m.n === 1 || (before && m.n >= before && m.n <= before + 2) || next?.mark.n === m.n + 1) last[m.kind] = m.n;
    else l.mark = null;
  }

  const out = [];
  const empty = () => ({ t: 'p', s: [] });
  let [lists, points, first] = [0, 0, -1];
  let top = null; // the kind of list being made
  let number = 0; // and its last number
  let open = null; // the point that the next line may still belong to
  let gaps = [];
  const made = new Set();

  // The lines right under a point, up to an empty one, are its details.
  const isDetail = (i) => {
    const text = lines[i].text ?? '';
    if (NOTE.test(text)) return false;
    let k = i + 1;
    while (lines[k] && !lines[k].mark && !lines[k].other && !blank(lines[k])) k++;
    const after = near(k - 1, 1)?.mark;
    const starts = after && (after.n === 1 || (!after.n && top !== after.kind));
    if (starts && /:\s*$/.test(text)) return false; // the heading of the next list
    if (lines[k]?.mark && !starts) return true; // more points follow
    const above = textOf(open.s);
    return /^\s*[\p{Ll}(]/u.test(text) || /[,:(]\s*$/.test(above) || (text.trim().length <= 60 && !/[.!?]\s*$/.test(above));
  };

  for (const [i, l] of lines.entries()) {
    if (l.mark) {
      const { kind, n, cut, done } = l.mark;
      const goesOn = n > 1 && kind === top && n >= number;
      const touches = made.has(out.at(-1));
      const inside = touches && top !== null && !gaps.length && (goesOn || kind === top || !['-', 'ul', 'ol'].includes(top)) && !(n === 1 && kind === top && number > 1);
      if (touches && goesOn) gaps = []; // empty lines between the points of one list
      else if (!inside) {
        if (touches && !gaps.length) gaps = [empty()];
        lists++;
        top = kind;
      }
      out.push(...gaps);
      gaps = [];
      if (n && kind === top) number = n;
      if (first < 0) first = out.length;
      const point = { t: 'todo', s: trimmed(slice(l.s, cut)), ...(done ? { d: 1 } : {}) };
      out.push(point);
      made.add(point);
      points++;
      open = l.b?.t === 'ul' || l.b?.t === 'ol' ? null : point;
    } else if (!l.other && blank(l)) {
      gaps.push(empty());
      open = null;
    } else if (!l.other && open && isDetail(i)) {
      open.s = tidy([...open.s, { x: '\n' }, ...trimmed(l.s)]);
    } else {
      if (made.has(out.at(-1)) && !gaps.length) gaps = [empty()];
      out.push(...gaps, l.b ?? { t: 'p', s: tidy(l.s) });
      gaps = [];
      open = null;
    }
  }
  out.push(...gaps);
  return { blocks: points ? out : blocks, lists, points, first };
}
