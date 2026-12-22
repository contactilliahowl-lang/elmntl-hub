import { test } from 'node:test';
import assert from 'node:assert/strict';
import { follow, merge, mergeLine } from '../public/js/merge.js';
import { textOf } from '../public/js/text.js';

const doc = (...lines) => lines.map((l) => (typeof l === 'string' ? { t: 'p', s: l ? [{ x: l }] : [] } : l));
const lines = (blocks) => blocks.map((b) => textOf(b.s));

test('both people keep what they wrote', () => {
  const base = doc('Hello world', 'second');
  const cases = [
    [doc('Hello big world', 'second'), doc('Hello world', 'second line'), ['Hello big world', 'second line']],
    [doc('Hello world!', 'second'), doc('Oh, Hello world', 'second'), ['Oh, Hello world!', 'second']],
    [doc('Hello world', 'new', 'second'), doc('Hello', 'second'), ['Hello', 'new', 'second']],
    [doc('Hello world'), doc('Hello world', 'second!'), ['Hello world!']],
    [doc('Hello worldA', 'second'), doc('Hello worldB', 'second'), ['Hello worldBA', 'second']],
  ];
  for (const [mine, theirs, want] of cases) assert.deepEqual(lines(merge(base, mine, theirs).blocks), want);
});

test('styles and block types from both sides stay', () => {
  const bold = [{ t: 'p', s: [{ x: 'Hello', b: 1 }, { x: ' world' }] }];
  const typed = [{ t: 'h1', s: [{ x: 'Hello world 😀' }] }];
  assert.deepEqual(merge(doc('Hello world'), bold, typed).blocks, [{ t: 'h1', s: [{ x: 'Hello', b: 1 }, { x: ' world 😀' }] }]);
  assert.deepEqual(merge([{ t: 'todo', s: [{ x: 'a' }] }], [{ t: 'todo', s: [{ x: 'a' }], d: 1 }], [{ t: 'todo', s: [{ x: 'ab' }] }]).blocks,
    [{ t: 'todo', d: 1, s: [{ x: 'ab' }] }]);
});

test('after a save without an answer, the same writing is not doubled', () => {
  assert.deepEqual(lines(merge(doc('a'), doc('a bcd'), doc('a bc'), true).blocks), ['a bcd']);
  assert.deepEqual(lines(merge([], doc('x', 'y'), doc('x', 'y'), true).blocks), ['x', 'y']);
});

test('the caret stays by its own words', () => {
  const r = merge(doc('one', 'two'), doc('one', 'two mine'), doc('zero', 'one', 'two'));
  assert.deepEqual(r.mine({ i: 1, o: 8 }), { i: 2, o: 8 });
  assert.deepEqual(r.theirs({ i: 0, o: 4 }), { i: 0, o: 4 });
  assert.deepEqual(follow(doc('ab😀cd'), doc('x', 'ab😀cd'))({ i: 0, o: 4 }), { i: 1, o: 4 });
  assert.deepEqual(follow(doc('gone', 'b'), doc('b'))({ i: 1, o: 1 }), { i: 0, o: 1 });
  const l = mergeLine('Film', 'Film 2', 'New Film');
  assert.deepEqual([l.text, l.mine(6)], ['New Film 2', 10]);
});

// Three people edit at random, save at random and get news late, the way the card does it.
test('everyone ends with the same text and nobody loses a line', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (let round = 0; round < 400; round++) {
    let server = { rev: 0, body: doc('start here', 'middle', 'end') };
    const people = Array.from({ length: 3 }, () => ({ rev: 0, base: server.body, now: server.body }));
    const words = [];
    const sync = (p) => {
      if (p.rev !== server.rev) { p.now = merge(p.base, p.now, server.body).blocks; p.base = server.body; p.rev = server.rev; }
    };
    const save = (p) => { sync(p); server = { rev: server.rev + 1, body: p.now }; p.base = p.now; p.rev = server.rev; };
    for (let step = 0; step < 40; step++) {
      const p = people[rnd(3)];
      const act = rnd(10);
      if (act < 6) {
        const word = `<${words.length}>`;
        words.push(word);
        const i = rnd(p.now.length);
        // Between words only, so a word stays whole and can be looked for.
        const stops = [0, ...[...textOf(p.now[i].s).matchAll(/>/g)].map((x) => x.index + 1), textOf(p.now[i].s).length];
        const o = stops[rnd(stops.length)];
        p.now = p.now.flatMap((b, n) => {
          if (n !== i) return [b];
          const x = textOf(b.s);
          return rnd(4) ? doc(x.slice(0, o) + word + x.slice(o)) : doc(x.slice(0, o), word + x.slice(o));
        });
      } else if (act < 9) save(p); else sync(p);
    }
    people.forEach(save);
    people.forEach(sync);
    for (const p of people) assert.deepEqual(p.now, server.body);
    const all = lines(server.body).join('');
    const letters = (s) => [...s].sort().join('');
    assert.equal(letters(all), letters(`start heremiddleend${words.join('')}`), `round ${round}`);
  }
});

test('rows of photos are kept whole, and no letters end up in them', () => {
  const row = (...ids) => ({ t: 'photos', s: [], p: ids.map((f) => ({ f, w: 4, h: 3 })) });
  const seen = (blocks) => blocks.map((b) => (b.p ? b.p.map((x) => x.f).join('+') : textOf(b.s)));
  const both = (base, mine, theirs) => {
    const r = merge(base, mine, theirs);
    for (const b of r.blocks) if (b.p) assert.deepEqual(b.s, []);
    for (const [text, move] of [[mine, r.mine], [theirs, r.theirs]]) {
      text.forEach((b, i) => { for (const o of [0, textOf(b.s).length]) { const at = move({ i, o }); assert.ok(at.i >= 0 && r.blocks[at.i], JSON.stringify(at)); } });
    }
    return seen(r.blocks);
  };
  assert.deepEqual(both(doc('a', 'b'), doc('a', row('1'), 'b'), doc('a', 'bc')), ['a', '1', 'bc']);
  assert.deepEqual(both(doc('a', row('1')), doc('a', row('1', '2')), doc('ab', row('1'))), ['ab', '1+2']);
  assert.deepEqual(both(doc(''), doc(row('1')), doc('x')), ['1', 'x']);
  assert.deepEqual(both(doc('a', row('1')), doc(row('1')), doc('ax', row('1'))), ['x', '1']);
  const twice = both(doc(row('1')), doc(row('1', '2')), doc(row('1', '3')));
  for (const id of ['1+2', '1+3']) assert.ok(twice.includes(id));
});
