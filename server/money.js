// Pay and profit rules. Everything that turns hours into money lives here.

export const priceOf = (hundredths, rate) => Math.round((hundredths * rate) / 100);

export function rateFor(db, userId, month) {
  const paid = db.get('SELECT rate FROM paid_months WHERE user_id=? AND month=?', userId, month);
  if (paid) return paid.rate;
  const row = db.get(
    'SELECT cents FROM rates WHERE user_id=? AND from_month<=? ORDER BY from_month DESC LIMIT 1', userId, month);
  return row ? row.cents : 0;
}

export function setRate(db, userId, month, cents) {
  // The first real rate also covers earlier months, so old hours are never priced at zero.
  const hasRate = db.get('SELECT 1 FROM rates WHERE user_id=? AND cents>0', userId);
  if (!hasRate) db.run('DELETE FROM rates WHERE user_id=?', userId);
  db.run(
    `INSERT INTO rates (user_id, from_month, cents) VALUES (?,?,?)
     ON CONFLICT (user_id, from_month) DO UPDATE SET cents=excluded.cents`,
    userId, hasRate ? month : '0000-00', cents);
}

export function buildReport(db, user, month) {
  const paid = db.get('SELECT * FROM paid_months WHERE user_id=? AND month=?', user.id, month);
  const rate = rateFor(db, user.id, month);
  const logged = new Map(
    db.all('SELECT project_id, hundredths FROM hours WHERE user_id=? AND month=?', user.id, month)
      .map((r) => [r.project_id, r.hundredths]));
  const lines = new Map(
    db.all('SELECT project_id, cents, note, status FROM report_lines WHERE user_id=? AND month=?', user.id, month)
      .map((r) => [r.project_id, r]));
  const ids = new Set([...logged.keys(), ...lines.keys()]);
  // Paid months only show what was paid, so later tagging or date changes cannot alter them.
  if (!paid) {
    const tagged = db.all(
      `SELECT DISTINCT COALESCE(p.parent_id, p.id) AS id FROM projects p
       JOIN project_members m ON m.project_id = p.id
       WHERE m.user_id=? AND p.start<=? AND p.end>=?`, user.id, `${month}-31`, `${month}-01`);
    for (const t of tagged) ids.add(t.id);
  }
  const rows = [...ids]
    .map((id) => db.get('SELECT id, name, icon, stage, start, end FROM projects WHERE id=?', id))
    .sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id)
    .map((p) => {
      const h = logged.get(p.id) || 0;
      const { cents = null, note = '', status = 'not_paid' } = lines.get(p.id) || {};
      return {
        project_id: p.id, name: p.name, icon: p.icon, stage: p.stage, hours: h / 100,
        price: cents ?? priceOf(h, rate), typed: cents !== null, note, status: paid ? 'paid' : status,
      };
    });
  const extras = db.all(
    `SELECT c.id, c.label, c.cents, c.note, c.status, c.project_id, p.name AS project_name FROM costs c
     LEFT JOIN projects p ON p.id = c.project_id WHERE c.user_id=? AND c.month=? ORDER BY c.id`, user.id, month);
  if (paid) for (const x of extras) x.status = 'paid'; // a paid month is paid in full
  const total = rows.reduce((s, r) => s + r.price, 0) + extras.reduce((s, e) => s + e.cents, 0);
  const settled = [...rows, ...extras].filter((x) => x.status === 'paid').reduce((s, x) => s + (x.price ?? x.cents), 0);
  return {
    user: { id: user.id, name: user.name, role: user.role, active: !!user.active },
    month,
    rate,
    payment: paid ? paid.payment : user.payment,
    paid: !!paid,
    paid_at: paid ? paid.paid_at : null,
    rows,
    extras,
    hours: rows.reduce((s, r) => s + Math.round(r.hours * 100), 0) / 100,
    total,
    due: total - settled,
  };
}

