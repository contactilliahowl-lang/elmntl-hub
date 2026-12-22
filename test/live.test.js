import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.js';
import { openDb } from '../server/db.js';

test('open pages hear about changes, text and cursors, until they are signed out', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-live-'));
  const db = openDb(':memory:');
  const server = createApp({ db, setupCode: 'code', filesDir: dir });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const PW = 'test-only-pass';
  const person = (page) => {
    const me = { cookie: '', heard: [], ended: false };
    me.ask = async (method, path, body) => {
      const res = await fetch(base + path, {
        method, headers: { cookie: me.cookie, 'content-type': 'application/json', 'x-page': page }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
      });
      if (res.headers.get('set-cookie')) me.cookie = res.headers.get('set-cookie').split(';')[0];
      return { status: res.status, data: await res.json() };
    };
    me.listen = async () => {
      const res = await fetch(`${base}/live?page=${page}`, { headers: { cookie: me.cookie } });
      assert.equal(res.status, 200);
      (async () => {
        let text = '';
        for await (const part of res.body.pipeThrough(new TextDecoderStream())) {
          text += part;
          const done = text.split('\n\n');
          text = done.pop();
          for (const d of done) if (d.startsWith('data: ')) me.heard.push(JSON.parse(d.slice(6)));
        }
        me.ended = true;
      })().catch(() => { me.ended = true; });
    };
    me.until = async (fn) => {
      for (let i = 0; i < 100; i++) { const e = me.heard.find(fn); if (e) return e; await new Promise((r) => setTimeout(r, 10)); }
      throw new Error(`Not heard: ${fn}`);
    };
    return me;
  };
  const [owner, kate, mia] = ['a', 'b', 'c'].map((x) => person(x.repeat(20)));
  await owner.ask('POST', '/setup', { code: 'code', name: 'O', login: 'o', password: PW });
  const ids = {};
  for (const [who, name, role] of [[kate, 'Kate', 'manager'], [mia, 'Mia', 'member']]) {
    ids[name] = (await owner.ask('POST', '/users', { name, login: name, password: PW, role, rate: 77 })).data.id;
    await who.ask('POST', '/login', { login: name, password: PW });
  }
  assert.equal((await person('d'.repeat(20)).ask('GET', `/live?page=${'d'.repeat(20)}`)).status, 401);
  for (const who of [owner, kate, mia]) await who.listen();
  assert.equal((await mia.ask('GET', `/live?page=${'b'.repeat(20)}`)).status, 400, "nobody can take over someone's page");

  const { id } = (await owner.ask('POST', '/projects', { name: 'Film', start: '2026-11-01', end: '2026-11-10' })).data;
  assert.equal((await mia.until((e) => e.type === 'change' && e.project === id)).by, 'a'.repeat(20));
  await owner.ask('PATCH', `/projects/${id}`, { name: 'Film 2' });
  await kate.until((e) => e.name === 'Film 2');

  const caret = { in: 'text', from: { i: 0, o: 2 }, to: { i: 0, o: 2 } };
  assert.deepEqual((await kate.ask('POST', '/live/here', { project: id, caret })).data, { on: true, rev: 0 });
  await mia.ask('POST', '/live/here', { project: id, caret });
  const { people } = await mia.until((e) => e.type === 'here' && e.people.length === 2);
  assert.deepEqual(people.map((p) => [p.name, p.caret]), [['Kate', caret], ['Mia', null]]);

  const body = [{ t: 'p', s: [{ x: 'hi' }] }];
  assert.equal((await kate.ask('PUT', `/projects/${id}/body`, { rev: 0, body, caret })).data.rev, 1);
  assert.deepEqual((await mia.until((e) => e.type === 'text')).body, body);
  assert.equal((await kate.until((e) => e.type === 'text')).body, undefined);
  assert.ok(!owner.heard.some((e) => e.type === 'text'), 'only people in the card get its text');
  const late = await owner.ask('PUT', `/projects/${id}/body`, { rev: 0, body: [] });
  assert.deepEqual([late.status, late.data.rev, late.data.body], [409, 1, body]);

  await owner.ask('PUT', `/projects/${id}/budget`, { budget: 4321 });
  await kate.until((e) => e.type === 'change' && e.project === id && !e.name && e.by);
  assert.doesNotMatch(JSON.stringify([kate.heard, mia.heard]), /4321|432100|"rate"|budget/);

  await owner.ask('PATCH', `/users/${ids.Mia}`, { active: false });
  await owner.until(() => mia.ended);
  const count = mia.heard.length;
  await kate.ask('PUT', `/projects/${id}/body`, { rev: 1, body: [] });
  await kate.until((e) => e.rev === 2);
  assert.equal(mia.heard.length, count);
  await kate.until((e) => e.type === 'here' && e.people.length === 1);
  server.close();
  server.closeAllConnections();
  db.close();
  rmSync(dir, { recursive: true });
});
