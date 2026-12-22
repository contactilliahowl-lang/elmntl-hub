import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../server/db.js';

test('the panel can follow, back up, remove people and stop the server', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-panel-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ['server/index.js'], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dir, HUB_PANEL: '1' },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async (key) => {
    for (;;) {
      const { value, done } = await lines.next();
      assert.ok(!done, 'server ended early');
      const o = JSON.parse(value.slice(1));
      if (key in o) return o[key];
    }
  };
  const ask = (o) => child.stdin.write(`${JSON.stringify(o)}\n`);
  await next('ready');
  ask({ do: 'status' });
  const code = (await next('status')).setup;
  const res = await fetch(`http://127.0.0.1:${port}/api/setup`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, name: 'O', login: 'o', password: 'test-only-pass' }),
  });
  assert.equal(res.status, 200);
  await fetch(`http://127.0.0.1:${port}/api/me`, { headers: { cookie: res.headers.get('set-cookie').split(';')[0] } });
  ask({ do: 'status' });
  const s = await next('status');
  assert.equal(s.setup, null);
  assert.deepEqual([s.members[0].name, s.members[0].online], ['O', true]);
  ask({ do: 'remove', id: s.members[0].id });
  assert.match(await next('error'), /only owner/);
  ask({ do: 'backup' });
  await next('notice');
  assert.equal((await next('status')).backups.length, 2);
  child.stdin.end();
  assert.deepEqual(await once(child, 'exit'), [0, null]);
  rmSync(dir, { recursive: true });
});

test('a database from the first version is upgraded and keeps its people', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-old-'));
  const file = join(dir, 'a.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, login TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password TEXT NOT NULL, role TEXT NOT NULL, payment TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1);
    INSERT INTO users (name, login, password, role) VALUES ('A','a','x','owner');
    CREATE TABLE projects (id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT NOT NULL, stage TEXT NOT NULL, start TEXT NOT NULL,
    end TEXT NOT NULL, budget INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '');
    INSERT INTO projects (name, stage, start, end, budget, notes) VALUES ('P','done','2026-01-01','2026-01-02',500,'one\n\ntwo');
    CREATE TABLE costs (id INTEGER PRIMARY KEY, user_id INTEGER, project_id INTEGER, month TEXT NOT NULL, label TEXT NOT NULL, cents INTEGER NOT NULL CHECK (cents > 0));
    INSERT INTO costs VALUES (7, 1, 1, '2026-01', 'Font', 2000), (9, NULL, NULL, '2026-01', 'Rent', 50000);`);
  old.close();
  let copies = 0;
  for (let i = 0; i < 2; i++) {
    const db = openDb(file, { beforeUpgrade: (copyTo) => { copies++; copyTo(join(dir, 'copy.db')); } });
    const p = db.get('SELECT budget, body FROM projects');
    assert.deepEqual([p.budget, JSON.parse(p.body)], [500, [{ t: 'p', s: [{ x: 'one' }] }, { t: 'p', s: [] }, { t: 'p', s: [{ x: 'two' }] }]]);
    assert.deepEqual({ ...db.get('SELECT name, last_seen FROM users') }, { name: 'A', last_seen: 0 });
    assert.deepEqual(db.all('SELECT id, user_id, project_id, label, cents, note FROM costs').map((c) => Object.values(c)),
      [[7, 1, 1, 'Font', 2000, ''], [9, null, null, 'Rent', 50000, '']]);
    db.close();
  }
  assert.equal(copies, 1);
  rmSync(dir, { recursive: true });
});
