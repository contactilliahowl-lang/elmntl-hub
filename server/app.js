import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkPassword, COOKIE, createLimiter, currentUser, endSession, hashPassword, safeEqual, startSession,
} from './auth.js';
import { cleanCaret, createLive } from './live.js';
import { cleanBody, createFiles, isImage, safeLink, plainComment, taggedIn, taggedInComment } from './card.js';
import { buildEarnings, buildReport, clientMonth, clientMonths, earningMonths, invoiceOf, listSubscriptions, projectMoney, rateFor, reportMonths, setInvoice, setMonthlyBudget, setRate, setSubscriptionPrice } from './money.js';
import { clearBudget, hasChanges, listMonth, ownMonth, ownerIds, planSend, send, takeBack } from './send.js';

import { cleanQuote, FIRST_DEFAULTS, LIMITS, MARKETS, MAX_COEF } from './quotes.js';
import { cleanTag, createTelegram, follow } from './telegram.js';
import { followBudget, marginPrice, settleQuote } from '../public/js/quote.js';

const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
};
const STAGES = ['not_started', 'in_progress', 'in_review', 'done', 'frozen'];
// A lead can do exactly what a manager can. Only the name is different.
const RANKS = { member: 0, lead: 1, manager: 1, owner: 2 };
const ROLES = Object.keys(RANKS);
const MAX_FILE = 1024 ** 3;
const MAX_PHOTO = 50 * 1024 ** 2;
// What a client can add behind their link. The files are kept on the studio's own disk, so there is an end to it.
const CLIENT_FILE = 500 * 1024 ** 2;
const CLIENT_ALL = 5 * 1024 ** 3;
const CLIENT_FILES = 500;
const CLIENT_AT_ONCE = 4;
const PROGRAMS = /\.(exe|msi|msix|appx|com|scr|pif|cpl|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|url|reg|jar|dll|sys|inf|scf|chm|iso|img|vhd|vhdx|application|gadget|msc)$/i;
const SENT = Symbol('the answer was already sent');

class Fail extends Error {
  constructor(status, message, more) { super(message); this.status = status; this.more = more; }
}
const need = (ok, status, message) => { if (!ok) throw new Fail(status, message); };

// ---------- input checks ----------
const text = (v, label, max = 200) => {
  need(typeof v === 'string' && v.trim(), 400, `${label} is required.`);
  need(v.trim().length <= max, 400, `${label} is too long.`);
  return v.trim();
};
const freeText = (v, label, max) => {
  need(typeof v === 'string' && v.length <= max, 400, `${label} is too long.`);
  return v;
};
const oneOf = (v, list, label) => { need(list.includes(v), 400, `Unknown ${label}.`); return v; };
const toHundredths = (v, label, max) => {
  need(typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max, 400,
    `${label} must be a number from 0 to ${max.toLocaleString('en-US')}.`);
  return Math.round(v * 100);
};
const money = (v, label) => toHundredths(v, label, 100_000_000);
const day = (v, label) => {
  const ok = typeof v === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(v)
    && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
  need(ok, 400, `${label} is not a valid date.`);
  return v;
};
const month = (v) => {
  need(typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v), 400, 'That month is not valid.');
  return v;
};
const password = (v) => {
  need(typeof v === 'string' && v.length >= 8 && v.length <= 200, 400, 'Password needs at least 8 characters.');
  return v;
};

// Tailscale (or another HTTPS server on this PC) passes visitors on and says who they are.
// Only a program on this PC is believed.
const LOCAL = /^(::1|(::ffff:)?127\.0\.0\.1)$/;
function visitor(req) {
  const peer = req.socket.remoteAddress || '';
  const passedOn = LOCAL.test(peer) && req.headers['x-forwarded-for'];
  return {
    ip: passedOn ? passedOn.split(',').at(-1).trim() : peer,
    https: !!passedOn && req.headers['x-forwarded-proto'] === 'https',
  };
}

