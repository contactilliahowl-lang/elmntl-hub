import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app.js';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.js';
import { fitBudget, followBudget, marginPrice, priceQuote, settleQuote } from '../public/js/quote.js';
import { splitLines } from '../server/quotes.js';

let server, base, db;
const filesDir = mkdtempSync(join(tmpdir(), 'hub-files-'));
const ids = {};
const as = {};
const PW = 'test-only-pass';

function client() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { cookie, ...(method === 'GET' ? {} : { 'content-type': 'application/json' }) },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json() };
  };
}
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const project = async ({ budget, ...over } = {}) => {
  const p = ok(await as.owner('POST', '/api/projects', { name: 'P', start: '2026-11-01', end: '2026-11-10', ...over }));
  if (budget) ok(await as.owner('PUT', `/api/projects/${p.id}/budget`, { budget }));
  return p;
};

before(async () => {
  db = openDb(':memory:');
  server = createApp({ db, setupCode: 'code', filesDir });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  as.owner = client();
  const owner = { name: 'Owner', login: 'owner', password: PW };
  assert.equal((await as.owner('POST', '/api/setup', { ...owner, code: 'wrong' })).status, 403);
  ok(await as.owner('POST', '/api/setup', { ...owner, code: 'code' }));
  assert.equal((await client()('POST', '/api/setup', { ...owner, code: 'code' })).status, 409);
  ids.owner = ok(await as.owner('GET', '/api/me')).me.id;
  for (const [key, role] of [['manager', 'manager'], ['mia', 'member'], ['other', 'member']]) {
    ids[key] = ok(await as.owner('POST', '/api/users', { name: key, login: key, password: PW, role, rate: 25 })).id;
    as[key] = client();
    ok(await as[key]('POST', '/api/login', { login: key, password: PW }));
  }
});
after(() => { server.close(); server.closeAllConnections(); db.close(); rmSync(filesDir, { recursive: true }); });

test('a client has links, files, meetings and projects of its own', async () => {
  assert.equal((await as.mia('POST', '/api/clients', { name: 'X' })).status, 403);
  const { id } = ok(await as.manager('POST', '/api/clients', { name: 'Client one' }));
  const p = await project({ name: 'For client', start: '2017-01-01', end: '2017-01-20', client_id: id });
  assert.equal(p.client_id, id);
  const m = ok(await as.manager('POST', `/api/clients/${id}/meetings`, { day: '2017-01-05' }));
  ok(await as.manager('PATCH', `/api/projects/${m.id}`, { name: 'Kickoff', members: [ids.mia] }));
  const words = [{ t: 'p', s: [{ x: 'We agreed' }] }, { t: 'todo', s: [{ x: 'Send it' }] }, { t: 'p', s: [{ x: '@mia', m: `u${ids.mia} @mia` }] }];
  ok(await as.manager('PUT', `/api/projects/${m.id}/body`, { rev: 0, body: words }));
  ok(await as.manager('POST', `/api/projects/${id}/links`, { url: 'https://example.com/a', name: 'Drive' }));
  const hub = ok(await as.mia('GET', `/api/clients/${id}`));
  assert.equal(hub.can_edit, false);
  assert.deepEqual(hub.projects.map((x) => x.name), ['For client']);
  assert.deepEqual(hub.meetings.map((x) => [x.name, x.first, x.todos, x.members]), [['Kickoff', 'We agreed', 1, [ids.mia]]]);
  assert.deepEqual(hub.assets.map((x) => x.name), ['Drive']);
  assert.ok(ok(await as.mia('GET', '/api/mentions')).some((x) => x.title === 'Kickoff'));

  // Only the project is on the timeline and in reports, and a client or a meeting can't be used like one.
  const names = ok(await as.owner('GET', '/api/projects')).map((x) => x.name);
  assert.ok(names.includes('For client') && !names.includes('Kickoff') && !names.includes('Client one'));
  assert.deepEqual(ok(await as.owner('GET', `/api/reports/${ids.mia}/2017-01`)).rows, []);
  for (const x of [id, m.id]) {
    assert.equal((await as.owner('PUT', `/api/projects/${x}/budget`, { budget: 5 })).status, 404);
    assert.equal((await as.owner('PATCH', `/api/projects/${x}`, { stage: 'done' })).status, 400);
  }
  assert.equal((await as.owner('PATCH', `/api/projects/${p.id}`, { client_id: m.id })).status, 404);

  // In the Trash its meetings are gone with it, and the project stays without a client.
  ok(await as.manager('DELETE', `/api/projects/${id}`));
  assert.equal((await as.owner('GET', `/api/clients/${id}`)).status, 404);
  assert.equal((await as.owner('GET', `/api/projects/${m.id}`)).status, 404);
  assert.equal(ok(await as.owner('GET', `/api/projects/${p.id}`)).client_id, null);
  ok(await as.manager('POST', `/api/projects/${id}/restore`));
  assert.equal(ok(await as.owner('GET', `/api/clients/${id}`)).meetings.length, 1);
  assert.equal(ok(await as.owner('GET', `/api/projects/${p.id}`)).client_id, id);
  ok(await as.manager('DELETE', `/api/projects/${id}`));
  ok(await as.owner('DELETE', `/api/trash/${id}`));
  assert.equal(db.get('SELECT COUNT(*) AS n FROM projects WHERE id IN (?,?)', id, m.id).n, 0);
  assert.equal(ok(await as.owner('GET', `/api/projects/${p.id}`)).name, 'For client');
});

test('the link of one project shows that project and nothing else', async () => {
  const look = async (key, path = '') => { const r = await fetch(`${base}/api/share/${key}${path}`); return { status: r.status, text: await r.text() }; };
  const cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'manager', password: PW }) })).headers.get('set-cookie').split(';')[0];
  const send = async (page, kind, name) => (await fetch(`${base}/api/projects/${page}/${kind}`, { method: 'POST', headers: { cookie, 'content-type': 'application/octet-stream', 'x-file-name': name }, body: `inside ${name}` })).json();
  const p = await project({ name: 'One film', start: '2017-02-01', end: '2017-02-20', budget: 987654, members: [ids.mia], lead_id: ids.mia, master: 'https://example.com/export' });
  const other = await project({ name: 'SECRET film', start: '2017-02-01', end: '2017-02-02' });
  await project({ name: 'SECRET sub', start: '2017-02-01', end: '2017-02-02', parent_id: p.id });
  const { file: photo } = await send(p.id, 'photos', 'a.png');
  const { file: loose } = await send(p.id, 'photos', 'SECRET unused.png');
  ok(await as.manager('PUT', `/api/projects/${p.id}/body`, { rev: 0, body: [{ t: 'todo', d: 1, s: [{ x: 'Storyboard ' }, { x: '@mia', m: `u${ids.mia} @mia` }] }, { t: 'photos', s: [], p: [{ f: photo, w: 5, h: 5 }] }] }));
  ok(await as.mia('POST', `/api/projects/${p.id}/comments`, { text: 'SECRET comment' }));
  const pdf = (await send(p.id, 'files', 'brief.pdf')).assets.at(-1);
  const hidden = (await send(p.id, 'files', 'SECRET.pdf')).assets.at(-1);
  ok(await as.manager('PATCH', `/api/assets/${hidden.id}`, { team_only: true }));
  const foreign = (await send(other.id, 'files', 'SECRET other.pdf')).assets[0];

  // Only leads and up have it.
  assert.equal((await as.mia('PUT', `/api/projects/${p.id}/share`, { on: true })).status, 403);
  assert.equal(ok(await as.manager('GET', `/api/projects/${p.id}`)).share, null);
  assert.equal((await as.manager('PUT', `/api/projects/${p.id}/share`, { on: 'no' })).status, 400);
  const { share } = ok(await as.manager('PUT', `/api/projects/${p.id}/share`, { on: true }));
  assert.match(share, /^[0-9a-f]{64}$/);
  assert.equal(ok(await as.manager('GET', `/api/projects/${p.id}`)).share, share);
  for (const path of [`/api/projects/${p.id}`, '/api/projects', '/api/timeline']) assert.ok(!JSON.stringify(ok(await as.mia('GET', path))).includes(share), path);

  const seen = await look(share);
  assert.ok(!/SECRET|987654|members|comment|lead_id|budget|monthly|"m":/.test(seen.text), seen.text);
  const page = JSON.parse(seen.text);
  assert.deepEqual(Object.keys(page).sort(), ['assets', 'body', 'end', 'icon', 'kind', 'master', 'name', 'stage', 'start']);
  assert.deepEqual([page.name, page.master, page.body[0].d, page.assets.map((a) => a.name)], ['One film', 'https://example.com/export', 1, ['brief.pdf']]);
  assert.equal((await look(share, `/files/${pdf.id}`)).text, 'inside brief.pdf');
  assert.equal((await look(share, `/photos/${photo}`)).text, 'inside a.png');
  for (const path of [`/files/${hidden.id}`, `/files/${foreign.id}`, `/photos/${loose}`]) assert.equal((await look(share, path)).status, 404, path);
  assert.equal((await fetch(`${base}/api/projects/${p.id}`)).status, 401);

  // Without the files, neither the list nor a file someone had the address of.
  ok(await as.manager('PUT', `/api/projects/${p.id}/share`, { files: false }));
  const less = JSON.parse((await look(share)).text);
  assert.deepEqual([less.assets, less.master, less.body.length], [[], '', 2]);
  assert.equal((await look(share, `/files/${pdf.id}`)).status, 404);

  // Off, hidden from the client, and in the Trash.
  assert.deepEqual(ok(await as.manager('PUT', `/api/projects/${p.id}/share`, { on: false })), { share: null, share_files: false });
  assert.equal((await look(share)).status, 404);
  const again = ok(await as.manager('PUT', `/api/projects/${p.id}/share`, { on: true })).share;
  assert.notEqual(again, share);
  ok(await as.manager('PATCH', `/api/projects/${p.id}`, { team_only: true }));
  assert.equal((await look(again)).status, 404);
  const last = ok(await as.manager('PUT', `/api/projects/${p.id}/share`, { on: true })).share;
  ok(await as.manager('DELETE', `/api/projects/${p.id}`));
  assert.equal((await look(last)).status, 404);
  ok(await as.manager('DELETE', `/api/projects/${other.id}`));
  for (const x of [p, other]) ok(await as.owner('DELETE', `/api/trash/${x.id}`)); // with their files
});

test('a client adds files behind their link, and only their own can be taken back', async () => {
  const { id } = ok(await as.manager('POST', '/api/clients', { name: 'Eastwind' }));
  const other = ok(await as.manager('POST', '/api/clients', { name: 'Westwind' }));
  const share = async (who, change) => ok(await as.manager('PUT', `/api/clients/${who}/share`, change));
  const key = (await share(id, { on: true })).share;
  const otherKey = (await share(other.id, { on: true })).share;
  const cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'manager', password: PW }) })).headers.get('set-cookie').split(';')[0];
  const miaCookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'mia', password: PW }) })).headers.get('set-cookie').split(';')[0];
  const send = async (path, name, headers = {}, body = `inside ${name}`) => {
    const r = await fetch(`${base}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-file-name': encodeURIComponent(name), ...headers }, body });
    return { status: r.status, data: await r.json() };
  };
  const get = async (path) => { const r = await fetch(`${base}/api/share/${path}`); return { status: r.status, text: await r.text(), headers: r.headers }; };
  const drop = async (k, file, own) => (await fetch(`${base}/api/share/${k}/files/${file}`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: own }) })).status;
  const onDisk = () => readdirSync(filesDir).length;

  const added = ok(await send(`/share/${key}/files`, 'Logo.pdf'));
  const mine = added.mine;
  assert.deepEqual([added.provided.map((a) => a.name), added.log.map((l) => [l.by, l.action, l.name, l.here])], [['Logo.pdf'], [[null, 'add', 'Logo.pdf', true]]]);
  assert.equal((await send(`/clients/${id}/provided`, 'x.pdf', { cookie: miaCookie })).status, 403);
  const team = ok(await send(`/clients/${id}/provided`, 'Brief.pdf', { cookie }));
  assert.deepEqual([team.provided.map((a) => a.name), team.assets], [['Brief.pdf', 'Logo.pdf'], []]);
  const brief = team.provided[0].id;

  // The client reads both, but gets no names of people and no keys, and nothing of another client.
  const seen = await get(key);
  assert.ok(!seen.text.includes(mine.key) && !/take_back|by_id|"file"/.test(seen.text));
  assert.deepEqual(JSON.parse(seen.text).log.map((l) => l.by), ['studio', null]);
  const file = await get(`${key}/files/${mine.id}`);
  assert.equal(file.text, 'inside Logo.pdf');
  assert.match(file.headers.get('content-disposition'), /^attachment/);
  assert.equal((await get(`${otherKey}/files/${mine.id}`)).status, 404);

  // Links go the same way, and stay out of the hub's own links.
  const post = async (path, body) => { const r = await fetch(`${base}/api/share/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, data: await r.json() }; };
  for (const url of ['javascript:alert(1)', 'mailto:a@example.com', 'file:///c:/x', '', null]) assert.equal((await post(`${key}/links`, { url })).status, 400, String(url));
  assert.equal((await post(`${'0'.repeat(64)}/links`, { url: 'https://example.com/a' })).status, 404);
  const linked = ok(await post(`${key}/links`, { url: 'https://example.com/drive' }));
  assert.deepEqual([linked.links, linked.provided[0].url, linked.log[0].url, linked.log[0].by], [[], 'https://example.com/drive', 'https://example.com/drive', null]);
  assert.equal((await get(`${key}/files/${linked.mine.id}`)).status, 404);
  assert.equal(await drop(key, linked.mine.id, 'x'), 403);
  assert.equal(await drop(key, linked.mine.id, linked.mine.key), 200);
  const own = ok(await as.manager('POST', `/api/clients/${id}/provided/links`, { url: 'https://example.com/ours' }));
  assert.deepEqual([own.provided[0].url, own.assets], ['https://example.com/ours', []]);
  assert.equal((await as.mia('POST', `/api/clients/${id}/provided/links`, { url: 'https://example.com/ours' })).status, 403);
  ok(await as.manager('DELETE', `/api/assets/${own.provided[0].id}`));

  // Programs, also behind a trick in the name, empty files and too big ones stay out, and leave nothing behind.
  const before = onDisk();
  for (const name of ['setup.exe', 'setup.EXE ', 'setup.exe.', 'fdp\u202eexe.bat', 'a.lnk']) assert.equal((await send(`/share/${key}/files`, name)).status, 400, name);
  assert.equal((await send(`/share/${key}/files`, 'empty.pdf', {}, '')).status, 400);
  assert.equal((await send(`/share/${'0'.repeat(64)}/files`, 'a.pdf')).status, 404);
  assert.equal(onDisk(), before);

  // Only with the key that came with it, on the right hub.
  assert.equal(await drop(key, brief, 'x'), 403);
  assert.equal(await drop(key, brief, null), 403);
  assert.equal(await drop(key, mine.id, 'x'), 403);
  assert.equal(await drop(otherKey, mine.id, mine.key), 404);

  // Hidden from the client goes for the file and for what the log says about it.
  ok(await as.manager('PATCH', `/api/assets/${brief}`, { team_only: true }));
  assert.ok(!(await get(key)).text.includes('Brief.pdf'));
  assert.equal((await get(`${key}/files/${brief}`)).status, 404);

  // The team can close the door, and hide the log.
  await share(id, { adds: false, log: false });
  const shut = JSON.parse((await get(key)).text);
  assert.deepEqual([shut.adds, shut.log, shut.provided.length], [false, [], 1]);
  assert.equal((await send(`/share/${key}/files`, 'b.pdf')).status, 403);
  assert.equal((await post(`${key}/links`, { url: 'https://example.com/a' })).status, 403);
  assert.equal(await drop(key, mine.id, mine.key), 403);
  assert.equal((await share(id, { adds: true, log: true })).share, key);

  assert.equal(await drop(key, mine.id, mine.key), 200);
  assert.equal(onDisk(), before - 1);
  const after = ok(await as.manager('GET', `/api/clients/${id}`));
  assert.deepEqual(after.log.map((l) => [l.by?.name ?? null, l.action, l.name, l.here]).slice(0, 1), [[null, 'remove', 'Logo.pdf', false]]);
  assert.equal((await as.mia('PUT', `/api/clients/${id}/share`, { adds: true })).status, 403);

  // There is an end to how many files a client can add.
  ok(await as.manager('DELETE', '/api/assets/' + brief));
  for (let i = 0; i < 500; i++) db.run("INSERT INTO assets (project_id, name, bytes, provided, added_at, take_back) VALUES (?, 'x', 1, 1, '2017', 'k')", id);
  assert.equal((await send(`/share/${key}/files`, 'one more.pdf')).status, 409);
});

