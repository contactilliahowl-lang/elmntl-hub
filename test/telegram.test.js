import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.js';
import { openDb } from '../server/db.js';
import { cleanTag, follow } from '../server/telegram.js';

const TOKEN = '123456:test-token-that-is-not-real';
const OTHER = '777777:another-token-that-is-not-real';
const QUIET = 150;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- a Telegram that only exists here ----------
const tg = { sent: [], calls: [], news: [], fail: null, down: false, last: 0, asking: 0, most: 0, hook: '' };
const fake = createServer(async (req, res) => {
  const [, token, method] = /^\/bot([^/]+)\/(\w+)$/.exec(req.url);
  const parts = [];
  for await (const p of req) parts.push(p);
  const raw = Buffer.concat(parts);
  const body = req.headers['content-type'] === 'application/json' ? JSON.parse(raw) : raw;
  const answer = (code, data) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  const no = (code, description, parameters) => answer(code, { ok: false, error_code: code, description, parameters });
  if (tg.down) return req.socket.destroy();
  if (![TOKEN, OTHER].includes(token) || tg.revoked) return no(401, 'Unauthorized');
  tg.calls.push({ method, body, type: req.headers['content-type'] });
  if (method === 'getMe') return answer(200, { ok: true, result: { id: Number(token.split(':')[0]), username: token === TOKEN ? 'hub_test_bot' : 'other_test_bot' } });
  if (method === 'getWebhookInfo') return answer(200, { ok: true, result: { url: tg.hook } });
  if (method === 'getUpdates') {
    if (token !== TOKEN) { await wait(100); return answer(200, { ok: true, result: [] }); } // (every bot has its own news)
    tg.news = tg.news.filter((u) => u.update_id >= body.offset); // what was read is gone
    tg.most = Math.max(tg.most, ++tg.asking);
    for (let i = 0; i < 40 && !tg.news.some((u) => u.update_id >= body.offset) && !req.socket.destroyed; i++) await wait(10);
    tg.asking--;
    return answer(200, { ok: true, result: tg.news.filter((u) => u.update_id >= body.offset) });
  }
  if (method === 'sendMessage') {
    const f = tg.fail?.(body);
    if (f) return no(...f);
    tg.sent.push(body);
  }
  answer(200, { ok: true, result: true });
});
const press = (chat, username, code = '') => tg.news.push({ update_id: ++tg.last, message: { text: `/start ${code}`.trim(), chat: { id: chat, type: 'private' }, from: { id: chat, username, first_name: 'X' } } });
const until = async (fn, what = fn) => { for (let i = 0; i < 300; i++) { const v = await fn(); if (v) return v; await wait(10); } throw new Error(`Never happened: ${what}`); };
const tags = (chat) => tg.sent.filter((m) => m.entities && (!chat || m.chat_id === chat));

