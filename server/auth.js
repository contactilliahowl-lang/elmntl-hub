import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const SESSION_DAYS = 30;
const MAX_FAILS = 8;
const FAIL_WINDOW = 10 * 60 * 1000;

const sha = (s) => createHash('sha256').update(s).digest('hex');

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 32);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function checkPassword(password, stored) {
  const [salt, key] = stored.split(':').map((x) => Buffer.from(x, 'hex'));
  return timingSafeEqual(await scryptAsync(password, salt, 32), key);
}

export function safeEqual(a, b) {
  return timingSafeEqual(Buffer.from(sha(String(a))), Buffer.from(sha(String(b))));
}

export function startSession(db, userId) {
  const token = randomBytes(32).toString('base64url');
  const maxAge = SESSION_DAYS * 86400;
  db.run('DELETE FROM sessions WHERE expires < ?', Date.now());
  db.run('INSERT INTO sessions VALUES (?,?,?)', sha(token), userId, Date.now() + maxAge * 1000);
  return { token, maxAge };
}

// The dev build has its own cookie: on one PC, browsers share cookies between ports.
export const COOKIE = process.env.HUB_DEV === '1' ? 'sid_dev' : 'sid';
const COOKIE_RE = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`);
const tokenOf = (req) => COOKIE_RE.exec(req.headers.cookie || '')?.[1];

export function currentUser(db, req) {
  const token = tokenOf(req);
  if (!token) return null;
  return db.get(
    `SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
     WHERE s.token_hash=? AND s.expires>? AND u.active=1`, sha(token), Date.now()) || null;
}

export function endSession(db, req) {
  const token = tokenOf(req);
  if (token) db.run('DELETE FROM sessions WHERE token_hash=?', sha(token));
}

// Slows down password guessing: per person from one address, per address, and per person from everywhere
// (that one is high, so a stranger can't easily lock someone out).
export function createLimiter() {
  const tries = new Map();
  const recent = (key) => (tries.get(key) || []).filter((t) => t.at > Date.now() - FAIL_WINDOW);
  return {
    // Counts the try before the password is checked, so many at once don't slip through.
    // Returns null when blocked, or a function that takes the try back after a right password.
    enter(login, ip) {
      const keys = [[`both ${ip} ${login}`, MAX_FAILS], [`ip ${ip}`, 30], [`login ${login}`, 60]];
      if (keys.some(([key, max]) => recent(key).length >= max)) return null;
      const one = { at: Date.now() };
      for (const [key] of keys) {
        const list = [...recent(key), one];
        tries.delete(key); // (to the end: the oldest ones are dropped first)
        tries.set(key, list);
      }
      while (tries.size > 20_000) tries.delete(tries.keys().next().value);
      return () => {
        tries.delete(keys[0][0]);
        for (const [key] of keys.slice(1)) tries.set(key, recent(key).filter((t) => t !== one));
      };
    },
  };
}
