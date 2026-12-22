import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.js';
import { createLimiter } from '../server/auth.js';
import { openDb } from '../server/db.js';

test('visitors that come through the secure address', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-public-'));
  const db = openDb(join(dir, 'a.db'));
  const server = createApp({ db, setupCode: 'code', filesDir: dir, publicUrl: () => 'https://hub.example' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const ask = (path, body, headers = {}) => fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
    method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body),
  });
  const from = (ip) => ({ 'x-forwarded-for': ip, 'x-forwarded-proto': 'https' });
  const PW = 'test-only-pass';

  const plain = await ask('/setup', { code: 'code', name: 'O', login: 'o', password: PW });
  assert.doesNotMatch(plain.headers.get('set-cookie'), /Secure/);
  const secure = await ask('/login', { login: 'O', password: PW }, from('5.5.5.5'));
  assert.match(secure.headers.get('set-cookie'), /; Secure/);
  assert.equal((await (await ask('/me')).json()).address, null, 'strangers are not told');
  const cookie = plain.headers.get('set-cookie').split(';')[0];
  assert.equal((await (await ask('/me', null, { cookie })).json()).address, 'https://hub.example');

  // A stranger guesses, many at once: only a few are looked at, and the owner still gets in.
  const guesses = await Promise.all(Array.from({ length: 25 }, () => ask('/login', { login: 'o', password: 'wrong' }, from('6.6.6.6'))));
  const count = (s) => guesses.filter((g) => g.status === s).length;
  assert.deepEqual([count(401), count(429)], [8, 17]);
  assert.equal((await ask('/login', { login: 'o', password: PW }, from('5.5.5.5'))).status, 200);
  server.close();
  server.closeAllConnections();
  db.close();
  rmSync(dir, { recursive: true });
});

test('guessing is limited per address and per person too', () => {
  const a = createLimiter();
  let ok = 0;
  for (let i = 0; i < 50; i++) if (a.enter(`name${i}`, '1.1.1.1')) ok++;
  assert.equal(ok, 30);
  const b = createLimiter();
  ok = 0;
  for (let i = 0; i < 90; i++) if (b.enter('o', `1.1.1.${i}`)) ok++;
  assert.equal(ok, 60);
  const c = createLimiter();
  for (let i = 0; i < 200; i++) c.enter('o', '1.1.1.1')();
  assert.ok(c.enter('o', '1.1.1.1'), 'right passwords never count');
});
