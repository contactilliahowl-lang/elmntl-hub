import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createApp } from './app.js';
import { openDb } from './db.js';
import { connectPanel } from './panel.js';

const PORT = Number(process.env.PORT) || 4600;
const HOST = process.env.HOST || '127.0.0.1';
const DATA = process.env.DATA_DIR || fileURLToPath(new URL('../data', import.meta.url));
const PANEL = process.env.HUB_PANEL === '1';
const KEEP_BACKUPS = 14;

const backups = join(DATA, 'backups');
mkdirSync(backups, { recursive: true });

const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return {
    day: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
    time: `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`,
  };
};

// A new version may change how things are stored, so keep a copy from before it.
const db = openDb(join(DATA, 'studio.db'), {
  beforeUpgrade: (copyTo) => copyTo(join(backups, `manual-${stamp().day}-${stamp().time}.db`)),
});

function dailyBackup() {
  try {
    const file = join(backups, `studio-${stamp().day}.db`);
    if (existsSync(file)) return;
    db.backup(file);
    const old = readdirSync(backups).filter((f) => /^studio-[\d-]+\.db$/.test(f)).sort().slice(0, -KEEP_BACKUPS);
    for (const f of old) rmSync(join(backups, f));
  } catch (e) {
    console.error('Backup failed:', e.message);
  }
}
dailyBackup();
setInterval(dailyBackup, 60 * 60 * 1000).unref();

// Backups made by hand have their own name, so the daily clean-up never removes them.
const backupNow = () => {
  const { day, time } = stamp();
  db.backup(join(backups, `manual-${day}-${time}.db`));
};
const listBackups = () => readdirSync(backups)
  .filter((f) => /^(studio|manual)-[\d-]+\.db$/.test(f))
  .map((name) => ({ name, bytes: statSync(join(backups, name)).size }))
  .sort((a, b) => b.name.replace(/^\w+-/, '').localeCompare(a.name.replace(/^\w+-/, '')));

const setupCode = process.env.SETUP_CODE || randomBytes(9).toString('hex');
let publicUrl = null; // the address that works from anywhere, once the panel has it
const server = createApp({
  db, setupCode, filesDir: join(DATA, 'files'), secureCookies: process.env.SECURE_COOKIES === '1', publicUrl: () => publicUrl,
  telegram: { file: join(DATA, 'telegram.json'), api: process.env.TELEGRAM_API || undefined }, // (another address is only for trying it without Telegram)
});

let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  server.close();
  server.closeAllConnections();
  db.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

server.on('error', (e) => {
  if (PANEL) process.stdout.write(`@${JSON.stringify({ fatal: e.code || e.message })}\n`);
  console.error(e.code === 'EADDRINUSE'
    ? `Port ${PORT} is busy. The app may already be running: http://localhost:${PORT}`
    : e);
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 50);
});

server.listen(PORT, HOST, () => {
  if (PANEL) {
    const send = connectPanel({ db, setupCode, listBackups, backupNow, stop, setPublicUrl: (u) => { publicUrl = u; } });
    send({ ready: true });
    return;
  }
  const isNew = !db.get('SELECT 1 FROM users LIMIT 1');
  const url = `http://localhost:${PORT}/${isNew ? `#/setup/${setupCode}` : ''}`;
  console.log('\n  ELMNTL Studio is running. Keep this window open.\n');
  console.log(`  ${isNew ? 'First start, create the owner here' : 'On this PC'}:  ${url}`);
  if (HOST === '0.0.0.0') {
    for (const net of Object.values(networkInterfaces()).flat()) {
      if (net.family === 'IPv4' && !net.internal) console.log(`  For the team:  http://${net.address}:${PORT}`);
    }
  }
  console.log('');
  if (process.env.OPEN_BROWSER === '1' && process.platform === 'win32') {
    spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' }).unref();
  }
});
