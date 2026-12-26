// The Telegram bot: tells people when they are tagged in a project. It only calls Telegram, so nothing has to be opened to the internet.
// The token is in a file of its own, not in the database. So it is in no backup, and a copy of the studio can't use the bot.
import { randomBytes } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { taggedIn } from './card.js';

const TIMES = {
  quiet: 10_000, // a tag in a text waits until the person stops typing,
  longest: 5 * 60_000, // but not longer than this
  retry: 5_000, // after a problem, then twice as long each time
  retryMost: 5 * 60_000,
  poll: 50, // seconds Telegram keeps a question for news open
};
const TOO_OLD = 24 * 3_600_000; // the bell still has it
const SAME = 10 * 60_000; // a line that is moved is taken out and put back: that is one tag
const CODE = 10 * 60_000;
const ABOUT = 'Sends you a message when someone tags you in ELMNTL Hub.';
const PHOTO = new URL('./telegram.jpg', import.meta.url);

const sleep = (ms, signal) => new Promise((done) => {
  if (signal.aborted) return done();
  const t = setTimeout(done, ms);
  signal.addEventListener('abort', () => { clearTimeout(t); done(); }, { once: true });
});
// After an @, Telegram would link a name to a stranger there. The character in between can't be seen.
const plain = (s) => s.toWellFormed().replaceAll('@', '@\u2060');
const cut = (s, max) => { const all = [...s]; return all.length > max ? `${all.slice(0, max - 1).join('')}…` : s; };

// '@kate', 'kate' or 't.me/kate' as 'kate'. Null when it can't be a Telegram name.
export function cleanTag(v) {
  const tag = String(v ?? '').trim().replace(/^(https?:\/\/)?(www\.)?t\.me\//i, '').replace(/^@/, '');
  return tag === '' || /^[a-z]\w{3,31}$/i.test(tag) ? tag : null;
}

// Which line is which after a text changed: for every line of was its place in now, or null when it was taken out.
// As many as possible stay, in their order, and the ones that look most alike belong together.
export function follow(was, now) {
  const alike = (a, b) => {
    const most = Math.min(a.length, b.length);
    let start = 0;
    while (start < most && a[start] === b[start]) start++;
    let end = 0;
    while (end < most - start && a.at(-1 - end) === b.at(-1 - end)) end++;
    return 1 + (a === b ? 2 : (start + end) / Math.max(a.length, b.length, 1)); // (1: a pair is always better than none)
  };
  let from = 0;
  while (from < Math.min(was.length, now.length) && was[from] === now[from]) from++;
  const [old, fresh] = [was.slice(from), now.slice(from)];
  const out = was.map((_, i) => (i < from ? i : null));
  if (old.length * fresh.length > 40_000) return was.map((_, i) => (i < now.length ? i : null)); // hundreds of tags for one person
  // best[i][j]: how well the lines from i on fit those from j on
  const best = Array.from({ length: old.length + 1 }, () => Array(fresh.length + 1).fill(0));
  for (let i = old.length - 1; i >= 0; i--) for (let j = fresh.length - 1; j >= 0; j--) best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], best[i + 1][j + 1] + alike(old[i], fresh[j]));
  for (let i = 0, j = 0; i < old.length && j < fresh.length;) {
    if (best[i][j] === best[i][j + 1]) j++;
    else if (best[i][j] === best[i + 1][j]) i++;
    else out[from + i++] = from + j++;
  }
  return out;
}