// ---------- the Hub ----------
const dir = mkdtempSync(join(tmpdir(), 'hub-telegram-'));
const file = join(dir, 'telegram.json');
let db, server, base, address = 'https://hub.example.com';
const as = {};
const ids = {};
const start = async (database, f = file) => {
  const s = createApp({ db: database, setupCode: 'code', filesDir: join(dir, 'files'), publicUrl: () => address,
    telegram: { file: f, api: `http://127.0.0.1:${fake.address().port}`, times: { quiet: QUIET, longest: 700, retry: 40, retryMost: 80, poll: 1 } } });
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  return s;
};
const stop = (s) => new Promise((r) => { s.close(r); s.closeAllConnections(); });
const client = () => {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(`${base}/api${path}`, { method, headers: { cookie, 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return { status: res.status, data: await res.json() };
  };
};
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const at = (who, name) => ({ x: `@${name}`, m: `u${ids[who]} @${name}` });
const p = (...s) => ({ t: 'p', s: s.map((x) => (typeof x === 'string' ? { x } : x)) });
const project = async (name = 'Northwind film') => { const x = ok(await as.owner('POST', '/projects', { name, start: '2026-11-01', end: '2026-11-10' })); return { id: x.id, rev: 0 }; };
const write = async (who, pr, ...body) => { pr.rev = ok(await as[who]('PUT', `/projects/${pr.id}/body`, { rev: pr.rev, body })).rev; };
const comment = (who, pr, text) => as[who]('POST', `/projects/${pr.id}/comments`, { text });

before(async () => {
  fake.listen(0, '127.0.0.1');
  await once(fake, 'listening');
  db = openDb(join(dir, 'studio.db'));
  server = await start(db);
  base = `http://127.0.0.1:${server.address().port}`;
  as.owner = client();
  ok(await as.owner('POST', '/setup', { code: 'code', name: 'Olive', login: 'olive', password: 'test-only-pass' }));
  ids.owner = ok(await as.owner('GET', '/me')).me.id;
  for (const [who, role] of [['kate', 'lead'], ['mia', 'member'], ['alex', 'member']]) {
    ids[who] = ok(await as.owner('POST', '/users', { name: who, login: who, password: 'test-only-pass', role, rate: 1 })).id;
    as[who] = client();
    ok(await as[who]('POST', '/login', { login: who, password: 'test-only-pass' }));
  }
});
beforeEach(() => { Object.assign(tg, { sent: [], calls: [], fail: null, down: false, revoked: false, hook: '' }); address = 'https://hub.example.com'; });
after(async () => {
  await stop(server);
  db.close();
  fake.close();
  fake.closeAllConnections();
  rmSync(dir, { recursive: true, force: true });
});

test('Telegram names, and lines that move', () => {
  assert.deepEqual(['@kate_d', 'https://t.me/Kate_D', ' kate ', '', '@a', 'two words', '<b>'].map(cleanTag), ['kate_d', 'Kate_D', 'kate', '', null, null, null]);
  assert.deepEqual(follow(['@A'], ['@A hello']), [0]);
  assert.deepEqual(follow(['@A x'], ['@A new', '@A x']), [1], 'a line was added above');
  assert.deepEqual(follow(['a', 'b', 'c'], ['a', 'c']), [0, null, 1], 'one was taken out');
  assert.deepEqual(follow(['@A look'], ['@A look now', 'and @A']), [0], 'one was changed and one added');
  assert.deepEqual(follow(['@A', '@A'], ['@A', '@A', '@A']), [0, 1]);
  assert.deepEqual(follow(['a'], []), [null]);
});

test('only an owner sets the bot, and nobody gets the token back', async () => {
  assert.deepEqual(ok(await as.mia('GET', '/telegram')), { bot: null, refused: false, on: false, name: '', paused: false, tag: '' });
  assert.equal((await as.mia('POST', '/telegram/connect')).status, 409);
  for (const who of ['kate', 'mia']) assert.equal((await as[who]('PUT', '/telegram/bot', { token: TOKEN })).status, 403);
  assert.equal((await as.owner('PUT', '/telegram/bot', { token: 'nonsense' })).status, 400);
  const wrong = await as.owner('PUT', '/telegram/bot', { token: '999999:unknown-token-unknown-token' });
  assert.equal(wrong.status, 400);
  assert.doesNotMatch(wrong.data.error, /999999/);
  tg.hook = 'https://elsewhere.example';
  assert.equal((await as.owner('PUT', '/telegram/bot', { token: TOKEN })).status, 409);
  tg.hook = '';
  const made = ok(await as.owner('PUT', '/telegram/bot', { token: TOKEN }));
  assert.equal(made.bot, 'hub_test_bot');
  assert.equal(made.photo, true);
  const photo = tg.calls.find((c) => c.method === 'setMyProfilePhoto');
  assert.match(photo.type, /^multipart\/form-data/);
  assert.ok(photo.body.includes(readFileSync(new URL('../server/telegram.jpg', import.meta.url))), 'the picture is the icon');
  assert.ok(existsSync(file));
  assert.ok(!db.all('SELECT * FROM telegram_people').concat(db.all('SELECT * FROM telegram_queue')).some((r) => JSON.stringify(r).includes('test-token')));
  for (const who of ['owner', 'mia']) for (const path of ['/telegram', '/me', '/users']) assert.doesNotMatch(JSON.stringify(await as[who]('GET', path)), /test-token/);
});

test('people connect with a one-time link, or by the name an owner wrote down', async () => {
  const { link } = ok(await as.mia('POST', '/telegram/connect'));
  const [, code] = /^https:\/\/t\.me\/hub_test_bot\?start=([\w-]{20,64})$/.exec(link);
  press(501, 'mia_tg', code);
  await until(async () => ok(await as.mia('GET', '/telegram')).on, 'mia connects');
  assert.deepEqual(ok(await as.mia('GET', '/telegram')), { bot: 'hub_test_bot', refused: false, on: true, name: '@mia_tg', paused: false, tag: 'mia_tg' });
  press(666, 'stranger', code);
  await until(() => tg.sent.find((m) => m.chat_id === 666));
  assert.equal(db.get('SELECT COUNT(*) AS n FROM telegram_people WHERE chat_id=666').n, 0, 'the link works once');

  assert.equal((await as.kate('PUT', `/users/${ids.alex}/telegram`, { tag: '@alex_tg' })).status, 403);
  assert.equal((await as.owner('PUT', `/users/${ids.alex}/telegram`, { tag: '@MIA_tg' })).status, 409);
  assert.equal((await as.owner('PUT', `/users/${ids.alex}/telegram`, { tag: 'not a name' })).status, 400);
  assert.deepEqual(ok(await as.owner('PUT', `/users/${ids.alex}/telegram`, { tag: '@Alex_TG' })), { tag: 'Alex_TG', on: false });
  press(502, 'alex_tg');
  await until(async () => ok(await as.alex('GET', '/telegram')).on, 'alex connects');
  press(667, 'alex_tg');
  await until(() => tg.sent.find((m) => m.chat_id === 667));
  assert.equal(db.get('SELECT chat_id FROM telegram_people WHERE user_id=?', ids.alex).chat_id, 502, 'another account with that name later changes nothing');

  press(503, 'kate_tg'); // Start first, the name afterwards
  await until(() => tg.sent.find((m) => m.chat_id === 503));
  assert.equal(ok(await as.owner('PUT', `/users/${ids.kate}/telegram`, { tag: 'kate_tg' })).on, true);
  assert.equal(ok(await as.owner('GET', '/users')).find((u) => u.id === ids.kate).telegram.on, true);
  assert.ok(!('telegram' in ok(await as.kate('GET', '/users'))[0]), 'only owners see the names');
});

test('a tag in a text is one message with the whole line, after the typing stops', async () => {
  const pr = await project();
  await write('owner', pr, p(at('mia', 'mia')));
  for (const more of [' can', ' can you', ' can you check <b>this</b> & @all?']) { await wait(QUIET / 2); await write('owner', pr, p(at('mia', 'mia'), more)); }
  assert.equal(tags().length, 0, 'not while typing');
  await until(() => tags().length);
  await wait(QUIET * 2);
  const [m, ...rest] = tags();
  assert.equal(rest.length, 0);
  assert.equal(m.chat_id, 501);
  assert.equal(m.text.replaceAll('\u2060', ''), 'Olive tagged you in Northwind film\n@mia can you check <b>this</b> & @all?');
  assert.ok(!m.parse_mode && !/@[a-z]/.test(m.text));
  assert.equal(m.text.slice(m.entities[0].offset, m.entities[0].offset + m.entities[0].length).at(-1), '?');
  const mention = ok(await as.mia('GET', '/mentions'))[0];
  assert.equal(m.reply_markup.inline_keyboard[0][0].url, `https://hub.example.com/#/mention/${mention.id}/${pr.id}`);

  // a second tag sends its own line, and later changes send nothing
  await write('owner', pr, p(at('mia', 'mia'), ' can you check <b>this</b> & @all?!'), p('and ', at('mia', 'mia'), ' second'));
  await until(() => tags().length === 2);
  assert.match(tags()[1].text, /and @\u2060mia second$/);
  await write('owner', pr, p(at('mia', 'mia'), ' changed'), p('and ', at('mia', 'mia'), ' second one'));
  await wait(QUIET * 2);
  assert.equal(tags().length, 2);
  // a line that is moved: out, and back in
  await write('owner', pr, p('x'));
  await write('owner', pr, p('x'), p('and ', at('mia', 'mia'), ' second'));
  await wait(QUIET * 2);
  assert.equal(tags().length, 2);
});

test('someone who never stops typing does not hold a message back for ever', async () => {
  const pr = await project();
  for (let i = 0; i < 30 && !tags().length; i++) { await write('owner', pr, p(at('mia', 'mia'), ` ${i}`)); await wait(50); }
  assert.equal(tags().length, 1);
});

test('no message for yourself, a tag taken out, one already seen, a project in the Trash, or anything that is not a project', async () => {
  const pr = await project();
  await write('kate', pr, p(at('kate', 'kate'), ' me'));
  await write('kate', pr, p(at('mia', 'mia')));
  await write('kate', pr, p('nothing'));
  await comment('mia', pr, `@[mia](u${ids.mia}) note`);
  const seen = await project();
  await write('kate', seen, p(at('mia', 'mia'), ' seen'));
  ok(await as.mia('POST', '/mentions/seen', { place: `project/${seen.id}` }));
  const gone = await project();
  await write('kate', gone, p(at('mia', 'mia'), ' gone'));
  ok(await as.owner('DELETE', `/projects/${gone.id}`));
  const { id: client } = ok(await as.owner('POST', '/clients', { name: 'Northwind' }));
  ok(await comment('owner', { id: client }, `@[mia](u${ids.mia}) on a client page`));
  ok(await as.owner('POST', `/reports/${ids.mia}/2026-11/comments`, { text: `@[mia](u${ids.mia}) your pay` }));
  await wait(QUIET * 3);
  assert.deepEqual(tags(), []);
  assert.ok(ok(await as.mia('GET', '/mentions')).some((m) => m.text.includes('your pay')), 'the bell has them all the same');
});

test('comments go at once; pausing, disconnecting and deactivating stop them', async () => {
  const pr = await project('Film @home');
  address = null;
  ok(await comment('kate', pr, `@[mia](u${ids.mia}) and @[alex](u${ids.alex}) look`));
  await until(() => tags().length === 2);
  assert.equal(tags(501)[0].text.replaceAll('\u2060', ''), 'kate tagged you in a comment in Film @home\n@mia and @alex look');
  assert.equal(tags(501)[0].reply_markup, undefined, 'no button without an address that works from anywhere');
  assert.equal(ok(await as.mia('PATCH', '/telegram', { on: false })).paused, true);
  ok(await as.owner('PATCH', `/users/${ids.alex}`, { active: false }));
  ok(await comment('kate', pr, `@[mia](u${ids.mia}) again @[alex](u${ids.alex})`));
  await wait(60);
  ok(await as.mia('PATCH', '/telegram', { on: true }));
  await wait(60);
  assert.equal(tags().length, 2);
  ok(await as.owner('PATCH', `/users/${ids.alex}`, { active: true }));
  as.alex = client();
  ok(await as.alex('POST', '/login', { login: 'alex', password: 'test-only-pass' }));
  assert.equal(ok(await as.alex('DELETE', '/telegram/connect')).on, false);
  ok(await comment('kate', pr, `@[alex](u${ids.alex}) hello`));
  await wait(60);
  assert.equal(tags().length, 2);
});

test('when Telegram is away or busy the Hub goes on, and the message comes later, once', async () => {
  const pr = await project();
  tg.down = true;
  const from = Date.now();
  ok(await comment('kate', pr, `@[mia](u${ids.mia}) offline`));
  assert.ok(Date.now() - from < 1000);
  await wait(200);
  tg.down = false;
  await until(() => tags().length);
  let busy = 1;
  tg.fail = () => (busy-- > 0 ? [429, 'Too Many Requests', { retry_after: 1 }] : null);
  const asked = Date.now();
  ok(await comment('kate', pr, `@[mia](u${ids.mia}) busy`));
  await until(() => tags().length === 2);
  assert.ok(Date.now() - asked > 950, 'waits as long as Telegram asks');
  await wait(100);
  assert.equal(tags().length, 2);
  tg.fail = (m) => (m.reply_markup ? [400, 'Bad Request: BUTTON_URL_INVALID'] : null);
  ok(await comment('kate', pr, `@[mia](u${ids.mia}) button`));
  await until(() => tags().length === 3);
  tg.fail = null;
  tg.revoked = true;
  ok(await comment('kate', pr, `@[mia](u${ids.mia}) token`));
  await until(async () => ok(await as.owner('GET', '/telegram')).refused);
  tg.revoked = false;
  await until(() => tags().length === 4, 'goes on when the token works again');
});

test('someone who blocks the bot is disconnected, and Start brings them back', async () => {
  const pr = await project();
  tg.fail = () => [403, 'Forbidden: bot was blocked by the user'];
  ok(await comment('kate', pr, `@[mia](u${ids.mia}) hello`));
  await until(async () => !ok(await as.mia('GET', '/telegram')).on);
  tg.fail = null;
  press(501, 'mia_tg');
  await until(async () => ok(await as.mia('GET', '/telegram')).on);
  await wait(60);
  assert.equal(tags().length, 0);
});

test('a copy of the studio has no bot, and what waits is sent after a restart', async () => {
  const pr = await project();
  const copy = join(dir, 'copy.db');
  tg.down = true;
  ok(await comment('kate', pr, `@[mia](u${ids.mia}) later`));
  db.backup(copy);
  await stop(server);
  db.close();
  tg.down = false;
  await wait(60);
  Object.assign(tg, { most: 0, asking: 0, calls: [] });
  const other = openDb(copy);
  const second = await start(other, join(dir, 'copy-telegram.json'));
  await wait(200);
  assert.deepEqual([tg.sent, tg.calls], [[], []]);
  db = openDb(join(dir, 'studio.db'));
  server = await start(db);
  base = `http://127.0.0.1:${server.address().port}`;
  await until(() => tags().length);
  await wait(200);
  assert.equal(tags().length, 1);
  assert.equal(tg.most, 1, 'one asks for news at a time');
  await stop(second);
  other.close();
});

test('another bot starts without anyone, and without a bot nothing is sent or kept', async () => {
  const pr = await project();
  ok(await as.owner('PUT', '/telegram/bot', { token: OTHER }));
  assert.equal(ok(await as.mia('GET', '/telegram')).on, false);
  assert.equal(ok(await as.mia('GET', '/telegram')).tag, 'mia_tg');
  assert.equal((await as.kate('DELETE', '/telegram/bot')).status, 403);
  ok(await as.owner('DELETE', '/telegram/bot'));
  assert.ok(!existsSync(file));
  ok(await comment('kate', pr, `@[mia](u${ids.mia}) nobody`));
  assert.equal(db.get('SELECT COUNT(*) AS n FROM telegram_queue WHERE sent IS NULL').n, 0);
});