test('the link of a client shows only what is meant for the client', async () => {
  const look = async (key, path = '') => { const r = await fetch(`${base}/api/share/${key}${path}`); return { status: r.status, text: await r.text() }; };
  const { id } = ok(await as.manager('POST', '/api/clients', { name: 'Shared one' }));
  const other = ok(await as.manager('POST', '/api/clients', { name: 'Other client' }));
  const send = async (page, kind, name) => {
    const cookie = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'manager', password: PW }) })).headers.get('set-cookie').split(';')[0];
    const r = await fetch(`${base}/api/projects/${page}/${kind}`, { method: 'POST', headers: { cookie, 'content-type': 'application/octet-stream', 'x-file-name': name }, body: `inside ${name}` });
    assert.equal(r.status, 200);
    return r.json();
  };
  const meeting = async (name, words, photo) => {
    const m = ok(await as.manager('POST', `/api/clients/${id}/meetings`, { day: '2017-02-05' }));
    ok(await as.manager('PATCH', `/api/projects/${m.id}`, { name, members: [ids.mia] }));
    const { file } = await send(m.id, 'photos', photo);
    ok(await as.manager('PUT', `/api/projects/${m.id}/body`, { rev: 0, body: [{ t: 'p', s: [{ x: words }, { x: '@mia', m: `u${ids.mia} @mia` }] }, { t: 'photos', s: [], p: [{ f: file, w: 5, h: 5 }] }] }));
    ok(await as.mia('POST', `/api/projects/${m.id}/comments`, { text: 'SECRET comment' }));
    return { id: m.id, file };
  };
  const open = await meeting('Open call', 'Public words', 'a.png');
  const closed = await meeting('SECRET call', 'SECRET words', 'b.png');
  ok(await as.manager('PATCH', `/api/projects/${closed.id}`, { team_only: true }));
  const p = await project({ name: 'Open film', start: '2017-02-01', end: '2017-02-20', client_id: id, budget: 987654, members: [ids.mia], master: 'https://example.com/SECRET' });
  ok(await as.manager('PUT', `/api/projects/${p.id}/body`, { rev: 0, body: [{ t: 'p', s: [{ x: 'SECRET brief' }] }] }));
  await project({ name: 'SECRET sub', start: '2017-02-01', end: '2017-02-02', parent_id: p.id, team_only: true });
  await project({ name: 'Open part', start: '2017-02-03', end: '2017-02-04', parent_id: p.id });
  await project({ name: 'SECRET film', start: '2017-02-01', end: '2017-02-02', client_id: id, team_only: true });
  ok(await as.manager('PATCH', `/api/projects/${(await project({ name: 'SECRET old', start: '2017-02-01', end: '2017-02-02', client_id: id })).id}`, { archived: true }));
  ok(await as.manager('POST', `/api/projects/${id}/links`, { url: 'https://example.com/open', name: 'Open link' }));
  const withLink = ok(await as.manager('POST', `/api/projects/${id}/links`, { url: 'https://example.com/x', name: 'SECRET link' }));
  const openFile = (await send(id, 'files', 'open.pdf')).assets.at(-1);
  const withFile = await send(id, 'files', 'SECRET.pdf');
  for (const a of [withLink.assets.at(-1), withFile.assets.at(-1)]) ok(await as.manager('PATCH', `/api/assets/${a.id}`, { team_only: true }));
  const foreign = (await send(other.id, 'files', 'SECRET other.pdf')).assets[0];

  // Only leads and up can turn it on, and members don't see it.
  assert.equal((await as.mia('PUT', `/api/clients/${id}/share`, { on: true })).status, 403);
  const { share } = ok(await as.manager('PUT', `/api/clients/${id}/share`, { on: true }));
  assert.match(share, /^[0-9a-f]{64}$/);
  assert.equal(ok(await as.manager('PUT', `/api/clients/${id}/share`, { on: true })).share, share);
  assert.ok(!JSON.stringify(ok(await as.mia('GET', `/api/clients/${id}`))).includes(share));
  assert.ok(!JSON.stringify(ok(await as.manager('GET', `/api/projects/${id}`))).includes(share));

  const seen = await look(share);
  assert.equal(seen.status, 200);
  assert.ok(!/SECRET|987654|members|comment|lead_id|"m":/.test(seen.text), seen.text);
  const hub = JSON.parse(seen.text);
  assert.deepEqual([hub.links.map((x) => x.name), hub.files, hub.projects.map((x) => x.name), hub.meetings.map((x) => x.name)],
    [['Open link'], undefined, ['Open film'], ['Open call']]);
  assert.deepEqual(Object.keys(hub.projects[0]).sort(), ['end', 'icon', 'name', 'stage', 'start', 'subs']);
  assert.deepEqual(hub.projects[0].subs, [{ name: 'Open part', icon: '', stage: 'not_started', start: '2017-02-03', end: '2017-02-04' }]);
  assert.equal((await look(share, `/photos/${open.file}`)).text, 'inside a.png');
  for (const path of [`/files/${withFile.assets.at(-1).id}`, `/files/${foreign.id}`, `/photos/${closed.file}`, `/photos/${foreign.id}`]) assert.equal((await look(share, path)).status, 404, path);

  // The link opens nothing else, and nothing can be sent with it.
  for (const path of ['/api/projects', `/api/clients/${id}`, `/api/files/${openFile.id}`, `/api/photos/${open.file}`]) assert.equal((await fetch(base + path)).status, 401, path);
  assert.equal((await fetch(`${base}/api/share/${share}`, { method: 'PUT' })).status, 405);
  assert.equal((await fetch(`${base}/client`)).status, 200);
  for (const key of ['x', 'null', '0'.repeat(64)]) assert.equal((await look(key)).status, 404);

  // Off means off, for files too, and the next link is another one. In the Trash it is off as well.
  ok(await as.manager('PUT', `/api/clients/${id}/share`, { on: false }));
  assert.equal((await look(share)).status, 404);
  const again = ok(await as.manager('PUT', `/api/clients/${id}/share`, { on: true })).share;
  assert.notEqual(again, share);
  ok(await as.manager('DELETE', `/api/projects/${id}`));
  assert.equal((await look(again)).status, 404);
  ok(await as.manager('DELETE', `/api/projects/${other.id}`));
  for (const x of [id, other.id]) ok(await as.owner('DELETE', `/api/trash/${x}`)); // with every file they had
});

test('pages can hold pages, move, and go to the Trash with what is inside them', async () => {
  const { id } = ok(await as.manager('POST', '/api/clients', { name: 'Paged' }));
  const other = ok(await as.manager('POST', '/api/clients', { name: 'Not here' }));
  const add = async (name, parent_id = null, to = id) => ok(await as.manager('POST', `/api/clients/${to}/pages`, { name, parent_id })).id;
  const [a, b] = [await add('A'), await add('B')];
  const a1 = await add('A1', a);
  const a2 = await add('A2', a1);
  const list = async () => ok(await as.mia('GET', `/api/clients/${id}/pages`)).map((p) => `${p.name}<${p.parent_id ?? ''}`);
  assert.deepEqual((await list()).sort(), ['A<', `A1<${a}`, `A2<${a1}`, 'B<'].sort());

  // Members read, and only leads and up change things.
  assert.equal(ok(await as.mia('GET', `/api/projects/${a1}`)).kind, 'page');
  assert.equal((await as.mia('POST', `/api/clients/${id}/pages`, {})).status, 403);
  assert.equal((await as.mia('PUT', `/api/pages/${a}/place`, { parent_id: b })).status, 403);
  assert.equal((await as.mia('PATCH', `/api/projects/${a}`, { name: 'x' })).status, 403);

  // A page can't go inside itself, or to another client.
  const foreign = await add('F', null, other.id);
  for (const parent_id of [a, a1, a2, foreign, id]) assert.notEqual((await as.manager('PUT', `/api/pages/${a}/place`, { parent_id })).status, 200, String(parent_id));
  ok(await as.manager('PUT', `/api/pages/${b}/place`, { parent_id: null, before: a }));
  assert.deepEqual((await list()).filter((x) => x.endsWith('<')), ['B<', 'A<']);
  ok(await as.manager('PUT', `/api/pages/${a}/place`, { parent_id: b }));

  // A page line in a text keeps its place.
  ok(await as.manager('PUT', `/api/projects/${id}/body`, { rev: 0, body: [{ t: 'page', id: a, s: [{ x: 'junk' }] }] }));
  assert.deepEqual(ok(await as.mia('GET', `/api/projects/${id}`)).body.filter((x) => x.t === 'page').map((x) => [x.id, x.s]), [[a, []]]);

  // They are not projects: not on the timeline, not in reports or Earnings.
  for (const path of ['/api/projects', '/api/earnings/all', '/api/earnings/months']) assert.ok(!JSON.stringify(ok(await as.owner('GET', path))).includes('"A1"'), path);

  // The Trash takes and gives back the whole branch.
  ok(await as.manager('DELETE', `/api/projects/${a}`));
  assert.deepEqual(await list(), ['B<']);
  assert.equal((await as.mia('GET', `/api/projects/${a2}`)).status, 404);
  ok(await as.manager('POST', `/api/projects/${a}/restore`));
  assert.equal((await list()).length, 4);
  ok(await as.manager('DELETE', `/api/projects/${id}`));
  assert.equal((await as.mia('GET', `/api/projects/${a2}`)).status, 404);
  ok(await as.manager('POST', `/api/projects/${id}/restore`));
  assert.equal((await list()).length, 4);
  for (const x of [id, other.id]) { ok(await as.manager('DELETE', `/api/projects/${x}`)); ok(await as.owner('DELETE', `/api/trash/${x}`)); }
  assert.equal(db.get("SELECT COUNT(*) n FROM projects WHERE kind='page'").n, 0);
});

test('a monthly report of a client is the same numbers as reports and Earnings', async () => {
  const { id } = ok(await as.manager('POST', '/api/clients', { name: 'Monthly' }));
  const p = await project({ name: 'Monthly film', start: '2016-03-01', end: '2016-03-20', client_id: id, members: [ids.mia], budget: 5000 });
  await project({ name: 'Someone else', start: '2016-03-01', end: '2016-03-20', members: [ids.mia], budget: 100 });
  const m = ok(await as.manager('POST', `/api/clients/${id}/meetings`, { day: '2016-03-05' }));
  assert.equal(ok(await as.manager('PATCH', `/api/projects/${m.id}`, { time: 1.5 })).time, 1.5);
  for (const time of [-1, 25, 'x']) assert.equal((await as.manager('PATCH', `/api/projects/${m.id}`, { time })).status, 400);
  assert.equal(ok(await as.mia('GET', `/api/clients/${id}`)).meetings[0].time, 1.5);
  ok(await as.manager('PUT', `/api/reports/${ids.mia}/2016-03/hours`, { project_id: p.id, hours: 10 }));
  const report = ok(await as.owner('GET', `/api/reports/${ids.mia}/2016-03`)).rows.find((r) => r.id === p.id || r.project_id === p.id);

  const at = `/api/clients/${id}/months/2016-03`;
  const month = ok(await as.owner('GET', at));
  assert.deepEqual([month.projects.map((x) => x.name), month.meetings, month.projects[0].hours], [['Monthly film'], 1.5, 10]);
  assert.deepEqual([month.projects[0].people[0].hours, month.projects[0].people[0].price], [10, report.price]);
  const { money } = month.projects[0];
  assert.deepEqual([money.budget, money.people, money.profit], [500000, report.price, 500000 - report.price]);
  const row = ok(await as.owner('GET', `/api/clients/${id}/months`)).find((x) => x.month === '2016-03');
  assert.deepEqual([row.hours, row.meetings, row.money.budget, row.money.profit], [10, 1.5, 500000, 500000 - report.price]);

  // Budgets and profit are for the owner. A member sees their own hours and nobody's money but theirs.
  for (const who of [as.manager, as.mia]) {
    for (const path of [at, `/api/clients/${id}/months`]) assert.ok(!/500000|"profit"|"budget":\d/.test(JSON.stringify(ok(await who('GET', path)))), path);
  }
  for (const path of [`/api/clients/${id}/months/2016-13`, `/api/clients/${id}/months/x`]) assert.notEqual((await as.owner('GET', path)).status, 200);

  // The page of a month: one each, made by leads and up, hidden from the client at first.
  assert.equal((await as.mia('POST', `/api/clients/${id}/months`, { month: '2016-03' })).status, 403);
  const page = ok(await as.manager('POST', `/api/clients/${id}/months`, { month: '2016-03' }));
  assert.equal(ok(await as.owner('POST', `/api/clients/${id}/months`, { month: '2016-03' })).id, page.id);
  assert.deepEqual([page.kind, page.team_only, page.hours_shared], ['report', true, false]);
  ok(await as.manager('PUT', `/api/projects/${page.id}/body`, { rev: 0, body: [{ t: 'p', s: [{ x: 'We drew a lot' }] }] }));

  // The client's link: hidden, then the text, then the hours too. Never money or people.
  const { share } = ok(await as.manager('PUT', `/api/clients/${id}/share`, { on: true }));
  const seen = async () => { const r = await (await fetch(`${base}/api/share/${share}`)).text(); assert.ok(!/500000|Mia|price|budget|profit|cents/i.test(r), r); return JSON.parse(r).reports; };
  assert.deepEqual(await seen(), []);
  ok(await as.manager('PATCH', `/api/projects/${page.id}`, { team_only: false }));
  assert.deepEqual((await seen()).map((r) => [r.body[0].s[0].x, r.work ?? null]), [['We drew a lot', null]]);
  ok(await as.manager('PATCH', `/api/projects/${page.id}`, { hours_shared: true }));
  assert.deepEqual((await seen())[0].work, { projects: [{ name: 'Monthly film', icon: '', hours: 10 }], meetings: 1.5 });

  // Pages on the link: a hidden one takes the ones inside it along.
  const add = async (name, parent_id) => ok(await as.manager('POST', `/api/clients/${id}/pages`, { name, parent_id })).id;
  const open = await add('Open page');
  await add('Inside open', open);
  const shut = await add('SECRET page');
  await add('SECRET inside', shut);
  ok(await as.manager('PATCH', `/api/projects/${shut}`, { team_only: true }));
  ok(await as.manager('PUT', `/api/projects/${open}/body`, { rev: 0, body: [{ t: 'page', id: shut, s: [] }] }));
  const text = await (await fetch(`${base}/api/share/${share}`)).text();
  assert.ok(!/SECRET/.test(text), text);
  assert.deepEqual(JSON.parse(text).pages.map((x) => x.name).sort(), ['Inside open', 'Open page']);

  // Client view gives the team exactly what the link gives, also while it is off.
  const preview = async () => ok(await as.manager('GET', `/api/clients/${id}/preview`));
  assert.deepEqual(await preview(), { ...JSON.parse(text), link_on: true });
  ok(await as.manager('PUT', `/api/clients/${id}/share`, { on: false }));
  assert.deepEqual(await preview(), { ...JSON.parse(text), link_on: false });
  assert.equal((await as.mia('GET', `/api/clients/${id}/preview`)).status, 403);

  ok(await as.manager('DELETE', `/api/projects/${id}`));
  ok(await as.owner('DELETE', `/api/trash/${id}`));
  assert.equal(db.get("SELECT COUNT(*) n FROM projects WHERE kind='report'").n, 0);
});

test('a project in Earnings opens its calculation, and numbers written by hand stay until it is bound', async () => {
  const open = async (p, who = as.owner) => ok(await who('GET', `/api/quotes/${ok(await who('POST', `/api/projects/${p.id}/quote`)).id}`));
  const listed = async (q) => ok(await as.owner('GET', '/api/quotes')).quotes.some((x) => x.id === q.id);
  const dates = { start: '2014-03-01', end: '2014-03-20' };
  const p = await project({ name: 'Never calculated', ...dates });
  assert.equal((await as.mia('POST', `/api/projects/${p.id}/quote`)).status, 403);
  const q = await open(p);
  assert.deepEqual([q.name, q.project.id, q.project.on, (await open(p)).id, await listed(q)], ['Never calculated', p.id, true, q.id, false]);
  ok(await as.owner('PUT', `/api/quotes/${q.id}`, { rev: q.rev, name: q.name, data: { ...q.data, tax: 0, lines: [{ user_id: ids.mia, hours: 1000, sell: 5000, rate: 2000 }] } }));
  const earned = async (x) => ok(await as.owner('GET', '/api/earnings/2014-03')).projects.find((y) => y.id === x.id);
  assert.deepEqual([(await earned(p)).budget, (await earned(p)).people, await listed(q)], [50000, 20000, true]);

  const byHand = await project({ name: 'By hand', ...dates });
  ok(await as.owner('PUT', `/api/projects/${byHand.id}/budget`, { budget: 700, month: '2014-03' }));
  const other = await open(byHand);
  assert.equal(other.project.on, false);
  ok(await as.owner('PUT', `/api/quotes/${other.id}`, { rev: other.rev, name: other.name, data: { ...other.data, lines: [{ user_id: ids.mia, hours: 100, sell: 5000, rate: 2000 }] } }));
  assert.deepEqual([(await earned(byHand)).budget, (await earned(byHand)).people], [70000, 0]);

  // A manager opens one without binding it.
  assert.equal((await open(await project({ name: 'Opened by a manager', ...dates }), as.manager)).project.on, undefined);
});
test('a client has a row for the months its projects count in, and moving the end moves the numbers', async () => {
  const { id: c } = ok(await as.manager('POST', '/api/clients', { name: 'Ahead' }));
  const [y, n] = new Date().toISOString().split('-').map(Number);
  const m = (by) => new Date(Date.UTC(y, n - 1 + by, 1)).toISOString().slice(0, 7);
  const months = async () => ok(await as.owner('GET', `/api/clients/${c}/months`)).map((x) => x.month);
  assert.deepEqual(await months(), [m(0)]); // nothing yet

  // Paid once and ending next month: only there, also with a report of this month that was just opened.
  const film = await project({ name: 'Ahead film', start: `${m(0)}-20`, end: `${m(1)}-01`, client_id: c });
  await project({ name: 'Ahead brand', start: `${m(1)}-02`, end: `${m(1)}-13`, client_id: c });
  const page = ok(await as.manager('POST', `/api/clients/${c}/months`, { month: m(0) }));
  assert.deepEqual(await months(), [m(1)]);
  assert.deepEqual(ok(await as.owner('GET', `/api/clients/${c}/months/${m(1)}`)).projects.map((x) => x.name), ['Ahead film', 'Ahead brand']);
  ok(await as.manager('PUT', `/api/projects/${page.id}/body`, { rev: 0, body: [{ t: 'p', s: [{ x: 'Started' }] }] }));
  assert.deepEqual(await months(), [m(1), m(0)]);

  // Paid monthly and not started: its first month.
  const app = await project({ name: 'Ahead app', start: `${m(3)}-01`, end: `${m(6)}-10`, client_id: c });
  ok(await as.owner('PUT', `/api/projects/${app.id}/money`, { monthly: true }));
  assert.deepEqual(await months(), [m(3), m(1), m(0)]);

  // Back to paid once, the price and hours of its calculation go to the month it ends.
  const one = ok(await as.owner('GET', `/api/quotes/${ok(await as.owner('POST', `/api/projects/${app.id}/quote`, { month: m(3) })).id}`));
  ok(await as.owner('PUT', `/api/quotes/${one.id}`, { rev: one.rev, name: one.name, data: { ...one.data, lines: [{ user_id: ids.mia, hours: 500, sell: 5000, rate: 2000 }] } }));
  const paid = async () => ok(await as.owner('GET', `/api/clients/${c}/months`)).filter((x) => x.money.budget).map((x) => [x.month, x.money.budget, x.hours]);
  const [[from, price]] = await paid();
  assert.deepEqual([from, price > 0], [m(3), true]);
  ok(await as.owner('PUT', `/api/projects/${app.id}/money`, { monthly: false }));
  assert.deepEqual(await paid(), [[m(6), price, 5]]);
  ok(await as.owner('POST', `/api/quotes/${one.id}/clear`));
  ok(await as.owner('PUT', `/api/projects/${app.id}/money`, { monthly: true }));

  // The hours and costs of a calculation follow the end of its project.
  const q = ok(await as.owner('GET', `/api/quotes/${ok(await as.owner('POST', `/api/projects/${film.id}/quote`)).id}`));
  const write = (rev, hours, who = as.owner) => who('PUT', `/api/quotes/${q.id}`, { rev, name: q.name, data: { ...q.data, lines: [{ user_id: ids.mia, hours, sell: 5000, rate: 2000 }], extras: [{ name: 'Fonts', cents: 700 }] } });
  ok(await write(q.rev, 1000));
  const at = () => [db.all('SELECT month, hundredths FROM hours WHERE project_id=?', film.id), db.all('SELECT month, cents FROM costs WHERE project_id=?', film.id)].map((r) => r.map(Object.values));
  assert.deepEqual(at(), [[[m(1), 1000]], [[m(1), 700]]]);
  ok(await as.manager('PATCH', `/api/projects/${film.id}`, { end: `${m(2)}-05` }));
  assert.deepEqual(at(), [[[m(2), 1000]], [[m(2), 700]]]);
  assert.deepEqual(await months(), [m(3), m(2), m(1), m(0)]);
  // What a lead changed in the calculation is not in reports until an owner says so, so a new date does not put it there.
  ok(await write(q.rev + 1, 3000, as.manager));
  ok(await as.manager('PATCH', `/api/projects/${film.id}`, { end: `${m(1)}-05` }));
  assert.deepEqual(at(), [[[m(2), 1000]], [[m(2), 700]]]);
  // Somebody who was paid keeps what they were paid for.
  ok(await write(q.rev + 2, 1000));
  assert.deepEqual(at()[0], [[m(1), 1000]]);
  ok(await as.owner('PUT', `/api/projects/${film.id}/money`, { status: 'paid' }));
  db.run("INSERT INTO report_lines (user_id, month, project_id, status) VALUES (?,?,?,'paid') ON CONFLICT (user_id, month, project_id) DO UPDATE SET status='paid'", ids.mia, m(1), film.id);
  ok(await as.manager('PATCH', `/api/projects/${film.id}`, { end: `${m(2)}-05` }));
  assert.deepEqual(at()[0], [[m(1), 1000]]);
  for (const t of ['hours', 'costs', 'report_lines']) db.run(`DELETE FROM ${t} WHERE project_id=?`, film.id);
  for (const x of ok(await as.owner('GET', `/api/clients/${c}`)).projects) ok(await as.owner('DELETE', `/api/projects/${x.id}`));
  ok(await as.owner('DELETE', `/api/projects/${c}`));
});