// The months in someone's list: every one with something in it, the ones added by hand, and this month.
export function reportMonths(db, user, now) {
  const months = new Set([now]);
  for (const t of ['hours', 'costs', 'paid_months', 'report_lines']) {
    for (const r of db.all(`SELECT DISTINCT month FROM ${t} WHERE user_id=?`, user.id)) months.add(r.month);
  }
  for (const r of db.all('SELECT DISTINCT month FROM report_comments WHERE report_user=?', user.id)) months.add(r.month);
  const tagged = db.all(
    'SELECT p.start, p.end FROM projects p JOIN project_members m ON m.project_id=p.id WHERE m.user_id=?', user.id);
  for (const p of tagged) {
    const last = p.end.slice(0, 7) < now ? p.end.slice(0, 7) : now;
    let [y, m] = p.start.split('-').map(Number);
    for (let at = p.start.slice(0, 7); at <= last; at = `${y}-${String(m).padStart(2, '0')}`) {
      months.add(at);
      if (++m > 12) { m = 1; y++; }
    }
  }
  const added = db.all('SELECT month FROM report_months WHERE user_id=?', user.id).map((r) => r.month);
  const empty = new Set(added.filter((m) => !months.has(m)));
  return [...new Set([...months, ...added])].sort().reverse().map((m) => {
    const { total, paid } = buildReport(db, user, m);
    return { month: m, total, paid, can_remove: empty.has(m) };
  });
}

// period is 'all', 'YYYY' or 'YYYY-MM'. A project counts, with its full cost, in the period it ends.
export function buildEarnings(db, period) {
  const inPeriod = (s) => period === 'all' || s.startsWith(period);
  const people = new Map();
  const rates = new Map();
  const add = (id, cents) => people.set(id, (people.get(id) || 0) + cents);
  const typed = new Set();
  for (const l of db.all('SELECT * FROM report_lines WHERE cents IS NOT NULL')) {
    typed.add(`${l.user_id}|${l.month}|${l.project_id}`);
    add(l.project_id, l.cents);
  }
  for (const h of db.all('SELECT * FROM hours')) {
    if (typed.has(`${h.user_id}|${h.month}|${h.project_id}`)) continue;
    const key = `${h.user_id}|${h.month}`;
    if (!rates.has(key)) rates.set(key, rateFor(db, h.user_id, h.month));
    add(h.project_id, priceOf(h.hundredths, rates.get(key)));
  }
  const extra = new Map();
  const studio = [];
  const costs = db.all(
    'SELECT c.*, u.name AS user_name FROM costs c LEFT JOIN users u ON u.id=c.user_id WHERE c.cents>0 ORDER BY c.month DESC, c.id DESC');
  for (const c of costs) {
    if (c.project_id) extra.set(c.project_id, (extra.get(c.project_id) || 0) + c.cents);
    else if (inPeriod(c.month)) studio.push(c);
  }
  const projects = db
    .all(`SELECT p.id, p.name, p.icon, p.start, p.end, p.budget, COALESCE(m.method,'') AS method, COALESCE(m.status,'unfinished') AS status
      FROM projects p LEFT JOIN project_money m ON m.project_id=p.id WHERE p.parent_id IS NULL ORDER BY p.end DESC, p.id DESC`)
    .filter((p) => inPeriod(p.end))
    .map((p) => {
      const pe = people.get(p.id) || 0;
      const ex = extra.get(p.id) || 0;
      return { ...p, people: pe, extra: ex, profit: p.budget - pe - ex };
    });
  const sum = (list, key) => list.reduce((s, x) => s + x[key], 0);
  const studioTotal = sum(studio, 'cents');
  return {
    period,
    projects,
    studio,
    totals: {
      budget: sum(projects, 'budget'),
      people: sum(projects, 'people'),
      extra: sum(projects, 'extra'),
      studio: studioTotal,
      profit: sum(projects, 'profit') - studioTotal,
    },
  };
}

// Every month from the first to the last one in which a project runs or the studio spent something, and those added by hand.
export function earningMonths(db, now) {
  const { projects, studio } = buildEarnings(db, 'all');
  const months = new Map();
  const at = (month) => {
    if (!months.has(month)) months.set(month, { month, budget: 0, people: 0, extra: 0, profit: 0, can_remove: false });
    return months.get(month);
  };
  at(now);
  for (const p of projects) {
    let [y, m] = p.start.split('-').map(Number);
    for (let k = p.start.slice(0, 7); k < p.end.slice(0, 7); k = `${y}-${String(m).padStart(2, '0')}`) {
      at(k);
      if (++m > 12) { m = 1; y++; }
    }
    const row = at(p.end.slice(0, 7));
    for (const key of ['budget', 'people', 'extra', 'profit']) row[key] += p[key];
  }
  for (const c of studio) { const row = at(c.month); row.extra += c.cents; row.profit -= c.cents; }
  for (const c of db.all('SELECT DISTINCT month FROM earning_comments')) at(c.month);
  for (const { month } of db.all('SELECT month FROM earning_months')) if (!months.has(month)) at(month).can_remove = true;
  return [...months.values()].sort((a, b) => b.month.localeCompare(a.month));
}
