import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toTodos } from '../public/js/lists.js';
import { textOf } from '../public/js/text.js';

const plain = (text) => text.split('\n').map((x) => ({ t: 'p', s: x ? [{ x }] : [] }));
const show = (blocks) => blocks.map((b) => `${b.t === 'todo' ? '>'.repeat(b.n || 0) + (b.d ? '[x] ' : '[ ] ') : b.t === 'p' ? '' : `<${b.t}> `}${textOf(b.s).replaceAll('\n', ' / ')}`);
const run = (text) => show(toTodos(plain(text)).blocks);

const BRIEF = `Задание для моушна на 2027:
1) Lower Third - Плашка под имя
2) Стингер
3) ИНТРО Страница под вопрос (Перед Интервью) и высвечивалась тема.
4) Аутро: 
Логотип на фоне, CTA (Графика приглашение на стенд компании на конференции.
Нужно для роликов, когда они будут заявлять свое участие в одной из конференций).
5) Анимация логотипа 
6) Плашка локации, например 
Lisbon, 
Summit

Важно, чтобы все элементы графики были с саунд дизом.

Инста, откуда можно подсмотреть стиль:
https://www.example.com/style

Примечание:
1) Все материалы в 9*16, 16*9

2) Понимаем, что у клиента могут быть вопросы, наша задача предложить систему в их стиле. 


Этот список может быть не полным.`;
const DONE = ['Задание для моушна на 2027:', '[ ] Lower Third - Плашка под имя', '[ ] Стингер',
  '[ ] ИНТРО Страница под вопрос (Перед Интервью) и высвечивалась тема.',
  '[ ] Аутро: / Логотип на фоне, CTA (Графика приглашение на стенд компании на конференции. / Нужно для роликов, когда они будут заявлять свое участие в одной из конференций).',
  '[ ] Анимация логотипа', '[ ] Плашка локации, например / Lisbon, / Summit', '',
  'Важно, чтобы все элементы графики были с саунд дизом.', '', 'Инста, откуда можно подсмотреть стиль:', 'https://www.example.com/style', '',
  'Примечание:', '[ ] Все материалы в 9*16, 16*9', '[ ] Понимаем, что у клиента могут быть вопросы, наша задача предложить систему в их стиле.', '', '',
  'Этот список может быть не полным.'];

test('a brief becomes separate to-do lists, and its other text stays', () => {
  const r = toTodos(plain(BRIEF));
  assert.deepEqual(show(r.blocks), DONE);
  assert.deepEqual([r.lists, r.points, r.first], [2, 8, 1]);
  // The same text as one block with line breaks, as some apps paste it.
  assert.deepEqual(show(toTodos([{ t: 'p', s: [{ x: BRIEF }] }]).blocks), DONE);
  // A second press finds nothing more.
  const again = toTodos(r.blocks);
  assert.equal(again.points, 0);
  assert.equal(again.blocks, r.blocks);
});

test('a brief pasted without its empty lines keeps notes and headings apart', () => {
  assert.deepEqual(run(BRIEF.replace(/\n\n+/g, '\n')), DONE.filter((x, i) => x || i === 7 || i === 16));
});

test('kinds of lists', () => {
  assert.deepEqual(run('Do:\n- one\n- two\nThen a long sentence that has nothing at all to do with the list above it.'),
    ['Do:', '[ ] one', '[ ] two', '', 'Then a long sentence that has nothing at all to do with the list above it.']);
  assert.deepEqual(run('1. a\n2. b\n1. c\n2. d'), ['[ ] a', '[ ] b', '', '[ ] c', '[ ] d']);
  assert.deepEqual(run('1. a\n- x\n- y\n2. b'), ['[ ] a', '>[ ] x', '>[ ] y', '[ ] b']);
  assert.deepEqual(run('- a\n  - b\n    - c\n  - d\n- e'), ['[ ] a', '>[ ] b', '>>[ ] c', '>[ ] d', '[ ] e']);
  assert.deepEqual(run('1) a\n  1. x\n  2. y\n2) b\n  1. z'), ['[ ] a', '>[ ] x', '>[ ] y', '[ ] b', '>[ ] z']);
  assert.deepEqual(toTodos([{ t: 'ul', s: [{ x: 'a' }] }, { t: 'ul', s: [{ x: 'b' }], n: 1 }]).blocks.map((b) => b.n), [undefined, 1]);
  assert.deepEqual(run('- a\n1) b\n2) c'), ['[ ] a', '', '[ ] b', '[ ] c']);
  assert.deepEqual(run('1. a\n1. b'), ['[ ] a', '[ ] b']);
  assert.deepEqual(run('[x] a\n[ ] b\n☑ c'), ['[x] a', '[ ] b', '[x] c']);
  assert.deepEqual(run('1️⃣ a\n2️⃣ b'), ['[ ] a', '[ ] b']);
  assert.deepEqual(run('– a\n– b\nа) c'), ['[ ] a', '[ ] b', '[ ] c']);
  assert.deepEqual(run('2) b\n3) c'), ['[ ] b', '[ ] c']);
});

test('what only looks like a list stays', () => {
  for (const x of ['24. December is the last day', '1.5 meters', '— Hello', '-5 degrees', 'v1. 2', '2027. A new year', '*bold*', '10:30 call', 'just\ntext\n\nhere', '']) {
    const blocks = plain(x);
    assert.equal(toTodos(blocks).blocks, blocks, x);
  }
});

test('styles, links, photos, headings and to-dos are kept, and real lists are turned too', () => {
  const photo = { t: 'photos', s: [], p: [{ f: 'a', w: 1, h: 1 }] };
  const old = { t: 'todo', s: [{ x: 'old' }], d: 1 };
  const r = toTodos([{ t: 'h2', s: [{ x: '1) Title' }] }, { t: 'p', s: [{ x: '1) ' }, { x: 'bold', b: 1 }, { x: ' see ' }, { x: 'a.com', a: 'https://a.com/', o: 1 }] }, photo, old,
    { t: 'p', s: [] }, { t: 'ol', s: [{ x: 'x' }] }, { t: 'ol', s: [{ x: 'y' }] }, { t: 'ul', s: [{ x: 'z' }] }]);
  assert.deepEqual(r.blocks, [{ t: 'h2', s: [{ x: '1) Title' }] }, { t: 'todo', s: [{ x: 'bold', b: 1 }, { x: ' see ' }, { x: 'a.com', a: 'https://a.com/', o: 1 }] },
    { t: 'p', s: [] }, photo, old, { t: 'p', s: [] }, { t: 'todo', s: [{ x: 'x' }] }, { t: 'todo', s: [{ x: 'y' }] }, { t: 'p', s: [] }, { t: 'todo', s: [{ x: 'z' }] }]);
});