test('a month of a client is one invoice, and every project in it has a price of its own each month', async () => {
  const { id: c } = ok(await as.manager('POST', '/api/clients', { name: 'Invoiced' }));
  const dates = { start: '2013-01-10', end: '2013-04-20', client_id: c };
  const [app, site] = [await project({ name: 'App', ...dates }), await project({ name: 'Site', ...dates })];
  for (const p of [app, site]) ok(await as.owner('PUT', `/api/projects/${p.id}/money`, { monthly: true }));
  const film = await project({ name: 'Film', ...dates, end: '2013-02-20' });
  const open = async (p, m, who = as.owner) => ok(await who('GET', `/api/quotes/${ok(await who('POST', `/api/projects/${p.id}/quote`, { month: m })).id}`));
  const write = async (q, hours, tax = 0) => ok(await as.owner('PUT', `/api/quotes/${q.id}`, { rev: q.rev, name: q.name, data: { ...q.data, tax, lines: [{ user_id: ids.mia, hours, sell: 5000, rate: 2000 }] } }));
  const earned = async (m) => ok(await as.owner('GET', `/api/earnings/${m}`));
  const invoice = async (m) => (await earned(m)).invoices.find((x) => x.client === c);
  const row = async (p, m) => (await earned(m)).projects.find((x) => x.id === p.id);
  assert.equal((await as.mia('POST', `/api/projects/${app.id}/quote`, { month: '2013-02' })).status, 403);
  assert.equal((await as.owner('POST', `/api/projects/${app.id}/quote`, { month: '2013-05' })).status, 400); // it doesn't run then

  // Two months of one project are two calculations, and neither changes the other.
  const feb = await open(app, '2013-02');
  assert.deepEqual([feb.project.on, feb.project.month, feb.project.for_month, feb.project.client, feb.project.inside, (await open(app, '2013-02')).id], [true, '2013-02', '2013-02', 'Invoiced', true, feb.id]);
  await write(feb, 1000, 10);
  const mar = await open(app, '2013-03');
  assert.notEqual(mar.id, feb.id);
  assert.deepEqual([mar.project.on, mar.data.lines, (await row(app, '2013-03')).budget, (await row(app, '2013-01')).budget], [true, [], 0, 0]);
  await write(mar, 200, 0);
  let x = await row(app, '2013-02');
  assert.deepEqual([x.budget, x.people, x.tax, x.profit], [50000, 20000, 5000, 25000]);
  x = await row(app, '2013-03');
  assert.deepEqual([x.budget, x.people, x.tax, (await row(app, '2013-04')).budget], [10000, 4000, 0, 0]);
  await write(ok(await as.owner('GET', `/api/quotes/${feb.id}`)), 1100, 10);
  assert.deepEqual([(await row(app, '2013-02')).budget, (await row(app, '2013-03')).budget], [55000, 10000]);
  const hours = async (m) => ok(await as.owner('GET', `/api/reports/${ids.mia}/${m}`)).rows.filter((r) => ['App', 'Site', 'Film'].includes(r.name)).map((r) => [r.name, r.hours]);
  assert.deepEqual([await hours('2013-02'), await hours('2013-03')], [[['App', 11]], [['App', 2]]]);

  // The invoice adds up its projects and the other work.
  await write(await open(site, '2013-02'), 100);
  await write(await open(film, '2013-02'), 300);
  await write(ok(await as.owner('GET', `/api/quotes/${ok(await as.owner('POST', `/api/clients/${c}/months/2013-02/quote`)).id}`)), 400);
  const whole = await earned('2013-02');
  x = await invoice('2013-02');
  assert.deepEqual([x.name, x.budget, x.people, x.tax, x.profit, x.status], ['Invoiced', 95000, 38000, 5500, 51500, 'unfinished']);
  assert.equal(whole.totals.budget, whole.projects.reduce((s, p) => s + p.budget, 0)); // nothing is counted twice
  assert.deepEqual(whole.projects.filter((p) => p.client === c).map((p) => !!p.other).sort(), [false, false, false, true]);
  const seen = ok(await as.owner('GET', `/api/clients/${c}/months/2013-02`));
  assert.deepEqual([seen.projects.reduce((s, p) => s + p.money.budget, 0), seen.invoice.status], [95000, 'unfinished']);
  assert.ok(!/"invoice"|"methods"|95000/.test(JSON.stringify(ok(await as.manager('GET', `/api/clients/${c}/months/2013-02`)))));

  // One status and method for the whole invoice, only in that month. What is paid stays as it is.
  assert.equal((await as.manager('PUT', `/api/clients/${c}/months/2013-02/money`, { status: 'paid' })).status, 403);
  ok(await as.owner('PUT', `/api/clients/${c}/months/2013-02/money`, { status: 'paid', method: 'FOP' }));
  assert.deepEqual([(await invoice('2013-02')).status, (await invoice('2013-02')).method, (await invoice('2013-03')).status, (await invoice('2013-03')).method], ['paid', 'FOP', 'unfinished', '']);
  await write(ok(await as.owner('GET', `/api/quotes/${feb.id}`)), 5000, 10);
  assert.equal((await row(app, '2013-02')).budget, 55000);
  ok(await as.owner('PUT', `/api/clients/${c}/months/2013-02/money`, { status: 'unfinished' }));

  // Deleting the numbers of one month leaves the others, and it can't become paid once while it has several.
  assert.equal((await as.owner('PUT', `/api/projects/${app.id}/money`, { monthly: false })).status, 409);
  ok(await as.owner('POST', `/api/quotes/${feb.id}/clear`));
  x = await row(app, '2013-02');
  assert.deepEqual([x.budget, x.people, x.tax, (await row(app, '2013-03')).budget], [0, 0, 0, 10000]);

  // A budget someone typed stays until the calculation is bound.
  ok(await as.owner('PUT', `/api/projects/${site.id}/budget`, { budget: 700, month: '2013-04' }));
  const april = await open(site, '2013-04');
  assert.equal(april.project.on, false);
  await write(april, 100);
  assert.equal((await row(site, '2013-04')).budget, 70000);
  ok(await as.owner('PUT', `/api/clients/${c}/months/2013-02/money`, { method: '' }));
  ok(await as.manager('DELETE', `/api/projects/${c}`));
  ok(await as.owner('DELETE', `/api/trash/${c}`));
});
test('a month of a client is calculated like a project, and is in no list of projects', async () => {
  const { id } = ok(await as.manager('POST', '/api/clients', { name: 'Calculated' }));
  const [m, at] = ['2015-02', `/api/clients/${id}/months/2015-02`];
  assert.equal((await as.mia('POST', `${at}/quote`)).status, 403);
  const { id: q } = ok(await as.owner('POST', `${at}/quote`));
  assert.equal(ok(await as.manager('POST', `${at}/quote`)).id, q); // one for each month
  const open = ok(await as.owner('GET', `/api/quotes/${q}`));
  assert.deepEqual([open.name, open.project.on, open.project.month, open.project.client_id, open.project.for_month], ['Calculated - February 2015', true, m, id, m]);
  const listed = async () => ok(await as.owner('GET', '/api/quotes')).quotes.some((x) => x.id === q);
  const earned = async () => ok(await as.owner('GET', `/api/earnings/${m}`)).projects.find((x) => x.id === open.project.id);
  assert.deepEqual([await listed(), await earned(), ok(await as.owner('GET', '/api/earnings/months')).some((x) => x.month === m)], [false, undefined, false]); // only opened

  const lines = [{ user_id: ids.mia, hours: 1000, sell: 5000, rate: 2000 }];
  ok(await as.owner('PUT', `/api/quotes/${q}`, { rev: open.rev, name: open.name, data: { ...open.data, lines, tax: 0 } }));
  const row = ok(await as.owner('GET', `/api/reports/${ids.mia}/${m}`)).rows[0];
  assert.deepEqual([row.name, row.hours, row.price], ['Calculated - February 2015', 10, 20000]);
  const e = await earned();
  assert.deepEqual([e.budget, e.people, e.profit, await listed()], [50000, 20000, 30000, true]);
  const [p] = ok(await as.owner('GET', at)).projects;
  assert.deepEqual([p.calculated, p.hours, p.money.budget], [true, 10, 50000]);
  assert.ok(!/50000|"budget":\d/.test(JSON.stringify(ok(await as.manager('GET', at)))));
  const total = ok(await as.owner('GET', `/api/clients/${id}/months`)).find((x) => x.month === m);
  assert.deepEqual([total.hours, total.money.budget, total.money.profit], [10, 50000, 30000]);

  // Not on the timeline, not among the client's projects, and behind the link only as work, without its price.
  for (const path of ['/api/projects', `/api/clients/${id}`]) assert.ok(!JSON.stringify(ok(await as.owner('GET', path))).includes('Calculated - '), path);
  const report = ok(await as.manager('POST', `/api/clients/${id}/months`, { month: m }));
  ok(await as.manager('PATCH', `/api/projects/${report.id}`, { team_only: false, hours_shared: true }));
  const { share } = ok(await as.manager('PUT', `/api/clients/${id}/share`, { on: true }));
  const seen = await (await fetch(`${base}/api/share/${share}`)).json();
  assert.deepEqual([seen.projects, seen.reports[0].work.projects], [[], [{ name: 'Work', icon: '', hours: 10 }]]);
  assert.ok(!/50000|Calculated - /.test(JSON.stringify(seen)));

  // It is named after the client, and Delete numbers takes everything back.
  ok(await as.manager('PATCH', `/api/projects/${id}`, { name: 'Renamed' }));
  assert.deepEqual([(await earned()).name, ok(await as.owner('GET', `/api/quotes/${q}`)).name], ['Renamed - February 2015', 'Renamed - February 2015']);
  ok(await as.owner('POST', `/api/quotes/${q}/clear`));
  assert.equal(await earned(), undefined);
  const again = ok(await as.owner('GET', `/api/quotes/${ok(await as.owner('POST', `${at}/quote`)).id}`));
  assert.deepEqual([again.project.id, again.project.on, again.data.lines], [open.project.id, true, []]);

  // What a manager opened first and filled in waits for an owner.
  const first = ok(await as.manager('GET', `/api/quotes/${ok(await as.manager('POST', `/api/clients/${id}/months/2015-03/quote`)).id}`));
  ok(await as.manager('PUT', `/api/quotes/${first.id}`, { rev: first.rev, name: first.name, data: { ...first.data, lines: [{ user_id: ids.mia, hours: 100, sell: null }] } }));
  ok(await as.owner('POST', `/api/clients/${id}/months/2015-03/quote`));
  assert.equal(ok(await as.owner('GET', `/api/quotes/${first.id}`)).project.on, false);
  ok(await as.manager('DELETE', `/api/projects/${id}`));
  ok(await as.owner('DELETE', `/api/trash/${id}`));
});

test('a report shows the icon chosen for a project', async () => {
  const p = await project({ name: 'Iconic', start: '2018-05-01', end: '2018-05-20', icon: 'i:target:red', members: [ids.mia] });
  const path = `/api/reports/${ids.mia}/2018-05`;
  const { added } = ok(await as.owner('POST', `${path}/extras`, {}));
  const icons = async () => { const r = ok(await as.owner('GET', path)); return [...r.rows, ...r.extras].map((x) => x.icon); };
  assert.deepEqual(await icons(), ['i:target:red', '']);
  ok(await as.owner('PATCH', `${path}/extras/${added}`, { project_id: p.id }));
  assert.equal((await icons())[1], 'i:target:red');
});

test('projects keep the place they are dragged to', async () => {
  const make = (name, start, more = {}) => project({ name, start, end: '2019-12-30', ...more });
  const [a, b, c] = [await make('Row A', '2019-01-01'), await make('Row B', '2019-02-01'), await make('Row C', '2019-03-01')];
  const order = async (find) => ok(await as.owner('GET', '/api/projects')).filter(find).map((p) => p.name.at(-1)).join('');
  const mine = (p) => /^Row .$/.test(p.name);
  const put = (p, by, after, who = as.manager) => who('PUT', `/api/projects/${p.id}/place`, { by: by.id, after });
  assert.equal(await order(mine), 'ABC');
  ok(await put(c, a, false));
  assert.equal(await order(mine), 'CAB');
  ok(await put(c, a, true));
  assert.equal(await order(mine), 'ACB');
  await make('Row D', '2018-01-01'); // a new one comes last
  assert.equal(await order(mine), 'ACBD');
  const [x, y] = [await make('Sub X', '2019-01-01', { parent_id: a.id }), await make('Sub Y', '2019-02-01', { parent_id: a.id })];
  ok(await put(y, x, false));
  assert.equal(await order((p) => p.parent_id === a.id), 'YX');
  assert.equal((await put(x, b, true)).status, 400);
  assert.equal((await put(b, b, true)).status, 400);
  assert.equal((await put(b, a, true, as.mia)).status, 403);
  assert.equal(await order(mine), 'ACBD');
});

test('a client is one big project on the timeline, with its projects inside', async () => {
  const { id: c } = ok(await as.manager('POST', '/api/clients', { name: 'Grouped' }));
  const line = async (who = as.owner) => ok(await who('GET', '/api/timeline'));
  assert.ok(!(await line()).top.includes(c)); // nothing in it yet
  const dates = { start: '2012-01-10', end: '2012-01-20' };
  const [a, b, own] = [await project({ name: 'In one', ...dates, client_id: c }), await project({ name: 'In two', ...dates, client_id: c }), await project({ name: 'On its own', ...dates })];
  const now = await line(as.mia);
  assert.deepEqual([a.id, b.id, own.id, c].map((id) => now.top.includes(id)), [false, false, true, true]);
  assert.deepEqual(now.clients.find((x) => x.id === c), { id: c, name: 'Grouped', icon: '', tint: '', from_day: null, to_day: null });
  assert.ok(!/budget|rate/.test(JSON.stringify(now)));

  // A client moves among the projects, and its own projects only among each other.
  const put = (p, by, after, who = as.manager) => who('PUT', `/api/projects/${p}/place`, { by, after });
  ok(await put(c, own.id, false));
  let { top } = await line();
  assert.equal(top.indexOf(c), top.indexOf(own.id) - 1);
  ok(await put(own.id, c, false));
  ({ top } = await line());
  assert.equal(top.indexOf(own.id), top.indexOf(c) - 1);
  ok(await put(b.id, a.id, false));
  assert.deepEqual((await line()).projects.filter((p) => p.client_id === c).map((p) => p.name), ['In two', 'In one']);
  for (const [p, by] of [[a.id, own.id], [own.id, a.id], [a.id, c], [c, b.id]]) assert.equal((await put(p, by, true)).status, 400);
  assert.equal((await put(c, own.id, true, as.mia)).status, 403);

  // Edges pulled out by hand.
  const span = (body, who = as.manager) => who('PUT', `/api/clients/${c}/span`, body);
  const edges = async () => { const x = (await line()).clients.find((y) => y.id === c); return [x.from_day, x.to_day]; };
  ok(await span({ to_day: '2012-03-01' }));
  ok(await span({ from_day: '2012-01-01' }));
  assert.deepEqual(await edges(), ['2012-01-01', '2012-03-01']);
  ok(await span({ to_day: null }));
  assert.deepEqual(await edges(), ['2012-01-01', null]);
  assert.equal((await span({ to_day: 'soon' })).status, 400);
  assert.equal((await span({ to_day: null }, as.mia)).status, 403);
  assert.equal((await as.manager('PUT', `/api/clients/${a.id}/span`, { to_day: null })).status, 404);

  // In the Trash the client is gone, and its projects stand on their own.
  ok(await as.manager('DELETE', `/api/projects/${c}`));
  ({ top } = await line());
  assert.deepEqual([c, a.id, b.id].map((id) => top.includes(id)), [false, true, true]);
  ok(await as.owner('DELETE', `/api/trash/${c}`));
  for (const p of [a, b, own]) ok(await as.owner('DELETE', `/api/projects/${p.id}`));
});

