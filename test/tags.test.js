import { test } from 'node:test';
import assert from 'node:assert/strict';
import { settleSections } from '../public/js/fold.js';
import { merge } from '../public/js/merge.js';
import { cleanBody, plainComment, taggedInComment } from '../server/card.js';

test('lines between lines of a section are in it, and lines without a section are not', () => {
  const run = (list) => { const b = list.map((x) => ({ t: x[0] === 'F' ? 'fold' : 'p', s: [], ...(x.includes('+') ? { f: 1 } : {}) })); settleSections(b); return b.map((x) => (x.t === 'fold' ? 'F' : x.f ? '+' : '-')).join(''); };
  assert.equal(run(['F', 'p+', 'p', 'p+', 'p']), 'F+++-');
  assert.equal(run(['p+', 'F', 'p', 'F', 'p+']), '-F-F+');
  assert.equal(run(['F+', 'p+']), 'F+');
});

test('levels, sections, dividers and tags survive two writers', () => {
  const base = [{ t: 'ul', s: [{ x: 'one' }] }, { t: 'ul', s: [{ x: 'two' }] }, { t: 'fold', s: [{ x: 'S' }] }, { t: 'p', s: [{ x: 'in' }], f: 1 }];
  const mine = structuredClone(base);
  mine[1].n = 1;
  mine.splice(2, 0, { t: 'hr', s: [] });
  const theirs = structuredClone(base);
  theirs[1].s = [{ x: 'two ' }, { x: '@Kate', m: 'u3 @Kate' }];
  theirs[3].s = [{ x: 'inside', k: 'red' }];
  assert.deepEqual(merge(base, mine, theirs).blocks, [base[0], { t: 'ul', s: theirs[1].s, n: 1 }, { t: 'hr', s: [] }, base[2], { t: 'p', s: [{ x: 'inside', k: 'red' }], f: 1 }]
    .map((b, i) => (i === 4 ? { ...b, s: merge(base, base, theirs).blocks[3].s } : b)));
});

test('only known parts of the new text are kept', () => {
  assert.deepEqual(cleanBody([
    { t: 'todo', n: 9, d: 1, s: [{ x: 'a', k: 'red', g: 'url(x)' }] }, { t: 'p', n: 2, f: 5, s: [{ x: '@Kate', m: 'u3 @Kate' }, { x: '@Kate', m: 'u3 @Someone' }, { x: '@K', m: 'x1 @K' }] },
    { t: 'fold', f: 1, s: [] }, { t: 'hr', s: [{ x: 'hidden' }] },
  ]), [
    { t: 'todo', s: [{ x: 'a', k: 'red' }], d: 1, n: 4 }, { t: 'p', s: [{ x: '@Kate', m: 'u3 @Kate' }, { x: '@Kate' }, { x: '@K' }], f: 1 }, { t: 'fold', s: [] }, { t: 'hr', s: [] },
  ]);
  assert.deepEqual(taggedInComment('@[A](u3) @[Film](p3) @[A](u3) @[B](u12)'), [3, 12]);
  assert.equal(plainComment('hi @[A b](u3)!'), 'hi @A b!');
});
