// Styled text as data. A block is { t: 'p', s: [pieces] } and a piece is { x: 'text', b, i, u, s, c, a, o }:
// bold, italic, underline, strikethrough, code, link address, and o when the link was recognised by itself.
export const BLOCKS = [
  ['p', 'Normal text'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['h4', 'Heading 4'],
  ['ul', 'Bulleted list'], ['ol', 'Numbered list'], ['todo', 'To-do list'], ['quote', 'Quote'],
];
const KEYS = ['b', 'i', 'u', 's', 'c', 'a', 'o'];
const same = (p, q) => KEYS.every((k) => (p[k] || 0) === (q[k] || 0));

export const textOf = (spans) => spans.map((s) => s.x).join('');
export const lengthOf = (spans) => spans.reduce((n, s) => n + s.x.length, 0);

// Joins neighbours with the same style and drops empty pieces.
export function tidy(spans) {
  const out = [];
  for (const s of spans) {
    if (!s.x) continue;
    if (out.length && same(out.at(-1), s)) out[out.length - 1] = { ...out.at(-1), x: out.at(-1).x + s.x };
    else out.push(s);
  }
  return out;
}

export function slice(spans, from, to = Infinity) {
  const out = [];
  let at = 0;
  for (const s of spans) {
    const x = s.x.slice(Math.max(0, from - at), Math.max(0, to - at));
    if (x) out.push({ ...s, x });
    at += s.x.length;
  }
  return out;
}

export const insert = (spans, at, added) => tidy([...slice(spans, 0, at), ...added, ...slice(spans, at)]);

// change({...piece}) edits every piece between from and to.
export const restyle = (spans, from, to, change) => tidy([
  ...slice(spans, 0, from),
  ...slice(spans, from, to).map((s) => { const n = { ...s }; change(n); return n; }),
  ...slice(spans, to)]);

const URLS = /(?<![\w@./-])(?:https?:\/\/[^\s<>"]+|(?:[a-z0-9-]+\.)+(?:com|net|org|io|ua|co|gg|tv|me|dev|app|design|studio|art|xyz|ai|eu|uk|de|pl|be|ly|site|online)(?![\w.@-]*[\w@])(?:[/?#][^\s<>"]*)?)/gi;

// Punctuation after an address belongs to the sentence, except a bracket the address opened itself.
function trimEnd(url) {
  let u = url;
  for (;;) {
    const c = u.at(-1);
    const opened = { ')': '(', ']': '[' }[c];
    if (opened ? u.split(c).length > u.split(opened).length : '.,;:!?\'"»”’*'.includes(c)) u = u.slice(0, -1);
    else return u;
  }
}

// Finds web addresses again from the text, so a link always matches what is written. Links added by hand stay.
export function linkify(spans) {
  let out = tidy(spans.map((s) => {
    if (!s.o) return s;
    const { a, o, ...rest } = s;
    return rest;
  }));
  for (const m of textOf(out).matchAll(URLS)) {
    const u = trimEnd(m[0]);
    const to = m.index + u.length;
    if (slice(out, m.index, to).some((s) => s.a || s.c)) continue;
    const href = /^https?:/i.test(u) ? u : `https://${u}`;
    if (!URL.canParse(href)) continue;
    out = restyle(out, m.index, to, (s) => { s.a = href; s.o = 1; });
  }
  return out;
}

// What typing a space after these at the start of a line turns it into.
export const SHORTCUTS = {
  '#': 'h1', '##': 'h2', '###': 'h3', '####': 'h4', '-': 'ul', '*': 'ul', '1.': 'ol', '[]': 'todo', '[ ]': 'todo', '>': 'quote',
};