test('a lead can do exactly what a manager can', async () => {
  for (const key of ['lead', 'boss']) {
    ids[key] = ok(await as.owner('POST', '/api/users', { name: key, login: key, password: PW, role: key === 'lead' ? 'lead' : 'manager', rate: 25 })).id;
    as[key] = client();
    ok(await as[key]('POST', '/api/login', { login: key, password: PW }));
  }
  assert.equal(ok(await as.lead('GET', '/api/me')).me.role, 'lead');
  const p = await project({ name: 'Shared', start: '2022-01-01', end: '2022-01-20', members: [ids.mia] });
  const all = async (who, own, colleague) => {
    const answers = [];
    for (const [method, path, body] of [
      ['GET', '/api/users'], ['POST', '/api/users', {}], ['PATCH', `/api/users/${ids.mia}`, { role: 'owner' }],
      ['PATCH', `/api/projects/${p.id}`, { stage: 'in_review' }], ['PUT', `/api/projects/${p.id}/budget`, { budget: 5 }], ['PUT', `/api/projects/${p.id}/money`, { monthly: true }],
      ['POST', `/api/projects/${p.id}/links`, { url: 'https://a.test' }], ['GET', `/api/projects/${p.id}/costs`],
      ['POST', '/api/costs', { label: 'x', amount: 1, project_id: null, month: '2022-01' }],
      ['GET', '/api/earnings/months'], ['GET', '/api/earnings/2022-01'], ['GET', '/api/subscriptions'], ['GET', '/api/payroll/2022-01'],
      ...[ids.mia, own, colleague, ids.owner].flatMap((id) => [
        ['GET', `/api/reports/${id}/2022-01`], ['PUT', `/api/reports/${id}/2022-01/rate`, { rate: 30 }], ['PUT', `/api/reports/${id}/2022-01/payment`, { payment: 'x' }],
        ['PUT', `/api/reports/${id}/2022-01/hours`, { project_id: p.id, hours: 2 }], ['POST', `/api/reports/${id}/months`, { month: '2022-02' }]]),
    ]) answers.push([method, path.replace(`/${own}/`, '/me/').replace(`/${colleague}/`, '/colleague/'), (await who(method, path, body)).status]);
    return answers;
  };
  const [lead, manager] = [await all(as.lead, ids.lead, ids.boss), await all(as.boss, ids.boss, ids.lead)];
  assert.deepEqual(lead, manager);
  const got = (path, method = 'GET') => lead.find(([m, x]) => m === method && x === path)[2];
  assert.deepEqual([got('/api/earnings/months'), got(`/api/projects/${p.id}`, 'PATCH'), got('/api/reports/me/2022-01/rate', 'PUT'), got('/api/reports/colleague/2022-01/rate', 'PUT'), got(`/api/reports/${ids.mia}/2022-01/rate`, 'PUT')], [403, 200, 403, 403, 200]);
  assert.equal((await as.owner('PATCH', `/api/users/${ids.lead}`, { role: 'chief' })).status, 400);
  ok(await as.owner('PUT', `/api/reports/${ids.mia}/2022-01/hours`, { project_id: p.id, hours: 0 }));
  ok(await as.owner('PUT', `/api/reports/${ids.mia}/2022-01/rate`, { rate: 25 }));
  for (const key of ['lead', 'boss']) ok(await as.owner('PATCH', `/api/users/${ids[key]}`, { active: false }));
});

test('a tagged project appears once or in every month, by how the client pays, and hours become a price', async () => {
  const p = await project({ name: 'Launch film', start: '2026-09-29', end: '2026-11-21', members: [ids.mia] });
  const shown = () => Promise.all(['2026-08', '2026-09', '2026-10', '2026-11', '2026-12'].map(async (m) => {
    const r = ok(await as.mia('GET', `/api/reports/${ids.mia}/${m}`));
    assert.ok(!JSON.stringify(r).includes('monthly'));
    return r.rows.some((x) => x.project_id === p.id) ? 'row' : r.running.some((x) => x.id === p.id) ? 'later' : '';
  }));
  assert.deepEqual(await shown(), ['', 'later', 'later', 'row', '']);
  ok(await as.owner('PUT', `/api/projects/${p.id}/money`, { monthly: true }));
  assert.deepEqual(await shown(), ['', 'row', 'row', 'row', '']);
  const r = ok(await as.manager('PUT', `/api/reports/${ids.mia}/2026-10/hours`, { project_id: p.id, hours: 26 }));
  assert.equal(r.rows.find((x) => x.project_id === p.id).price, 65000);
  const x = ok(await as.manager('POST', `/api/reports/${ids.mia}/2026-10/extras`, { label: 'Figma', amount: 40 }));
  assert.equal(x.total, 69000);
});

test('tagging on a subtask puts the main project in the report', async () => {
  const p = await project({ start: '2026-03-01', end: '2026-05-30' });
  await project({ parent_id: p.id, start: '2026-04-02', end: '2026-04-03', members: [ids.other] });
  const at = async (m) => ok(await as.other('GET', `/api/reports/${ids.other}/${m}`));
  assert.deepEqual([(await at('2026-04')).running[0].id, (await at('2026-04')).rows.length, (await at('2026-05')).rows[0].project_id], [p.id, 0, p.id]);
  assert.ok(ok(await as.other('GET', `/api/reports/${ids.other}/months`)).some((m) => m.month === '2026-05'));
  ok(await as.owner('PUT', `/api/projects/${p.id}/money`, { monthly: true }));
  assert.deepEqual([(await at('2026-04')).rows[0].project_id, (await at('2026-05')).rows.length], [p.id, 0]);
});

test('the task lead has the project in the report like the makers', async () => {
  const report = async (m) => ok(await as.owner('GET', `/api/reports/${ids.mia}/${m}`));
  const p = await project({ start: '2034-03-01', end: '2034-05-10' });
  ok(await as.manager('PATCH', `/api/projects/${p.id}`, { lead_id: ids.mia, members: [] }));
  assert.deepEqual((await report('2034-05')).rows.map((x) => x.project_id), [p.id]);
  assert.deepEqual((await report('2034-04')).running.map((x) => x.id), [p.id]);
  assert.ok(ok(await as.mia('GET', `/api/reports/${ids.mia}/months`)).some((x) => x.month === '2034-05'));
  // Lead and maker at once is still one row, and leading a sub-item brings in the main project.
  ok(await as.manager('PATCH', `/api/projects/${p.id}`, { members: [ids.mia] }));
  assert.equal((await report('2034-05')).rows.length, 1);
  ok(await as.manager('PATCH', `/api/projects/${p.id}`, { lead_id: null, members: [] }));
  assert.equal((await report('2034-05')).rows.length, 0);
  const kid = await project({ start: '2034-03-01', end: '2034-04-10', parent_id: p.id });
  ok(await as.manager('PATCH', `/api/projects/${kid.id}`, { lead_id: ids.mia, members: [] }));
  assert.deepEqual((await report('2034-05')).rows.map((x) => x.project_id), [p.id]);
  ok(await as.owner('DELETE', `/api/projects/${p.id}`));
});

test('hours survive untagging, and unrelated projects are refused', async () => {
  const p = await project({ start: '2026-06-01', end: '2026-06-02', members: [ids.mia] });
  const url = `/api/reports/${ids.mia}/2026-06/hours`;
  ok(await as.owner('PUT', url, { project_id: p.id, hours: 1.5 }));
  ok(await as.owner('PATCH', `/api/projects/${p.id}`, { members: [] }));
  assert.equal(ok(await as.owner('GET', `/api/reports/${ids.mia}/2026-06`)).total, 3750);
  const q = await project({ start: '2026-06-01', end: '2026-06-02' });
  assert.equal((await as.owner('PUT', url, { project_id: q.id, hours: 1 })).status, 400);
  assert.equal((await as.owner('DELETE', `/api/projects/${p.id}`)).status, 409);
  assert.equal((await as.owner('DELETE', `/api/projects/${q.id}`)).status, 200);
});

test('paid months are locked and keep their old rate', async () => {
  const p = await project({ start: '2026-01-01', end: '2026-02-20', members: [ids.mia] });
  const url = (m) => `/api/reports/${ids.mia}/${m}`;
  for (const m of ['2026-01', '2026-02']) ok(await as.owner('PUT', `${url(m)}/hours`, { project_id: p.id, hours: 10 }));
  assert.equal((await as.manager('PUT', `${url('2026-02')}/paid`, { paid: true })).status, 403);
  ok(await as.owner('PUT', `${url('2026-02')}/paid`, { paid: true }));
  ok(await as.owner('PUT', `${url('2026-01')}/rate`, { rate: 30 }));
  assert.equal(ok(await as.owner('GET', url('2026-01'))).total, 30000);
  assert.equal(ok(await as.owner('GET', url('2026-02'))).total, 25000);
  assert.equal(ok(await as.owner('GET', url('2025-12'))).rate, 2500);
  for (const [path, body] of [['hours', { project_id: p.id, hours: 1 }], ['rate', { rate: 1 }], ['payment', { payment: 'x' }]]) {
    assert.equal((await as.owner('PUT', `${url('2026-02')}/${path}`, body)).status, 409, path);
  }
  assert.equal((await as.owner('POST', `${url('2026-02')}/extras`, { label: 'x', amount: 1 })).status, 409);
  await project({ start: '2026-02-01', end: '2026-02-02', members: [ids.mia] });
  assert.equal(ok(await as.owner('GET', url('2026-02'))).rows.length, 1);
});

test('roles only reach what they should', async () => {
  const p = await project({ budget: 5000 });
  const expect = async (who, method, path, status, body) =>
    assert.equal((await as[who](method, path, body)).status, status, `${who} ${method} ${path}`);
  const m = '2026-11';
  for (const who of ['mia', 'manager']) {
    assert.ok(ok(await as[who]('GET', '/api/projects')).every((x) => !('budget' in x)));
    assert.ok(!('budget' in ok(await as[who]('GET', `/api/projects/${p.id}`))));
    await expect(who, 'PUT', `/api/projects/${p.id}/budget`, 403, { budget: 1 });
  }
  assert.ok(!('budget' in ok(await as.manager('PATCH', `/api/projects/${p.id}`, { budget: 1 }))));
  assert.equal(ok(await as.owner('GET', '/api/earnings/all')).projects.find((x) => x.id === p.id).budget, 500000);
  assert.ok(ok(await as.mia('GET', '/api/users')).every((x) => !('login' in x) && !('rate' in x) && !('last_seen' in x)));
  assert.ok(ok(await as.manager('GET', '/api/users')).every((x) => !('login' in x) && !('rate' in x) && 'last_seen' in x));
  assert.equal(ok(await as.owner('GET', '/api/users')).find((x) => x.id === ids.mia).login, 'mia');
  await expect('mia', 'PATCH', `/api/projects/${p.id}`, 403, { stage: 'done' });
  await expect('mia', 'GET', `/api/reports/${ids.other}/${m}`, 403);
  await expect('mia', 'GET', `/api/reports/${ids.other}/months`, 403);
  await expect('mia', 'POST', `/api/reports/${ids.other}/${m}/comments`, 403, { text: 'x' });
  await expect('mia', 'POST', `/api/reports/${ids.mia}/months`, 403, { month: m });
  await expect('mia', 'PUT', `/api/reports/${ids.mia}/${m}/line`, 403, { project_id: p.id, price: 5 });
  await expect('manager', 'POST', `/api/reports/${ids.manager}/${m}/extras`, 403, { label: 'x', amount: 5 });
  await expect('mia', 'GET', `/api/projects/${p.id}/costs`, 403);
  await expect('mia', 'PUT', `/api/reports/${ids.mia}/${m}/rate`, 403, { rate: 999 });
  await expect('manager', 'GET', `/api/reports/${ids.manager}/${m}`, 200);
  await expect('manager', 'PUT', `/api/reports/${ids.manager}/${m}/rate`, 403, { rate: 999 });
  await expect('manager', 'GET', `/api/reports/${ids.owner}/${m}`, 403);
  await expect('manager', 'GET', '/api/earnings/all', 403);
  await expect('mia', 'POST', '/api/users', 403, {});
  for (const role of ['lead', 'manager', 'owner']) await expect('manager', 'POST', '/api/users', 403, { name: 'x', login: 'x', password: PW, role });
  await expect('manager', 'PATCH', `/api/users/${ids.mia}`, 403, { password: PW });
  await expect('manager', 'PATCH', `/api/users/${ids.manager}`, 403, { role: 'owner' });
  await expect('manager', 'POST', '/api/costs', 403, { label: 'rent', amount: 1, month: m });
  await expect('owner', 'PATCH', `/api/users/${ids.owner}`, 409, { role: 'member' });
  assert.deepEqual(ok(await as.mia('GET', `/api/payroll/${m}`)).map((r) => r.user.id), [ids.mia]);
  assert.equal((await client()('GET', '/api/projects')).status, 401);
});

test('profit is budget minus people minus extra costs', async () => {
  const p = await project({ start: '2030-01-10', end: '2030-02-10', budget: 2000, stage: 'done', members: [ids.other] });
  const q = await project({ start: '2030-02-01', end: '2030-02-05', budget: 500, stage: 'in_progress' });
  const f = await project({ start: '2030-02-01', end: '2030-02-05', budget: 300, stage: 'frozen' });
  ok(await as.owner('PUT', `/api/reports/${ids.other}/2030-01/hours`, { project_id: p.id, hours: 10 }));
  ok(await as.owner('PUT', `/api/reports/${ids.other}/2030-02/hours`, { project_id: p.id, hours: 2 }));
  ok(await as.owner('POST', `/api/reports/${ids.other}/2030-02/extras`, { label: 'Font', amount: 20, project_id: p.id }));
  ok(await as.owner('POST', `/api/reports/${ids.other}/2030-02/extras`, { label: 'Figma', amount: 40 }));
  ok(await as.manager('POST', '/api/costs', { label: 'Assets', amount: 80, project_id: p.id, month: '2030-02' }));
  ok(await as.owner('POST', '/api/costs', { label: 'Rent', amount: 60, month: '2030-02' }));
  const e = ok(await as.owner('GET', '/api/earnings/2030-02'));
  const row = e.projects.find((x) => x.id === p.id);
  assert.deepEqual([row.people, row.extra, row.profit], [30000, 10000, 160000]);
  assert.equal(e.totals.studio, 10000);
  assert.equal(e.totals.profit, 230000);
  assert.ok(q.id && f.id);
  // A project counts once, in the month it ends, and is only mentioned in the months before.
  const jan = ok(await as.owner('GET', '/api/earnings/2030-01'));
  assert.deepEqual([jan.projects.length, jan.running.map((x) => x.id)], [0, [p.id]]);
  assert.equal(e.running.length, 0);
  const list = ok(await as.owner('GET', '/api/earnings/months'));
  const { month: _, ...feb } = list.find((x) => x.month === '2030-02');
  assert.deepEqual(feb, { budget: 280000, people: 30000, tax: 0, extra: 20000, profit: 230000, can_remove: false });
  assert.equal(list.find((x) => x.month === '2030-01').profit, 0);

  assert.deepEqual([row.method, row.status], ['', 'unfinished']);
  ok(await as.owner('PUT', `/api/projects/${p.id}/money`, { method: 'Crypto' }));
  ok(await as.owner('PUT', `/api/projects/${p.id}/money`, { status: 'paid' }));
  assert.equal((await as.owner('PUT', `/api/projects/${p.id}/money`, { status: 'late' })).status, 400);
  const again = ok(await as.owner('GET', '/api/earnings/2030-02'));
  assert.deepEqual([again.projects.find((x) => x.id === p.id).method, again.projects.find((x) => x.id === p.id).status, again.methods], ['Crypto', 'paid', ['Crypto']]);
  for (const [method, path, body] of [['PUT', `/api/projects/${p.id}/money`, { status: 'paid' }], ['GET', '/api/earnings/months'], ['POST', '/api/earnings/2030-02/comments', { text: 'x' }]]) {
    assert.equal((await as.manager(method, path, body)).status, 403, path);
  }
  assert.ok(!JSON.stringify(ok(await as.manager('GET', `/api/projects/${p.id}`))).includes('Crypto'));
  assert.ok(ok(await as.owner('POST', '/api/earnings/months', { month: '2031-05' }))[0].can_remove);
  assert.notEqual(ok(await as.owner('DELETE', '/api/earnings/months/2031-05'))[0].month, '2031-05');
  ok(await as.owner('POST', '/api/earnings/2030-02/comments', { text: 'Invoice sent' }));
  const [c] = ok(await as.owner('GET', '/api/earnings/2030-02')).comments;
  assert.equal(c.text, 'Invoice sent');
  ok(await as.owner('DELETE', `/api/earning-comments/${c.id}`));
});

