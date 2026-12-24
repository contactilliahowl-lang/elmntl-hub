// Tries this version on a copy of the studio, before a big release: does everything that was already there still open, with the same numbers?
//   node check-update.mjs                    compares with the last release
//   node check-update.mjs --from v1.37.4     compares with an older one
//   node check-update.mjs --changes-ok       numbers that differ are listed, but don't fail it
// 1. Takes a copy of the studio and lets the OLD version add one of everything to it. 2. Remembers every row and every answer.
// 3. Starts THIS version on it and compares. 4. Opens every page and card in a hidden browser, as owner, lead, member and client.
// It works in dev\check only. The real studio is read once, to copy it.
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const args = process.argv.slice(2);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const git = (...a) => execFileSync('git', a, { cwd: root, maxBuffer: 1 << 28 });
const from = value('--from') ?? String(git('describe', '--tags', '--abbrev=0', '--match', 'v*')).trim();
if (!/^v\d+\.\d+\.\d+$/.test(from)) throw new Error('--from needs a version like v1.38.1');
const code = value('--code') ?? root; // (another folder with a version in it, to try the check itself)
const changesOk = args.includes('--changes-ok');
const PORT = 4623;
const base = `http://127.0.0.1:${PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const bad = [];
const notes = [];
const fail = (text) => { if (!bad.includes(text)) bad.push(text); };
const changed = (text) => (changesOk ? notes : bad).push(text);

const place = join(root, 'dev', 'check');
const old = join(place, from);
const data = join(place, 'data');
for (const d of [old, data, join(data, 'backups')]) mkdirSync(d, { recursive: true });
const file = join(data, 'studio.db');
// Only copies that this check made itself.
const clear = () => {
  for (const f of ['', '-wal', '-shm', '-journal']) rmSync(file + f, { force: true });
  for (const f of readdirSync(join(data, 'backups'))) rmSync(join(data, 'backups', f));
};
clear();
execFileSync('tar', ['-xf', '-'], { cwd: old, input: git('archive', from, 'server', 'public', 'package.json') });
const real = join(root, 'data', 'studio.db');
if (existsSync(real)) execFileSync(process.execPath, ['--no-warnings', join(root, 'panel', 'copy-db.mjs'), real, file]);

let server = null;
async function start(folder) {
  let said = '';
  server = spawn(process.execPath, ['--no-warnings', join(folder, 'server', 'index.js')], { env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: data, SETUP_CODE: 'check', HUB_PANEL: '', HUB_DEV: '', OPEN_BROWSER: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const mine = server;
  for (const s of [mine.stdout, mine.stderr]) s.on('data', (x) => { said += x; });
  for (let i = 0; i < 80; i++) {
    if (mine.exitCode !== null) break;
    if (/is running/.test(said) && await fetch(`${base}/api/me`).then((r) => r.ok, () => false)) return;
    await wait(100);
  }
  throw new Error(`The server of ${folder === old ? from : 'this version'} does not start: ${said.slice(0, 600)}`);
}
const stop = async () => { if (!server || server.exitCode !== null) return; const gone = new Promise((r) => server.once('exit', r)); server.kill(); await gone; };

const ask = async (who, method, path, body, type = 'application/json') => {
  const r = await fetch(base + path, { method, headers: { ...(method === 'GET' ? {} : { 'content-type': type }), ...(type === 'application/json' ? {} : { 'x-file-name': 'Example.pdf' }), ...(who ? { cookie: `sid=${who.token}` } : {}) }, body: method === 'GET' ? undefined : type === 'application/json' ? JSON.stringify(body ?? {}) : body });
  return { status: r.status, data: await r.json().catch(() => null) };
};

// ---------- who looks ----------
const people = {};
function signIn() {
  const db = new DatabaseSync(file);
  for (const role of ['owner', 'lead', 'member']) {
    const u = db.prepare('SELECT id, name FROM users WHERE role=? AND active=1 ORDER BY id').get(role);
    if (!u) continue;
    const token = randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(createHash('sha256').update(token).digest('hex'), u.id, Date.now() + 3_600_000);
    people[role] = { id: u.id, token };
  }
  db.close();
}

// ---------- one of everything, made by the old version ----------
const MARK = 'Check';
const made = {};
async function addSamples() {
  const now = new Date();
  const at = (days) => { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const month = at(0).slice(0, 7);
  const { owner } = people;
  const them = (people.member ?? owner).id;
  const go = async (method, path, body, type) => {
    const r = await ask(owner, method, path, body, type);
    if (r.status < 300) return r.data;
    const text = `${from} could not make a sample: ${method} ${path.replace(/\d+/g, 'N')} ${r.status}`;
    if (value('--from')) notes.push(text); else fail(text); // (an older one doesn't have everything yet)
    return null;
  };
  const project = async (name, more = {}) => (await go('POST', '/api/projects', { name: `${MARK} ${name}`, start: at(-10), end: at(25), stage: 'in_progress', members: [them], ...more })).id;
  const words = (x) => ({ rev: 0, body: [{ t: 'h1', s: [{ x: 'Plan' }] }, { t: 'todo', d: 1, s: [{ x }] }, { t: 'todo', s: [{ x: 'Next', a: 'https://example.com/a' }] }, { t: 'p', s: [{ x: 'Bold', b: 1 }] }] });
  const client = (await go('POST', '/api/clients', { name: `${MARK} client` })).id;
  const own = await project('client project', { client_id: client });
  const sub = await project('sub-item', { parent_id: own });
  const free = await project('project');
  const paid = await project('monthly', { client_id: client });
  const kept = await project('archived', { stage: 'done' });
  const gone = await project('deleted');
  const meeting = (await go('POST', `/api/clients/${client}/meetings`, { day: at(-3) })).id;
  const page = (await go('POST', `/api/clients/${client}/pages`, {})).id;
  const report = (await go('POST', `/api/clients/${client}/months`, { month })).id;
  for (const id of [client, own, meeting, page, report, free]) await go('PUT', `/api/projects/${id}/body`, words(`${MARK} words`));
  await go('PATCH', `/api/projects/${meeting}`, { name: `${MARK} meeting`, time: 1.5 });
  await go('PATCH', `/api/projects/${page}`, { name: `${MARK} page` });
  await go('PATCH', `/api/projects/${kept}`, { archived: true });
  await go('DELETE', `/api/projects/${gone}`);
  await go('PUT', `/api/projects/${free}/budget`, { budget: 900 });
  await go('PUT', `/api/projects/${free}/favorite`, { on: true });
  await go('PUT', `/api/projects/${paid}/money`, { monthly: true });
  await go('PUT', `/api/projects/${paid}/budget`, { budget: 450, month });
  await go('PUT', `/api/reports/${them}/${month}/hours`, { project_id: free, hours: 7.5 });
  await go('POST', '/api/costs', { project_id: free, month, label: `${MARK} fonts`, amount: 20 });
  await go('POST', `/api/projects/${free}/comments`, { text: `${MARK} comment` });
  for (const id of [client, free]) await go('POST', `/api/projects/${id}/links`, { url: 'https://example.com/files', name: `${MARK} link` });
  await go('POST', `/api/projects/${free}/files`, 'x', 'application/octet-stream');
  await go('POST', `/api/clients/${client}/provided`, 'x', 'application/octet-stream');
  for (const url of ['/api/subscriptions', '/api/my/subscriptions']) {
    const s = await go('POST', url);
    if (s) await go('PATCH', `${url}/${s.id}`, { name: `${MARK} subscription`, start: at(-40) });
  }
  const q = (await go('POST', `/api/projects/${own}/quote`))?.id;
  const open = q && (await ask(owner, 'GET', `/api/quotes/${q}`)).data;
  if (open) await go('PUT', `/api/quotes/${q}`, { rev: open.rev, name: open.name, data: { ...open.data, lines: [{ user_id: them, hours: 1000, sell: 5000, rate: 2000 }], extras: [{ name: 'Render', cents: 700 }] } });
  const one = await go('PUT', `/api/projects/${free}/share`, { on: true });
  const hub = await go('PUT', `/api/clients/${client}/share`, { on: true });
  Object.assign(made, { client, free, keys: [hub?.share, one?.share].filter((k) => /^[0-9a-f]{64}$/.test(k ?? '')) });
}

// ---------- what is remembered ----------
const rowsOf = () => {
  const db = new DatabaseSync(file, { readOnly: true });
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'sessions'").all().map((t) => t.name);
  const all = Object.fromEntries(tables.map((t) => [t, db.prepare(`SELECT * FROM "${t}"`).all()]));
  for (const u of all.users) delete u.last_seen; // (looking around changes it)
  const ok = db.prepare('PRAGMA integrity_check').get().integrity_check;
  if (ok !== 'ok') fail(`The data file is damaged: ${ok}`);
  if (db.prepare('PRAGMA foreign_key_check').all().length) fail('Some rows belong to something that is not there.');
  db.close();
  return all;
};
function compareRows(before, after) {
  for (const [table, rows] of Object.entries(before)) {
    if (!rows.length) continue;
    if (!after[table]) { changed(`The table ${table} is gone (${rows.length} rows).`); continue; }
    const columns = Object.keys(rows[0]);
    const lost = columns.filter((c) => after[table].length && !(c in after[table][0]));
    if (lost.length) changed(`${table} lost: ${lost.join(', ')}`);
    const same = columns.filter((c) => !lost.includes(c));
    const key = (r) => JSON.stringify(same.map((c) => r[c]));
    const left = new Map();
    for (const r of after[table]) left.set(key(r), (left.get(key(r)) ?? 0) + 1);
    let missing = 0;
    for (const r of rows) { const n = left.get(key(r)) ?? 0; if (n) left.set(key(r), n - 1); else missing++; }
    if (after[table].length < rows.length) fail(`${table}: ${rows.length - after[table].length} of ${rows.length} rows are gone.`);
    else if (missing) changed(`${table}: ${missing} of ${rows.length} rows are different.`);
  }
}

// Every answer the pages ask for, as each person gets it. next: the same questions again.
async function answers(next) {
  const all = new Map();
  const get = async (who, path) => {
    const r = await ask(people[who], 'GET', path);
    all.set(`${who} ${path}`, r);
    return r.status === 200 ? r.data : null;
  };
  if (next) { for (const k of next) await get(...k.split(' ')); return all; }
  for (const who of Object.keys(people)) {
    const [projects, users, clients, quotes, earned] = await Promise.all(['/api/projects', '/api/users', '/api/clients', '/api/quotes', '/api/earnings/months', '/api/timeline', '/api/trash', '/api/mentions', '/api/subscriptions', '/api/my/subscriptions'].map((p) => get(who, p)));
    for (const p of projects ?? []) await get(who, `/api/projects/${p.id}`);
    for (const c of clients ?? []) {
      const card = await get(who, `/api/clients/${c.id}`);
      for (const x of [...(card?.meetings ?? []), ...(await get(who, `/api/clients/${c.id}/pages`) ?? [])]) await get(who, `/api/projects/${x.id}`);
      await get(who, `/api/clients/${c.id}/preview`);
      for (const m of await get(who, `/api/clients/${c.id}/months`) ?? []) {
        await get(who, `/api/clients/${c.id}/months/${m.month}`);
        if (m.id) await get(who, `/api/projects/${m.id}`);
      }
    }
    for (const u of users ?? []) for (const m of await get(who, `/api/reports/${u.id}/months`) ?? []) await get(who, `/api/reports/${u.id}/${m.month ?? m}`);
    for (const q of quotes?.quotes ?? []) await get(who, `/api/quotes/${q.id}`);
    for (const m of (Array.isArray(earned) ? earned : earned?.months) ?? []) await get(who, `/api/earnings/${m.month ?? m}`);
  }
  for (const k of made.keys) await get('client', `/api/share/${k}`);
  return all;
}
// What was there has to be there still. New things may come along.
function differ(a, b, at, out) {
  if (out.length > 2 || a === b) return;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') { out.push(`${at}: ${JSON.stringify(a)?.slice(0, 40)} → ${JSON.stringify(b)?.slice(0, 40) ?? 'nothing'}`); return; }
  if (Array.isArray(a) && Array.isArray(b)) {
    const ids = a.length && a.every((x) => x && typeof x === 'object' && 'id' in x && x.id !== null);
    a.forEach((x, i) => differ(x, ids ? b.find((y) => y?.id === x.id) : b[i], `${at}[${ids ? x.id : i}]`, out));
    return;
  }
  for (const k of Object.keys(a)) if (k !== 'last_seen') differ(a[k], b[k], `${at}.${k}`, out);
}
function compareAnswers(before, after) {
  for (const [q, was] of before) {
    const now = after.get(q);
    const name = q.replace(/[0-9a-f]{64}/, 'link');
    if (was.status !== now.status) { fail(`${name}: answered ${was.status}, now ${now.status}`); continue; }
    const out = [];
    differ(was.data, now.data, '', out);
    for (const o of out) changed(`${name} ${o}`);
  }
}

// ---------- every page and card, in a hidden browser ----------
async function lookAround(known) {
  const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
  if (!exe) throw new Error('The check needs Chrome or Edge.');
  const profile = join(place, 'browser');
  const portFile = join(profile, 'DevToolsActivePort');
  rmSync(portFile, { force: true });
  const browser = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1500,900', 'about:blank'], { stdio: 'ignore' });
  let seen = 0;
  try {
    for (let i = 0; i < 60 && !existsSync(portFile); i++) await wait(150);
    await wait(300);
    const port = readFileSync(portFile, 'utf8').split('\n')[0].trim();
    const tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((r) => { ws.onopen = r; });
    let n = 0;
    let where = '';
    const waiting = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      const p = m.params;
      if (m.method === 'Runtime.exceptionThrown') fail(`${where}: ${(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).split('\n').slice(0, 2).join(' ')}`);
      // (uploaded files and photos are not in the copy)
      if (m.method === 'Network.responseReceived' && p.response.status >= 400 && !/\/(files|photos)\//.test(p.response.url)) fail(`${where}: ${p.response.status} from ${new URL(p.response.url).pathname.replace(/[0-9a-f]{64}/, 'link')}`);
      waiting.get(m.id)?.(m.result ?? {});
      waiting.delete(m.id);
    };
    const send = (method, params = {}) => new Promise((r) => { waiting.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
    const ev = async (x) => (await send('Runtime.evaluate', { expression: `(async()=>{${x}})()`, awaitPromise: true, returnByValue: true })).result?.value;
    for (const d of ['Runtime', 'Network', 'Page']) await send(`${d}.enable`);
    // Waits until what is expected can be seen.
    const expect = async (name, test, ms = 4000) => {
      seen++;
      for (let t = 0; t < ms; t += 80) { if (await ev(`return !!(${test})`)) { await wait(120); return true; } await wait(80); }
      fail(`${where}: ${name} does not show`);
      if (bad.length > 11) throw new Error('Stopped looking: too much is broken.');
      return false;
    };
    const FINE = "document.querySelector('.page-box')?.innerText.trim() && ![...document.querySelectorAll('.page-box .empty .btn')].some((b) => b.textContent === 'Try again')";
    const CARD = "document.querySelector('.peek-wrap:not(.leaving) .peek-title')?.offsetParent";
    const visit = async (who, hash, test = FINE, name = 'the page') => {
      where = `${who} ${hash.replace(/[0-9a-f]{64}/, 'link')}`;
      await ev(`document.querySelector('.page-box')?.classList.add('was'); location.hash=${JSON.stringify(hash)}`);
      const ok = await expect(name, test === FINE ? `!document.querySelector('.page-box.was') && ${FINE}` : test);
      const said = await ev("return [...document.querySelectorAll('.toast.error')].map((t) => t.textContent).join(' ')");
      if (said) { fail(`${where}: says “${said}”`); await ev("document.querySelectorAll('.toast').forEach((t) => t.remove())"); }
      return ok;
    };
    let turn = 0;
    const load = async (path) => { await send('Page.navigate', { url: `${base}${path.replace('#', `?n=${++turn}#`)}` }); await wait(500); };

    for (const who of Object.keys(people)) {
      where = who;
      await send('Network.setCookie', { name: 'sid', value: people[who].token, url: base, httpOnly: true });
      await load('/#/timeline');
      await expect('the timeline', "document.querySelector('.page-box .tl')");
      const get = (path) => { const r = known.get(`${who} ${path}`); return r?.status === 200 ? r.data : null; };
      for (const p of ['mentions', 'my-subscriptions', 'reports', ...(who === 'member' ? [] : ['calculator']), ...(who === 'owner' ? ['subscriptions', 'earnings'] : [])]) await visit(who, `#/${p}`);
      for (const p of get('/api/projects') ?? []) if (p.kind === undefined || p.kind === 'project') await visit(who, p.for_month ? `#/client/${p.client_id}/reports` : `#/project/${p.id}`, p.for_month ? FINE : CARD, 'the card');
      for (const c of get('/api/clients') ?? []) {
        const at = `#/client/${c.id}`;
        for (const t of ['overview', 'meetings', 'reports', 'projects', 'links', ...(who === 'member' ? [] : ['preview'])]) await visit(who, `${at}/${t}`, FINE);
        const hub = get(`/api/clients/${c.id}`);
        for (const m of hub?.meetings ?? []) await visit(who, `${at}/meetings/${m.id}`, CARD, 'the meeting');
        for (const p of hub?.projects ?? []) await visit(who, `${at}/projects/${p.id}`, CARD, 'the card');
        for (const p of get(`/api/clients/${c.id}/pages`) ?? []) await visit(who, `${at}/page/${p.id}`, "!document.querySelector('.page-box.was') && document.querySelector('.page-box .peek-title')", 'the page');
        for (const m of get(`/api/clients/${c.id}/months`) ?? []) {
          if (who !== 'member') await visit(who, `${at}/invoice/${m.month}`);
          if (m.id) await visit(who, `${at}/reports/${m.id}`, CARD, 'the report');
        }
      }
      for (const u of get('/api/users') ?? []) for (const m of get(`/api/reports/${u.id}/months`) ?? []) await visit(who, `#/reports/${u.id}/${m.month ?? m}`);
      for (const q of get('/api/quotes')?.quotes ?? []) await visit(who, `#/calculator/${q.id}`);
      const months = get('/api/earnings/months');
      for (const m of (Array.isArray(months) ? months : months?.months) ?? []) await visit(who, `#/earnings/${m.month ?? m}`);
      if (who === 'member') continue;
      // Making something new, from both places.
      await visit(who, '#/timeline', "document.querySelector('.page-box .tl')", 'the timeline');
      where = `${who} New`;
      await ev("document.querySelector('.bar-top .btn.primary').click()");
      await expect('the window of a new project', CARD);
      await visit(who, `#/client/${made.client}/projects`);
      where = `${who} Add project`;
      await ev("document.querySelector('.hub-top .btn').click()");
      await wait(500);
      await ev("[...document.querySelectorAll('.pop-item')].find((b) => b.textContent.trim() === 'New project')?.click()");
      await expect('the window of a new project', CARD);
    }

    // What clients see behind their links.
    await send('Network.clearBrowserCookies');
    for (const k of made.keys) {
      where = 'client link';
      await load(`/client#${k}`);
      await expect('the shared page', "document.querySelector('.share')?.innerText.includes('Check')");
      const rows = await ev("return document.querySelectorAll('.quick-row').length");
      for (let i = 0; i < rows; i++) {
        where = `client link, row ${i + 1}`;
        await load(`/client#${k}`);
        await expect('the shared page', "document.querySelector('.quick-row')");
        await ev(`document.querySelectorAll('.quick-row')[${i}].click()`);
        await expect('that page', "document.querySelector('.share')?.innerText.trim().length > 20");
      }
    }
    await send('Browser.close');
  } finally { await wait(200); browser.kill(); }
  return seen;
}

