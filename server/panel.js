import { networkInterfaces } from 'node:os';
import { createInterface } from 'node:readline';

const ONLINE_MS = 150_000; // Hidden browser tabs check in about once a minute.
const VIRTUAL = /virtual|vethernet|wsl|docker|vmware|loopback/i;

function addresses() {
  return Object.entries(networkInterfaces())
    .flatMap(([name, nets]) => nets.map((n) => ({ name, ...n })))
    .filter((n) => n.family === 'IPv4' && !n.internal && !n.address.startsWith('169.254.'))
    .sort((a, b) => VIRTUAL.test(a.name) - VIRTUAL.test(b.name)
      || b.address.startsWith('192.168.') - a.address.startsWith('192.168.'))
    .map((n) => n.address);
}

export function panelStatus(db, { setupCode, listBackups }) {
  const now = Date.now();
  const members = db
    .all('SELECT id, name, role, active, last_seen FROM users')
    .map((u) => ({ ...u, active: !!u.active, online: !!u.active && now - u.last_seen < ONLINE_MS }))
    .sort((a, b) => b.active - a.active || b.online - a.online || a.name.localeCompare(b.name));
  return {
    setup: members.length ? null : setupCode,
    addresses: addresses(),
    members,
    backups: listBackups(),
  };
}

export function setActive(db, id, active) {
  db.tx(() => {
    db.run('UPDATE users SET active=? WHERE id=?', active ? 1 : 0, id);
    if (!db.get("SELECT 1 FROM users WHERE role='owner' AND active=1")) {
      throw new Error('This is the only owner. Make someone else an owner first.');
    }
    if (!active) db.run('DELETE FROM sessions WHERE user_id=?', id);
  });
}

// The panel program talks to the server through its input and output, so nothing here is on the network.
// One JSON object per line. Lines for the panel start with @, everything else is log text.
export function connectPanel({ db, setupCode, listBackups, backupNow, stop, setPublicUrl }) {
  const send = (o) => process.stdout.write(`@${JSON.stringify(o)}\n`);
  const actions = {
    status() {},
    public: ({ url }) => setPublicUrl(typeof url === 'string' ? url : null),
    remove: ({ id }) => setActive(db, id, false),
    restore: ({ id }) => setActive(db, id, true),
    backup() { backupNow(); send({ notice: 'Backup made.' }); },
  };
  const lines = createInterface({ input: process.stdin });
  lines.on('line', (line) => {
    try {
      const cmd = JSON.parse(line);
      actions[cmd.do]?.(cmd);
    } catch (e) {
      send({ error: e.message });
    }
    try { send({ status: panelStatus(db, { setupCode, listBackups }) }); } catch (e) { send({ error: e.message }); }
  });
  // The panel is gone or is quitting: finish too.
  lines.on('close', stop);
  return send;
}
