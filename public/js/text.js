// Styled text as data. A block is { t: 'p', s: [pieces] } and a piece is { x: 'text', b, i, u, s, c, a, o }:
// bold, italic, underline, strikethrough, code, link address, and o when the link was recognised by itself.
// k and g are the colors of the letters and behind them. m is a tag: 'u3 @Kate' for a person, 'p12 @Film' for a project.
// A point of a list can have n: how many levels it is inside other points. A line in a foldable section has f.
export const BLOCKS = [
  ['p', 'Normal text'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['h4', 'Heading 4'],
  ['ul', 'Bulleted list'], ['ol', 'Numbered list'], ['todo', 'To-do list'], ['quote', 'Quote'], ['note', 'Note box'], ['fold', 'Foldable section'],
];
export const LISTS = ['ul', 'ol', 'todo'];
export const DEEPEST = 4;
// Lines that are one piece and hold no letters: a row of photos, a divider, a page.
export const solid = (b) => !!b?.p || b?.t === 'hr' || b?.t === 'page';
export const COLORS = ['grey', 'red', 'orange', 'yellow', 'green', 'blue', 'purple'];
export const MARKS = ['b', 'i', 'u', 's', 'c', 'a', 'o', 'k', 'g', 'm'];
const KEYS = MARKS;
const same = (p, q) => KEYS.every((k) => (p[k] || 0) === (q[k] || 0));

// The same line as another type.
export const as = (b, t, s = b.s) => ({ t, s, ...(LISTS.includes(b.t) && LISTS.includes(t) && b.n ? { n: b.n } : {}), ...(b.f && t !== 'fold' ? { f: 1 } : {}) });

export const textOf = (spans) => spans.map((s) => s.x).join('');
export const lengthOf = (spans) => spans.reduce((n, s) => n + s.x.length, 0);

// Joins neighbours with the same style and drops empty pieces.
export function tidy(spans) {
  const out = [];
  for (const s of spans) {
    if (!s.x) continue;
    if (out.length && !s.m && same(out.at(-1), s)) out[out.length - 1] = { ...out.at(-1), x: out.at(-1).x + s.x };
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

// 'u3 @Kate' is { kind: 'u', id: 3, x: '@Kate' }.
export function tagOf(m) {
  const [, kind, id, x] = /^([up])(\d{1,9}) (@.{1,200})$/su.exec(m ?? '') ?? [];
  return kind ? { kind, id: Number(id), x } : null;
}
// Where the tag is that ends at, or goes on past, a place in the line.
export function tagAt(spans, o) {
  let at = 0;
  for (const s of spans) {
    if (s.m && at < o && o <= at + s.x.length) return [at, at + s.x.length];
    at += s.x.length;
  }
  return null;
}

const TYPED = [
  ['b', /(?<![\p{L}\d*])\*\*(?=\S)([^*]*[^\s*])\*\*$/u], ['s', /(?<!~)~~(?=\S)([^~]*[^\s~])~~$/u],
  ['i', /(?<![\p{L}\d_])__(?=\S)([^_]*[^\s_])__$/u], ['c', /(?<!`)`([^`]+)`$/u],
];
// **bold**, ~~crossed out~~, __italic__ and `code`, right after the last sign was typed at o.
export function typedStyle(spans, o) {
  const text = textOf(slice(spans, 0, o));
  for (const [k, look] of TYPED) {
    const m = look.exec(text);
    if (!m) continue;
    const n = k === 'c' ? 1 : 2;
    const inside = slice(spans, m.index + n, o - n);
    if (slice(spans, m.index, o).some((s) => s.c || s.a)) return null;
    return { k, s: tidy([...slice(spans, 0, m.index), ...inside.map((s) => ({ ...s, [k]: 1 })), ...slice(spans, o)]), o: o - 2 * n };
  }
  return null;
}

// Finds web addresses again from the text, so a link always matches what is written. Links added by hand stay.
export function linkify(spans) {
  let out = tidy(spans.flatMap((s) => {
    const tag = s.m && tagOf(s.m)?.x;
    if (s.m && tag !== s.x) { // letters typed right at a tag are not in it, and part of a tag is only text
      const { m, ...plain } = s;
      if (tag && s.x.startsWith(tag)) return [{ ...s, x: tag }, { ...plain, x: s.x.slice(tag.length) }];
      if (tag && s.x.endsWith(tag)) return [{ ...plain, x: s.x.slice(0, -tag.length) }, { ...s, x: tag }];
      return plain;
    }
    if (!s.o) return s;
    const { a, o, ...rest } = s;
    return rest;
  }));
  for (const m of textOf(out).matchAll(URLS)) {
    const u = trimEnd(m[0]);
    const to = m.index + u.length;
    if (slice(out, m.index, to).some((s) => s.a || s.c || s.m)) continue;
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
