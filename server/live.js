// Tells open pages what changed, as it happens. Each page keeps one long answer open (server-sent events).
const MAX_PAGES = 20; // per person
const MAX_WAITING = 8_000_000; // bytes a slow page may be behind before it has to connect again

const place = (v) => v && [v.i, v.o].every((n) => Number.isInteger(n) && n >= 0 && n < 10_000_000) && { i: v.i, o: v.o };
// Where someone's cursor is: in the text or in the name, with what they have selected.
export function cleanCaret(v) {
  const from = place(v?.from);
  const to = place(v?.to);
  return from && to && ['text', 'name'].includes(v.in) ? { in: v.in, from, to } : null;
}

// whoIs(req) gives the person behind a page, or nothing once they are signed out.
export function createLive(whoIs) {
  const pages = new Map(); // page id -> { id, req, res, user, project, caret }

  // Asked before everything that is sent, so someone who was removed gets nothing more.
  const allowed = (page) => {
    try {
      const user = whoIs(page.req);
      if (user?.id !== page.user.id) return false;
      page.user = user; // they may have a new name
      return true;
    } catch { return false; } // (the app is closing)
  };
  const drop = (page) => {
    if (pages.get(page.id) !== page) return;
    pages.delete(page.id);
    page.res.end();
    if (page.project) tellWho(page.project);
  };
  const write = (page, data) => {
    if (!allowed(page) || page.res.writableLength > MAX_WAITING) { drop(page); return; }
    page.res.write(data);
  };
  const send = (to, event) => {
    const data = `data: ${JSON.stringify(event)}\n\n`;
    for (const page of to) write(page, data);
  };
  const inside = (project) => [...pages.values()].filter((p) => p.project === project);
  const tellWho = (project) => send(inside(project), {
    type: 'here', project, people: inside(project).map((p) => ({ page: p.id, id: p.user.id, name: p.user.name, caret: p.caret })),
  });

  // Keeps the line open through routers and Tailscale, and notices signed-out people when nothing happens.
  const beat = setInterval(() => { for (const p of [...pages.values()]) write(p, ': \n\n'); }, 20_000);
  beat.unref();

  return {
    open(id, user, req, res) {
      const old = pages.get(id);
      if (old && old.user.id !== user.id) return false;
      if (old) drop(old);
      const own = [...pages.values()].filter((p) => p.user.id === user.id);
      if (own.length >= MAX_PAGES) drop(own[0]);
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no' });
      const page = { id, user, req, res, project: null, caret: null };
      pages.set(id, page);
      res.on('close', () => drop(page));
      res.write('retry: 2000\n\n');
      return true;
    },
    // Which card a page shows, and where its cursor is.
    here(id, user, project, caret) {
      const page = pages.get(id);
      if (page?.user.id !== user.id) return false;
      const before = page.project;
      Object.assign(page, { project, caret });
      if (before && before !== project) tellWho(before);
      if (project) tellWho(project);
      return true;
    },
    text(project, { rev, body, by, caret }) {
      const page = pages.get(by);
      if (page?.project === project) page.caret = caret;
      const event = { type: 'text', project, rev, by, caret };
      send(inside(project).filter((p) => p.id === by), event);
      send(inside(project).filter((p) => p.id !== by), { ...event, body });
    },
    changed: (event) => send([...pages.values()], { type: 'change', ...event }),
    // For these people only: they were tagged, or have seen it.
    mentions: (users) => send([...pages.values()].filter((p) => users.includes(p.user.id)), { type: 'mentions' }),
    // For these people and the owners, or for everyone: something about the Telegram bot changed.
    telegram: (users) => send([...pages.values()].filter((p) => !users || p.user.role === 'owner' || users.includes(p.user.id)), { type: 'telegram' }),
    stop: () => clearInterval(beat),
  };
}