// link() is the Hub's address from anywhere, or null. changed(users) runs when what these people see about Telegram is different.
export function createTelegram({ db, file = null, api = 'https://api.telegram.org', link = () => null, changed = () => {}, times = {} }) {
  const T = { ...TIMES, ...times };
  const codes = new Map(); // one-time code -> { user, until }
  const met = new Map(); // people who pressed Start before anyone wrote down their name: name -> { chat, name }
  let bot = null; // { token, id, username }
  let refused = false; // Telegram doesn't know the token any more
  let listening = new AbortController();
  const life = new AbortController(); // over when the Hub stops
  let stopped = false;
  let timer = null;
  let working = false;
  let hold = 0; // nothing is sent before this
  let fails = 0;

  // Errors never have the address in them, because the token is part of it.
  async function call(method, body, { token = bot.token, signal, wait = 15_000 } = {}) {
    let answer;
    try {
      const form = body instanceof FormData;
      const res = await fetch(`${api}/bot${token}/${method}`, {
        method: 'POST', redirect: 'error', body: form ? body : JSON.stringify(body), ...(form ? {} : { headers: { 'content-type': 'application/json' } }),
        signal: AbortSignal.any([AbortSignal.timeout(wait), ...(signal ? [signal] : [])]),
      });
      answer = await res.json();
    } catch { throw Object.assign(new Error('Telegram does not answer.'), { code: 0 }); }
    if (answer?.ok) return answer.result;
    throw Object.assign(new Error(String(answer?.description ?? 'Telegram said no.')), { code: Number(answer?.error_code) || 0, wait: Number(answer?.parameters?.retry_after) || 0 });
  }
  const unknown = (e) => e.code === 401 || e.code === 404;

  // ---------- who gets messages ----------
  const row = (user) => db.get('SELECT * FROM telegram_people WHERE user_id=?', user);
  const isOn = (r) => !!r?.chat_id && !!bot && r.bot_id === bot.id;
  const put = (user, v) => {
    const r = { tag: '', chat_id: null, name: '', bot_id: null, paused: 0, ...row(user), ...v };
    db.run(`INSERT INTO telegram_people (user_id, tag, chat_id, name, bot_id, paused) VALUES (?,?,?,?,?,?)
      ON CONFLICT (user_id) DO UPDATE SET tag=excluded.tag, chat_id=excluded.chat_id, name=excluded.name, bot_id=excluded.bot_id, paused=excluded.paused`,
    user, r.tag, r.chat_id, r.name, r.bot_id, r.paused);
  };
  const forget = (user) => {
    put(user, { chat_id: null, name: '', bot_id: null, paused: 0 });
    db.run('DELETE FROM telegram_queue WHERE user_id=? AND sent IS NULL', user);
    changed([user]);
  };
  const ownerOf = (tag) => (tag ? db.get('SELECT user_id FROM telegram_people WHERE tag=? COLLATE NOCASE', tag)?.user_id : undefined);
  const connect = (user, { chat, name, tag }) => {
    const free = tag && [undefined, user].includes(ownerOf(tag));
    put(user, { chat_id: chat, name, bot_id: bot.id, paused: 0, ...(free ? { tag } : {}) });
    changed([user]);
  };

  // ---------- what people say to the bot ----------
  const say = (chat, text) => call('sendMessage', { chat_id: chat, text }, { signal: listening.signal }).catch(() => {});
  async function hear(message) {
    const { chat, from, text } = message ?? {};
    const start = /^\/start(?:\s+(\S+))?\s*$/.exec(text ?? '');
    if (chat?.type !== 'private' || !from || !start) return;
    const who = { chat: chat.id, tag: from.username ?? '', name: cut(from.username ? `@${from.username}` : String(from.first_name ?? 'Telegram'), 80) };
    const code = codes.get(start[1]);
    codes.delete(start[1]);
    const active = (id) => db.get('SELECT id, name FROM users WHERE id=? AND active=1', id ?? 0);
    let user = code && code.until > Date.now() ? active(code.user) : null;
    if (!user) {
      // The name an owner wrote down in Team. Once connected, only the same chat counts: a name can go to someone else on Telegram.
      const known = active(ownerOf(who.tag));
      const now = known && row(known.id);
      if (known && (!isOn(now) || now.chat_id === who.chat)) user = known;
    }
    if (user) {
      connect(user.id, who);
      await say(who.chat, `You're connected, ${plain(user.name)}. When someone tags you in a project in the Hub, you get a message here.`);
      return;
    }
    if (who.tag) {
      met.delete(who.tag.toLowerCase());
      met.set(who.tag.toLowerCase(), who);
      if (met.size > 500) met.delete(met.keys().next().value);
    }
    await say(who.chat, 'This bot is for the team of ELMNTL Hub. Open the Hub, then Settings, Account, and press Connect Telegram.');
  }
  async function listen(signal) {
    let offset = 0;
    let bad = 0;
    while (!signal.aborted) {
      try {
        const news = await call('getUpdates', { offset, timeout: T.poll, allowed_updates: ['message'] }, { signal, wait: T.poll * 1000 + 15_000 });
        if (signal.aborted) return;
        bad = 0;
        if (refused) { refused = false; changed([]); work(); }
        for (const u of news) {
          offset = u.update_id + 1;
          await hear(u.message).catch((e) => { if (!signal.aborted) console.error('Telegram:', e.message); });
          if (signal.aborted) return;
        }
      } catch (e) {
        if (signal.aborted) return;
        if (unknown(e) && !refused) { refused = true; changed([]); }
        // (409: another program uses the bot right now)
        await sleep(e.wait * 1000 || Math.min(T.retry * 2 ** bad++, T.retryMost), signal);
      }
    }
  }

  // ---------- sending ----------
  const drop = (id) => db.run('DELETE FROM telegram_queue WHERE id=?', id);
  // What to send for a row, or nothing when it isn't needed any more.
  function prepare(q) {
    if (Date.now() - q.made > TOO_OLD) return null;
    const m = q.mention_id && db.get('SELECT m.*, b.name AS by_name FROM mentions m JOIN users b ON b.id=m.by_id WHERE m.id=? AND m.seen=0', q.mention_id);
    const p = m && db.get('SELECT id, name, body FROM live_projects WHERE id=?', q.project_id);
    const to = row(q.user_id);
    if (!p || !isOn(to) || to.paused || !db.get('SELECT 1 FROM users WHERE id=? AND active=1', q.user_id)) return null;
    // The line as it is now: most of it is written after the tag.
    const said = q.nth === null ? m.text : taggedIn(JSON.parse(p.body)).get(q.user_id)?.[q.nth];
    if (said === undefined) return null;
    const line = cut(said.trim(), 300);
    if (q.nth !== null && db.get('SELECT 1 FROM telegram_queue WHERE user_id=? AND project_id=? AND nth IS NOT NULL AND line=? AND sent>?', q.user_id, p.id, line, Date.now() - SAME)) return null;
    const head = plain(`${m.by_name} tagged you in ${q.nth === null ? 'a comment in ' : ''}${p.name}`);
    const quote = plain(line);
    const at = link();
    return { line, message: {
      chat_id: to.chat_id, text: `${head}\n${quote}`, entities: [{ type: 'blockquote', offset: head.length + 1, length: quote.length }],
      link_preview_options: { is_disabled: true },
      ...(at ? { reply_markup: { inline_keyboard: [[{ text: 'Open in Hub', url: `${at}/#/mention/${m.id}/${p.id}` }]] } } : {}),
    } };
  }
  async function send(message) {
    try { return await call('sendMessage', message, { signal: life.signal }); } catch (e) {
      if (e.code !== 400 || !message.reply_markup || /chat not found/i.test(e.message)) throw e;
      return call('sendMessage', { ...message, reply_markup: undefined }, { signal: life.signal }); // (it didn't like the address)
    }
  }
  async function work() {
    clearTimeout(timer);
    if (working || stopped || !bot || refused) return;
    working = true;
    try {
      db.run('DELETE FROM telegram_queue WHERE sent<?', Date.now() - TOO_OLD);
      while (!stopped && bot && !refused) {
        const q = db.get('SELECT * FROM telegram_queue WHERE sent IS NULL ORDER BY due, id LIMIT 1');
        const at = q && Math.max(q.due, hold);
        if (!q) break;
        if (at > Date.now()) { timer = setTimeout(work, at - Date.now()).unref(); break; }
        const ready = prepare(q);
        if (!ready) { drop(q.id); continue; }
        try {
          await send(ready.message);
          if (stopped) return;
          fails = 0;
          db.run('UPDATE telegram_queue SET sent=?, line=? WHERE id=?', Date.now(), ready.line, q.id);
        } catch (e) {
          if (stopped) return;
          if (unknown(e)) { refused = true; changed([]); } // listen() keeps asking, and starts this again
          else if (e.code === 403 || (e.code === 400 && /chat not found/i.test(e.message))) forget(q.user_id); // they blocked the bot
          else if (e.code === 400) drop(q.id);
          else hold = Date.now() + (e.wait * 1000 || Math.min(T.retry * 2 ** fails++, T.retryMost));
        }
      }
    } catch (e) {
      if (!stopped) { console.error('Telegram:', e.message); timer = setTimeout(work, T.retryMost).unref(); }
    } finally { working = false; }
  }
  const soon = () => { clearTimeout(timer); timer = setTimeout(work, 0).unref(); };
  // Whatever happens here, saving in the Hub goes on.
  const safely = (fn) => (...a) => { if (!bot) return; try { fn(...a); } catch (e) { console.error('Telegram:', e.message); } };

  // ---------- the bot itself ----------
  // What waits is for the bot that people pressed Start in, so another one doesn't send it.
  const empty = () => db.run('DELETE FROM telegram_queue WHERE sent IS NULL');
  function use(next) {
    listening.abort();
    listening = new AbortController();
    bot = next;
    refused = false;
    hold = fails = 0;
    if (!bot) return;
    listen(listening.signal);
    soon();
  }
  async function dress(token) {
    const form = new FormData();
    form.set('photo', JSON.stringify({ type: 'static', photo: 'attach://icon' }));
    form.set('icon', new Blob([readFileSync(PHOTO)], { type: 'image/jpeg' }), 'icon.jpg');
    const [photo] = await Promise.allSettled([call('setMyProfilePhoto', form, { token }), call('setMyShortDescription', { short_description: ABOUT }, { token }), call('setMyDescription', { description: ABOUT }, { token })]);
    return photo.status === 'fulfilled';
  }

  if (file) {
    let kept = null;
    try { kept = JSON.parse(readFileSync(file, 'utf8')); } catch { /* there is no bot yet */ }
    if (kept?.token && kept.id && kept.username) use({ token: kept.token, id: kept.id, username: kept.username });
  }

  return {
    // For someone's own Account page.
    about(user) {
      const r = row(user);
      const on = isOn(r);
      return { bot: bot?.username ?? null, refused, on, name: on ? r.name : '', paused: on && !!r.paused, tag: r?.tag ?? '' };
    },
    // For Team: the name written down for each person, and whether they pressed Start.
    team: () => new Map(db.all('SELECT * FROM telegram_people').map((r) => [r.user_id, { tag: r.tag, on: isOn(r) }])),
    async setBot(token) {
      const me = await call('getMe', {}, { token });
      const hook = await call('getWebhookInfo', {}, { token });
      if (hook.url) throw Object.assign(new Error('Another program already uses this bot. Make a new one.'), { taken: true });
      const next = { token, id: me.id, username: me.username };
      if (file) {
        writeFileSync(`${file}.new`, JSON.stringify(next), { mode: 0o600 });
        renameSync(`${file}.new`, file);
      }
      if (next.id !== bot?.id) empty();
      use(next);
      changed(null);
      return { photo: await dress(token) };
    },
    removeBot() {
      if (file) rmSync(file, { force: true });
      empty();
      use(null);
      changed(null);
    },
    code(user) {
      for (const [code, c] of codes) if (c.user === user || c.until < Date.now()) codes.delete(code);
      const code = randomBytes(18).toString('base64url');
      codes.set(code, { user, until: Date.now() + CODE });
      return `https://t.me/${bot.username}?start=${code}`;
    },
    // False when someone else already has that name.
    setTag(user, tag) {
      if (![undefined, user].includes(ownerOf(tag))) return false;
      if (tag.toLowerCase() === (row(user)?.tag ?? '').toLowerCase()) return true;
      put(user, { tag });
      forget(user);
      const who = bot && met.get(tag.toLowerCase());
      if (who && db.get('SELECT 1 FROM users WHERE id=? AND active=1', user)) {
        met.delete(tag.toLowerCase());
        connect(user, who);
        say(who.chat, "You're connected. When someone tags you in a project in the Hub, you get a message here.");
      }
      return true;
    },
    disconnect: forget,
    pause(user, paused) { if (isOn(row(user))) { put(user, { paused: paused ? 1 : 0 }); changed([user]); } },

    // Someone was tagged. nth: which of the lines with their tag, or null for a comment.
    tagged: safely(({ id, user, project, nth = null }) => {
      const r = row(user);
      if (!isOn(r) || r.paused || !db.get('SELECT 1 FROM live_projects WHERE id=?', project)) return;
      const now = Date.now();
      db.run('INSERT INTO telegram_queue (mention_id, user_id, project_id, nth, made, due) VALUES (?,?,?,?,?,?)', id, user, project, nth, now, now + (nth === null ? 0 : T.quiet));
      soon();
    }),
    // A project's text was saved. was and now: each person's lines with their tag.
    typed: safely(({ project, by, was, now }) => {
      for (const q of db.all('SELECT q.id, q.user_id, q.nth, q.made, q.due, m.by_id FROM telegram_queue q LEFT JOIN mentions m ON m.id=q.mention_id WHERE q.project_id=? AND q.sent IS NULL AND q.nth IS NOT NULL', project)) {
        const nth = follow(was.get(q.user_id) ?? [], now.get(q.user_id) ?? [])[q.nth] ?? null;
        if (nth === null) { drop(q.id); continue; }
        const due = q.by_id === by ? Math.max(q.due, Math.min(Date.now() + T.quiet, q.made + T.longest)) : q.due;
        if (nth !== q.nth || due !== q.due) db.run('UPDATE telegram_queue SET nth=?, due=? WHERE id=?', nth, due, q.id);
      }
    }),
    stop() { stopped = true; clearTimeout(timer); listening.abort(); life.abort(); },
  };
}