export function createApp({ db, setupCode, filesDir, secureCookies = false, publicUrl = () => null, telegram: telegramOptions = {} }) {
  const files = createFiles(filesDir);
  const limiter = createLimiter();
  const live = createLive((req) => currentUser(db, req));
  const telegram = createTelegram({ ...telegramOptions, db, link: publicUrl, changed: live.telegram });
  const routes = [];
  // kind: 'upload' takes a file, 'quiet' changes nothing that other people see.
  const route = (method, path, access, fn, kind) => {
    const pattern = new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`);
    routes.push({ method, pattern, access, fn, kind });
  };

  const atLeast = (user, role) => RANKS[user.role] >= RANKS[role];
  const hasUsers = () => !!db.get('SELECT 1 FROM users LIMIT 1');
  const findUser = (id) => {
    const u = db.get('SELECT * FROM users WHERE id=?', Number(id) || 0);
    need(u, 404, 'That person was not found.');
    return u;
  };
  const findProject = (id) => {
    const p = db.get('SELECT * FROM live_projects WHERE id=?', Number(id) || 0);
    need(p, 404, 'That project was not found.');
    return p;
  };
  // A project, a client or something a client has (a page, a meeting, a month's report): they all open as a page, with text, files and comments.
  const findPage = (id) => {
    const p = db.get('SELECT * FROM live_pages WHERE id=?', Number(id) || 0);
    need(p, 404, 'That page was not found.');
    return p;
  };
  const findClient = (id) => {
    const p = findPage(id);
    need(p.kind === 'client', 404, 'That client was not found.');
    return p;
  };
  const topProjectId = (id) => {
    if (id === null || id === undefined) return null;
    const p = findProject(id);
    need(!p.parent_id, 400, 'Choose a project, not a sub-item.');
    return p.id;
  };

  // Managers and leads run members' reports, but never their own pay or each other's.
  const canEditReport = (me, target) => me.role === 'owner' || (atLeast(me, 'manager') && target.role === 'member');
  const canViewReport = (me, target) => me.id === target.id || canEditReport(me, target);
  const editable = (me, userId, m) => {
    const target = findUser(userId);
    need(canEditReport(me, target), 403, 'You cannot change this report.');
    need(!db.get('SELECT 1 FROM paid_months WHERE user_id=? AND month=?', target.id, month(m)), 409,
      'This month is paid and locked. An owner can mark it unpaid to change it.');
    return target;
  };
  const report = (me, target, m) => ({
    ...buildReport(db, target, m), can_edit: canEditReport(me, target), can_pay: me.role === 'owner',
    comments: db.all(`SELECT c.id, c.user_id, c.text, c.created_at, u.name AS user_name FROM report_comments c
      JOIN users u ON u.id=c.user_id WHERE c.report_user=? AND c.month=? ORDER BY c.id`, target.id, m),
  });
  // ---------- tags ----------
  // Who may open a place: 'project/5', 'reports/3/2026-12' or 'earnings/2026-12'.
  const mayOpen = (user, place) => {
    const [kind, id] = place.split('/');
    if (kind === 'project') return true;
    if (kind === 'earnings') return user.role === 'owner';
    const target = db.get('SELECT * FROM users WHERE id=?', Number(id));
    return !!target && canViewReport(user, target);
  };
  const mention = (me, ids, { place, source, line, project = null, nth }) => {
    const told = [];
    for (const id of ids) {
      const user = db.get('SELECT * FROM users WHERE id=? AND active=1', id);
      if (!user || user.id === me.id || !mayOpen(user, place)) continue;
      const { lastInsertRowid } = db.run('INSERT INTO mentions (user_id, by_id, project_id, place, source, text, created_at) VALUES (?,?,?,?,?,?,?)',
        user.id, me.id, project, place, source, line.trim().slice(0, 300), new Date().toISOString());
      if (project) telegram.tagged({ id: lastInsertRowid, user: user.id, project, nth });
      told.push(user.id);
    }
    if (told.length) live.mentions(told);
  };
  // Tags that are new in a project's text. One that is taken out before it was seen goes again.
  const mentionInText = (me, p, before, now) => {
    const [old, fresh] = [taggedIn(before), taggedIn(now)];
    const place = `project/${p.id}`;
    telegram.typed({ project: p.id, by: me.id, was: old, now: fresh });
    for (const [id, lines] of fresh) {
      const had = old.get(id) ?? [];
      if (lines.length <= had.length) continue;
      const kept = new Set(follow(had, lines));
      const nth = lines.findIndex((_, i) => !kept.has(i));
      mention(me, [id], { place, source: 'text', line: lines[nth], project: p.id, nth });
    }
    const gone = [...old.keys()].filter((id) => !fresh.has(id)
      && db.run("DELETE FROM mentions WHERE user_id=? AND place=? AND source='text' AND seen=0", id, place).changes);
    if (gone.length) live.mentions(gone);
  };
  const mentionInComment = (me, place, source, comment, project) =>
    mention(me, taggedInComment(comment), { place, source, line: plainComment(comment), project });
  const forgetComment = (source) => {
    const users = db.all('SELECT DISTINCT user_id FROM mentions WHERE source=?', source).map((x) => x.user_id);
    db.run('DELETE FROM mentions WHERE source=?', source);
    if (users.length) live.mentions(users);
  };

  const publicUser = (u) => ({ id: u.id, name: u.name, role: u.role, active: !!u.active, color: u.color });

  const session = (req, res, userId) => {
    const secure = secureCookies || visitor(req).https;
    const { token, maxAge } = startSession(db, userId);
    res.setHeader('Set-Cookie',
      `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
  };

  // ---------- sign-in ----------
  route('GET', '/api/me', 'public', ({ me }) => ({
    needs_setup: !hasUsers(), me: me ? { ...publicUser(me), login: me.login } : null,
    dev: process.env.HUB_DEV === '1', address: me ? publicUrl() : null,
  }));

  route('POST', '/api/setup', 'public', async ({ req, body, res }) => {
    need(!hasUsers(), 409, 'The studio is already set up.');
    need(safeEqual(body.code || '', setupCode), 403,
      'Open the setup link shown in the app window on the computer that runs it.');
    const name = text(body.name, 'Name', 80);
    const login = text(body.login, 'Login', 80);
    const hash = await hashPassword(password(body.password));
    const id = db.tx(() => {
      need(!hasUsers(), 409, 'The studio is already set up.');
      return Number(db.run("INSERT INTO users (name, login, password, role) VALUES (?,?,?,'owner')",
        name, login, hash).lastInsertRowid);
    });
    session(req, res, id);
    return { ok: true };
  }, 'quiet');

  let nobody; // Checked for unknown logins, so the time taken doesn't tell who exists.
  route('POST', '/api/login', 'public', async ({ req, body, res }) => {
    const login = text(body.login, 'Login', 80);
    need(typeof body.password === 'string' && body.password.length <= 200, 400, 'Password is required.');
    const forgive = limiter.enter(login.toLowerCase(), visitor(req).ip);
    need(forgive, 429, 'Too many attempts. Wait 10 minutes and try again.');
    const u = db.get('SELECT * FROM users WHERE login=? AND active=1', login);
    nobody ||= hashPassword(setupCode);
    const ok = (await checkPassword(body.password, u ? u.password : await nobody)) && u;
    need(ok, 401, 'Wrong login or password.');
    forgive();
    session(req, res, u.id);
    return { ok: true };
  }, 'quiet');

  route('POST', '/api/logout', 'member', ({ req, res }) => {
    endSession(db, req);
    res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
    return { ok: true };
  }, 'quiet');

  route('POST', '/api/password', 'member', async ({ me, body, res }) => {
    need(typeof body.current === 'string' && (await checkPassword(body.current, me.password)), 400,
      'Your current password is not right.');
    const hash = await hashPassword(password(body.password));
    db.run('UPDATE users SET password=? WHERE id=?', hash, me.id);
    db.run('DELETE FROM sessions WHERE user_id=?', me.id);
    session(req, res, me.id);
    return { ok: true };
  });

  // Your own name and color.
  route('PATCH', '/api/me', 'member', ({ me, body }) => {
    const name = 'name' in body ? text(body.name, 'Name', 80) : me.name;
    const color = 'color' in body ? String(body.color).toLowerCase() : me.color;
    need(color === me.color || /^#[0-9a-f]{6}$/.test(color), 400, 'That color is not valid.');
    db.run('UPDATE users SET name=?, color=? WHERE id=?', name, color, me.id);
    return publicUser(findUser(me.id));
  });

  // ---------- Telegram ----------
  // The token goes in and never comes out again: not to the browser, not into the log.
  const hasBot = (me) => need(telegram.about(me.id).bot, 409, 'There is no Telegram bot yet.');
  route('GET', '/api/telegram', 'member', ({ me }) => telegram.about(me.id));
  route('PUT', '/api/telegram/bot', 'owner', async ({ me, body }) => {
    const token = text(body.token, 'Token', 200);
    need(/^\d{3,20}:[\w-]{20,100}$/.test(token), 400, 'That is not a token. It looks like 123456789:ABC... and comes from @BotFather.');
    const { photo } = await telegram.setBot(token).catch((e) => {
      throw new Fail(e.taken ? 409 : 400, e.taken ? e.message : [401, 404].includes(e.code) ? 'Telegram does not know this token. Copy it again from @BotFather.' : 'Telegram does not answer right now. Try again in a minute.');
    });
    return { ...telegram.about(me.id), photo };
  }, 'quiet');
  route('DELETE', '/api/telegram/bot', 'owner', ({ me }) => { telegram.removeBot(); return telegram.about(me.id); }, 'quiet');
  route('POST', '/api/telegram/connect', 'member', ({ me }) => { hasBot(me); return { link: telegram.code(me.id) }; }, 'quiet');
  route('DELETE', '/api/telegram/connect', 'member', ({ me }) => { telegram.disconnect(me.id); return telegram.about(me.id); }, 'quiet');
  route('PATCH', '/api/telegram', 'member', ({ me, body }) => { telegram.pause(me.id, body.on === false); return telegram.about(me.id); }, 'quiet');
  // Who the bot writes to. They still have to press Start in it once: Telegram lets no bot write first.
  route('PUT', '/api/users/:id/telegram', 'owner', ({ params, body }) => {
    const u = findUser(params.id);
    const tag = cleanTag(body.tag);
    need(tag !== null, 400, 'That is not a Telegram name. It looks like @kate_draws.');
    need(telegram.setTag(u.id, tag), 409, 'Someone else already has that Telegram name.');
    return telegram.team().get(u.id) ?? { tag: '', on: false };
  }, 'quiet');

  // ---------- team ----------
  route('GET', '/api/users', 'member', ({ me }) => {
    const tags = me.role === 'owner' && telegram.team();
    return db.all('SELECT * FROM users ORDER BY active DESC, name COLLATE NOCASE').map((u) => ({
      ...publicUser(u), ...(me.role === 'member' ? {} : { last_seen: u.last_seen }), ...(me.role === 'owner' ? { login: u.login, rate: rateNow(u.id), telegram: tags.get(u.id) ?? { tag: '', on: false } } : {}),
    }));
  });

  // Leads and managers can add members. Everything else about the team is for owners.
  route('POST', '/api/users', 'manager', async ({ me, body }) => {
    const name = text(body.name, 'Name', 80);
    const login = text(body.login, 'Login', 80);
    const role = oneOf(body.role, ROLES, 'role');
    need(me.role === 'owner' || role === 'member', 403, 'Only owners can add leads, managers and owners.');
    const rate = money(body.rate ?? 0, 'Rate');
    const payment = freeText(body.payment ?? '', 'Payment method', 2000);
    const hash = await hashPassword(password(body.password));
    need(!db.get('SELECT 1 FROM users WHERE login=?', login), 409, 'That login is already taken.');
    return db.tx(() => {
      const id = Number(db.run('INSERT INTO users (name, login, password, role, payment) VALUES (?,?,?,?,?)',
        name, login, hash, role, payment).lastInsertRowid);
      setRate(db, id, '0000-00', rate);
      return publicUser(findUser(id));
    });
  });

  route('PATCH', '/api/users/:id', 'owner', async ({ params, body }) => {
    const u = findUser(params.id);
    const next = {
      name: 'name' in body ? text(body.name, 'Name', 80) : u.name,
      role: 'role' in body ? oneOf(body.role, ROLES, 'role') : u.role,
      active: 'active' in body ? (body.active ? 1 : 0) : u.active,
      password: 'password' in body ? await hashPassword(password(body.password)) : u.password,
    };
    db.tx(() => {
      db.run('UPDATE users SET name=?, role=?, active=?, password=? WHERE id=?',
        next.name, next.role, next.active, next.password, u.id);
      need(db.get("SELECT 1 FROM users WHERE role='owner' AND active=1"), 409, 'The studio needs at least one active owner.');
      if (!next.active || 'password' in body) db.run('DELETE FROM sessions WHERE user_id=?', u.id);
    });
    return publicUser(findUser(u.id));
  });

  // ---------- projects ----------
  // Budgets are left out for everyone here. Only the earnings page has them.
  // A page that is not a project is only here when it is asked for by its number.
  const listProjects = (me, page = null) => {
    const members = Map.groupBy(db.all('SELECT * FROM project_members'), (m) => m.project_id);
    const comments = new Map(db.all('SELECT project_id, COUNT(*) AS n FROM comments GROUP BY project_id').map((c) => [c.project_id, c.n]));
    const favorites = new Set(db.all('SELECT project_id FROM favorites WHERE user_id=?', me.id).map((f) => f.project_id));
    return db.all(`SELECT id, parent_id, name, stage, start, end, icon, type, lead_id, archived, team_only, kind, for_month, (SELECT c.id FROM live_pages c WHERE c.id=p.client_id) AS client_id
      FROM ${page ? 'live_pages' : 'live_projects'} p ${page ? 'WHERE id=?' : "WHERE for_month='' ORDER BY place IS NULL, place, start, id"}`, ...(page ? [page] : [])).map((p) => ({
      ...p,
      type: JSON.parse(p.type),
      archived: !!p.archived,
      team_only: !!p.team_only,
      members: (members.get(p.id) || []).map((m) => m.user_id),
      comments: comments.get(p.id) || 0,
      favorite: favorites.has(p.id),
    }));
  };
  // The files next to a client's main page, and what happened to them. Behind the link, people are only "the studio".
  const providedIn = (id, forClient) => db.all(`SELECT id, name, url, bytes, added_at, team_only FROM assets WHERE project_id=? AND provided=1 ${forClient ? 'AND team_only=0' : ''} ORDER BY id DESC`, id)
    .map(({ team_only: hidden, ...a }) => ({ ...a, picture: !a.url && isImage(a.name), ...(forClient ? {} : { team_only: !!hidden }) }));
  const logOf = (id, forClient) => db.all(`SELECT l.asset_id, l.action, l.name, l.bytes, l.at, l.by_id, u.name AS by_name,
      l.action='add' AND a.id IS NOT NULL AS here, a.url FROM provided_log l LEFT JOIN users u ON u.id=l.by_id LEFT JOIN assets a ON a.id=l.asset_id AND a.added_at=l.at
    WHERE l.client_id=? ${forClient ? 'AND l.team_only=0' : ''} ORDER BY l.id DESC LIMIT 200`, id)
    .map(({ by_id: by, by_name: name, here, ...l }) => ({ ...l, here: !!here, by: by === null ? null : forClient ? 'studio' : { id: by, name } }));
  const logFile = (a, by, action, at = new Date().toISOString()) => db.run('INSERT INTO provided_log (client_id, asset_id, by_id, action, name, bytes, team_only, at) VALUES (?,?,?,?,?,?,?,?)',
    a.project_id, a.id, by, action, a.name, a.bytes ?? 0, a.team_only ?? 0, at) &&
    db.run('DELETE FROM provided_log WHERE client_id=? AND id <= (SELECT id FROM provided_log WHERE client_id=? ORDER BY id DESC LIMIT 1 OFFSET 1000)', a.project_id, a.project_id); // (nobody reads further back)
  // saved: { id, bytes } of a file on the disk, or { url }.
  const addProvided = (id, name, saved, by, takeBackWith = null) => db.tx(() => {
    const asset = { project_id: id, name, bytes: saved.bytes ?? null };
    const at = new Date().toISOString();
    asset.id = Number(db.run('INSERT INTO assets (project_id, name, file, url, bytes, provided, added_at, take_back) VALUES (?,?,?,?,?,1,?,?)', id, name, saved.id ?? null, saved.url ?? null, asset.bytes, at, takeBackWith).lastInsertRowid);
    logFile(asset, by, 'add', at);
    return asset.id;
  });
  const webLink = (v) => {
    const url = safeLink(v);
    need(url && /^https?:/i.test(url), 400, 'That is not a web link.');
    return url;
  };
  // Signs that can't be seen could make a name look like another kind of file.
  const fileName = (req) => text(decodeURIComponent(req.headers['x-file-name'] || '').replace(/[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ''), 'File name', 255);
  const isMonthly = (id) => !!db.get('SELECT monthly FROM project_money WHERE project_id=?', id)?.monthly;
  const card = (me, id) => {
    const { body, body_rev: rev, parent_id: parentId, master, kind, cover, time, hours_shared: hoursShared, share, share_files: shareFiles, tint, meet } = findPage(id);
    const canEdit = atLeast(me, 'manager');
    return {
      ...listProjects(me, id)[0],
      body: JSON.parse(body),
      rev,
      master,
      cover,
      ...(kind === 'meeting' ? { time: time / 100 } : {}),
      ...(kind === 'report' ? { hours_shared: !!hoursShared } : {}),
      can_edit: canEdit,
      ...(canEdit && kind === 'project' ? { share, share_files: !!shareFiles } : {}),
      ...(me.role === 'owner' && !parentId && kind === 'project' ? { monthly: isMonthly(id) } : {}),
      blocked_by: db.all('SELECT blocker_id AS id FROM project_blocks WHERE blocked_id=? AND blocker_id IN (SELECT id FROM live_projects)', id).map((x) => x.id),
      blocking: db.all('SELECT blocked_id AS id FROM project_blocks WHERE blocker_id=? AND blocked_id IN (SELECT id FROM live_projects)', id).map((x) => x.id),
      ...(kind === 'client' ? { tint, meet, provided: providedIn(id), log: logOf(id) } : {}),
      assets: db.all('SELECT id, name, url, bytes, file, team_only FROM assets WHERE project_id=? AND photo=0 AND provided=0 ORDER BY id', id)
        .map(({ file, ...a }) => ({ ...a, team_only: !!a.team_only, picture: file && isImage(a.name) ? file : null })),
      comments: db.all(`SELECT c.id, c.text, c.created_at, c.user_id, u.name AS user_name FROM comments c
        JOIN users u ON u.id=c.user_id WHERE c.project_id=? ORDER BY c.id`, id)
        .map((c) => ({ ...c, can_delete: c.user_id === me.id || me.role === 'owner' })),
    };
  };
  const saveMembers = (projectId, ids) => {
    need(Array.isArray(ids) && ids.length <= 200, 400, 'People list is not valid.');
    db.run('DELETE FROM project_members WHERE project_id=?', projectId);
    for (const id of new Set(ids)) db.run('INSERT INTO project_members VALUES (?,?)', projectId, findUser(id).id);
  };
  const saveBlocks = (projectId, ids, mine, other) => {
    need(Array.isArray(ids) && ids.length <= 200, 400, 'Project list is not valid.');
    db.run(`DELETE FROM project_blocks WHERE ${mine}=?`, projectId);
    for (const id of new Set(ids)) {
      need(findProject(id).id !== projectId, 400, 'A project cannot block itself.');
      db.run(`INSERT INTO project_blocks (${mine}, ${other}) VALUES (?,?)`, projectId, id);
    }
  };
  const tags = (v) => {
    need(Array.isArray(v) && v.length <= 20, 400, 'Type is not valid.');
    return [...new Set(v.map((t) => text(t, 'Type', 40)))];
  };
  const icon = (v) => {
    need(typeof v === 'string' && (v === '' || /^i:[a-z]+:[a-z]+$/.test(v) || /^e:.{1,16}$/u.test(v) || (v.startsWith('f:') && isPhotoHere(v.slice(2)))), 400, 'That icon is not valid.');
    return v;
  };
  const isPhotoHere = (file) => /^[0-9a-f]{32}$/.test(file) && !!db.get('SELECT 1 FROM assets WHERE file=? AND photo=1', file);
  const cover = (v) => { need(v === '' || (typeof v === 'string' && isPhotoHere(v)), 400, 'That photo is not here anymore.'); return v; };
  // Hours and costs belong to whole projects, so one that has them can't move under another.
  const newParent = (v, old) => {
    const parent = topProjectId(v);
    if (parent === old.parent_id || parent === null) return parent;
    need(parent !== old.id, 400, 'A project cannot be inside itself.');
    need(!db.get('SELECT 1 FROM live_projects WHERE parent_id=?', old.id), 409, 'This project has sub-items, so it cannot become one.');
    need(!db.get('SELECT 1 FROM projects WHERE parent_id=?', old.id), 409, 'This project has sub-items in the Trash, so it cannot become one.');
    need(!old.budget && !db.get('SELECT 1 FROM hours WHERE project_id=?', old.id) && !db.get('SELECT 1 FROM costs WHERE project_id=?', old.id),
      409, 'This project is already used in reports or earnings, so it cannot become a sub-item.');
    return parent;
  };
  const projectName = (v) => {
    need(typeof v === 'string', 400, 'Name is not valid.');
    return v.trim() ? text(v, 'Name') : 'Untitled';
  };
  const masterLink = (v) => {
    const link = v === '' ? '' : safeLink(v);
    need(link !== null, 400, 'That is not a web link.');
    return link;
  };
  // What can be changed on a page that is not a project.
  const FIELDS = {
    client: ['name', 'icon', 'cover', 'tint', 'meet'], page: ['name', 'icon', 'cover', 'team_only'],
    meeting: ['name', 'icon', 'start', 'end', 'members', 'team_only', 'time'], report: ['icon', 'team_only', 'hours_shared'],
  };
  const usedMethods = () => db.all("SELECT method FROM project_money WHERE method<>'' UNION SELECT method FROM project_months WHERE method<>'' ORDER BY 1 COLLATE NOCASE").map((r) => r.method);
  const monthName = (m) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const monthTitle = (client, m) => `${client.slice(0, 170)} - ${monthName(m)}`;
  const saveProject = (old, body) => {
    need(!FIELDS[old.kind] || Object.keys(body).every((k) => FIELDS[old.kind].includes(k)), 400, 'That cannot be changed here.');
    const p = {
      name: 'name' in body ? projectName(body.name) : old.name,
      stage: 'stage' in body ? oneOf(body.stage, STAGES, 'stage') : old.stage,
      start: 'start' in body ? day(body.start, 'Start date') : old.start,
      end: 'end' in body ? day(body.end, 'End date') : old.end,
      icon: 'icon' in body ? icon(body.icon) : old.icon,
      type: 'type' in body ? JSON.stringify(tags(body.type)) : old.type,
      lead: 'lead_id' in body ? (body.lead_id === null ? null : findUser(body.lead_id).id) : old.lead_id,
      master: 'master' in body ? masterLink(body.master) : old.master,
      parent: 'parent_id' in body ? newParent(body.parent_id, old) : old.parent_id,
      client: 'client_id' in body ? (body.client_id === null ? null : findClient(body.client_id).id) : old.client_id,
    };
    need(p.end >= p.start, 400, 'The end date is before the start date.');
    need(!('client_id' in body) || !p.parent, 400, 'Choose the client on the whole project. Its sub-items go with it.');
    need(!('archived' in body) || typeof body.archived === 'boolean', 400, 'Choose archived or not.');
    need(!body.archived || !p.parent, 400, 'Archive the whole project. Its sub-items go with it.');
    const archived = p.parent ? 0 : Number(body.archived ?? old.archived);
    db.run('UPDATE projects SET name=?,stage=?,start=?,end=?,icon=?,type=?,lead_id=?,parent_id=?,archived=?,master=?,client_id=?,team_only=?,cover=?,time=?,hours_shared=? WHERE id=?',
      p.name, p.stage, p.start, p.end, p.icon, p.type, p.lead, p.parent, archived, p.master, p.client, 'team_only' in body ? (body.team_only ? 1 : 0) : old.team_only,
      'cover' in body ? cover(body.cover) : old.cover, old.kind === 'meeting' && 'time' in body ? toHundredths(body.time, 'Hours', 24) : old.time,
      'hours_shared' in body ? (body.hours_shared ? 1 : 0) : old.hours_shared, old.id);
    if (old.kind === 'client') {
      need(!('tint' in body) || body.tint === '' || /^#[0-9a-f]{6}$/.test(body.tint), 400, 'That color is not valid.');
      db.run('UPDATE projects SET tint=?, meet=? WHERE id=?', body.tint ?? old.tint, 'meet' in body ? (body.meet === '' ? '' : webLink(body.meet)) : old.meet, old.id);
    }
    // Hidden from the client also means that a link to it stops.
    if (old.kind === 'project' && body.team_only) db.run('UPDATE projects SET share=NULL WHERE id=?', old.id);
    // What was calculated for a client's months is named after the client.
    if (old.kind === 'client' && (p.name !== old.name || p.icon !== old.icon)) {
      for (const x of db.all("SELECT id, name, for_month FROM projects WHERE client_id=? AND for_month<>''", old.id)) {
        const name = monthTitle(p.name, x.for_month);
        db.run('UPDATE quotes SET name=? WHERE project_id=? AND name=?', name, x.id, x.name);
        db.run('UPDATE projects SET name=?, icon=? WHERE id=?', name, p.icon, x.id);
      }
    }
    if ('members' in body) saveMembers(old.id, body.members);
    if ('blocked_by' in body) saveBlocks(old.id, body.blocked_by, 'blocked_id', 'blocker_id');
    if ('blocking' in body) saveBlocks(old.id, body.blocking, 'blocker_id', 'blocked_id');
  };

  route('GET', '/api/projects', 'member', ({ me }) => listProjects(me));
  route('GET', '/api/projects/:id', 'member', ({ me, params }) => card(me, findPage(params.id).id));

  route('POST', '/api/projects', 'manager', ({ me, body }) => db.tx(() => {
    const start = day(body.start, 'Start date');
    const end = day(body.end, 'End date');
    need(end >= start, 400, 'The end date is before the start date.');
    const id = Number(db.run("INSERT INTO projects (parent_id,name,stage,start,end) VALUES (?,'Untitled','not_started',?,?)",
      topProjectId(body.parent_id), start, end).lastInsertRowid);
    const { parent_id: _, ...rest } = body;
    saveProject(findProject(id), rest);
    return card(me, id);
  }));

  // A project that is paid once counts in the month it ends. When that changes, what its calculation put into reports goes along.
  // Changes in the calculation that did not go there yet stay out of it.
  const numbersOf = (p) => {
    if (p.kind !== 'project' || p.parent_id || p.for_month) return null;
    const row = db.get('SELECT id FROM quotes WHERE project_id=? AND sent IS NOT NULL ORDER BY id', p.id);
    const q = row && findQuote(row.id);
    return q && !hasChanges(planSend(db, q, p, thisMonth())) ? q : null;
  };
  route('PATCH', '/api/projects/:id', 'manager', ({ me, params, body }) => db.tx(() => {
    const old = findPage(params.id);
    const move = 'end' in body && !isMonthly(old.id) && numbersOf(old);
    saveProject(old, body);
    if (move) send(db, move, findProject(old.id), thisMonth());
    return card(me, old.id);
  }));

  // ---------- clients ----------
  // A client's own page keeps its links and files as assets. Everything else a client has is a page of its own. None of it is on the timeline,
  // and none of it holds money: a month's report only shows what is in people's reports and in Earnings.
  const byDay = () => new Date().toISOString().slice(0, 10);
  const newPage = (kind, name, date, client = null) => Number(db.run("INSERT INTO projects (name, stage, start, end, kind, client_id) VALUES (?,'not_started',?,?,?,?)", name, date, date, kind, client).lastInsertRowid);
  const lineOf = (b) => b.s.map((s) => s.x).join('').trim();
  const firstLine = (blocks) => (blocks.map(lineOf).find(Boolean) ?? '').slice(0, 160);
  route('GET', '/api/clients', 'member', () => db.all("SELECT id, name, icon, tint FROM live_pages WHERE kind='client' ORDER BY name COLLATE NOCASE, id"));
  route('POST', '/api/clients', 'manager', ({ body }) => ({ id: newPage('client', text(body.name, 'Name'), byDay()) }));
  route('GET', '/api/clients/:id', 'member', ({ me, params }) => {
    const c = findClient(params.id);
    const members = Map.groupBy(db.all('SELECT * FROM project_members'), (m) => m.project_id);
    return {
      ...card(me, c.id),
      ...(atLeast(me, 'manager') ? { share: c.share, client_adds: !!c.client_adds, log_shared: !!c.log_shared } : {}),
      from_day: c.from_day, to_day: c.to_day,
      projects: listProjects(me).filter((p, _, all) => p.client_id === c.id || (p.parent_id && all.some((x) => x.id === p.parent_id && x.client_id === c.id))),
      meetings: db.all(`SELECT id, name, icon, start, body, team_only, time, (SELECT COUNT(*) FROM comments WHERE project_id=p.id) AS comments
        FROM live_pages p WHERE kind='meeting' AND client_id=? ORDER BY start DESC, id DESC`, c.id).map(({ body, ...m }) => {
        const blocks = JSON.parse(body);
        return {
          ...m,
          time: m.time / 100,
          team_only: !!m.team_only,
          members: (members.get(m.id) || []).map((x) => x.user_id),
          first: firstLine(blocks),
          todos: blocks.filter((b) => b.t === 'todo' && !b.d && lineOf(b)).length,
        };
      }),
    };
  });
  route('POST', '/api/clients/:id/meetings', 'manager', ({ me, params, body }) =>
    card(me, newPage('meeting', 'Untitled', day(body.day, 'Date'), findClient(params.id).id)));

  // ---------- pages inside pages ----------
  const findSub = (id, client) => {
    const p = findPage(id);
    need(p.kind === 'page' && p.client_id === client, 404, 'That page was not found.');
    return p;
  };
  // Puts a page in another one (or right in the client), before one of those that are there or at the end.
  const putPage = (p, parent, before = null) => {
    for (let up = parent; up; up = db.get('SELECT parent_id FROM projects WHERE id=?', up).parent_id) need(up !== p.id, 400, 'A page cannot be inside itself.');
    const ids = db.all("SELECT id FROM live_pages WHERE kind='page' AND client_id=? AND parent_id IS ? ORDER BY place IS NULL, place, id", p.client_id, parent).map((x) => x.id).filter((id) => id !== p.id);
    const at = ids.indexOf(before);
    ids.splice(at < 0 ? ids.length : at, 0, p.id);
    db.run('UPDATE projects SET parent_id=? WHERE id=?', parent, p.id);
    ids.forEach((id, i) => db.run('UPDATE projects SET place=? WHERE id=?', i + 1, id));
  };
  route('GET', '/api/clients/:id/pages', 'member', ({ params }) =>
    db.all(`SELECT id, parent_id, name, icon, team_only FROM live_pages WHERE kind='page' AND client_id=? ORDER BY place IS NULL, place, id`, findClient(params.id).id)
      .map((x) => ({ ...x, team_only: !!x.team_only })));
  route('POST', '/api/clients/:id/pages', 'manager', ({ me, params, body }) => db.tx(() => {
    const c = findClient(params.id);
    const parent = body.parent_id ? findSub(body.parent_id, c.id).id : null;
    const id = newPage('page', projectName(body.name ?? ''), byDay(), c.id);
    putPage(findPage(id), parent);
    return card(me, id);
  }));
  route('PUT', '/api/pages/:id/place', 'manager', ({ params, body }) => db.tx(() => {
    const p = findPage(params.id);
    need(p.kind === 'page', 404, 'That page was not found.');
    putPage(p, body.parent_id ? findSub(body.parent_id, p.client_id).id : null, body.before ?? null);
    return { ok: true };
  }));

  // ---------- a client's months ----------
  const seenBy = (me) => db.all('SELECT * FROM users ORDER BY name COLLATE NOCASE').filter((u) => canViewReport(me, u));
  const monthPages = (client) => new Map(db.all("SELECT id, start, body, team_only FROM live_pages WHERE kind='report' AND client_id=? ORDER BY id DESC", client)
    .map((r) => [r.start.slice(0, 7), { id: r.id, team_only: !!r.team_only, first: firstLine(JSON.parse(r.body)) }]));
  route('GET', '/api/clients/:id/months', 'member', ({ me, params }) => {
    const c = findClient(params.id);
    const seen = new Set(seenBy(me).map((u) => u.id));
    const pages = monthPages(c.id);
    return clientMonths(db, c.id, thisMonth(), (id) => seen.has(id)).map(({ money: cents, ...m }) => ({
      ...m, id: null, team_only: true, first: '', ...pages.get(m.month), ...(me.role === 'owner' ? { money: cents } : {}),
    }));
  });
  // The page of a month is made when someone opens it the first time. The client doesn't see it until it is shown to them.
  route('POST', '/api/clients/:id/months', 'manager', ({ me, params, body }) => db.tx(() => {
    const c = findClient(params.id);
    const m = month(body.month);
    need(/^20/.test(m), 400, 'That month is not valid.');
    let id = monthPages(c.id).get(m)?.id;
    if (!id) {
      id = newPage('report', monthName(m), `${m}-01`, c.id);
      db.run('UPDATE projects SET team_only=1 WHERE id=?', id);
    }
    return card(me, id);
  }));
  // The calculation of the work in a month that belongs to none of the client's projects, made when someone opens it the first time.
  // When an owner does, it is bound right away: what is written there goes into reports and Earnings like for any project.
  route('POST', '/api/clients/:id/months/:month/quote', 'manager', ({ me, params }) => db.tx(() => {
    const c = findClient(params.id);
    const m = month(params.month);
    need(/^20/.test(m), 400, 'That month is not valid.');
    let p = db.get('SELECT * FROM live_projects WHERE client_id=? AND for_month=?', c.id, m);
    if (!p) {
      const [y, n] = m.split('-').map(Number);
      const last = new Date(Date.UTC(y, n, 0)).getUTCDate();
      p = findProject(db.run("INSERT INTO projects (name, stage, start, end, icon, client_id, for_month) VALUES (?,'in_progress',?,?,?,?,?)",
        monthTitle(c.name, m), `${m}-01`, `${m}-${last}`, c.icon, c.id, m).lastInsertRowid);
    }
    return { id: quoteOf(me, p) };
  }));
  route('GET', '/api/clients/:id/months/:month', 'member', ({ me, params }) => {
    const c = findClient(params.id);
    const owner = me.role === 'owner';
    const people = new Map(seenBy(me).map((u) => [u.id, u]));
    const now = clientMonth(db, c.id, month(params.month), [...people.values()]);
    return {
      ...now, client: { name: c.name, icon: c.icon, tint: c.tint }, sees_all: owner,
      ...(owner ? { invoice: invoiceOf(projectMoney(db).filter((p) => p.client === c.id && p.month === params.month)), methods: usedMethods() } : {}), can_add: atLeast(me, 'manager'),
      projects: now.projects.map(({ money: cents, counts, budget: _, costs, ...p }) => ({
        ...p,
        people: p.people.map((x) => ({ ...x, can_edit: canEditReport(me, people.get(x.id)) && !x.paid })),
        ...(atLeast(me, 'manager') ? { costs } : {}),
        ...(owner ? { money: cents, counts } : { counts: counts && { month: counts.month } }),
      })),
    };
  });

  // The status and payment method of the whole invoice.
  route('PUT', '/api/clients/:id/months/:month/money', 'owner', ({ params, body }) => db.tx(() => {
    const c = findClient(params.id);
    setInvoice(db, c.id, month(params.month), {
      ...('status' in body ? { status: oneOf(body.status, ['unfinished', 'waiting', 'paid'], 'status') } : {}),
      ...('method' in body ? { method: freeText(body.method, 'Payment method', 60).trim() } : {}),
    });
    return { ok: true };
  }));

  // ---------- the link for a client ----------
  // Whoever has it can look without signing in. Turned off and on again it is another link.
  route('PUT', '/api/clients/:id/share', 'manager', ({ params, body }) => {
    const c = findClient(params.id);
    for (const k of ['on', 'adds', 'log']) need(!(k in body) || typeof body[k] === 'boolean', 400, 'Choose on or off.');
    const share = 'on' in body ? (body.on ? c.share ?? randomBytes(32).toString('hex') : null) : c.share;
    const adds = 'adds' in body ? Number(body.adds) : c.client_adds;
    const log = 'log' in body ? Number(body.log) : c.log_shared;
    db.run('UPDATE projects SET share=?, client_adds=?, log_shared=? WHERE id=?', share, adds, log, c.id);
    return { share, client_adds: !!adds, log_shared: !!log };
  });
  // The same for one project. files: whether its assets and export link are shown.
  route('PUT', '/api/projects/:id/share', 'manager', ({ params, body }) => {
    const p = findProject(params.id);
    need(!p.for_month, 404, 'That project was not found.');
    for (const k of ['on', 'files']) need(!(k in body) || typeof body[k] === 'boolean', 400, 'Choose on or off.');
    const share = 'on' in body ? (body.on ? p.share ?? randomBytes(32).toString('hex') : null) : p.share;
    const shown = 'files' in body ? Number(body.files) : p.share_files;
    db.run('UPDATE projects SET share=?, share_files=? WHERE id=?', share, shown, p.id);
    return { share, share_files: !!shown };
  });
  // Everything a client gets from their hub comes from these. People, comments, money and what is written in projects are left out on purpose,
  // and hours are only there for a month where someone turned them on.
  const shared = (key) => {
    const c = /^[0-9a-f]{64}$/.test(key) && db.get("SELECT id, name, icon, cover, body, tint, meet FROM live_pages WHERE kind='client' AND share=?", key);
    need(c, 404, 'This link does not work anymore.');
    return { ...c, body: JSON.parse(c.body) };
  };
  const sharedOf = (c, kind, order) => db.all(`SELECT id, parent_id, name, icon, cover, start, body, hours_shared FROM live_pages WHERE kind=? AND client_id=? AND team_only=0 ORDER BY ${order}`, kind, c.id)
    .map((m) => ({ ...m, body: JSON.parse(m.body) }));
  // A page inside a hidden one is hidden too.
  const sharedPages = (c) => {
    const all = new Map(sharedOf(c, 'page', 'place IS NULL, place, id').map((p) => [p.id, p]));
    const open = (p) => !p.parent_id || (all.has(p.parent_id) && open(all.get(p.parent_id)));
    return [...all.values()].filter(open);
  };
  const sharedAll = (c) => ({ pages: sharedPages(c), meetings: sharedOf(c, 'meeting', 'start DESC, id DESC'), reports: sharedOf(c, 'report', 'start DESC, id DESC') });
  const sharedProjects = (c) => db.all("SELECT id, name, icon, stage, start, end FROM live_projects WHERE client_id=? AND parent_id IS NULL AND archived=0 AND team_only=0 AND for_month='' ORDER BY place IS NULL, place, start, id", c.id)
    .map(({ id, ...p }) => ({ ...p, subs: db.all('SELECT name, icon, stage, start, end FROM live_projects WHERE parent_id=? AND team_only=0 ORDER BY place IS NULL, place, start, id', id) }));
  const sharedHours = (c, m) => {
    const now = clientMonth(db, c.id, m, db.all('SELECT * FROM users'));
    return { projects: now.projects.filter((p) => !p.team_only && p.hours).map(({ name, icon: picture, hours, calculated }) => ({ name: calculated ? 'Work' : name, icon: calculated ? '' : picture, hours })), meetings: now.meetings };
  };
  const clientSees = (c) => {
    const assets = db.all('SELECT name, url FROM assets WHERE project_id=? AND url IS NOT NULL AND provided=0 AND team_only=0 ORDER BY id', c.id);
    const { pages, meetings, reports } = sharedAll(c);
    const { client_adds: adds, log_shared: logShared, from_day: from, to_day: to } = db.get('SELECT client_adds, log_shared, from_day, to_day FROM projects WHERE id=?', c.id);
    const known = new Set(pages.map((p) => p.id));
    // Tags stay as plain words, and a page that is hidden leaves no line.
    const plain = (blocks) => blocks.filter((b) => b.t !== 'page' || known.has(b.id)).map((b) => ({ ...b, s: b.s.map(({ m: _, ...s }) => s) }));
    return {
      ...c,
      body: plain(c.body),
      links: assets.map(({ name, url }) => ({ name, url })),
      projects: sharedProjects(c),
      from_day: from, to_day: to,
      adds: !!adds,
      provided: providedIn(c.id, true),
      log: logShared ? logOf(c.id, true) : [],
      pages: pages.map(({ id, parent_id, name, icon: picture, cover: photo, body }) => ({ id, parent_id, name, icon: picture, cover: photo, body: plain(body) })),
      meetings: meetings.map(({ id, name, icon: picture, start, body }) => ({ id, name, icon: picture, start, first: firstLine(body), body: plain(body) })),
      reports: reports.map(({ id, name, icon: picture, start, body, hours_shared: on }) => ({
        id, name, icon: picture, start, first: firstLine(body), body: plain(body), ...(on ? { work: sharedHours(c, start.slice(0, 7)) } : {}),
      })),
    };
  };
  // A project behind its own link: what is written in it, and its assets unless they are turned off. The rest is left out like above.
  const sharedProject = (key) => {
    const p = /^[0-9a-f]{64}$/.test(key) && db.get("SELECT * FROM live_projects WHERE for_month='' AND share=?", key);
    return p && { ...p, body: JSON.parse(p.body), assets: p.share_files ? db.all('SELECT * FROM assets WHERE project_id=? AND photo=0 AND team_only=0 ORDER BY id', p.id) : [] };
  };
  const projectSees = (p) => ({
    kind: 'project', name: p.name, icon: p.icon, stage: p.stage, start: p.start, end: p.end,
    body: p.body.filter((b) => b.t !== 'page').map((b) => ({ ...b, s: b.s.map(({ m: _, ...s }) => s) })),
    assets: p.assets.map((a) => ({ id: a.id, name: a.name, url: a.url, picture: !!a.file && isImage(a.name) })),
    master: p.share_files ? p.master : '',
  });
  route('GET', '/api/share/:key', 'public', ({ params }) => {
    const p = sharedProject(params.key);
    return p ? projectSees(p) : clientSees(shared(params.key));
  });
  route('GET', '/api/share/:key/files/:id', 'public', async ({ params, res }) => {
    const p = sharedProject(params.key);
    const a = p ? p.assets.find((x) => x.file && String(x.id) === params.id)
      : db.get('SELECT * FROM assets WHERE project_id=? AND provided=1 AND team_only=0 AND id=?', shared(params.key).id, Number(params.id) || 0);
    need(a, 404, 'That file was not found.');
    await files.send(res, a).catch(() => { throw new Fail(404, 'That file was not found.'); });
    return SENT;
  });
  // The one thing a client can do behind their link: give the studio files. coming holds what is on its way, so many at once count too.
  const coming = new Map();
  const mayAdd = (key) => {
    const c = shared(key);
    need(db.get('SELECT client_adds FROM projects WHERE id=?', c.id).client_adds, 403, 'Files can’t be added here right now.');
    return c;
  };
  route('POST', '/api/share/:key/files', 'public', async ({ params, req }) => {
    const { id } = mayAdd(params.key);
    const name = fileName(req);
    need(!PROGRAMS.test(name.replace(/[. ]+$/, '')), 400, 'Programs can’t be added here.');
    const size = Number(req.headers['content-length']);
    need(size > 0, 400, 'That file is empty.');
    need(size <= CLIENT_FILE, 413, 'That file is over 500 MB. Send the studio a link to it instead.');
    const now = coming.get(id) ?? { files: 0, bytes: 0 };
    const kept = db.get('SELECT COUNT(*) AS files, COALESCE(SUM(bytes),0) AS bytes FROM assets WHERE project_id=? AND provided=1 AND take_back IS NOT NULL', id);
    need(now.files < CLIENT_AT_ONCE, 429, 'Other files are still uploading. Try again in a moment.');
    need(kept.files + now.files < CLIENT_FILES && kept.bytes + now.bytes + size <= CLIENT_ALL, 409, 'There is no room for more files. Ask the studio to clear some.');
    now.files++;
    now.bytes += size;
    coming.set(id, now);
    try {
      const saved = await files.save(req, size);
      const key = randomBytes(16).toString('hex');
      let asset;
      try {
        mayAdd(params.key); // (it may have been turned off meanwhile)
        asset = addProvided(id, name, saved, null, key);
      } catch (e) { await files.remove([saved.id]); throw e; }
      return { ...clientSees(shared(params.key)), mine: { id: asset, key } };
    } finally {
      now.files--;
      now.bytes -= size;
      if (!now.files) coming.delete(id);
    }
  }, 'upload');
  route('POST', '/api/share/:key/links', 'public', ({ params, body }) => {
    const { id } = mayAdd(params.key);
    const url = webLink(body.url);
    need(db.get('SELECT COUNT(*) AS n FROM assets WHERE project_id=? AND provided=1 AND take_back IS NOT NULL', id).n < CLIENT_FILES, 409, 'There is no room for more. Ask the studio to clear some.');
    const key = randomBytes(16).toString('hex');
    const asset = addProvided(id, url, { url }, null, key);
    return { ...clientSees(shared(params.key)), mine: { id: asset, key } };
  });
  route('DELETE', '/api/share/:key/files/:id', 'public', async ({ params, body }) => {
    const { id } = mayAdd(params.key);
    const a = db.get('SELECT * FROM assets WHERE project_id=? AND provided=1 AND team_only=0 AND id=?', id, Number(params.id) || 0);
    need(a, 404, 'That file was not found.');
    need(a.take_back && typeof body.key === 'string' && safeEqual(body.key, a.take_back), 403, 'Only who added it can remove it. Ask the studio.');
    await removeAsset(a, null);
    return clientSees(shared(params.key));
  });
  // The same for the team, also while the link is off.
  route('GET', '/api/clients/:id/preview', 'manager', ({ params }) => {
    const { id, name, icon: picture, cover: photo, body, share, tint, meet } = findClient(params.id);
    return { ...clientSees({ id, name, icon: picture, cover: photo, tint, meet, body: JSON.parse(body) }), link_on: !!share };
  });
  route('GET', '/api/share/:key/photos/:file', 'public', async ({ params, res }) => {
    const p = sharedProject(params.key);
    const c = p || shared(params.key);
    const shows = (m) => m.cover === params.file || m.icon === `f:${params.file}` || m.body?.some((b) => b.p?.some((x) => x.f === params.file));
    const a = (p ? [p] : [c, ...Object.values(sharedAll(c)).flat(), ...sharedProjects(c).flatMap((x) => [x, ...x.subs])]).some(shows) && db.get('SELECT * FROM assets WHERE file=? AND photo=1', params.file);
    need(a && isImage(a.name), 404, 'That photo was not found.');
    await files.send(res, a).catch(() => { throw new Fail(404, 'That photo was not found.'); });
    return SENT;
  });

  // What the timeline shows. The projects of a client are inside that client there, and top is the order of everything else with the clients.
  const topOrder = () => db.all(`SELECT id FROM (SELECT id, place, start FROM live_projects p WHERE parent_id IS NULL AND for_month=''
      AND NOT EXISTS (SELECT 1 FROM live_pages c WHERE c.id=p.client_id)
    UNION ALL SELECT c.id, c.place, MIN(p.start) FROM live_pages c
      JOIN live_projects p ON p.client_id=c.id AND p.parent_id IS NULL AND p.for_month='' WHERE c.kind='client' GROUP BY c.id)
    ORDER BY place IS NULL, place, start, id`).map((x) => x.id);
  route('GET', '/api/timeline', 'member', ({ me }) => ({
    projects: listProjects(me), top: topOrder(),
    clients: db.all("SELECT id, name, icon, tint, from_day, to_day FROM live_pages WHERE kind='client'"),
  }));
  // How long a client is there. An edge that is null goes with the projects inside.
  route('PUT', '/api/clients/:id/span', 'manager', ({ params, body }) => {
    const c = findClient(params.id);
    const edge = (key, old, label) => (key in body ? (body[key] === null ? null : day(body[key], label)) : old);
    db.run('UPDATE projects SET from_day=?, to_day=? WHERE id=?', edge('from_day', c.from_day, 'Start date'), edge('to_day', c.to_day, 'End date'), c.id);
    return { ok: true };
  });

  // Puts a project right before or after another one on the timeline, or a sub-item among those of its project, or a client's project
  // among those of the client. A client itself moves among the projects. For everyone.
  route('PUT', '/api/projects/:id/place', 'manager', ({ params, body }) => db.tx(() => {
    const p = findPage(params.id);
    const by = findPage(body.by);
    const inside = p.kind === 'project' && !p.parent_id && db.get('SELECT id FROM live_pages WHERE id=?', p.client_id)?.id;
    const all = p.parent_id || inside
      ? db.all(`SELECT id FROM live_projects WHERE ${p.parent_id ? 'parent_id=?' : 'client_id=? AND parent_id IS NULL'} AND for_month='' ORDER BY place IS NULL, place, start, id`, p.parent_id || inside).map((x) => x.id)
      : topOrder();
    need(by.id !== p.id && all.includes(p.id) && all.includes(by.id), 400, 'It can only move among its own neighbours.');
    const ids = all.filter((id) => id !== p.id);
    ids.splice(ids.indexOf(by.id) + (body.after ? 1 : 0), 0, p.id);
    ids.forEach((id, i) => db.run('UPDATE projects SET place=? WHERE id=?', i + 1, id));
    return { ok: true };
  }));

  // rev says which version was edited, so two people writing at once can't wipe each other's text.
  route('PUT', '/api/projects/:id/body', 'manager', ({ me, req, params, body }) => {
    const p = findPage(params.id);
    const clean = cleanBody(body.body);
    need(clean, 400, 'That text could not be read.');
    // The page joins the newer text with its own and tries again.
    if (body.rev !== p.body_rev) throw new Fail(409, 'Someone else changed this text.', { rev: p.body_rev, body: JSON.parse(p.body) });
    const rev = p.body_rev + 1;
    db.run('UPDATE projects SET body=?, body_rev=? WHERE id=?', JSON.stringify(clean), rev, p.id);
    live.text(p.id, { rev, body: clean, by: pageOf(req), caret: cleanCaret(body.caret) });
    mentionInText(me, p, JSON.parse(p.body), clean);
    return { rev };
  }, 'quiet');

  // Everyone can tick a to-do, also those who can't write. The line is found by its place and its words.
  route('POST', '/api/projects/:id/tick', 'member', ({ req, params, body }) => {
    const p = findPage(params.id);
    const blocks = JSON.parse(p.body);
    const is = (b) => b?.t === 'todo' && b.s.map((s) => s.x).join('') === body.text;
    const same = blocks.filter(is);
    const todo = is(blocks[body.i]) ? blocks[body.i] : same.length === 1 ? same[0] : null;
    need(todo, 409, 'This to-do was just changed. Try again.');
    if (body.done) todo.d = 1; else delete todo.d;
    const rev = p.body_rev + 1;
    db.run('UPDATE projects SET body=?, body_rev=? WHERE id=?', JSON.stringify(blocks), rev, p.id);
    live.text(p.id, { rev, body: blocks, by: pageOf(req), caret: null });
    return { rev, body: blocks };
  }, 'quiet');

  route('PUT', '/api/projects/:id/budget', 'owner', ({ params, body }) => {
    const p = findProject(params.id);
    need(!p.parent_id, 400, 'Choose a project, not a sub-item.');
    const cents = money(body.budget, 'Budget');
    if (isMonthly(p.id)) db.tx(() => setMonthlyBudget(db, p, month(body.month), cents));
    else db.run('UPDATE projects SET budget=? WHERE id=?', cents, p.id);
    return { budget: cents };
  });

  // Tags in a project leave Mentions with it and come back with it, so the red number is counted again.
  const TREE = 'WITH RECURSIVE t(id) AS (SELECT ? UNION SELECT p.id FROM projects p JOIN t ON p.parent_id=t.id) SELECT id FROM t';
  const tellTagged = (id) => {
    const users = db.all(`SELECT DISTINCT user_id FROM mentions WHERE project_id IN (SELECT id FROM projects WHERE id IN (${TREE}) OR (kind NOT IN ('project','client') AND client_id=?))`, id, id);
    if (users.length) live.mentions(users.map((x) => x.user_id));
  };
  // Deleting puts a project in the Trash, with everything it has. What people were paid for stays out of it, so nobody's pay changes.
  route('DELETE', '/api/projects/:id', 'manager', ({ me, params }) => db.tx(() => {
    const p = findPage(params.id);
    need(!db.get('SELECT 1 FROM hours WHERE project_id=?', p.id), 409,
      'People have hours on this project, so deleting it would change their pay. Clear the hours first, or archive it.');
    need(!db.get('SELECT 1 FROM report_lines WHERE project_id=? AND cents IS NOT NULL', p.id), 409,
      'People are paid for this project in their reports, so deleting it would change their pay. Clear those prices first, or archive it.');
    need(!db.get('SELECT 1 FROM costs WHERE project_id=?', p.id), 409,
      'This project has costs. Remove them first, or archive it.');
    db.run('UPDATE projects SET trashed=?, trashed_by=? WHERE id=?', new Date().toISOString(), me.id, p.id);
    tellTagged(p.id);
    return { ok: true };
  }));

  // ---------- trash ----------
  const TRASH_DAYS = 30;
  const inTrash = (id) => {
    const p = db.get('SELECT * FROM projects WHERE id=? AND trashed IS NOT NULL', Number(id) || 0);
    need(p, 404, 'That project is not in the Trash anymore.');
    return p;
  };
  const deleteForever = async (id) => {
    const stored = db.tx(() => {
      const p = inTrash(id);
      // The pages, meetings and reports of a client go with the client. Its projects stay.
      const own = db.all("SELECT id FROM projects WHERE kind NOT IN ('project','client') AND client_id=? ORDER BY id DESC", p.id).map((x) => x.id);
      return [...own, p.id].flatMap(dropPage);
    });
    await files.remove(stored);
  };
  // Answers which files nobody needs any more. Everything inside goes along.
  const dropPage = (id) => {
    // A photo that was copied into another project's text moves there.
    for (const a of db.all(`SELECT id, file FROM assets WHERE photo=1 AND project_id IN (${TREE})`, id)) {
      const other = db.get(`SELECT id FROM projects WHERE id NOT IN (${TREE}) AND instr(body, ?)`, id, a.file);
      if (other) db.run('UPDATE assets SET project_id=? WHERE id=?', other.id, a.id);
    }
    const list = db.all(`SELECT file FROM assets WHERE file IS NOT NULL AND project_id IN (${TREE})`, id);
    db.run('DELETE FROM projects WHERE id=?', id);
    return list.map((a) => a.file);
  };
  // A sub-item that was deleted before its project shows up again when the project is back.
  route('GET', '/api/trash', 'manager', () =>
    db.all(`SELECT p.id, p.name, p.icon, p.kind, p.trashed, u.name AS by_name, t.name AS parent, c.name AS client,
      (SELECT COUNT(*) FROM projects k WHERE k.parent_id=p.id AND k.trashed IS NULL) AS subs
      FROM projects p LEFT JOIN projects t ON t.id=p.parent_id LEFT JOIN projects c ON c.id=p.client_id AND p.kind NOT IN ('project','client') LEFT JOIN users u ON u.id=p.trashed_by
      WHERE p.trashed IS NOT NULL AND t.trashed IS NULL AND c.trashed IS NULL ORDER BY p.trashed DESC, p.id DESC`)
      .map(({ trashed, ...p }) => ({ ...p, days_left: Math.max(1, Math.ceil(TRASH_DAYS - (Date.now() - Date.parse(trashed)) / 86_400_000)) })));
  route('POST', '/api/projects/:id/restore', 'manager', ({ params }) => db.tx(() => {
    const p = inTrash(params.id);
    need(!p.parent_id || !db.get('SELECT 1 FROM projects WHERE id=? AND trashed IS NOT NULL', p.parent_id), 409, p.kind === 'page' ? 'Restore the page it is in first.' : 'Restore its project first.');
    need(['project', 'client'].includes(p.kind) || !db.get('SELECT 1 FROM projects WHERE id=? AND trashed IS NOT NULL', p.client_id), 409, 'Restore its client first.');
    need(p.kind !== 'report' || !monthPages(p.client_id).has(p.start.slice(0, 7)), 409, 'There is another report for this month now. Delete that one first.');
    db.run('UPDATE projects SET trashed=NULL, trashed_by=NULL WHERE id=?', p.id);
    tellTagged(p.id);
    return { id: p.id };
  }));
  route('DELETE', '/api/trash/:id', 'owner', async ({ params }) => {
    await deleteForever(params.id);
    return { ok: true };
  });
  // Only what the page showed: something that was restored or deleted meanwhile stays as it is.
  route('POST', '/api/trash/clean', 'owner', async ({ body }) => {
    need(Array.isArray(body.ids) && body.ids.length <= 10_000 && body.ids.every(Number.isInteger), 400, 'Choose what to delete.');
    let left = 0;
    for (const id of new Set(body.ids)) {
      if (!db.get('SELECT 1 FROM projects WHERE id=? AND trashed IS NOT NULL', id)) continue;
      try { await deleteForever(id); } catch (e) { left++; console.error('Something in the Trash could not be deleted:', e.message); }
    }
    return { left };
  });
  const emptyTrash = async () => {
    const before = new Date(Date.now() - TRASH_DAYS * 86_400_000).toISOString();
    for (const { id } of db.all('SELECT id FROM projects WHERE trashed<? ORDER BY parent_id IS NULL, id', before)) {
      try { await deleteForever(id); } catch (e) { console.error('The Trash could not be cleaned:', e.message); }
    }
  };

  route('PUT', '/api/projects/:id/favorite', 'member', ({ me, params, body }) => {
    const { id } = findProject(params.id);
    if (body.on) db.run('INSERT OR IGNORE INTO favorites VALUES (?,?)', me.id, id);
    else db.run('DELETE FROM favorites WHERE user_id=? AND project_id=?', me.id, id);
    return { ok: true };
  }, 'quiet');

  // ---------- live ----------
  const pageOf = (req) => (/^\w{16,40}$/.exec(req.headers['x-page'] || '')?.[0] ?? null);
  route('GET', '/api/live', 'member', ({ me, req, res }) => {
    const id = /[?&]page=(\w{16,40})$/.exec(req.url)?.[1];
    need(id && live.open(id, me, req, res), 400, 'That page is not valid.');
    return SENT;
  });
  route('POST', '/api/live/here', 'member', ({ me, req, body }) => {
    const p = body.project === null ? null : findPage(body.project);
    const on = live.here(pageOf(req), me, p?.id ?? null, atLeast(me, 'manager') ? cleanCaret(body.caret) : null);
    return { on, rev: p?.body_rev }; // the page may have missed something before this
  }, 'quiet');

  // ---------- where you were tagged ----------
  route('GET', '/api/mentions', 'member', ({ me }) =>
    db.all(`SELECT m.id, m.place, m.source, m.text, m.created_at, m.seen, b.id AS by_id, b.name AS by_name, p.name AS project, p.icon, p.body
      FROM mentions m JOIN users b ON b.id=m.by_id LEFT JOIN live_pages p ON p.id=m.project_id
      WHERE m.user_id=? AND (m.project_id IS NULL OR p.id IS NOT NULL) ORDER BY m.id DESC LIMIT 200`, me.id)
      .filter((m) => mayOpen(me, m.place))
      .map(({ project, seen, body, ...m }) => {
        // The line as it is now: most of it is written after the tag.
        if (m.source === 'text') m.text = (taggedIn(JSON.parse(body)).get(me.id) ?? []).find((x) => x.trim().startsWith(m.text))?.trim().slice(0, 300) ?? m.text;
        const [kind, id] = m.place.split('/');
        return { ...m, seen: !!seen, title: project ?? (kind === 'reports' ? `${findUser(id).name} | report` : 'Earnings') };
      }));
  route('POST', '/api/mentions/seen', 'member', ({ me, body }) => {
    const n = body.all === true ? db.run('UPDATE mentions SET seen=1 WHERE user_id=? AND seen=0', me.id).changes
      : db.run('UPDATE mentions SET seen=1 WHERE user_id=? AND place=? AND seen=0', me.id, text(body.place, 'Place', 60)).changes;
    if (n) live.mentions([me.id]);
    return { ok: true };
  }, 'quiet');

  // ---------- comments and assets ----------
  route('POST', '/api/projects/:id/comments', 'member', ({ me, params, body }) => {
    const { id } = findPage(params.id);
    const said = text(body.text, 'Comment', 5000);
    const made = db.run('INSERT INTO comments (project_id, user_id, text, created_at) VALUES (?,?,?,?)', id, me.id, said, new Date().toISOString()).lastInsertRowid;
    mentionInComment(me, `project/${id}`, `comments ${made}`, said, id);
    return card(me, id);
  });
  route('DELETE', '/api/comments/:id', 'member', ({ me, params }) => {
    const c = db.get('SELECT * FROM comments WHERE id=?', Number(params.id) || 0);
    need(c, 404, 'That comment was not found.');
    findPage(c.project_id);
    need(c.user_id === me.id || me.role === 'owner', 403, 'You can only delete your own comments.');
    db.run('DELETE FROM comments WHERE id=?', c.id);
    forgetComment(`comments ${c.id}`);
    return card(me, c.project_id);
  });

  route('POST', '/api/projects/:id/links', 'manager', ({ me, params, body }) => {
    const { id } = findPage(params.id);
    const url = safeLink(body.url);
    need(url, 400, 'That is not a web link.');
    db.run('INSERT INTO assets (project_id, name, url) VALUES (?,?,?)', id, freeText(body.name || url, 'Name', 4000), url);
    return card(me, id);
  });
  route('POST', '/api/projects/:id/files', 'manager', async ({ me, params, req }) => {
    const { id } = findPage(params.id);
    const name = text(decodeURIComponent(req.headers['x-file-name'] || ''), 'File name', 255);
    const saved = await files.save(req, MAX_FILE).catch((e) => {
      throw e.tooBig ? new Fail(413, 'That file is over 1 GB. Add a link to it instead.') : e;
    });
    try {
      db.run('INSERT INTO assets (project_id, name, file, bytes) VALUES (?,?,?,?)', id, name, saved.id, saved.bytes);
    } catch (e) { await files.remove([saved.id]); throw e; } // (the project was deleted meanwhile)
    return card(me, id);
  }, 'upload');
  // The files next to a client's main page, which the client has too.
  route('POST', '/api/clients/:id/provided', 'manager', async ({ me, params, req }) => {
    const { id } = findClient(params.id);
    const name = fileName(req);
    const saved = await files.save(req, MAX_FILE).catch((e) => {
      throw e.tooBig ? new Fail(413, 'That file is over 1 GB. Add a link to it instead.') : e;
    });
    try { addProvided(findClient(id).id, name, saved, me.id); } catch (e) { await files.remove([saved.id]); throw e; }
    return card(me, id);
  }, 'upload');
  route('POST', '/api/clients/:id/provided/links', 'manager', ({ me, params, body }) => {
    const { id } = findClient(params.id);
    const url = webLink(body.url);
    addProvided(id, url, { url }, me.id);
    return card(me, id);
  });
  // Pictures, in the text and under Assets. Their address never shows anything else, so browsers may keep them.
  route('POST', '/api/projects/:id/photos', 'manager', async ({ params, req }) => {
    const { id } = findPage(params.id);
    const name = req.headers['x-file-name'] || '';
    need(isImage(name) && name.length < 100, 400, 'Only photos can be added here.');
    const saved = await files.save(req, MAX_PHOTO).catch((e) => {
      throw e.tooBig ? new Fail(413, 'That photo is over 50 MB.') : e;
    });
    try {
      db.run('INSERT INTO assets (project_id, name, file, bytes, photo) VALUES (?,?,?,?,1)', id, name, saved.id, saved.bytes);
    } catch (e) { await files.remove([saved.id]); throw e; }
    return { file: saved.id };
  }, 'upload');
  route('GET', '/api/photos/:file', 'member', async ({ params, res }) => {
    const a = db.get('SELECT * FROM assets WHERE file=?', params.file);
    need(a && isImage(a.name), 404, 'That photo was not found.');
    res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
    await files.send(res, a).catch(() => {
      res.setHeader('Cache-Control', 'no-store');
      throw new Fail(404, 'That photo is missing from the data folder.');
    });
    return SENT;
  });
  const findAsset = (id) => {
    const a = db.get('SELECT * FROM assets WHERE id=?', Number(id) || 0);
    need(a, 404, 'That file was not found.');
    findPage(a.project_id);
    return a;
  };
  route('GET', '/api/files/:id', 'member', async ({ params, res }) => {
    const a = findAsset(params.id);
    need(a.file, 404, 'That file was not found.');
    await files.send(res, a).catch(() => { throw new Fail(404, 'That file is missing from the data folder.'); });
    return SENT;
  });
  // The ending of a file says what it is, so it always stays. A link without a name shows its address.
  route('PATCH', '/api/assets/:id', 'manager', ({ me, params, body }) => {
    const a = findAsset(params.id);
    need(!a.photo, 404, 'That file was not found.');
    if ('team_only' in body) {
      db.run('UPDATE assets SET team_only=? WHERE id=?', body.team_only ? 1 : 0, a.id);
      // (a number can be used again after a file is deleted, so only what happened since this one came)
      db.run('UPDATE provided_log SET team_only=? WHERE client_id=? AND asset_id=? AND at>=?', body.team_only ? 1 : 0, a.project_id, a.id, a.added_at);
    }
    if ('url' in body) {
      need(a.url, 400, 'Only a link has an address.');
      const url = safeLink(body.url);
      need(url, 400, 'That is not a web link.');
      db.run('UPDATE assets SET url=?, name=? WHERE id=?', url, a.name === a.url ? url : a.name, a.id);
      a.name = a.name === a.url ? url : a.name;
      a.url = url;
    }
    if (!('name' in body)) return card(me, a.project_id);
    let name = a.url && body.name === '' ? a.url : text(body.name, 'Name', a.url ? 4000 : 255);
    const ending = a.file ? extname(a.name) : '';
    if (!name.toLowerCase().endsWith(ending.toLowerCase())) name = text(name + ending, 'Name', 255);
    db.run('UPDATE assets SET name=? WHERE id=?', name, a.id);
    return card(me, a.project_id);
  });
  const removeAsset = async (a, by) => {
    db.tx(() => {
      db.run('DELETE FROM assets WHERE id=?', a.id);
      if (a.provided) logFile(a, by, 'remove');
    });
    if (a.file) await files.remove([a.file]);
  };
  route('DELETE', '/api/assets/:id', 'manager', async ({ me, params }) => {
    const a = findAsset(params.id);
    await removeAsset(a, me.id);
    return card(me, a.project_id);
  });

  route('GET', '/api/projects/:id/costs', 'manager', ({ params }) =>
    db.all('SELECT id, label, cents, month FROM costs WHERE project_id=? AND user_id IS NULL ORDER BY id',
      findProject(params.id).id));

  // ---------- studio and project costs ----------
  route('POST', '/api/costs', 'manager', ({ me, body }) => {
    const projectId = topProjectId(body.project_id);
    need(projectId || me.role === 'owner', 403, 'Only owners can add studio costs.');
    const cents = money(body.amount, 'Amount');
    need(cents > 0, 400, 'Amount must be more than 0.');
    db.run('INSERT INTO costs (project_id, month, label, cents) VALUES (?,?,?,?)',
      projectId, month(body.month), text(body.label, 'Name'), cents);
    return { ok: true };
  });

  route('DELETE', '/api/costs/:id', 'manager', ({ me, params }) => {
    const c = db.get('SELECT * FROM costs WHERE id=? AND user_id IS NULL', Number(params.id) || 0);
    need(c, 404, 'That cost was not found.');
    need(c.project_id || me.role === 'owner', 403, 'Only owners can remove studio costs.');
    db.run('DELETE FROM costs WHERE id=?', c.id);
    return { ok: true };
  });

  // ---------- subscriptions ----------
  // The studio's are for owners. Everyone also has a list of their own that nobody else can open.
  for (const [url, access, whose, kind] of [['/api/subscriptions', 'owner', () => null], ['/api/my/subscriptions', 'member', (me) => me.id, 'quiet']]) {
    route('GET', url, access, ({ me }) => listSubscriptions(db, thisMonth(), whose(me)));
    route('POST', url, access, ({ me }) => (
      { id: Number(db.run('INSERT INTO subscriptions (start, user_id) VALUES (?,?)', thisMonth(), whose(me)).lastInsertRowid) }), kind);
    route('PATCH', `${url}/:id`, access, ({ me, params, body }) => db.tx(() => {
      const s = db.get('SELECT * FROM subscriptions WHERE id=? AND user_id IS ?', Number(params.id) || 0, whose(me));
      need(s, 404, 'That subscription was not found.');
      if ('name' in body) s.name = freeText(body.name, 'Name', 200).trim();
      if ('start' in body) { // a date, or only a month when the day isn't known
        const exact = String(body.start).length > 7;
        s.start = exact ? day(body.start, 'Start date').slice(0, 7) : month(body.start);
        s.day = exact ? Number(body.start.slice(8)) : null;
      }
      if ('every' in body) s.every = oneOf(body.every, [1, 3, 4, 6, 12], 'renewal');
      if ('end' in body) s.end = body.end === null ? null : month(body.end);
      need(/^20/.test(s.start), 400, 'That month is not valid.');
      need(!s.end || s.end >= s.start, 400, 'The last month is before the first month.');
      db.run('UPDATE subscriptions SET name=?, start=?, day=?, every=?, end=? WHERE id=?', s.name, s.start, s.day, s.every, s.end, s.id);
      if ('start' in body) db.run('DELETE FROM subscription_renewals WHERE subscription_id=? AND date<?', s.id, body.start);
      if ('renews' in body) { // null: count from the start date again
        if (body.renews === null) db.run('DELETE FROM subscription_renewals WHERE subscription_id=?', s.id);
        else {
          const date = day(body.renews, 'Renewal date');
          need(date >= todayHere(), 400, 'Choose today or a later day.');
          need(date.slice(0, 7) >= s.start && (!s.day || date >= `${s.start}-${String(s.day).padStart(2, '0')}`), 400, 'It cannot renew before its start date.');
          need(!s.end || date.slice(0, 7) <= s.end, 400, 'That is after its last month.');
          db.run('INSERT OR REPLACE INTO subscription_renewals VALUES (?,?,?)', s.id, todayHere(), date);
        }
      }
      if ('price' in body) setSubscriptionPrice(db, s, thisMonth(), money(body.price, 'Price'));
      return { ok: true };
    }), kind);
    route('DELETE', `${url}/:id`, access, ({ me, params }) => {
      need(db.run('DELETE FROM subscriptions WHERE id=? AND user_id IS ?', Number(params.id) || 0, whose(me)).changes, 404, 'That subscription was not found.');
      return { ok: true };
    }, kind);
  }

  // ---------- reports ----------
  route('GET', '/api/payroll/:month', 'member', ({ me, params }) =>
    db.all('SELECT * FROM users ORDER BY active DESC, name COLLATE NOCASE')
      .filter((u) => canViewReport(me, u))
      .map((u) => {
        const r = buildReport(db, u, month(params.month));
        return { user: r.user, rate: r.rate, projects: r.rows.length, hours: r.hours, total: r.total, due: r.due, paid: r.paid };
      })
      .filter((r) => r.user.active || r.total > 0));

  const viewable = (me, id) => {
    const target = findUser(id);
    need(canViewReport(me, target), 403, 'You cannot see this report.');
    return target;
  };

  const todayHere = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const thisMonth = () => todayHere().slice(0, 7);
  const monthList = (target) => reportMonths(db, target, thisMonth());
  route('GET', '/api/reports/:user/months', 'member', ({ me, params }) => monthList(viewable(me, params.user)));
  route('POST', '/api/reports/:user/months', 'manager', ({ me, params, body }) => {
    const target = findUser(params.user);
    need(canEditReport(me, target), 403, 'You cannot change this report.');
    need(/^20/.test(month(body.month)), 400, 'That month is not valid.');
    db.run('INSERT OR IGNORE INTO report_months VALUES (?,?)', target.id, body.month);
    return monthList(target);
  });
  route('DELETE', '/api/reports/:user/months/:month', 'manager', ({ me, params }) => {
    const target = editable(me, params.user, params.month);
    db.run('DELETE FROM report_months WHERE user_id=? AND month=?', target.id, params.month);
    return monthList(target);
  });

  route('GET', '/api/reports/:user/:month', 'member', ({ me, params }) =>
    report(me, viewable(me, params.user), month(params.month)));

  // Paid is the owner's word, for one line as for a whole month.
  const lineStatus = (me, body, now) => {
    if (!('status' in body) || body.status === now) return now;
    const next = oneOf(body.status, ['not_paid', 'waiting', 'paid'], 'status');
    need(me.role === 'owner' || (next !== 'paid' && now !== 'paid'), 403, 'Only an owner can change what is paid.');
    return next;
  };
  const tidyLines = (userId, m) =>
    db.run("DELETE FROM report_lines WHERE user_id=? AND month=? AND cents IS NULL AND note='' AND status='not_paid'", userId, m);

  route('PUT', '/api/reports/:user/:month/hours', 'manager', ({ me, params, body }) => {
    const target = editable(me, params.user, params.month);
    const projectId = topProjectId(body.project_id);
    const { rows, running } = buildReport(db, target, params.month);
    need(rows.some((r) => r.project_id === projectId) || running.some((r) => r.id === projectId), 400,
      'Tag this person on the project first.');
    const h = toHundredths(body.hours, 'Hours', 744);
    if (h === 0) {
      db.run('DELETE FROM hours WHERE user_id=? AND month=? AND project_id=?', target.id, params.month, projectId);
    } else {
      db.run(`INSERT INTO hours (user_id, month, project_id, hundredths) VALUES (?,?,?,?)
              ON CONFLICT (user_id, month, project_id) DO UPDATE SET hundredths=excluded.hundredths`,
      target.id, params.month, projectId, h);
    }
    // New hours set the price again, also where one was typed in.
    db.run('UPDATE report_lines SET cents=NULL WHERE user_id=? AND month=? AND project_id=?', target.id, params.month, projectId);
    tidyLines(target.id, params.month);
    return report(me, target, params.month);
  });

  // A price typed by hand, or a note. Price 0 goes back to hours times rate.
  route('PUT', '/api/reports/:user/:month/line', 'manager', ({ me, params, body }) => {
    const target = editable(me, params.user, params.month);
    const row = buildReport(db, target, params.month).rows.find((r) => r.project_id === topProjectId(body.project_id));
    need(row, 400, 'Tag this person on the project first.');
    const cents = 'price' in body ? money(body.price, 'Price') || null : row.typed ? row.price : null;
    const note = 'note' in body ? freeText(body.note, 'Note', 1000).trim() : row.note;
    db.run(`INSERT INTO report_lines (user_id, month, project_id, cents, note, status) VALUES (?,?,?,?,?,?)
            ON CONFLICT (user_id, month, project_id) DO UPDATE SET cents=excluded.cents, note=excluded.note, status=excluded.status`,
    target.id, params.month, row.project_id, cents, note, lineStatus(me, body, row.status));
    tidyLines(target.id, params.month);
    return report(me, target, params.month);
  });

  route('PUT', '/api/reports/:user/:month/rate', 'manager', ({ me, params, body }) => {
    const target = editable(me, params.user, params.month);
    const cents = money(body.rate, 'Rate');
    db.tx(() => setRate(db, target.id, params.month, cents));
    return report(me, target, params.month);
  });

  route('PUT', '/api/reports/:user/:month/payment', 'manager', ({ me, params, body }) => {
    const target = editable(me, params.user, params.month);
    db.run('UPDATE users SET payment=? WHERE id=?', freeText(body.payment, 'Payment method', 2000), target.id);
    return report(me, findUser(target.id), params.month);
  });

  route('POST', '/api/reports/:user/:month/extras', 'manager', ({ me, params, body }) => {
    const target = editable(me, params.user, params.month);
    const done = db.run('INSERT INTO costs (user_id, project_id, month, label, cents, note) VALUES (?,?,?,?,?,?)',
      target.id, topProjectId(body.project_id), params.month, freeText(body.label ?? '', 'Name', 200).trim(),
      money(body.amount ?? 0, 'Price'), freeText(body.note ?? '', 'Note', 1000).trim());
    return { ...report(me, target, params.month), added: Number(done.lastInsertRowid) };
  });
  route('PATCH', '/api/reports/:user/:month/extras/:id', 'manager', ({ me, params, body }) => {
    const target = editable(me, params.user, params.month);
    const c = db.get('SELECT * FROM costs WHERE id=? AND user_id=? AND month=?', Number(params.id) || 0, target.id, params.month);
    need(c, 404, 'That line was not found.');
    db.run('UPDATE costs SET label=?, cents=?, note=?, project_id=?, status=? WHERE id=?',
      'label' in body ? freeText(body.label, 'Name', 200).trim() : c.label,
      'amount' in body ? money(body.amount, 'Price') : c.cents,
      'note' in body ? freeText(body.note, 'Note', 1000).trim() : c.note,
      'project_id' in body ? topProjectId(body.project_id) : c.project_id,
      lineStatus(me, body, c.status), c.id);
    return report(me, target, params.month);
  });

  route('DELETE', '/api/reports/:user/:month/extras/:id', 'manager', ({ me, params }) => {
    const target = editable(me, params.user, params.month);
    const done = db.run('DELETE FROM costs WHERE id=? AND user_id=? AND month=?',
      Number(params.id) || 0, target.id, params.month);
    need(done.changes, 404, 'That line was not found.');
    return report(me, target, params.month);
  });

  route('PUT', '/api/reports/:user/:month/paid', 'owner', ({ me, params, body }) => {
    const target = findUser(params.user);
    const m = month(params.month);
    db.tx(() => {
      const now = buildReport(db, target, m);
      if (body.paid && !now.paid) {
        need(now.total > 0, 400, 'There is nothing to pay in this month yet.');
        db.run('INSERT INTO paid_months VALUES (?,?,?,?,?)', target.id, m, now.rate, now.payment, new Date().toISOString());
      } else if (!body.paid) {
        db.run('DELETE FROM paid_months WHERE user_id=? AND month=?', target.id, m);
      }
    });
    return report(me, target, m);
  });

  route('POST', '/api/reports/:user/:month/comments', 'member', ({ me, params, body }) => {
    const target = viewable(me, params.user);
    const said = text(body.text, 'Comment', 5000);
    const made = db.run('INSERT INTO report_comments (report_user, month, user_id, text, created_at) VALUES (?,?,?,?,?)',
      target.id, month(params.month), me.id, said, new Date().toISOString()).lastInsertRowid;
    mentionInComment(me, `reports/${target.id}/${params.month}`, `report_comments ${made}`, said);
    return report(me, target, params.month);
  });
  route('DELETE', '/api/report-comments/:id', 'member', ({ me, params }) => {
    const c = db.get('SELECT * FROM report_comments WHERE id=?', Number(params.id) || 0);
    need(c, 404, 'That comment was not found.');
    need(c.user_id === me.id || me.role === 'owner', 403, 'You can only delete your own comments.');
    db.run('DELETE FROM report_comments WHERE id=?', c.id);
    forgetComment(`report_comments ${c.id}`);
    return report(me, findUser(c.report_user), c.month);
  });

  // ---------- price calculator ----------
  // Everyone who uses it sees what clients pay for an hour of someone. What the studio pays and
  // the margin, which would give that away, are only for owners: they never go to a lead or a manager, and what those save leaves them as they were.
  const quoteDefaults = () => ({ ...FIRST_DEFAULTS, ...JSON.parse(db.get('SELECT data FROM quote_defaults')?.data ?? '{}') });
  const coefs = (d) => ({ UA: 1, EU: d.eu, USA: d.usa });
  const rateNow = (id) => rateFor(db, id, thisMonth());
  const findQuote = (id) => {
    const q = db.get('SELECT * FROM quotes WHERE id=?', Number(id) || 0);
    need(q, 404, 'That calculation was not found.');
    // A preset has no prices of its own: they come from the defaults.
    const { sells, eu: _, usa: __, ...first } = quoteDefaults();
    const { tasks: ___, manager: ____, ...saved } = JSON.parse(q.data); // V1.21.0 had these
    const data = { ...first, market: MARKETS[0], coef: 1, rush_on: false, ...saved };
    // V1.21.0 had no margin and saved the standard price with everyone. Those follow the margin now.
    const typed = (l) => (l.sell === undefined || (saved.margin === undefined && l.sell === saved.hour) ? sells[l.user_id] ?? null : l.sell);
    data.lines = data.lines.map((l) => ({ ...l, sell: typed(l), rate: l.rate ?? rateNow(l.user_id) }));
    return { ...q, preset: !!q.preset, data, sent: q.project_id && q.sent ? JSON.parse(q.sent) : null };
  };
  const quoteProject = (q) => (q.project_id && db.get('SELECT * FROM live_projects WHERE id=?', q.project_id)) || null;
  const emptyQuote = () => {
    const { sells: _, eu: __, usa: ___, ...first } = quoteDefaults();
    return { lines: [], extras: [], ...first, market: MARKETS[0], coef: 1, rush_on: false };
  };
  const isEmptyQuote = ({ data }) => !data.budget && !data.lines.some((l) => l.hours) && !data.extras.some((x) => x.cents);
  // The calculation of a project, made when there is none. An empty one an owner opens is bound right away,
  // unless the project has numbers someone wrote by hand: those only change once the owner says so.
  // A client's project that is paid monthly has one for each month, m.
  const quotesIn = (p, m) => db.all('SELECT * FROM quotes WHERE project_id=? ORDER BY id', p.id)
    .filter((q) => ownMonth(db, { ...q, sent: q.sent && JSON.parse(q.sent) }, p) === m);
  const quoteOf = (me, p, m = null) => {
    const each = p.client_id && isMonthly(p.id) ? m ?? thisMonth() : '';
    need(!each || (each >= p.start.slice(0, 7) && each <= p.end.slice(0, 7)), 400, `${p.name} does not run in that month.`);
    let id = quotesIn(p, each)[0]?.id;
    if (!id) id = Number(db.run('INSERT INTO quotes (name, preset, data, by_id, created_at, project_id, month) VALUES (?,0,?,?,?,?,?)', p.name, JSON.stringify(emptyQuote()), me.id, new Date().toISOString(), p.id, each).lastInsertRowid);
    const q = findQuote(id);
    const row = each && projectMoney(db).find((x) => x.id === p.id && x.month === each);
    const has = (sql) => !!db.get(sql, p.id);
    const byHand = row ? row.budget > 0 || row.people > 0 || row.extra > 0 : !p.for_month && (p.budget > 0 || has('SELECT 1 FROM hours WHERE project_id=?') || has('SELECT 1 FROM costs WHERE project_id=?')
      || has('SELECT 1 FROM report_lines WHERE project_id=? AND cents>0') || has('SELECT 1 FROM project_months WHERE project_id=? AND budget>0'));
    if (me.role === 'owner' && !q.sent && isEmptyQuote(q) && !byHand) send(db, q, p, thisMonth());
    return id;
  };
  const canDeleteQuote = (me, q) => me.role === 'owner' || q.by_id === me.id;
  // Which invoice a calculation is a part of. inside: it is of a project, and not of the other work.
  const inInvoice = (q, p) => {
    const c = p.client_id && db.get("SELECT id, name, icon FROM live_pages WHERE id=? AND kind='client'", p.client_id);
    return c ? { client_id: c.id, client: c.name, for_month: p.for_month || ownMonth(db, q, p) || p.end.slice(0, 7), inside: !p.for_month } : {};
  };
  const quoteCard = (me, id) => {
    const found = findQuote(id);
    const { by_id: _, project_id: __, month: _m, sent, ...q } = found;
    const p = quoteProject(found);
    const owner = me.role === 'owner';
    const { sells } = quoteDefaults();
    const { margin: ___, keep: ____, ...open } = q.data;
    if (typeof open.follows === 'number') open.follows = 'studio'; // which percentage it is, only owners see
    const plan = owner && p && planSend(db, found, p, thisMonth());
    const hidden = ({ rate, ...l }) => ({ ...l, auto: marginPrice(rate, q.data) });
    return {
      ...q, can_delete: canDeleteQuote(me, found), markets: coefs(quoteDefaults()),
      data: owner ? q.data : { ...open, lines: q.data.lines.map(hidden) },
      project: p && { id: p.id, name: p.name, icon: p.icon, ...inInvoice(found, p), ...(plan ? { month: plan.month, on: !!sent, changes: hasChanges(plan), paid: plan.paid } : {}) },
      people: db.all('SELECT * FROM users ORDER BY name COLLATE NOCASE').map((u) => ({
        id: u.id, name: u.name, active: !!u.active, sell: sells[u.id] ?? null, ...(owner ? { rate: rateNow(u.id), owner: u.role === 'owner' } : { auto: marginPrice(rateNow(u.id), q.data) }),
      })),
    };
  };
  route('GET', '/api/quotes', 'manager', ({ me }) => {
    const owners = ownerIds(db);
    const all = db.all('SELECT q.id, u.name AS by_name FROM quotes q LEFT JOIN users u ON u.id=q.by_id ORDER BY q.id DESC').map(({ id, by_name }) => {
      const q = findQuote(id);
      const p = quoteProject(q);
      const { price, hours, keep } = settleQuote(q.data, owners);
      return { id, name: q.name, preset: q.preset, by_name, created_at: q.created_at, month: listMonth(db, q, p), hours, price, ...(me.role === 'owner' ? { keep } : {}), project: p && { id: p.id, name: p.name, icon: p.icon }, unused: !!p && (!!p.for_month || !q.rev) && isEmptyQuote(q) };
    });
    return {
      // (one that was only opened, from Earnings or a client, is left out)
      quotes: all.filter((q) => !q.preset && !q.unused).map(({ unused: _, ...q }) => q).sort((a, b) => b.month.localeCompare(a.month)), // the newest stay first within a month
      presets: all.filter((q) => q.preset).map(({ price: _, keep: __, unused: ___, ...q }) => q).reverse(),
      ...(me.role === 'owner' ? {
        defaults: quoteDefaults(),
        people: db.all('SELECT id, name FROM users WHERE active=1 ORDER BY name COLLATE NOCASE').map((u) => ({ ...u, rate: rateNow(u.id) })),
      } : {}),
    };
  });
  route('GET', '/api/quotes/:id', 'manager', ({ me, params }) => quoteCard(me, params.id));
  const presetOf = ({ lines, extras }) => ({ lines: lines.map(({ user_id, hours }) => ({ user_id, hours })), extras });
  // from: a preset to start with. With preset: a calculation to make a preset of.
  route('POST', '/api/quotes', 'manager', ({ me, body }) => {
    let name = 'Untitled';
    let data = emptyQuote();
    if (body.from) {
      const from = findQuote(body.from);
      need(from.preset !== !!body.preset, 400, 'Choose a preset to start with.');
      name = body.preset ? text(body.name, 'Name') : from.name;
      data = body.preset ? presetOf(from.data) : from.data;
    } else need(!body.preset, 400, 'Choose what to make a preset of.');
    return { id: Number(db.run('INSERT INTO quotes (name, preset, data, by_id, created_at) VALUES (?,?,?,?,?)',
      name, Number(!!body.preset), JSON.stringify(data), me.id, new Date().toISOString()).lastInsertRowid) };
  });
  route('PUT', '/api/quotes/:id', 'manager', ({ me, params, body }) => db.tx(() => {
    const q = findQuote(params.id);
    need(body.rev === q.rev, 409, 'Someone else just changed this. It shows the newest numbers now, so please make your change again.');
    const clean = cleanQuote(me.role === 'owner' ? body.data : body.data && {
      ...body.data, margin: q.data.margin, keep: q.data.keep, ...(body.data.follows === 'studio' ? { follows: typeof q.data.follows === 'number' ? q.data.follows : 'price' } : {}),
    });
    need(clean, 400, 'One of the numbers is not valid.');
    const old = new Map(q.data.lines.map((l) => [l.user_id, l.rate]));
    if (clean.lead) findUser(clean.lead);
    for (const l of clean.lines) {
      findUser(l.user_id);
      if (me.role !== 'owner' || l.rate === undefined) l.rate = old.get(l.user_id) ?? rateNow(l.user_id);
    }
    if (typeof clean.follows === 'number') clean.budget = followBudget(clean); // a manager's page can't work this one out
    db.run('UPDATE quotes SET name=?, data=?, rev=rev+1 WHERE id=?', freeText(body.name, 'Name', 200).trim() || 'Untitled', JSON.stringify(q.preset ? presetOf(clean) : clean), q.id);
    // Once its numbers are in a project, every change an owner makes goes there too. updated: something new went there.
    const p = quoteProject(q);
    if (me.role !== 'owner' || !p || !q.sent) return quoteCard(me, q.id);
    send(db, findQuote(q.id), p, thisMonth());
    return { ...quoteCard(me, q.id), updated: JSON.stringify(findQuote(q.id).sent) !== JSON.stringify(q.sent) };
  }));
  // The calculation goes, and so do the numbers it put into its project. The project stays.
  route('POST', '/api/quotes/:id/clear', 'manager', ({ me, params }) => db.tx(() => {
    const q = findQuote(params.id);
    need(!q.preset, 400, 'Choose a calculation, not a preset.');
    need(canDeleteQuote(me, q), 403, 'Only an owner or the person who made it can delete it.');
    need(!q.sent || me.role === 'owner', 403, 'Its numbers are in reports and Earnings, so only an owner can delete them.');
    if (q.sent) {
      const p = quoteProject(q);
      takeBack(db, q.sent);
      if (p) clearBudget(db, p, q.sent);
    }
    db.run('DELETE FROM quotes WHERE id=?', q.id);
    return { ok: true };
  }));
  route('DELETE', '/api/quotes/:id', 'manager', ({ me, params }) => {
    const q = findQuote(params.id);
    need(canDeleteQuote(me, q), 403, 'Only an owner or the person who made it can delete it.');
    db.run('DELETE FROM quotes WHERE id=?', q.id);
    return { ok: true };
  });
  route('PUT', '/api/quote-defaults', 'owner', ({ body }) => {
    const next = { hour: money(body.hour, 'Sell price') || FIRST_DEFAULTS.hour, sells: {} };
    need(body.sells && typeof body.sells === 'object', 400, 'The sell prices are not valid.');
    for (const [id, v] of Object.entries(body.sells)) if (money(v, 'Sell price')) next.sells[findUser(id).id] = money(v, 'Sell price');
    for (const k of ['eu', 'usa']) { next[k] = toHundredths(body[k], 'Each market', MAX_COEF) / 100; need(next[k], 400, 'A market cannot be times 0.'); }
    for (const [k, max] of Object.entries(LIMITS)) next[k] = toHundredths(body[k], 'Each percentage', max) / 100;
    db.run('INSERT INTO quote_defaults VALUES (1,?) ON CONFLICT (id) DO UPDATE SET data=excluded.data', JSON.stringify(next));
    return next;
  });
  // The people in the calculation become its makers. Only an owner puts hours and money into a project.
  route('POST', '/api/quotes/:id/project', 'manager', ({ me, params, body }) => db.tx(() => {
    const q = findQuote(params.id);
    need(!q.preset, 400, 'Start a calculation from this preset first.');
    need(!quoteProject(q), 409, 'This calculation already has a project.');
    const [start, end] = [day(body.start, 'Start date'), day(body.end, 'End date')];
    need(end >= start, 400, 'The end date is before the start date.');
    const id = Number(db.run("INSERT INTO projects (name, stage, start, end) VALUES (?,'not_started',?,?)", q.name, start, end).lastInsertRowid);
    saveMembers(id, q.data.lines.filter((l) => l.hours && findUser(l.user_id).active).map((l) => l.user_id));
    db.run('UPDATE quotes SET project_id=? WHERE id=?', id, q.id);
    if (me.role === 'owner') send(db, findQuote(q.id), findProject(id), thisMonth());
    return { project: id };
  }));
  route('POST', '/api/projects/:id/quote', 'manager', ({ me, params, body }) => db.tx(() => ({ id: quoteOf(me, findProject(topProjectId(params.id)), body.month === undefined ? null : month(body.month)) })));
  const projectFor = (q, id) => {
    need(!q.preset, 400, 'Start a calculation from this preset first.');
    const p = findProject(topProjectId(id));
    const other = quotesIn(p, ownMonth(db, q.project_id === p.id ? q : { ...q, month: '', sent: null }, p)).find((x) => x.id !== q.id);
    need(!other, 409, `${p.name} already has a calculation: ${other?.name}.`);
    return p;
  };
  // What choosing this project would change.
  route('GET', '/api/quotes/:id/link/:project', 'owner', ({ params }) => {
    const q = findQuote(params.id);
    const p = projectFor(q, params.project);
    const { month, hours, costs, budget, tax, paid } = planSend(db, q.project_id === p.id ? q : { ...q, month: '' }, p, thisMonth());
    return { month, hours: hours.filter((x) => !x.same).map(({ name, from, to, pay }) => ({ name, from, to, pay })), costs, budget: budget && !budget.same ? budget : null, tax: tax?.percent ? tax : null, paid };
  });
  // Choose its project, or none. With bind, which only owners can, its numbers go there and follow from then on.
  route('PUT', '/api/quotes/:id/link', 'manager', ({ me, params, body }) => db.tx(() => {
    const q = findQuote(params.id);
    need(!body.bind || me.role === 'owner', 403, 'Only an owner can put numbers into reports and Earnings.');
    const p = body.project_id === null ? null : projectFor(q, body.project_id);
    if (q.sent && q.project_id !== p?.id) {
      need(me.role === 'owner', 403, 'Its numbers are in reports and Earnings, so only an owner can change the project.');
      takeBack(db, q.sent);
      db.run('UPDATE quotes SET sent=NULL WHERE id=?', q.id);
    }
    db.run("UPDATE quotes SET month=CASE WHEN project_id IS ? THEN month ELSE '' END, project_id=?, name=?, rev=rev+1 WHERE id=?", p?.id ?? null, p?.id ?? null, p && q.name === 'Untitled' ? p.name : q.name, q.id);
    if (p && body.bind) send(db, findQuote(q.id), p, thisMonth());
    return quoteCard(me, q.id);
  }));

  // ---------- earnings ----------
  route('GET', '/api/earnings/months', 'owner', () => earningMonths(db));
  route('POST', '/api/earnings/months', 'owner', ({ body }) => {
    need(/^20/.test(month(body.month)), 400, 'That month is not valid.');
    db.run('INSERT OR IGNORE INTO earning_months VALUES (?)', body.month);
    return earningMonths(db);
  });
  route('DELETE', '/api/earnings/months/:month', 'owner', ({ params }) => {
    db.run('DELETE FROM earning_months WHERE month=?', month(params.month));
    return earningMonths(db);
  });
  // A client who pays monthly has a status for every month.
  route('PUT', '/api/projects/:id/money', 'owner', ({ params, body }) => db.tx(() => {
    const p = findProject(params.id);
    need(!p.parent_id, 400, 'Choose a project, not a sub-item.');
    const old = db.get('SELECT method, status, monthly FROM project_money WHERE project_id=?', p.id) || { method: '', status: 'unfinished', monthly: 0 };
    need(!('monthly' in body) || typeof body.monthly === 'boolean', 400, 'Choose one time or monthly.');
    const monthly = 'monthly' in body ? Number(body.monthly) : old.monthly;
    need(monthly || !old.monthly || db.get('SELECT COUNT(*) AS n FROM quotes WHERE project_id=?', p.id).n < 2, 409, `${p.name} has calculations for more than one month. Delete the ones you don’t need first.`);
    const move = old.monthly && !monthly && numbersOf(p); // its one calculation is for the whole project from now on
    const method = 'method' in body ? freeText(body.method, 'Payment method', 60).trim() : old.method;
    const status = 'status' in body ? oneOf(body.status, ['unfinished', 'waiting', 'paid'], 'status') : old.status;
    if (monthly && 'status' in body) {
      db.run(`INSERT INTO project_months (project_id, month, status) VALUES (?,?,?)
              ON CONFLICT (project_id, month) DO UPDATE SET status=excluded.status`, p.id, month(body.month), status);
    }
    db.run(`INSERT INTO project_money (project_id, method, status, monthly) VALUES (?,?,?,?)
            ON CONFLICT (project_id) DO UPDATE SET method=excluded.method, status=excluded.status, monthly=excluded.monthly`,
    p.id, method, monthly ? old.status : status, monthly);
    if (move) send(db, move, findProject(p.id), thisMonth());
    return { method, status, monthly: !!monthly };
  }));
  route('POST', '/api/earnings/:month/comments', 'owner', ({ me, params, body }) => {
    const said = text(body.text, 'Comment', 5000);
    const made = db.run('INSERT INTO earning_comments (month, user_id, text, created_at) VALUES (?,?,?,?)',
      month(params.month), me.id, said, new Date().toISOString()).lastInsertRowid;
    mentionInComment(me, `earnings/${params.month}`, `earning_comments ${made}`, said);
    return { ok: true };
  });
  route('DELETE', '/api/earning-comments/:id', 'owner', ({ params }) => {
    need(db.run('DELETE FROM earning_comments WHERE id=?', Number(params.id) || 0).changes, 404, 'That comment was not found.');
    forgetComment(`earning_comments ${Number(params.id)}`);
    return { ok: true };
  });

  route('GET', '/api/earnings/:period', 'owner', ({ params }) => {
    need(/^(all|\d{4}|\d{4}-(0[1-9]|1[0-2]))$/.test(params.period), 400, 'That period is not valid.');
    const e = buildEarnings(db, params.period);
    if (params.period.length !== 7) return e;
    return {
      ...e,
      // Projects paid once that run in this month but end, and so count, in a later one.
      running: db.all(`SELECT id, name, icon, end FROM live_projects WHERE parent_id IS NULL AND start<=? AND end>?
        AND id NOT IN (SELECT project_id FROM project_money WHERE monthly=1) ORDER BY end, id`,
        `${params.period}-31`, `${params.period}-31`),
      methods: usedMethods(),
      comments: db.all(`SELECT c.id, c.user_id, c.text, c.created_at, u.name AS user_name FROM earning_comments c
        JOIN users u ON u.id=c.user_id WHERE c.month=? ORDER BY c.id`, params.period),
    };
  });

  // ---------- plumbing ----------
  async function readBody(req) {
    need((req.headers['content-type'] || '').startsWith('application/json'), 415, 'Expected JSON.');
    const chunks = [];
    let size = 0;
    const slow = setTimeout(() => req.destroy(), 60_000);
    try {
      for await (const c of req) {
        size += c.length;
        need(size <= 2_000_000, 413, 'That is too much data.');
        chunks.push(c);
      }
    } finally { clearTimeout(slow); }
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new Fail(400, 'Could not read the data.'); }
    need(body && typeof body === 'object' && !Array.isArray(body), 400, 'Could not read the data.');
    return body;
  }

  async function handleApi(req, res, path) {
    const matches = routes.map((r) => ({ r, m: r.pattern.exec(path) })).filter((x) => x.m);
    const hit = matches.find((x) => x.r.method === req.method);
    need(hit, matches.length ? 405 : 404, 'Not found.');
    const me = currentUser(db, req);
    if (me && Date.now() - me.last_seen > 30_000) db.run('UPDATE users SET last_seen=? WHERE id=?', Date.now(), me.id);
    if (hit.r.access !== 'public') {
      need(me, 401, 'Please sign in.');
      need(atLeast(me, hit.r.access), 403, 'Your role does not allow this.');
    }
    // Requiring JSON stops other websites from submitting forms here with someone's cookie.
    if (hit.r.kind === 'upload') need(req.headers['content-type'] === 'application/octet-stream', 415, 'Expected a file.');
    const body = req.method === 'GET' || hit.r.kind === 'upload' ? {} : await readBody(req);
    const params = { ...hit.m.groups };
    const answer = await hit.r.fn({ req, res, me, body, params });
    if (req.method !== 'GET' && hit.r.kind !== 'quiet') {
      const project = /^\/api\/(projects|comments|assets|share|clients\/\d+\/provided)\b/.test(path) ? answer.id ?? Number(params.id) : null;
      const name = /^\/api\/projects\/\d+$/.test(path) && 'name' in body ? { name: answer.name } : {};
      live.changed({ project, by: pageOf(req), ...name, ...(/^\/api\/(users|me)\b/.test(path) ? { people: true } : {}) });
    }
    return answer;
  }

  async function handleStatic(res, path) {
    const file = normalize(join(PUBLIC, path === '/' ? 'index.html' : path === '/client' ? 'client.html' : path));
    need(file.startsWith(PUBLIC + sep) && TYPES[extname(file)], 404, 'Not found.');
    const data = await readFile(file).catch(() => { throw new Fail(404, 'Not found.'); });
    res.setHeader('Content-Type', TYPES[extname(file)]);
    // A font's name has its version, so browsers can keep it: text doesn't jump on every refresh.
    if (extname(file) === '.woff2') res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.end(data);
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    const json = (status, data) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(data));
    };
    try {
      const path = decodeURIComponent(req.url.split('?')[0]);
      if (path.startsWith('/api/')) {
        const answer = await handleApi(req, res, path);
        if (answer !== SENT) json(200, answer);
      }
      else {
        need(req.method === 'GET' || req.method === 'HEAD', 405, 'Not found.');
        await handleStatic(res, path);
      }
    } catch (e) {
      if (res.headersSent) return res.destroy();
      if (e instanceof Fail) return json(e.status, { ...e.more, error: e.message });
      if (e instanceof URIError) return json(400, { error: 'Bad address.' });
      console.error(e);
      json(500, { error: 'Something went wrong in the app. Details are in its window.' });
    }
  });
  server.on('close', live.stop);
  server.on('close', telegram.stop);
  server.emptyTrash = emptyTrash;
  emptyTrash();
  const cleaning = setInterval(emptyTrash, 60 * 60 * 1000).unref();
  server.on('close', () => clearInterval(cleaning));
  server.requestTimeout = 60 * 60 * 1000; // big files over a slow connection
  return server;
}