const began = Date.now();
let looked = 0;
let known = new Map();
let there = 0;
try {
  await start(old);
  if ((await ask(null, 'GET', '/api/me')).data.needs_setup) { // an empty studio gets an owner
    await ask(null, 'POST', '/api/setup', { code: 'check', name: 'Owner', login: 'owner', password: 'test-only-pass' });
  }
  signIn();
  there = rowsOf().projects.length;
  await addSamples();
  known = await answers();
  const before = rowsOf();
  await stop();
  await start(code);
  compareRows(before, rowsOf());
  compareAnswers(known, await answers([...known.keys()]));
  looked = await lookAround(known);
} catch (e) { fail(e.message); } finally { await stop(); clear(); }

for (const x of notes) console.log(`  note: ${x}`);
for (const x of bad.slice(0, 40)) console.log(`  PROBLEM: ${x}`);
if (bad.length > 40) console.log(`  ... and ${bad.length - 40} more`);
console.log(`${bad.length ? 'NOT OK' : 'OK'}: ${from} → this version, ${there} projects and pages of the studio and one new one of each kind, as ${Object.keys(people).join(', ')} and client: ${known.size} answers compared, ${looked} pages and cards opened, in ${Math.round((Date.now() - began) / 1000)} s.`);
process.exitCode = bad.length ? 1 : 0;