test('a month is listed only when it has a project or was added by hand', async () => {
  const list = async () => ok(await as.owner('GET', '/api/earnings/months')).filter((x) => x.month.startsWith('2024'));
  const { id } = ok(await as.owner('POST', '/api/subscriptions', {}));
  ok(await as.owner('PATCH', `/api/subscriptions/${id}`, { price: 10, start: '2024-01-01', end: '2024-06' }));
  ok(await as.owner('POST', '/api/costs', { label: 'Rent', amount: 7, month: '2024-02' }));
  ok(await as.owner('POST', '/api/earnings/2024-02/comments', { text: 'x' }));
  assert.deepEqual(await list(), []);
  const p = await project({ start: '2024-03-20', end: '2024-04-05', budget: 100 });
  assert.deepEqual((await list()).map((x) => [x.month, x.extra, x.profit]), [['2024-04', 1000, 9000], ['2024-03', 1000, -1000]]);
  const year = ok(await as.owner('GET', '/api/earnings/2024'));
  assert.deepEqual([year.totals.subscriptions, year.totals.studio, year.totals.profit], [2000, 0, 8000]);
  ok(await as.owner('POST', '/api/earnings/months', { month: '2024-02' }));
  assert.deepEqual((await list()).map((x) => [x.month, x.extra, x.can_remove]), [['2024-04', 1000, false], ['2024-03', 1000, false], ['2024-02', 1700, true]]);
  ok(await as.owner('DELETE', '/api/earnings/months/2024-02'));
  ok(await as.owner('DELETE', `/api/projects/${p.id}`));
  assert.deepEqual(await list(), []);
  ok(await as.owner('DELETE', `/api/subscriptions/${id}`));
});

