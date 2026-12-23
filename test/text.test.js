import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insert, linkify, restyle, slice, tagAt, tidy, typedStyle } from '../public/js/text.js';

const links = (x) => linkify([{ x }]).filter((s) => s.a).map((s) => [s.x, s.a]);

test('web addresses become links by themselves', () => {
  for (const [text, shown, href = shown] of [
    ['see https://example.com/product/some-long-name/', 'https://example.com/product/some-long-name/'],
    ['https://www.youtube.com/watch?v=uAOR6ib95kQ', 'https://www.youtube.com/watch?v=uAOR6ib95kQ'],
    ['(https://a.com/x).', 'https://a.com/x'],
    ['https://en.wikipedia.org/wiki/A_(b), ok', 'https://en.wikipedia.org/wiki/A_(b)'],
    ['board: pinterest.com/me/deep-dub!', 'pinterest.com/me/deep-dub', 'https://pinterest.com/me/deep-dub'],
    ['www.figma.com', 'www.figma.com', 'https://www.figma.com'],
  ]) assert.deepEqual(links(text), [[shown, href]], text);
  for (const text of ['mail me@site.com', 'v1.2.3', 'file.composer', 'https://', 'a.b']) {
    assert.deepEqual(links(text), [], text);
  }
});

test('a recognised link follows its text, and a link made by hand stays', () => {
  const first = linkify([{ x: 'https://a.com' }]);
  assert.deepEqual(linkify(insert(first, 13, [{ x: '/b c' }])).map((s) => [s.x, s.a]), [['https://a.com/b', 'https://a.com/b'], [' c', undefined]]);
  assert.deepEqual(linkify([{ x: 'here', a: 'https://a.com' }]), [{ x: 'here', a: 'https://a.com' }]);
});

test('styles cover exactly the selected part', () => {
  const s = restyle([{ x: 'hello world' }], 6, 11, (p) => { p.b = 1; });
  assert.deepEqual(s, [{ x: 'hello ' }, { x: 'world', b: 1 }]);
  assert.deepEqual(restyle(s, 0, 11, (p) => { delete p.b; }), [{ x: 'hello world' }]);
  assert.deepEqual(slice(s, 4, 8), [{ x: 'o ' }, { x: 'wo', b: 1 }]);
  assert.deepEqual(tidy([{ x: '' }, { x: 'a', i: 1 }, { x: 'b', i: 1 }]), [{ x: 'ab', i: 1 }]);
});

test('signs around words become styles while typing', () => {
  const run = (x) => { const r = typedStyle([{ x }], x.length); return r && [r.k, r.s.map((s) => (s[r.k] ? `<${s.x}>` : s.x)).join(''), r.o]; };
  assert.deepEqual(run('a **b c**'), ['b', 'a <b c>', 5]);
  assert.deepEqual(run('~~x~~'), ['s', '<x>', 1]);
  assert.deepEqual(run('`x*y`'), ['c', '<x*y>', 3]);
  for (const x of ['2**3**', '** a**', '****', 'a ** b **', '**a*', 'snake__case__', '``']) assert.equal(run(x), null, x);
});

test('a tag is one piece: letters typed at it stay outside, and half a tag is only text', () => {
  const m = 'u3 @Kate';
  assert.deepEqual(linkify([{ x: '@Katehi', m }]), [{ x: '@Kate', m }, { x: 'hi' }]);
  assert.deepEqual(linkify([{ x: 'oh@Kate', m }]), [{ x: 'oh' }, { x: '@Kate', m }]);
  assert.deepEqual(linkify([{ x: '@Kat', m }]), [{ x: '@Kat' }]);
  assert.equal(linkify([{ x: '@site.com', m: 'p1 @site.com' }])[0].a, undefined);
  assert.deepEqual(tagAt([{ x: 'a ' }, { x: '@Kate', m }], 7), [2, 7]);
  assert.equal(tagAt([{ x: 'a ' }, { x: '@Kate', m }], 2), null);
});