test('subscriptions count in every month they are paid', async () => {
  const now = new Date();
  const ago = (n) => { const d = new Date(now.getFullYear(), now.getMonth() - n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const totals = async (m) => ok(await as.owner('GET', `/api/earnings/${m}`)).totals;
  const row = async (m) => ok(await as.owner('GET', '/api/earnings/months')).find((x) => x.month === m);
  await project({ start: `${ago(0)}-01`, end: `${ago(0)}-02` });
  const [was, wasRow, wasAll] = [await totals(ago(1)), await row(ago(0)), await totals('all')];
  assert.equal(was.subscriptions, 0);
  const { id } = ok(await as.owner('POST', '/api/subscriptions', {}));
  const url = `/api/subscriptions/${id}`;
  const paid = async () => Promise.all([4, 3, 1, 0, -1].map(async (n) => (await totals(ago(n))).subscriptions));
  ok(await as.owner('PATCH', url, { name: 'Adobe', price: 60 }));
  assert.deepEqual(await paid(), [0, 0, 0, 0, 0]); // no start date yet
  assert.equal(ok(await as.owner('GET', '/api/subscriptions'))[0].paid, false);
  ok(await as.owner('PATCH', url, { start: `${ago(0)}-05` }));
  assert.deepEqual(await paid(), [0, 0, 0, 6000, 6000]);
  ok(await as.owner('PATCH', url, { start: `${ago(3)}-05` }));
  assert.deepEqual(await paid(), [0, 6000, 6000, 6000, 6000]);
  ok(await as.owner('PATCH', url, { price: 75 })); // from this month on
  assert.deepEqual(await paid(), [0, 6000, 6000, 7500, 7500]);
  assert.deepEqual([(await totals(ago(1))).profit, (await row(ago(0))).profit, (await row(ago(0))).extra], [was.profit - 6000, wasRow.profit - 7500, wasRow.extra + 7500]);
  const months = ok(await as.owner('GET', '/api/earnings/months'));
  const sum = months.filter((m) => m.month >= ago(0)).length * 7500 + months.filter((m) => m.month >= ago(3) && m.month < ago(0)).length * 6000;
  assert.equal((await totals('all')).profit, wasAll.profit - sum);
  ok(await as.owner('PATCH', url, { end: ago(1) }));
  assert.deepEqual(await paid(), [0, 6000, 6000, 0, 0]);
  assert.deepEqual(ok(await as.owner('GET', '/api/subscriptions')), [{ id, name: 'Adobe', start: ago(3), end: ago(1), day: 5, every: 1, renews: null, paid: false, cents: 6000 }]);
  ok(await as.owner('PATCH', url, { every: 3, end: null }));
  assert.deepEqual(await paid(), [0, 6000, 0, 7500, 0]);
  ok(await as.owner('PATCH', url, { every: 12 }));
  assert.deepEqual(await paid(), [0, 6000, 0, 0, 0]);
  assert.equal((await as.owner('PATCH', url, { every: 0 })).status, 400);
  ok(await as.owner('PATCH', url, { every: 1, end: ago(1) }));
  ok(await as.owner('PATCH', url, { start: `${ago(3)}-22` }));
  assert.deepEqual([ok(await as.owner('GET', '/api/subscriptions'))[0].day, await paid()], [22, [0, 6000, 6000, 0, 0]]);
  assert.equal((await as.owner('PATCH', url, { start: '2026-02-31' })).status, 400);
  assert.equal((await as.owner('PATCH', url, { start: ago(0) })).status, 400);
  assert.equal((await as.owner('PATCH', url, { price: -1 })).status, 400);
  assert.equal((await as.manager('GET', '/api/subscriptions')).status, 403);
  assert.equal((await as.manager('PATCH', url, { price: 1 })).status, 403);
  // A renewal date of one's own. Months that were paid before stay, and it counts on from that date.
  const list = async () => ok(await as.owner('GET', '/api/subscriptions'))[0];
  const ahead = async () => Promise.all([-1, -2, -3, -5].map(async (n) => (await totals(ago(n))).subscriptions));
  ok(await as.owner('PATCH', url, { start: `${ago(3)}-01`, every: 1, end: null }));
  const [past, before] = [(await paid()).slice(0, 3), await ahead()];
  assert.equal(before.filter(Boolean).length, 4);
  ok(await as.owner('PATCH', url, { renews: `${ago(-2)}-10` }));
  assert.deepEqual([(await paid()).slice(0, 3), (await ahead()).map(Boolean), (await list()).renews], [past, [false, true, true, true], `${ago(-2)}-10`]);
  ok(await as.owner('PATCH', url, { every: 3 }));
  assert.deepEqual((await ahead()).map(Boolean), [false, true, false, true]);
  assert.equal((await as.owner('PATCH', url, { renews: `${ago(1)}-10` })).status, 400);
  assert.equal((await as.owner('PATCH', url, { renews: 'soon' })).status, 400);
  ok(await as.owner('PATCH', url, { every: 1, renews: null }));
  assert.deepEqual([await ahead(), (await list()).renews], [before, null]);
  ok(await as.owner('DELETE', url));
  assert.deepEqual(await paid(), [0, 0, 0, 0, 0]);
});

test('everyone has subscriptions of their own that nobody else sees or pays for', async () => {
  const month = new Date().toLocaleDateString('sv').slice(0, 7);
  await project({ start: `${month}-01`, end: `${month}-02` });
  const money = async () => [ok(await as.owner('GET', `/api/earnings/${month}`)).totals, ok(await as.mia('GET', `/api/reports/${ids.mia}/${month}`))];
  const before = await money();
  const mine = async (who) => ok(await who('GET', '/api/my/subscriptions'));
  const { id } = ok(await as.mia('POST', '/api/my/subscriptions', {}));
  const url = `/api/my/subscriptions/${id}`;
  ok(await as.mia('PATCH', url, { name: 'Music', price: 5 }));
  assert.equal((await mine(as.mia))[0].paid, false);
  ok(await as.mia('PATCH', url, { start: `${month}-01` }));
  assert.deepEqual(await mine(as.mia), [{ id, name: 'Music', start: month, end: null, day: 1, every: 1, renews: null, paid: true, cents: 500 }]);
  assert.deepEqual(await money(), before);
  for (const who of [as.owner, as.manager]) {
    assert.deepEqual(await mine(who), []);
    assert.equal((await who('PATCH', url, { price: 1 })).status, 404);
    assert.equal((await who('DELETE', url, {})).status, 404);
  }
  assert.deepEqual(ok(await as.owner('GET', '/api/subscriptions')), []);
  assert.equal((await as.owner('PATCH', `/api/subscriptions/${id}`, { price: 1 })).status, 404);
  assert.equal((await as.owner('DELETE', `/api/subscriptions/${id}`, {})).status, 404);
  const studio = ok(await as.owner('POST', '/api/subscriptions', {})).id;
  assert.equal((await as.mia('PATCH', `/api/my/subscriptions/${studio}`, { price: 1 })).status, 404);
  assert.equal((await as.owner('PATCH', `/api/my/subscriptions/${studio}`, { price: 1 })).status, 404);
  ok(await as.owner('DELETE', `/api/subscriptions/${studio}`, {}));
  assert.equal((await as.mia('GET', '/api/subscriptions')).status, 403);
  ok(await as.mia('DELETE', url, {}));
  assert.deepEqual(await mine(as.mia), []);
});

test('people choose their own name and color, and managers can add members', async () => {
  const me = async (who) => ok(await who('GET', '/api/me')).me;
  const before = await me(as.mia);
  assert.equal(before.color, '');
  ok(await as.mia('PATCH', '/api/me', { color: '#12A594' }));
  ok(await as.mia('PATCH', '/api/me', { name: ' Mia B ', role: 'owner', active: false }));
  const now = await me(as.mia);
  assert.deepEqual([now.name, now.color, now.role, now.active], ['Mia B', '#12a594', 'member', true]);
  assert.equal(ok(await as.manager('GET', '/api/users')).find((u) => u.id === ids.mia).color, '#12a594');
  for (const bad of [{ color: 'red' }, { color: '#12a59' }, { color: 'url(x)' }, { color: null }, { name: ' ' }]) assert.equal((await as.mia('PATCH', '/api/me', bad)).status, 400);
  assert.equal((await client()('PATCH', '/api/me', { name: 'x' })).status, 401);
  ok(await as.mia('PATCH', '/api/me', { name: before.name }));
  const { id, role } = ok(await as.manager('POST', '/api/users', { name: 'New', login: 'new', password: PW, role: 'member', rate: 12 }));
  assert.equal(role, 'member');
  ok(await client()('POST', '/api/login', { login: 'new', password: PW }));
  ok(await as.owner('PATCH', `/api/users/${id}`, { active: false }));
});

test('cleaning the Trash deletes what was shown and nothing else', async () => {
  const { id: c } = ok(await as.manager('POST', '/api/clients', { name: 'Clean client' }));
  const make = async (name, more = {}) => (await project({ name, start: '2037-01-01', end: '2037-01-05', ...more })).id;
  const [a, back, later, live] = [await make('Clean A'), await make('Clean back'), await make('Clean later'), await make('Clean live', { client_id: c })];
  const sub = await make('Clean sub', { parent_id: a });
  const page = ok(await as.manager('POST', `/api/clients/${c}/pages`, { name: 'Clean page' })).id;
  for (const id of [sub, a, back, page, c]) ok(await as.manager('DELETE', `/api/projects/${id}`));
  const names = ok(await as.owner('GET', '/api/trash')).map((x) => x.name);
  assert.deepEqual(['Clean A', 'Clean back', 'Clean client', 'Clean page', 'Clean sub'].map((n) => names.includes(n)), [true, true, true, false, false]);
  const ids = [a, back, c];
  // Meanwhile one is restored and another one deleted.
  ok(await as.manager('POST', `/api/projects/${back}/restore`));
  ok(await as.manager('DELETE', `/api/projects/${later}`));
  for (const who of [as.manager, as.mia]) assert.equal((await who('POST', '/api/trash/clean', { ids })).status, 403);
  for (const bad of [undefined, 'all', ['1'], [null]]) assert.equal((await as.owner('POST', '/api/trash/clean', { ids: bad })).status, 400);
  assert.deepEqual(ok(await as.owner('POST', '/api/trash/clean', { ids: [...ids, live] })), { left: 0 });
  const there = (id) => !!db.get('SELECT 1 FROM projects WHERE id=?', id);
  assert.deepEqual([a, sub, c, page, back, later, live].map(there), [false, false, false, false, true, true, true]);
  assert.deepEqual({ ...db.get('SELECT client_id, trashed FROM projects WHERE id=?', live) }, { client_id: null, trashed: null });
  for (const id of [back, live]) ok(await as.manager('DELETE', `/api/projects/${id}`));
  ok(await as.owner('POST', '/api/trash/clean', { ids: [back, live, later] }));
});

test('deleted projects wait in the Trash, count nowhere, and come back whole', async () => {
  const p = await project({ name: 'Gone', start: '2036-01-01', end: '2036-02-20', budget: 700, members: [ids.mia] });
  const sub = await project({ name: 'Early', parent_id: p.id, start: '2036-01-02', end: '2036-01-03' });
  const sub2 = await project({ name: 'Late', parent_id: p.id, start: '2036-01-02', end: '2036-01-03' });
  ok(await as.manager('POST', `/api/projects/${p.id}/comments`, { text: `look @[mia](u${ids.mia})` }));
  ok(await as.manager('PUT', `/api/reports/${ids.mia}/2036-02/line`, { project_id: p.id, note: 'keep me' }));
  const see = async () => ({
    list: ok(await as.mia('GET', '/api/projects')).filter((x) => [p.id, sub.id, sub2.id].includes(x.id)).map((x) => x.id),
    card: (await as.mia('GET', `/api/projects/${p.id}`)).status,
    report: ok(await as.mia('GET', `/api/reports/${ids.mia}/2036-02`)).rows.map((x) => x.note),
    coming: ok(await as.mia('GET', `/api/reports/${ids.mia}/2036-01`)).running.length,
    months: ok(await as.mia('GET', `/api/reports/${ids.mia}/months`)).some((m) => m.month === '2036-02'),
    earned: ok(await as.owner('GET', '/api/earnings/2036-02')).totals.budget,
    later: ok(await as.owner('GET', '/api/earnings/2036-01')).running.length,
    earningMonth: ok(await as.owner('GET', '/api/earnings/months')).some((m) => m.month === '2036-02'),
    tagged: ok(await as.mia('GET', '/api/mentions')).filter((m) => m.place === `project/${p.id}`).length,
  });
  const trash = async () => ok(await as.manager('GET', '/api/trash')).filter((x) => [p.id, sub.id, sub2.id].includes(x.id));
  const before = await see();
  assert.deepEqual([before.report, before.coming, before.months, before.earned, before.later, before.earningMonth, before.tagged], [['keep me'], 1, true, 70000, 1, true, 1]);

  // One sub-item first, then the project with the other one.
  ok(await as.manager('DELETE', `/api/projects/${sub.id}`));
  assert.deepEqual((await trash()).map((x) => [x.name, x.parent, x.by_name, x.days_left]), [['Early', 'Gone', 'manager', 30]]);
  ok(await as.manager('DELETE', `/api/projects/${p.id}`));
  assert.deepEqual(await see(), { list: [], card: 404, report: [], coming: 0, months: false, earned: 0, later: 0, earningMonth: false, tagged: 0 });
  assert.deepEqual((await trash()).map((x) => [x.name, x.subs]), [['Gone', 1]]);
  assert.equal((await as.manager('GET', `/api/projects/${sub2.id}`)).status, 404);
  assert.equal((await as.manager('PATCH', `/api/projects/${p.id}`, { name: 'x' })).status, 404);
  assert.equal((await as.manager('POST', '/api/projects', { start: '2036-01-01', end: '2036-01-01', parent_id: p.id })).status, 404);
  assert.equal((await as.manager('POST', `/api/projects/${sub.id}/restore`)).status, 409);

  // Members can't look inside, and only owners can empty it.
  assert.equal((await as.mia('GET', '/api/trash')).status, 403);
  assert.equal((await as.mia('POST', `/api/projects/${p.id}/restore`)).status, 403);
  assert.equal((await as.manager('DELETE', `/api/trash/${p.id}`)).status, 403);

  ok(await as.manager('POST', `/api/projects/${p.id}/restore`));
  assert.deepEqual(await see(), { ...before, list: before.list.filter((x) => x !== sub.id) });
  ok(await as.manager('POST', `/api/projects/${sub.id}/restore`));
  assert.deepEqual(await see(), before);
  assert.equal((await as.manager('POST', `/api/projects/${p.id}/restore`)).status, 404);
  assert.equal((await as.owner('DELETE', `/api/trash/${p.id}`)).status, 404); // only what is in the Trash

  // After 30 days it goes by itself, not a day before.
  ok(await as.manager('DELETE', `/api/projects/${p.id}`));
  const age = (days) => db.run('UPDATE projects SET trashed=? WHERE id=?', new Date(Date.now() - days * 86_400_000).toISOString(), p.id);
  age(29.5);
  await server.emptyTrash();
  assert.equal((await trash())[0].days_left, 1);
  age(30.1);
  await server.emptyTrash();
  assert.equal(db.get('SELECT COUNT(*) AS n FROM projects WHERE id IN (?,?,?)', p.id, sub.id, sub2.id).n, 0);
});

test('the calculator prices people, and shows what the studio pays only to owners', async () => {
  const first = { margin: 40, hour: 0, eu: 1.3, usa: 1.7, tax: 7, rush: 25, sells: { [ids.mia]: 30 } };
  assert.equal((await as.mia('GET', '/api/quotes')).status, 403);
  assert.equal(ok(await as.owner('GET', '/api/quotes')).defaults.hour, 3200);
  assert.equal((await as.manager('PUT', '/api/quote-defaults', first)).status, 403);
  for (const bad of [{ tax: 100 }, { eu: 0 }, { sells: null }]) assert.equal((await as.owner('PUT', '/api/quote-defaults', { ...first, ...bad })).status, 400);
  assert.equal(ok(await as.owner('PUT', '/api/quote-defaults', first)).hour, 3200); // empty means the usual one
  const { presets } = ok(await as.manager('GET', '/api/quotes'));
  assert.deepEqual(presets, []); // it comes without any
  const base = ok(await as.owner('POST', '/api/quotes', {})).id;
  const blank = ok(await as.owner('GET', `/api/quotes/${base}`));
  ok(await as.owner('PUT', `/api/quotes/${base}`, { rev: blank.rev, name: 'Trailer', data: { ...blank.data, extras: ['Music', 'Render', 'Models'].map((name) => ({ name, cents: 0 })) } }));
  presets.push(ok(await as.owner('POST', '/api/quotes', { from: base, preset: true, name: 'Trailer' })));
  ok(await as.owner('DELETE', `/api/quotes/${base}`));

  const { id } = ok(await as.manager('POST', '/api/quotes', { from: presets[0].id }));
  const get = async (who) => ok(await who('GET', `/api/quotes/${id}`));
  const q = await get(as.manager);
  assert.deepEqual([q.name, q.data.lines, q.data.extras.length], ['Trailer', [], 3]);
  const sell = (x, u) => x.people.find((p) => p.id === u).sell;
  assert.deepEqual([sell(q, ids.mia), sell(q, ids.owner)], [3000, null]);

  // A manager saves without knowing what anyone costs, and can't set it either.
  const data = { ...q.data, market: 'USA', coef: 2.5, extras: [], lines: [{ user_id: ids.mia, hours: 4000, sell: 3000 }, { user_id: ids.owner, hours: 1000, sell: 4000, rate: 1 }] };
  const put = (who, body) => who('PUT', `/api/quotes/${id}`, { rev: 0, name: 'Launch film', data, ...body });
  const twice = [data.lines[0], data.lines[0]];
  for (const bad of [{ ...data, tax: 95 }, { ...data, coef: 0 }, { ...data, budget: -1 }, { ...data, lead: 'x' }, { ...data, market: 'Mars' }, { ...data, lines: twice }, { ...data, lines: [{ ...data.lines[0], hours: -1 }] }, { ...data, extras: [{ name: 1, cents: 1 }] }, null]) assert.equal((await put(as.manager, { data: bad })).status, 400);
  assert.equal((await put(as.mia)).status, 403);
  ok(await put(as.manager));
  assert.equal((await put(as.owner)).status, 409); // someone else was faster
  const seen = JSON.stringify([await get(as.manager), ok(await as.manager('GET', '/api/quotes'))]);
  assert.ok(!/"(rate|margin|keep)"/.test(seen));
  const hers = (await get(as.owner)).people.find((p) => p.id === ids.mia).rate;
  const rates = async () => (await get(as.owner)).data.lines.map((l) => l.rate);
  assert.ok(hers > 0);
  assert.equal((await rates())[0], hers);
  assert.notEqual((await rates())[1], 1);

  // An owner changes what someone costs here, and a manager's next save keeps it.
  ok(await put(as.owner, { rev: 1, data: { ...data, margin: 25, lines: [{ ...data.lines[0], rate: 1500 }, { ...data.lines[1], rate: 4000 }] } }));
  ok(await put(as.manager, { rev: 2, data: { ...data, extras: [{ name: 'Fonts', cents: 5000 }], rush_on: true, margin: 80 } }));
  assert.equal((await get(as.owner)).data.margin, 25);
  assert.deepEqual(await rates(), [1500, 4000]);
  const t = priceQuote((await get(as.owner)).data);
  assert.deepEqual([t.work, t.rush, t.price, t.tax, t.people], [400000, 100000, 505000, 35000, 100000]);
  assert.equal(t.keep, 500000 - 100000 - 35000);
  const { keep, share, tax, least, price } = priceQuote({ ...data, rush_on: false, extras: [], lines: [{ hours: 2000, rate: 1500, sell: 2200 }], coef: 1 });
  const extra = priceQuote({ ...data, rush_on: false, extras: [{ cents: 111233300 }], lines: [{ hours: 2000, rate: 1500, sell: 2200 }], coef: 1 });
  assert.deepEqual([extra.keep, extra.share, extra.tax, extra.least, extra.price], [keep, share, tax, least + 111233300, price + 111233300]);
  assert.deepEqual([keep, share], [10920, 25]);
  assert.equal(ok(await as.owner('GET', '/api/quotes')).quotes.find((x) => x.id === id).keep, t.keep);

  // A project from it. Its budget waits for an owner.
  const dates = { start: '2037-01-01', end: '2037-01-20' };
  const { project: made } = ok(await as.manager('POST', `/api/quotes/${id}/project`, dates));
  const p = ok(await as.manager('GET', `/api/projects/${made}`));
  assert.deepEqual([p.name, p.members.sort()], ['Launch film', [ids.owner, ids.mia].sort()]);
  const budget = async () => ok(await as.owner('GET', '/api/earnings/2037-01')).totals.budget;
  assert.equal(await budget(), 0);
  assert.deepEqual(Object.keys((await get(as.manager)).project).sort(), ['icon', 'id', 'name']);
  assert.equal((await as.manager('POST', `/api/quotes/${id}/project`, dates)).status, 409);
  assert.equal((await as.manager('GET', `/api/quotes/${id}/link/${made}`)).status, 403);
  assert.deepEqual(ok(await as.owner('GET', `/api/quotes/${id}/link/${made}`)).budget, { from: 0, to: 505000, monthly: false, same: false });
  assert.equal(ok(await as.owner('PUT', `/api/quotes/${id}/link`, { project_id: made, bind: true })).project.changes, false);
  assert.equal(await budget(), 505000);

  await as.owner('PUT', `/api/quotes/${id}/link`, { project_id: null });
  db.run('UPDATE quotes SET rev=3 WHERE id=?', id);

  // Without a typed price it follows the margin, and a manager sees the same price as an owner.
  ok(await put(as.owner, { rev: 3, data: { ...data, margin: 25, lines: [{ ...data.lines[0], sell: null, rate: 1500 }] } }));
  assert.equal((await get(as.manager)).data.lines[0].auto, 2000);
  assert.deepEqual([await get(as.manager), await get(as.owner)].map((x) => priceQuote(x.data).price), [200000, 200000]);
  ok(await put(as.owner, { rev: 4, data: { ...data, lines: data.lines.map((l) => ({ ...l, rate: 1500 })), margin: 25 } }));

  // A preset made of it holds no prices, and starts new ones with today's.
  const own = ok(await as.owner('POST', '/api/quotes', { from: id, preset: true, name: 'Film' })).id;
  assert.deepEqual(JSON.parse(db.get('SELECT data FROM quotes WHERE id=?', own).data).lines, [{ user_id: ids.mia, hours: 4000 }, { user_id: ids.owner, hours: 1000 }]);
  const again = ok(await as.owner('POST', '/api/quotes', { from: own })).id;
  assert.deepEqual(ok(await as.owner('GET', `/api/quotes/${again}`)).data.lines.map((l) => l.sell), [3000, null]);
  assert.equal((await as.manager('DELETE', `/api/quotes/${presets[0].id}`)).status, 403);
  for (const x of [own, again, id]) ok(await as.owner('DELETE', `/api/quotes/${x}`));
  assert.equal(ok(await as.manager('GET', `/api/projects/${made}`)).name, 'Launch film');
});

test('calculations are listed under the month their project counts in', async () => {
  const make = async (project) => {
    const { id } = ok(await as.owner('POST', '/api/quotes', {}));
    if (project) ok(await as.owner('PUT', `/api/quotes/${id}/link`, { project_id: project }));
    return id;
  };
  const add = async (name) => ok(await as.owner('POST', '/api/projects', { name, start: '2039-01-10', end: '2039-03-05', members: [] })).id;
  const [once, monthly] = [await add('Once'), await add('Every month')];
  ok(await as.owner('PUT', `/api/projects/${monthly}/money`, { monthly: true }));
  const made = [await make(once), await make(monthly), await make(null)];
  const { quotes } = ok(await as.manager('GET', '/api/quotes'));
  const months = quotes.map((q) => q.month);
  assert.deepEqual(months, [...months].sort().reverse());
  const now = quotes.find((q) => q.id === made[2]).created_at.slice(0, 7);
  assert.deepEqual(made.map((id) => quotes.find((q) => q.id === id).month), ['2039-03', '2039-01', now]);
  ok(await as.owner('PATCH', `/api/projects/${once}`, { end: '2039-04-02' }));
  assert.equal(ok(await as.owner('GET', '/api/quotes')).quotes.find((q) => q.id === made[0]).month, '2039-04');
  for (const id of made) ok(await as.owner('DELETE', `/api/quotes/${id}`));
  for (const id of [once, monthly]) ok(await as.owner('DELETE', `/api/projects/${id}`));
});

test('a calculation puts its numbers into reports and earnings', async () => {
  let id;
  const month = '2038-03';
  const make = async (name, end = '2038-03-20') => ok(await as.manager('POST', '/api/projects', { name, start: '2038-02-01', end, members: [] })).id;
  const [film, other] = [await make('Film'), await make('Other')];
  ({ id } = ok(await as.owner('POST', '/api/quotes', {})));
  let q = ok(await as.owner('GET', `/api/quotes/${id}`));
  const usual = q.people.find((u) => u.id === ids.mia).rate;
  const save = async (change, who = as.owner) => {
    q = ok(await who('GET', `/api/quotes/${id}`));
    q = ok(await who('PUT', `/api/quotes/${id}`, { rev: q.rev, name: q.name, data: { ...q.data, ...change } }));
    return q;
  };
  const taxed = async (project = film, m = month) => {
    const p = ok(await as.owner('GET', `/api/earnings/${m}`)).projects.find((x) => x.id === project);
    assert.equal(p.profit, p.budget - p.people - p.extra - p.tax);
    return p.tax;
  };
  const link = (project_id, who = as.owner) => who('PUT', `/api/quotes/${id}/link`, { project_id, bind: who === as.owner && !!project_id });
  const row = async (m = month, project = film) => ok(await as.owner('GET', `/api/reports/${ids.mia}/${m}`)).rows.find((r) => r.project_id === project);
  const earned = async (project = film, m = month) => {
    const p = ok(await as.owner('GET', `/api/earnings/${m}`)).projects.find((x) => x.id === project);
    return [p.budget, p.people, p.extra];
  };
  const line = (hours, rate = usual) => ({ user_id: ids.mia, hours, rate, sell: 5000 });
  await save({ lines: [line(2000)], extras: [{ name: 'Fonts', cents: 3000 }, { name: 'Music', cents: 4000 }] });
  assert.equal(await row(), undefined);

  // Looking changes nothing. A manager can choose the project, but only an owner puts the numbers in.
  const plan = ok(await as.owner('GET', `/api/quotes/${id}/link/${film}`));
  assert.deepEqual([plan.month, plan.hours.map((x) => [x.from, x.to]), plan.costs.length, plan.budget.to], [month, [[0, 2000]], 2, 107000]);
  assert.equal((await as.manager('PUT', `/api/quotes/${id}/link`, { project_id: film, bind: true })).status, 403);
  ok(await as.owner('PUT', `/api/quotes/${id}/link`, { project_id: film })); // chosen, but not bound yet
  assert.deepEqual([await row(), await earned()], [undefined, [0, 0, 0]]);
  ok(await link(film, as.manager));
  assert.deepEqual([await row(), await earned()], [undefined, [0, 0, 0]]);
  await save({ lines: [line(2100)] });
  assert.equal(await row(), undefined);
  await save({ lines: [line(2000)] });
  q = ok(await link(film));
  assert.deepEqual([q.name, q.project.on, q.project.changes], ['Film', true, false]);
  assert.deepEqual([(await row()).hours, (await row()).typed], [20, false]);
  assert.deepEqual(await earned(), [107000, usual * 20, 7000]);
  assert.ok(ok(await as.manager('GET', `/api/projects/${film}`)).members.includes(ids.mia));

  // Taxes are a cost too, from the price without extra costs.
  assert.equal(await taxed(), 7000);
  // From now on what an owner changes goes there too. A manager's changes wait.
  assert.equal((await save({ tax: 10 })).updated, true);
  assert.equal(await taxed(), 10000);
  assert.equal((await save({})).updated, false);
  await save({ tax: 7 });
  await save({ lines: [line(1000, usual + 500)], extras: [{ name: 'Music', cents: 4500 }] });
  assert.deepEqual([(await row()).hours, (await row()).typed], [10, true]);
  assert.deepEqual(await earned(), [54500, (usual + 500) * 10, 4500]);
  await save({ lines: [line(1500, usual)] }, as.manager);
  assert.equal((await row()).hours, 10);
  assert.equal(ok(await as.owner('GET', `/api/quotes/${id}`)).project.changes, true);
  await save({ lines: [line(1500)] });
  assert.deepEqual([(await row()).hours, (await row()).typed], [15, false]);

  // Corrected by hand, it stays until that person's hours change here. An empty calculation clears nothing.
  ok(await as.owner('PUT', `/api/reports/${ids.mia}/${month}/hours`, { project_id: film, hours: 17 }));
  await save({ extras: [] });
  assert.equal((await row()).hours, 17);
  await save({ lines: [line(0)] });
  assert.equal((await row()).hours, 17);
  assert.equal((await earned())[0], 75000);
  await save({ lines: [line(1600)] });
  assert.equal((await row()).hours, 16);

  // Hours in an earlier month are part of the same project.
  ok(await as.owner('PUT', `/api/reports/${ids.mia}/2038-02/hours`, { project_id: film, hours: 6 }));
  await save({ lines: [line(1800)] });
  assert.equal((await row()).hours, 12);
  ok(await as.owner('PUT', `/api/reports/${ids.mia}/2038-02/hours`, { project_id: film, hours: 0 }));

  // What is paid stays.
  ok(await as.owner('PUT', `/api/reports/${ids.mia}/${month}/paid`, { paid: true }));
  ok(await as.owner('PUT', `/api/projects/${film}/money`, { status: 'paid' }));
  const before = await earned();
  assert.deepEqual((await save({ lines: [line(3000)] })).project.paid.length, 2);
  assert.deepEqual([(await row()).hours, await earned()], [12, before]);
  ok(await as.owner('PUT', `/api/reports/${ids.mia}/${month}/paid`, { paid: false }));
  ok(await as.owner('PUT', `/api/projects/${film}/money`, { status: 'unfinished' }));
  await save({});
  assert.deepEqual([(await row()).hours, (await earned())[0]], [30, 150000]);

  // The end date moves to another month, and the hours follow without counting twice.
  ok(await as.manager('PATCH', `/api/projects/${film}`, { end: '2038-04-10' }));
  await save({ extras: [{ name: 'Fonts', cents: 1000 }] });
  assert.deepEqual([(await row('2038-04')).hours, await earned(film, '2038-04')], [30, [151000, usual * 30, 1000]]);
  assert.equal(db.get('SELECT COUNT(*) AS n FROM hours WHERE project_id=?', film).n, 1);

  // A budget that is too small: the owner gets what is left, as an amount. Others are paid as always.
  const tight = [line(1000), { user_id: ids.owner, hours: 4000, rate: 5000, sell: 7400 }];
  const mine = async () => ok(await as.owner('GET', `/api/reports/${ids.owner}/2038-04`)).rows.find((r) => r.project_id === film);
  const budget = usual * 10 + 50000;
  await save({ lines: tight, extras: [], tax: 0, budget });
  assert.deepEqual([(await row('2038-04')).hours, (await mine()).hours, (await mine()).price], [10, 0, 50000]);
  assert.deepEqual(await earned(film, '2038-04'), [budget, budget, 0]);
  assert.equal(ok(await as.owner('GET', '/api/quotes')).quotes.find((x) => x.id === id).keep, 0);
  await save({ budget: budget + 10000 });
  assert.equal((await mine()).price, 60000);
  await save({ budget: null });
  assert.deepEqual([(await mine()).hours, (await mine()).price], [40, 200000]);
  await save({ budget, lines: [line(3000), { ...tight[1], hours: 0 }], extras: [{ name: 'Fonts', cents: 1000 }] });
  await save({ budget: null, tax: 7 });
  assert.equal((await mine())?.price ?? 0, 0);

  // One calculation for a project. Choosing another one takes the numbers along.
  const second = ok(await as.owner('POST', '/api/quotes', {})).id;
  assert.equal((await as.owner('PUT', `/api/quotes/${second}/link`, { project_id: film })).status, 409);
  assert.equal((await link(other, as.manager)).status, 403);
  ok(await link(other));
  assert.deepEqual([await earned(film, '2038-04'), await earned(other)], [[151000, 0, 0], [151000, usual * 30, 1000]]);
  assert.deepEqual([await taxed(film, '2038-04'), await taxed(other)], [0, 10500]);
  ok(await link(null));
  assert.deepEqual([await earned(other), await taxed(other)], [[151000, 0, 0], 0]);

  // A client who pays monthly: this month's numbers, and earlier months stay as they were.
  ok(await as.owner('PUT', `/api/projects/${other}/money`, { monthly: true }));
  ok(await link(other));
  assert.deepEqual(await earned(other, '2038-02'), [151000, usual * 30, 1000]);
  ok(await as.owner('DELETE', `/api/quotes/${second}`));

  // Only the client's budget is known yet: it goes there too, and typed hours stay marked.
  ok(await link(null));
  ({ id } = ok(await as.owner('POST', '/api/quotes', {})));
  await save({ budget: 120000, tax: 10 });
  const fresh = await make('Fresh');
  assert.equal(ok(await as.owner('GET', `/api/quotes/${id}/link/${fresh}`)).budget.to, 120000);
  ok(await link(fresh));
  assert.deepEqual([await earned(fresh), await taxed(fresh)], [[120000, 0, 0], 12000]);
  assert.equal((await save({ lines: [{ ...line(200), fixed: true }] })).project.changes, false);
  assert.equal(ok(await as.owner('GET', `/api/quotes/${id}`)).data.lines[0].fixed, true);
  assert.deepEqual(await earned(fresh), [120000, usual * 2, 0]); // these hours alone would be less
  // What the studio keeps is chosen: an owner without hours gets the rest as an amount, and a manager never sees or changes it.
  const boss = async () => ok(await as.owner('GET', `/api/reports/${ids.owner}/${month}`)).rows.find((r) => r.project_id === fresh)?.price ?? 0;
  assert.equal((await save({ keep: 25, lead: ids.owner })).project.changes, false);
  assert.deepEqual([await boss(), (await earned(fresh))[1]], [120000 - 12000 - 30000 - usual * 2, 120000 - 12000 - 30000]);
  assert.equal('keep' in (await save({ keep: 90 }, as.manager)).data, false);
  assert.equal(ok(await as.owner('GET', `/api/quotes/${id}`)).data.keep, 25);
  await save({ lines: [] });
  assert.equal(await boss(), 120000 - 12000 - 30000);
  await save({ keep: null });
  assert.equal(await boss(), 0);
  assert.equal((await as.owner('PUT', `/api/quotes/${id}`, { rev: q.rev, name: q.name, data: { ...q.data, keep: 101 } })).status, 400);
  // Nobody typed the budget: the one that gives the studio its percentage follows, also when a manager changes hours.
  const follow = (await save({ budget: null, tax: 7, follows: 20, extras: [], lines: [line(1000)] })).data;
  assert.equal(follow.budget, Math.ceil((usual * 10) / 0.73 / 100) * 100);
  const seen = (await save({ lines: [{ ...line(2000), rate: undefined }] }, as.manager)).data;
  assert.deepEqual([seen.follows, seen.budget], ['studio', Math.ceil((usual * 20) / 0.73 / 100) * 100]);
  await save({ follows: 'studio' }, as.manager);
  assert.equal(ok(await as.owner('GET', `/api/quotes/${id}`)).data.follows, 20);
  for (const follows of ['studio', 101, true]) assert.equal((await as.owner('PUT', `/api/quotes/${id}`, { rev: q.rev, name: q.name, data: { ...q.data, follows } })).status, 400);
  ok(await link(null));
  ok(await link(other));

  // Deleting the numbers sets them to 0 everywhere and removes the calculation. The project stays.
  const clear = (who = as.owner) => who('POST', `/api/quotes/${id}/clear`);
  assert.equal((await clear(as.manager)).status, 403);
  ok(await clear());
  assert.equal((await as.owner('GET', `/api/quotes/${id}`)).status, 404);
  assert.deepEqual(await earned(other, '2038-02'), [0, 0, 0]);
  ok(await as.owner('PUT', `/api/projects/${other}/money`, { monthly: false }));
  ({ id } = ok(await as.owner('POST', '/api/quotes', {})));
  await save({ lines: [line(1000)] });
  ok(await link(other));
  assert.deepEqual(await earned(other), [50000, usual * 10, 0]);
  // A budget someone typed there since stays, and so does what is paid.
  ok(await as.owner('PUT', `/api/projects/${other}/budget`, { budget: 777 }));
  ok(await as.owner('PUT', `/api/reports/${ids.mia}/${month}/paid`, { paid: true }));
  ok(await clear());
  assert.deepEqual(await earned(other), [77700, usual * 10, 0]);
  ok(await as.owner('PUT', `/api/reports/${ids.mia}/${month}/paid`, { paid: false }));
  assert.deepEqual(await earned(other), [77700, usual * 10, 0]);
});

test('sell prices follow the margin, and older calculations are carried over', () => {
  assert.deepEqual([1500, 2500, 5000, 0].map((r) => marginPrice(r, { margin: 32, hour: 3200 })), [2200, 3700, 7400, 3200]);
  const line = (hours, rate, sell) => ({ user_id: 1, hours, rate, sell });
  const t = priceQuote({ lines: [line(4000, 5000, 6000), line(1000, 1500, null)], extras: [], hour: 3200, margin: 32, coef: 1.3, tax: 7, rush: 25, rush_on: false });
  assert.deepEqual([t.people, t.work, t.price, t.tax, t.keep], [215000, 340600, 340600, 23842, 101758]);
  const old = { lines: [{ name: 'A', hours: 100, user_id: 2, rate: 5 }, { name: 'B', hours: 200, user_id: 2, rate: null }, { name: 'C', hours: 300, user_id: null, rate: null }], extras: [], buffer: 15, usage: 50, rush: 20, rush_on: true };
  const next = { lines: [{ user_id: 2, hours: 300 }], extras: [], rush: 20, rush_on: true };
  assert.deepEqual(splitLines(old), next);
  assert.equal(splitLines(next), next);
});

test('a client pays their budget, whatever the hours come to', () => {
  const d = { extras: [{ cents: 10000 }], rush: 25, rush_on: false, hour: 3200, margin: 32, coef: 1, tax: 10, budget: 110000, lines: [{ hours: 2000, rate: 5000, sell: 6000 }] };
  const over = priceQuote(d);
  assert.deepEqual([over.full, over.price, over.tax, over.keep, over.share], [130000, 110000, 10000, -10000, -10]);
  const under = priceQuote({ ...d, budget: 200000 });
  assert.deepEqual([under.full, under.price, under.tax, under.keep], [130000, 200000, 19000, 71000]);
  assert.deepEqual([null, 130000].map((budget) => priceQuote({ ...d, budget }).keep), [8000, 8000]);
  assert.deepEqual([priceQuote({ ...d, lines: [] }).price, priceQuote({ ...d, lines: [] }).keep], [110000, 90000]);
  assert.deepEqual([priceQuote({ ...d, budget: 5000 }).price, priceQuote({ ...d, budget: 5000 }).tax], [5000, 0]);
});

test('a budget nobody typed follows the price, a typed one stays', () => {
  const d = { extras: [{ name: '', cents: 5000 }], rush: 25, rush_on: false, hour: 3200, margin: 32, coef: 1, tax: 7, budget: 90000, lines: [{ user_id: 1, hours: 1000, rate: 5000, sell: 7400 }] };
  assert.deepEqual([followBudget(d), followBudget({ ...d, follows: null }), followBudget({ ...d, follows: 'studio' })], [90000, 90000, 90000]);
  assert.equal(followBudget({ ...d, follows: 'price' }), 79000);
  assert.equal(followBudget({ ...d, follows: 'price', lines: [], extras: [] }), null);
  const budget = followBudget({ ...d, follows: 20 });
  assert.equal(priceQuote({ ...d, budget }).share, 20);
});

test('a budget that is too small leaves the studio nothing and the owner the rest', () => {
  const line = (user_id, hours, rate, sell) => ({ user_id, hours, rate, sell });
  const d = { extras: [], rush: 25, rush_on: false, hour: 3200, margin: 32, coef: 1, tax: 7, budget: 90000, lines: [line(1, 4000, 5000, 7400), line(2, 1200, 1500, 2200), line(3, 1500, 1500, 2200)] };
  const t = settleQuote(d, [1]);
  assert.deepEqual([t.price, t.full, t.people, t.tax, t.keep, t.rest], [90000, 355400, 83700, 6300, 0, { user_id: 1, cents: 43200 }]);
  // Enough for everyone, no budget, or no owner in it: as always.
  for (const [x, owners] of [[{ ...d, budget: 300000 }, [1]], [{ ...d, budget: null }, [1]], [d, [9]]]) assert.deepEqual(settleQuote(x, owners), { ...priceQuote(x), rest: null });
  // Someone chose what the studio keeps: the owner gets the rest, also without hours. The others' pay stays.
  const calm = { ...d, budget: 80200, lead: 1, keep: 20, lines: [line(3, 1500, 1500, 2200)] };
  const s = settleQuote(calm, [1]);
  assert.deepEqual([s.tax, s.keep, s.share, s.rest, s.people], [5614, 16040, 20, { user_id: 1, cents: 80200 - 5614 - 22500 - 16040 }, 80200 - 5614 - 16040]);
  assert.deepEqual([settleQuote({ ...calm, keep: 0 }, [1]).keep, settleQuote({ ...calm, keep: 100 }, [1]).rest.cents, settleQuote({ ...calm, keep: 100 }, [1]).share], [0, 0, 65]);
  assert.equal(settleQuote({ ...calm, budget: null }, [1]).rest, null);
  // Not even enough for the others.
  const none = settleQuote({ ...d, budget: 30000 }, [1]);
  assert.deepEqual([none.rest.cents, none.keep], [0, 30000 - 2100 - 40500]);
});

test('hours from a budget come close to it and never above', () => {
  const d = { extras: [], rush: 25, rush_on: false, hour: 3200, margin: 32, coef: 1, tax: 7 };
  const price = (x, sells, hours) => priceQuote({ ...x, lines: hours.map((n, i) => ({ hours: n, rate: 1000, sell: sells[i] })) }).price;
  assert.deepEqual(fitBudget(d, 350000, 6000, [{ sell: 2200, hours: 20 }]), [5100, 2000]);
  for (const x of [d, { ...d, rush_on: true }, { ...d, extras: [{ cents: 30000 }] }]) {
    for (let budget = 200000; budget <= 1000000; budget += 33333) {
      for (const sells of [[6000], [6000, 2200], [7400, 2200, 3700]]) {
        for (const wish of [1, 9, 14.4, 20, 60]) {
          const hours = fitBudget(x, budget, sells[0], sells.slice(1).map((sell) => ({ sell, hours: wish })));
          const p = price(x, sells, hours);
          assert.ok(p <= budget && budget - p < sells[0] * 1.25 + 1, `${budget} ${p}`);
          const [own, ...help] = hours;
          assert.ok(help.every((n) => n >= (wish < 9 ? 100 : 900) && n <= 2000 && n % 100 === 0 && n <= own));
        }
      }
    }
  }
  assert.equal(fitBudget(d, 5000, 6000, []), null);
  // Too small for 9 hours each: fewer, and the helper never has more than the one who does most.
  assert.deepEqual(fitBudget(d, 60000, 6000, [{ sell: 2200, hours: 9 }]), [700, 700]);
  assert.deepEqual(fitBudget(d, 20000, 6000, [{ sell: 2200, hours: 15 }, { sell: 2200, hours: 12 }]), [200, 100, 200]);
  assert.equal(fitBudget({ ...d, extras: [{ cents: 90000 }] }, 50000, 6000, [{ sell: 2200, hours: 9 }]), null);
  // Typed hours stay as they are, and the others get the rest.
  const typed = (hours) => ({ sell: 2200, hours, fixed: true });
  assert.deepEqual(fitBudget(d, 350000, 7000, [typed(30.5), { sell: 2200, hours: 10 }]), [3700, 3050, 1000]);
  assert.deepEqual(fitBudget(d, 90000, 7400, [typed(2)]), [1100, 200]);
  assert.deepEqual(fitBudget(d, 90000, 7400, [{ sell: 2200, hours: 12 }, typed(3)], 5), [500, 1200, 300]);
  assert.deepEqual(fitBudget(d, 90000, 7400, [{ sell: 2200, hours: 12 }], 10), [1000, 700]);
  // They can cost more than the client pays. The helpers then still get theirs.
  assert.deepEqual(fitBudget(d, 90000, 7400, [{ sell: 2200, hours: 12 }, { sell: 2200, hours: 15 }], 38), [3800, 1200, 1500]);
  assert.equal(fitBudget(d, 90000, 7400, [typed(50)]), null);
});

test('a calculation of V1.21.0 opens without its tasks and manager share, and its standard prices follow the margin', async () => {
  const data = { hour: 3200, manager: 10, tax: 7, rush: 25, market: 'EU', coef: 1.7, rush_on: false, tasks: [{ name: 'A', hours: 100 }], extras: [],
    lines: [{ user_id: ids.other, hours: 100, sell: 3200, rate: 1500 }, { user_id: ids.owner, hours: 100, sell: 4500, rate: 1500 }] };
  const id = Number(db.run('INSERT INTO quotes (name, data, by_id, created_at) VALUES (?,?,?,?)', 'Old', JSON.stringify(data), ids.owner, '2026-12-23T10:00:00Z').lastInsertRowid);
  const q = ok(await as.owner('GET', `/api/quotes/${id}`));
  assert.deepEqual([q.data.tasks, q.data.manager, q.data.coef, q.data.lines.map((l) => l.sell)], [undefined, undefined, 1.7, [null, 4500]]);
  ok(await as.owner('PUT', `/api/quotes/${id}`, { rev: 0, name: 'Old', data: q.data }));
  ok(await as.owner('DELETE', `/api/quotes/${id}`));
});

test('archived projects keep everything, and sub-items go along', async () => {
  const p = await project({ start: '2035-01-01', end: '2035-01-20', budget: 400, members: [ids.mia] });
  const sub = await project({ parent_id: p.id, start: '2035-01-02', end: '2035-01-03' });
  const url = `/api/projects/${p.id}`;
  const rest = async () => [ok(await as.owner('GET', '/api/earnings/2035-01')), ok(await as.mia('GET', `/api/reports/${ids.mia}/2035-01`))];
  const before = await rest();
  assert.equal(p.archived, false);
  assert.equal((await as.mia('PATCH', url, { archived: true })).status, 403);
  assert.equal((await as.manager('PATCH', url, { archived: 1 })).status, 400);
  assert.equal((await as.manager('PATCH', `/api/projects/${sub.id}`, { archived: true })).status, 400);
  assert.equal(ok(await as.manager('PATCH', url, { archived: true })).archived, true);
  assert.equal(ok(await as.manager('PATCH', url, { name: 'Old one' })).archived, true);
  assert.equal(ok(await as.mia('GET', '/api/projects')).find((x) => x.id === p.id).archived, true);
  ok(await as.manager('PATCH', url, { name: p.name }));
  assert.deepEqual(await rest(), before);
  assert.equal(ok(await as.manager('PATCH', url, { archived: false })).archived, false);
});

test('a client who pays monthly counts in every month, each with its own costs and status', async () => {
  const p = await project({ start: '2033-01-10', end: '2033-03-20', budget: 1000, members: [ids.other] });
  const at = async (m) => ok(await as.owner('GET', `/api/earnings/${m}`)).projects.find((x) => x.id === p.id);
  for (const [m, hours] of [['2033-01', 4], ['2033-02', 8]]) ok(await as.owner('PUT', `/api/reports/${ids.other}/${m}/hours`, { project_id: p.id, hours }));
  ok(await as.manager('POST', '/api/costs', { label: 'Assets', amount: 50, project_id: p.id, month: '2033-03' }));
  ok(await as.manager('POST', '/api/costs', { label: 'Late', amount: 5, project_id: p.id, month: '2033-05' })); // goes to the last month
  assert.equal(await at('2033-01'), undefined);
  const once = await at('2033-03');
  assert.equal(ok(await as.owner('PUT', `/api/projects/${p.id}/money`, { monthly: true })).monthly, true);
  const all = async () => Promise.all(['2033-01', '2033-02', '2033-03'].map(at));
  const [jan, feb, mar] = await all();
  assert.deepEqual([jan, feb, mar].map((x) => [x.budget, x.people, x.extra]), [[100000, jan.people, 0], [100000, jan.people * 2, 0], [100000, 0, 5500]]);
  assert.ok(jan.people > 0);
  assert.equal(jan.people + feb.people, once.people);
  assert.ok(!ok(await as.owner('GET', '/api/earnings/2033-01')).running.some((x) => x.id === p.id));
  const list = ok(await as.owner('GET', '/api/earnings/months'));
  assert.deepEqual(['2033-01', '2033-02', '2033-03'].map((m) => list.find((x) => x.month === m).budget), [100000, 100000, 100000]);
  assert.equal(ok(await as.owner('GET', '/api/earnings/2033')).projects.find((x) => x.id === p.id).budget, 300000);

  // A new budget and a status leave the other months alone.
  ok(await as.owner('PUT', `/api/projects/${p.id}/budget`, { budget: 1500, month: '2033-02' }));
  ok(await as.owner('PUT', `/api/projects/${p.id}/money`, { status: 'paid', month: '2033-01' }));
  assert.deepEqual((await all()).map((x) => [x.budget, x.status]), [[100000, 'paid'], [150000, 'unfinished'], [150000, 'unfinished']]);
  assert.equal((await as.owner('PUT', `/api/projects/${p.id}/money`, { monthly: 'yes' })).status, 400);
  assert.equal((await as.owner('PUT', `/api/projects/${p.id}/budget`, { budget: 5 })).status, 400);

  assert.equal(ok(await as.owner('GET', `/api/projects/${p.id}`)).monthly, true);
  assert.ok(!('monthly' in ok(await as.manager('GET', `/api/projects/${p.id}`))));
  assert.equal((await as.manager('PUT', `/api/projects/${p.id}/money`, { monthly: false })).status, 403);
  ok(await as.owner('PUT', `/api/projects/${p.id}/money`, { monthly: false }));
  assert.deepEqual(await at('2033-03'), once);

  // The first amount covers the months before it too.
  const q = await project({ start: '2034-01-01', end: '2034-03-31' });
  ok(await as.owner('PUT', `/api/projects/${q.id}/money`, { monthly: true }));
  ok(await as.owner('PUT', `/api/projects/${q.id}/budget`, { budget: 700, month: '2034-02' }));
  assert.equal(ok(await as.owner('GET', '/api/earnings/2034')).projects.find((x) => x.id === q.id).budget, 210000);
});

test('reports have a page for the coming months of a project', async () => {
  const { id } = ok(await as.owner('POST', '/api/users', { name: 'Eve', login: 'eve', password: PW, role: 'member', rate: 10 }));
  const p = await project({ start: '2040-01-10', end: '2040-03-05', members: [id] });
  const coming = async () => ok(await as.manager('GET', `/api/reports/${id}/months`)).map((m) => m.month).filter((m) => m > '2039');
  assert.deepEqual(await coming(), ['2040-03']);
  ok(await as.owner('PUT', `/api/projects/${p.id}/money`, { monthly: true }));
  assert.deepEqual(await coming(), ['2040-03', '2040-02', '2040-01']);
  ok(await as.owner('PATCH', `/api/projects/${p.id}`, { members: [] }));
  assert.deepEqual(await coming(), []);
});

test('tagged people hear about it, but only where they may look, and tagging changes nothing else', async () => {
  const p = await project({ name: 'Tags', start: '2023-03-01', end: '2023-03-09' });
  let rev = p.rev;
  const write = async (who, ...lines) => { rev = ok(await who('PUT', `/api/projects/${p.id}/body`, { rev, body: lines.map((s) => ({ t: 'p', s })) })).rev; };
  const tag = (key) => ({ x: `@${key}`, m: `u${ids[key]} @${key}` });
  const list = async (key) => ok(await as[key]('GET', '/api/mentions')).filter((m) => m.place === `project/${p.id}` || !m.place.startsWith('project'));
  await write(as.owner, [tag('mia')], [tag('owner')]);
  await write(as.owner, [tag('mia'), { x: ' look here' }], [tag('owner')]);
  let [m, ...more] = await list('mia');
  assert.deepEqual([m.by_name, m.title, m.text, m.source, m.seen, more.length], ['Owner', 'Tags', '@mia look here', 'text', false, 0]);
  assert.equal((await list('owner')).length, 0, 'not for yourself');
  assert.deepEqual(ok(await as.owner('GET', `/api/projects/${p.id}`)).members, []);
  // Taken out before it was seen: gone. Seen: stays in the list.
  await write(as.owner, [{ x: 'nothing' }]);
  assert.equal((await list('mia')).length, 0);
  await write(as.manager, [tag('mia')]);
  ok(await as.other('POST', '/api/mentions/seen', { all: true }));
  assert.equal((await list('mia'))[0].seen, false, 'others cannot mark it');
  ok(await as.mia('POST', '/api/mentions/seen', { place: `project/${p.id}` }));
  await write(as.manager, [{ x: 'nothing' }]);
  assert.equal((await list('mia'))[0].seen, true);

  const c = ok(await as.mia('POST', `/api/projects/${p.id}/comments`, { text: `@[other](u${ids.other}) hi` })).comments[0];
  [m] = await list('other');
  assert.deepEqual([m.text, m.source], ['@other hi', `comments ${c.id}`]);
  ok(await as.mia('DELETE', `/api/comments/${c.id}`));
  assert.equal((await list('other')).length, 0);

  const r = ok(await as.mia('POST', `/api/reports/${ids.mia}/2023-03/comments`, { text: `@[other](u${ids.other}) @[manager](u${ids.manager})` })).comments[0];
  assert.equal((await list('other')).length, 0, 'cannot open that report');
  [m] = await list('manager');
  assert.deepEqual([m.title, m.place], ['mia | report', `reports/${ids.mia}/2023-03`]);
  ok(await as.mia('DELETE', `/api/report-comments/${r.id}`));
  const e = ok(await as.owner('POST', '/api/earnings/2023-03/comments', { text: `@[manager](u${ids.manager})` }));
  assert.equal((await list('manager')).length, 0, 'cannot open earnings');
  assert.ok(e);
});

test('members can tick to-dos and nothing more', async () => {
  const p = await project({ name: 'Ticks', start: '2023-04-01', end: '2023-04-09' });
  const todo = (x, over) => ({ t: 'todo', s: [{ x }], ...over });
  const { rev } = ok(await as.owner('PUT', `/api/projects/${p.id}/body`, { rev: p.rev, body: [todo('a'), todo('b', { n: 1 }), todo('c'), todo('c'), { t: 'p', s: [{ x: 'text' }] }] }));
  const tick = (i, text, done = true) => as.mia('POST', `/api/projects/${p.id}/tick`, { i, text, done });
  const r = ok(await tick(1, 'b'));
  assert.deepEqual([r.rev, r.body[1]], [rev + 1, todo('b', { n: 1, d: 1 })]);
  assert.equal(ok(await tick(0, 'b', false)).body[1].d, undefined, 'found by its words when it moved');
  assert.equal((await tick(0, 'c')).status, 409, 'two alike: not guessed');
  assert.equal((await tick(4, 'text')).status, 409);
  assert.equal((await as.mia('PUT', `/api/projects/${p.id}/body`, { rev: r.rev + 1, body: [] })).status, 403);
});

test('bad input is refused', async () => {
  const bad = [{ name: 5 }, { start: '2026-02-31' }, { end: '2026-10-01' }, { stage: 'x' }, { icon: 'x' }, { type: 'x' }, { lead_id: 9999 }, { blocking: [9999] }, { members: [9999] }];
  for (const b of bad) {
    const r = await as.owner('POST', '/api/projects', { name: 'P', start: '2026-11-01', end: '2026-11-10', ...b });
    assert.ok(r.status >= 400 && r.status < 500, JSON.stringify(b));
  }
  for (const path of ['/../server/app.js', '/..%2fserver%2fapp.js', '/%2e%2e/data/studio.db']) {
    assert.equal((await fetch(base + path)).status, 404);
  }
  const form = await fetch(`${base}/api/logout`, { method: 'POST', body: 'a=b', headers: { 'content-type': 'text/plain' } });
  assert.equal(form.status, 401);
});

test('deactivating signs a person out, and repeated wrong passwords are slowed', async () => {
  ok(await as.owner('PATCH', `/api/users/${ids.other}`, { active: false }));
  assert.equal((await as.other('GET', '/api/projects')).status, 401);
  assert.equal((await client()('POST', '/api/login', { login: 'other', password: PW })).status, 401);
  let last;
  for (let i = 0; i < 9; i++) last = await client()('POST', '/api/login', { login: 'nobody', password: 'wrong' });
  assert.equal(last.status, 429);
});

test('page text keeps known styles only, and two writers cannot wipe each other', async () => {
  const p = await project();
  const url = `/api/projects/${p.id}/body`;
  const body = [{ t: 'h2', s: [{ x: 'T', b: 1, evil: 1 }] }, { t: 'p', s: [{ x: 'a', a: 'javascript:alert(1)' }, { x: 'b', a: 'https://a.com/' }] }];
  assert.equal(ok(await as.manager('PUT', url, { rev: 0, body })).rev, 1);
  assert.deepEqual(ok(await as.mia('GET', `/api/projects/${p.id}`)).body,
    [{ t: 'h2', s: [{ x: 'T', b: 1 }] }, { t: 'p', s: [{ x: 'a' }, { x: 'b', a: 'https://a.com/' }] }]);
  assert.equal((await as.owner('PUT', url, { rev: 0, body: [] })).status, 409);
  assert.equal((await as.owner('PUT', url, { rev: 1, body: [{ t: 'script', s: [] }] })).status, 400);
  assert.equal((await as.mia('PUT', url, { rev: 1, body: [] })).status, 403);
});

test('comments, links between projects and favorites', async () => {
  const a = await project();
  const b = await project();
  const c = ok(await as.mia('POST', `/api/projects/${a.id}/comments`, { text: 'hi' })).comments[0];
  assert.deepEqual([c.user_name, c.can_delete], ['mia', true]);
  assert.equal((await as.manager('DELETE', `/api/comments/${c.id}`)).status, 403);
  assert.equal(ok(await as.owner('DELETE', `/api/comments/${c.id}`)).comments.length, 0);
  ok(await as.manager('PATCH', `/api/projects/${a.id}`, { blocked_by: [b.id], type: ['3D', '3D'], lead_id: ids.mia, icon: 'i:fire:orange' }));
  assert.deepEqual(ok(await as.mia('GET', `/api/projects/${b.id}`)).blocking, [a.id]);
  assert.equal((await as.manager('PATCH', `/api/projects/${a.id}`, { blocking: [a.id] })).status, 400);
  ok(await as.mia('PUT', `/api/projects/${a.id}/favorite`, { on: true }));
  assert.equal(ok(await as.mia('GET', `/api/projects/${a.id}`)).favorite, true);
  assert.equal(ok(await as.owner('GET', `/api/projects/${a.id}`)).favorite, false);
  assert.equal(ok(await as.owner('PATCH', `/api/projects/${b.id}`, { parent_id: a.id })).parent_id, a.id);
  assert.equal((await as.owner('PATCH', `/api/projects/${a.id}`, { parent_id: (await project()).id })).status, 409);
  const paid = await project({ budget: 5 });
  assert.equal((await as.manager('PATCH', `/api/projects/${paid.id}`, { parent_id: a.id })).status, 409);
});

test('files upload, download and go away with their project', async () => {
  const p = await project();
  const login = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'manager', password: PW }),
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const up = (type) => fetch(`${base}/api/projects/${p.id}/files`, {
    method: 'POST', headers: { cookie, 'content-type': type, 'x-file-name': encodeURIComponent('бриф.html') }, body: '<b>hi</b>',
  });
  assert.equal((await up('text/plain')).status, 415);
  const { assets: [a] } = await (await up('application/octet-stream')).json();
  assert.deepEqual([a.name, a.bytes], ['бриф.html', 9]);
  const got = await fetch(`${base}/api/files/${a.id}`, { headers: { cookie } });
  assert.equal(await got.text(), '<b>hi</b>');
  assert.match(got.headers.get('content-disposition'), /^attachment/);
  assert.equal((await fetch(`${base}/api/files/${a.id}`)).status, 401);
  // Renaming keeps the ending, so a file never turns into something else.
  const rename = (id, name, who = as.manager) => who('PATCH', `/api/assets/${id}`, { name });
  assert.equal(ok(await rename(a.id, 'Brief v2')).assets[0].name, 'Brief v2.html');
  assert.equal(ok(await rename(a.id, 'logo.png')).assets[0].name, 'logo.png.html');
  assert.equal(ok(await rename(a.id, 'Brief.HTML')).assets[0].name, 'Brief.HTML');
  assert.equal((await rename(a.id, ' ')).status, 400);
  assert.equal((await rename(a.id, 'x', as.mia)).status, 403);
  const link = ok(await as.manager('POST', `/api/projects/${p.id}/links`, { url: 'https://drive.test/a' })).assets[1];
  assert.equal(ok(await rename(link.id, 'Sources')).assets[1].name, 'Sources');
  assert.equal(ok(await rename(link.id, '')).assets[1].name, 'https://drive.test/a');
  const master = (v) => as.manager('PATCH', `/api/projects/${p.id}`, { master: v });
  assert.equal(ok(await master('https://drive.test/final')).master, 'https://drive.test/final');
  assert.equal((await master('javascript:1')).status, 400);
  assert.equal(ok(await as.mia('GET', `/api/projects/${p.id}`)).master, 'https://drive.test/final');
  assert.equal(ok(await master('')).master, '');
  assert.equal(readdirSync(filesDir).length, 1);
  ok(await as.owner('DELETE', `/api/projects/${p.id}`));
  assert.equal(readdirSync(filesDir).length, 1); // kept while the project is in the Trash
  assert.equal((await rename(a.id, 'x')).status, 404);
  ok(await as.owner('DELETE', `/api/trash/${p.id}`));
  assert.equal(readdirSync(filesDir).length, 0);
  // The address of a link can change. Its own name stays, a name that was the address follows.
  const other = await project();
  const [bare] = ok(await as.manager('POST', `/api/projects/${other.id}/links`, { url: 'https://drive.test/old' })).assets;
  const named = ok(await as.manager('POST', `/api/projects/${other.id}/links`, { url: 'https://drive.test/old', name: 'Brief' })).assets[1];
  const upload = await fetch(`${base}/api/projects/${other.id}/files`, { method: 'POST', headers: { cookie, 'content-type': 'application/octet-stream', 'x-file-name': 'a.txt' }, body: 'x' });
  const file = (await upload.json()).assets[2];
  const move = (id, url, who = as.manager) => who('PATCH', `/api/assets/${id}`, { url });
  ok(await move(bare.id, 'https://drive.test/new'));
  const moved = ok(await move(named.id, 'https://drive.test/new')).assets;
  assert.deepEqual(moved.slice(0, 2).map((a) => [a.name, a.url]), [['https://drive.test/new', 'https://drive.test/new'], ['Brief', 'https://drive.test/new']]);
  assert.equal((await move(named.id, 'javascript:1')).status, 400);
  assert.equal((await move(file.id, 'https://drive.test/new')).status, 400);
  assert.equal((await move(named.id, 'https://drive.test/x', as.mia)).status, 403);
  assert.equal((await as.manager('POST', `/api/projects/${(await project()).id}/links`, { url: 'javascript:1' })).status, 400);
});

test('photos live in the text, not under Assets', async () => {
  const before = readdirSync(filesDir).length;
  const [p, q] = [await project(), await project()];
  const login = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: 'manager', password: PW }),
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const up = (name) => fetch(`${base}/api/projects/${p.id}/photos`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/octet-stream', 'x-file-name': name }, body: 'pixels',
  });
  assert.equal((await up('page.html')).status, 400);
  const { file } = await (await up('photo.png')).json();
  const row = (...p) => [{ t: 'photos', s: [], p }];
  const photo = { f: file, w: 40, h: 30 };
  const put = (id, body) => as.manager('PUT', `/api/projects/${id}/body`, { rev: 0, body });
  for (const bad of [[], [photo, photo, photo, photo], [{ ...photo, f: '../studio.db' }], [{ ...photo, w: 0 }]]) assert.equal((await put(p.id, row(...bad))).status, 400);
  ok(await put(p.id, row(photo, { ...photo, extra: 1 })));
  const card = ok(await as.manager('GET', `/api/projects/${p.id}`));
  assert.deepEqual([card.body, card.assets], [row(photo, photo), []]);
  const got = await fetch(`${base}/api/photos/${file}`, { headers: { cookie } });
  assert.deepEqual([await got.text(), got.headers.get('content-type')], ['pixels', 'image/png']);
  assert.match(got.headers.get('cache-control'), /immutable/);
  assert.equal((await fetch(`${base}/api/photos/${file}`)).status, 401);
  // Copied into another project, it outlives the first one.
  ok(await put(q.id, row(photo)));
  const gone = async (id) => { ok(await as.owner('DELETE', `/api/projects/${id}`)); ok(await as.owner('DELETE', `/api/trash/${id}`)); };
  await gone(p.id);
  assert.equal((await fetch(`${base}/api/photos/${file}`, { headers: { cookie } })).status, 200);
  await gone(q.id);
  assert.equal(readdirSync(filesDir).length, before);
});

test('a report lists its months, and tasks can have their own price and note', async () => {
  const { id } = ok(await as.owner('POST', '/api/users', { name: 'Ann', login: 'ann', password: PW, role: 'member', rate: 10 }));
  const p = await project({ start: '2025-11-20', end: '2026-01-05', budget: 1000, members: [id] });
  const months = async () => ok(await as.manager('GET', `/api/reports/${id}/months`)).map((m) => m.month);
  const first = await months();
  assert.deepEqual(first.slice(-3), ['2026-01', '2025-12', '2025-11']);
  assert.ok(ok(await as.manager('POST', `/api/reports/${id}/months`, { month: '2025-02' })).at(-1).can_remove);
  ok(await as.manager('DELETE', `/api/reports/${id}/months/2025-02`));
  assert.deepEqual(await months(), first);

  const url = `/api/reports/${id}/2025-12`;
  const spent = async () => ok(await as.owner('GET', '/api/earnings/all')).projects.find((x) => x.id === p.id).people;
  ok(await as.manager('PUT', `${url}/hours`, { project_id: p.id, hours: 3 }));
  let r = ok(await as.manager('PUT', `${url}/line`, { project_id: p.id, price: 600, note: 'Avant' }));
  assert.deepEqual([r.total, r.rows[0].hours, r.rows[0].note, await spent()], [60000, 3, 'Avant', 60000]);
  assert.equal((await as.owner('DELETE', `/api/projects/${p.id}`)).status, 409);
  r = ok(await as.manager('PUT', `${url}/hours`, { project_id: p.id, hours: 4 }));
  assert.deepEqual([r.total, r.rows[0].note, await spent()], [4000, 'Avant', 4000]);

  r = ok(await as.manager('POST', `${url}/extras`, {}));
  const line = `${url}/extras/${r.added}`;
  assert.equal(r.total, 4000);
  assert.ok(ok(await as.owner('GET', '/api/earnings/all')).studio.every((c) => c.id !== r.added));
  r = ok(await as.manager('PATCH', line, { label: 'AA', amount: 190, note: 'n' }));
  assert.deepEqual([r.total, r.extras[0].label, r.extras[0].note], [23000, 'AA', 'n']);
  // Each line has a status; only an owner says what is paid.
  const key = { project_id: p.id };
  r = ok(await as.manager('PUT', `${url}/line`, { ...key, status: 'waiting' }));
  assert.deepEqual([r.rows[0].status, r.rows[0].note, r.extras[0].status, r.due], ['waiting', 'Avant', 'not_paid', 23000]);
  assert.equal((await as.manager('PATCH', line, { status: 'paid' })).status, 403);
  assert.equal((await as.owner('PATCH', line, { status: 'late' })).status, 400);
  r = ok(await as.owner('PATCH', line, { status: 'paid' }));
  assert.deepEqual([r.total, r.due, r.paid], [23000, 4000, false]);
  assert.equal((await as.manager('PATCH', line, { status: 'waiting' })).status, 403);
  ok(await as.manager('PATCH', line, { note: 'still fine' }));
  r = ok(await as.owner('PUT', `${url}/paid`, { paid: true }));
  assert.deepEqual([r.rows[0].status, r.due], ['paid', 0]);
  assert.equal(ok(await as.owner('PUT', `${url}/paid`, { paid: false })).rows[0].status, 'waiting');
  ok(await as.owner('PUT', `${url}/paid`, { paid: true }));
  assert.equal((await as.owner('PATCH', line, { amount: 1 })).status, 409);
  assert.equal((await as.owner('PUT', `${url}/line`, { project_id: p.id, price: 1 })).status, 409);
  r = ok(await as.manager('POST', `${url}/comments`, { text: 'Sent' }));
  assert.equal(r.comments[0].user_name, 'manager');
  assert.equal(ok(await as.owner('DELETE', `/api/report-comments/${r.comments[0].id}`)).comments.length, 0);
});

test('a client has a color and a link for calls', async () => {
  const { id } = ok(await as.manager('POST', '/api/clients', { name: 'Color client' }));
  const url = `/api/projects/${id}`;
  const c = ok(await as.manager('PATCH', url, { tint: '#a7a0ed', meet: 'https://meet.google.com/abc-defg-hij' }));
  assert.deepEqual([c.tint, c.meet], ['#a7a0ed', 'https://meet.google.com/abc-defg-hij']);
  const still = ok(await as.manager('PATCH', url, { icon: 'i:rocket:red' }));
  assert.deepEqual([still.tint, still.meet], ['#a7a0ed', 'https://meet.google.com/abc-defg-hij']);
  assert.equal(ok(await as.mia('GET', '/api/clients')).find((x) => x.id === id).tint, '#a7a0ed');
  const seen = ok(await as.manager('GET', `/api/clients/${id}/preview`));
  assert.deepEqual([seen.tint, seen.meet], ['#a7a0ed', 'https://meet.google.com/abc-defg-hij']);
  for (const bad of [{ tint: 'red' }, { tint: 5 }, { meet: 'javascript:alert(1)' }, { meet: 5 }]) assert.equal((await as.manager('PATCH', url, bad)).status, 400, JSON.stringify(bad));
  assert.equal((await as.mia('PATCH', url, { meet: '' })).status, 403);
  assert.equal(ok(await as.manager('PATCH', url, { meet: '' })).meet, '');
});
