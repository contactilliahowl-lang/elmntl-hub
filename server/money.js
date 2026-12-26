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

// Everyone who works on a project: its makers and its task lead. Someone who is both counts once.
const ON_PROJECT = `(SELECT project_id, user_id FROM project_members UNION SELECT id, lead_id FROM live_projects WHERE lead_id IS NOT NULL)`;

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
  // Like in earnings: paid monthly appears in every month it runs, paid once in the month the project ends.
  const running = []; // paid once, and ends later
  if (!paid) {
    const tagged = db.all(
      `SELECT t.id, t.name, t.icon, t.end, COALESCE(y.monthly, 0) AS monthly, MAX(p.start<=? AND p.end>=?) AS runs FROM live_projects p
       JOIN ${ON_PROJECT} m ON m.project_id = p.id
       JOIN live_projects t ON t.id = COALESCE(p.parent_id, p.id)
       LEFT JOIN project_money y ON y.project_id = t.id
       WHERE m.user_id=? GROUP BY t.id ORDER BY t.end, t.id`, `${month}-31`, `${month}-01`, user.id);
    for (const { monthly, runs, ...t } of tagged) {
      const last = t.end.slice(0, 7);
      if (monthly ? runs : last === month) ids.add(t.id);
      else if (!monthly && runs && last > month && !ids.has(t.id)) running.push(t);
    }
  }
  const rows = [...ids]
    .map((id) => db.get('SELECT id, name, icon, stage, start, end FROM live_projects WHERE id=?', id))
    .filter(Boolean) // (one in the Trash can still have a note here)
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
    `SELECT c.id, c.label, c.cents, c.note, c.status, c.project_id, p.name AS project_name, COALESCE(p.icon, '') AS icon FROM costs c
     LEFT JOIN live_projects p ON p.id = c.project_id WHERE c.user_id=? AND c.month=? ORDER BY c.id`, user.id, month);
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
    running,
    extras,
    hours: rows.reduce((s, r) => s + Math.round(r.hours * 100), 0) / 100,
    total,
    due: total - settled,
  };
}

// The months in someone's list: every one with something in it, those of their projects, the ones added by hand, and this month.
export function reportMonths(db, user, now) {
  const months = new Set([now]);
  for (const t of ['hours', 'costs', 'paid_months', 'report_lines']) {
    const inUse = t === 'report_lines' ? 'AND project_id IN (SELECT id FROM live_projects)' : '';
    for (const r of db.all(`SELECT DISTINCT month FROM ${t} WHERE user_id=? ${inUse}`, user.id)) months.add(r.month);
  }
  for (const r of db.all('SELECT DISTINCT month FROM report_comments WHERE report_user=?', user.id)) months.add(r.month);
  // Paid monthly has a page for every month it runs, also the coming ones. Paid once: the months so far, and the one where it counts.
  const tagged = db.all(`SELECT p.start, p.end, t.end AS counts, COALESCE(y.monthly, 0) AS monthly FROM live_projects p
    JOIN ${ON_PROJECT} m ON m.project_id=p.id JOIN live_projects t ON t.id=COALESCE(p.parent_id, p.id)
    LEFT JOIN project_money y ON y.project_id=t.id WHERE m.user_id=?`, user.id);
  for (const p of tagged) {
    for (const m of monthsBetween(p.start, p.end)) if (p.monthly || m <= now) months.add(m);
    if (!p.monthly) months.add(p.counts.slice(0, 7));
  }
  const added = db.all('SELECT month FROM report_months WHERE user_id=?', user.id).map((r) => r.month);
  const empty = new Set(added.filter((m) => !months.has(m)));
  return [...new Set([...months, ...added])].sort().reverse().map((m) => {
    const { total, paid } = buildReport(db, user, m);
    return { month: m, total, paid, can_remove: empty.has(m) };
  });
}

function monthsBetween(start, end) {
  const out = [];
  let [y, m] = start.split('-').map(Number);
  for (let k = start.slice(0, 7); k <= end.slice(0, 7); k = `${y}-${String(m).padStart(2, '0')}`) {
    out.push(k);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

// What every project brings in and costs, by month. Paid once: all of it in the month the project ends.
// Paid monthly: its budget in every month it runs, with what was spent in that month.
export function projectMoney(db) {
  const spent = { people: new Map(), extra: new Map() };
  const add = (kind, id, month, cents) => {
    if (!spent[kind].has(id)) spent[kind].set(id, []);
    spent[kind].get(id).push({ month, cents });
  };
  const rates = new Map();
  const typed = new Set();
  for (const l of db.all('SELECT * FROM report_lines WHERE cents IS NOT NULL')) {
    typed.add(`${l.user_id}|${l.month}|${l.project_id}`);
    add('people', l.project_id, l.month, l.cents);
  }
  for (const h of db.all('SELECT * FROM hours')) {
    if (typed.has(`${h.user_id}|${h.month}|${h.project_id}`)) continue;
    const key = `${h.user_id}|${h.month}`;
    if (!rates.has(key)) rates.set(key, rateFor(db, h.user_id, h.month));
    add('people', h.project_id, h.month, priceOf(h.hundredths, rates.get(key)));
  }
  for (const c of db.all('SELECT project_id, month, cents FROM costs WHERE project_id IS NOT NULL')) add('extra', c.project_id, c.month, c.cents);
  const byMonth = Map.groupBy(db.all('SELECT * FROM project_months ORDER BY month'), (r) => r.project_id);

  const out = [];
  const projects = db.all(`SELECT p.id, p.name, p.icon, p.start, p.end, p.budget, p.for_month, c.id AS client, COALESCE(m.method,'') AS method,
    COALESCE(m.status,'unfinished') AS status, COALESCE(m.monthly,0) AS monthly, COALESCE(m.tax,0) AS percent
    FROM live_projects p LEFT JOIN project_money m ON m.project_id=p.id LEFT JOIN live_pages c ON c.id=p.client_id AND c.kind='client'
    WHERE p.parent_id IS NULL ORDER BY p.end DESC, p.id DESC`);
  for (const { monthly, percent, for_month: forMonth, client, ...p } of projects) {
    const months = monthly ? monthsBetween(p.start, p.end) : [p.end.slice(0, 7)];
    const own = (monthly && byMonth.get(p.id)) || [];
    // Something spent before the project started or after it ended goes to its first or last month.
    const sum = (kind, month) => (spent[kind].get(p.id) || []).reduce((s, x) => {
      const at = x.month < months[0] ? months[0] : x.month > months.at(-1) ? months.at(-1) : x.month;
      return at === month ? s + x.cents : s;
    }, 0);
    for (const month of months) {
      const [people, extra] = [sum('people', month), sum('extra', month)];
      const budget = own.findLast((r) => r.budget !== null && r.month <= month)?.budget ?? p.budget;
      const here = own.find((r) => r.month === month);
      const status = monthly ? here?.status ?? 'unfinished' : p.status;
      const method = here?.method ?? p.method;
      if (forMonth && !budget && !people && !extra) continue; // nothing is calculated for this month yet
      const tax = Math.round((Math.max(0, budget - extra) * (here?.tax ?? percent)) / 100); // extra costs only pass through, as in the calculator
      out.push({ ...p, ...(client ? { client } : {}), ...(forMonth ? { other: true } : {}), monthly: !!monthly, month, budget, status, method, people, tax, extra, profit: budget - people - tax - extra });
    }
  }
  return out;
}

// ---------- a client, month by month ----------
// Everything a client pays for in one month is one invoice. It has a status and a payment method, which are kept with each project in it,
// so a project knows by itself that it is paid. Something new in a paid invoice is not paid yet.
export function invoiceOf(rows) {
  const counted = rows.some((p) => p.budget || p.people || p.extra) ? rows.filter((p) => p.budget || p.people || p.extra) : rows;
  const [first, ...rest] = new Set(counted.map((p) => p.status));
  return { status: first && !rest.length ? first : 'unfinished', method: counted.find((p) => p.method)?.method ?? '' };
}
export function setInvoice(db, client, month, { status, method }) {
  for (const p of projectMoney(db).filter((x) => x.client === client && x.month === month)) {
    if (p.monthly) {
      db.run(`INSERT INTO project_months (project_id, month, status, method) VALUES (?,?,?,?)
              ON CONFLICT (project_id, month) DO UPDATE SET status=excluded.status, method=excluded.method`, p.id, month, status ?? p.status, method ?? p.method);
    } else {
      db.run(`INSERT INTO project_money (project_id, status, method) VALUES (?,?,?)
              ON CONFLICT (project_id) DO UPDATE SET status=excluded.status, method=excluded.method`, p.id, status ?? p.status, method ?? p.method);
    }
  }
}
const OWN = '(SELECT id FROM live_projects WHERE client_id=? AND parent_id IS NULL)';
const sumBy = (list, key, value) => {
  const out = new Map();
  for (const x of list) out.set(x[key], (out.get(x[key]) || 0) + x[value]);
  return out;
};
const meetingTime = (db, client) => new Map(db.all(`SELECT substr(start, 1, 7) AS month, SUM(time) AS n FROM live_pages
  WHERE kind='meeting' AND client_id=? GROUP BY 1`, client).map((r) => [r.month, r.n]));

// The months of a client, the newest first: those where a project counts, and those with work, meetings, costs or a written report.
// A project that is paid once is only in the month it ends, also when that is still to come. One that is paid monthly is in each month
// up to now, or in its first one. sees(user id): whose hours may be counted.
export function clientMonths(db, client, now, sees) {
  const hours = db.all(`SELECT month, user_id, hundredths FROM hours WHERE project_id IN ${OWN}`, client);
  const meetings = meetingTime(db, client);
  const ids = new Set(db.all('SELECT id FROM live_projects WHERE client_id=? AND parent_id IS NULL', client).map((p) => p.id));
  const months = new Set([...hours.map((h) => h.month), ...meetings.keys()]);
  // (a report that was only opened is not one yet)
  for (const r of db.all(`SELECT start FROM live_pages r WHERE kind='report' AND client_id=? AND (body<>'[]' OR team_only=0
    OR EXISTS (SELECT 1 FROM comments WHERE project_id=r.id) OR EXISTS (SELECT 1 FROM assets WHERE project_id=r.id))`, client)) months.add(r.start.slice(0, 7));
  for (const table of ['costs', 'report_lines']) for (const r of db.all(`SELECT DISTINCT month FROM ${table} WHERE project_id IN ${OWN}`, client)) months.add(r.month);
  const byMonth = sumBy(hours.filter((h) => sees(h.user_id)), 'month', 'hundredths');
  const earned = new Map();
  const met = new Set(); // projects whose first month was already there
  for (const p of projectMoney(db)) {
    if (!ids.has(p.id)) continue;
    const row = earned.get(p.month) ?? { budget: 0, people: 0, tax: 0, extra: 0, profit: 0 };
    for (const key of Object.keys(row)) row[key] += p[key];
    earned.set(p.month, row);
    if (!met.has(p.id) || p.month <= now || p.budget || p.people || p.extra) months.add(p.month);
    met.add(p.id);
  }
  if (!months.size) months.add(now);
  return [...months].sort().reverse().map((month) => ({
    month, hours: (byMonth.get(month) || 0) / 100, meetings: (meetings.get(month) || 0) / 100,
    money: earned.get(month) ?? { budget: 0, people: 0, tax: 0, extra: 0, profit: 0 },
  }));
}

// What was done in one month, project by project. users: those whose reports may be seen, and money only for owners.
// Someone's hours and pay are the ones in their own report, and the money is what Earnings counts in this month.
export function clientMonth(db, client, month, users) {
  const reports = users.map((u) => [u, buildReport(db, u, month)]);
  const earned = projectMoney(db);
  const costs = db.all(`SELECT c.id, c.project_id, c.user_id, c.label, c.cents FROM costs c WHERE c.month=? AND c.project_id IN ${OWN} ORDER BY c.id`, month, client);
  const names = new Map(users.map((u) => [u.id, u.name]));
  const projects = db.all(`SELECT p.id, p.name, p.icon, p.start, p.end, p.team_only, p.budget, p.for_month<>'' AS calculated, COALESCE(m.monthly,0) AS monthly FROM live_projects p
    LEFT JOIN project_money m ON m.project_id=p.id WHERE p.client_id=? AND p.parent_id IS NULL ORDER BY p.start, p.id`, client).map(({ start, end, team_only, monthly, budget, ...p }) => {
    const people = reports.flatMap(([u, r]) => {
      const row = r.rows.find((x) => x.project_id === p.id) ?? (r.running.some((x) => x.id === p.id) && { hours: 0, price: 0 });
      return row && (u.active || row.hours || row.price) ? [{ id: u.id, name: u.name, hours: row.hours, price: row.price, paid: r.paid }] : [];
    });
    const own = costs.filter((c) => c.project_id === p.id && (c.user_id === null || names.has(c.user_id)));
    const money = earned.find((x) => x.id === p.id && x.month === month);
    const runs = !p.calculated && start <= `${month}-31` && end >= `${month}-01`;
    return {
      ...p, calculated: !!p.calculated, team_only: !!team_only, monthly: !!monthly, people,
      hours: people.reduce((s, x) => s + Math.round(x.hours * 100), 0) / 100,
      costs: own.map(({ id, label, cents, user_id }) => ({ id, label, cents, by: names.get(user_id) ?? null })),
      money: money ? { budget: money.budget, people: money.people, tax: money.tax, extra: money.extra, profit: money.profit, status: money.status } : null,
      counts: money ? null : { month: monthly ? null : end.slice(0, 7), budget },
      here: runs || !!money || own.length > 0 || people.some((x) => x.hours || x.price),
    };
  });
  return { month, projects: projects.filter((p) => p.here).map(({ here: _, ...p }) => p), meetings: (meetingTime(db, client).get(month) || 0) / 100 };
}

// What a client who pays monthly pays from this month on. The first amount covers the earlier months too.
export function setMonthlyBudget(db, project, month, cents) {
  const first = month <= project.start.slice(0, 7);
  const none = !project.budget && !db.get('SELECT 1 FROM project_months WHERE project_id=? AND budget>0', project.id);
  if (first || none) {
    db.run('UPDATE project_months SET budget=NULL WHERE project_id=? AND month<=?', project.id, month);
    db.run('UPDATE projects SET budget=? WHERE id=?', cents, project.id);
    return;
  }
  db.run(`INSERT INTO project_months (project_id, month, budget) VALUES (?,?,?)
          ON CONFLICT (project_id, month) DO UPDATE SET budget=excluded.budget`, project.id, month, cents);
}

// What a client pays in this one month. The months after it stay as they are.
export function setBudgetIn(db, project, month, cents) {
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  const rows = db.all('SELECT month, budget FROM project_months WHERE project_id=? AND budget IS NOT NULL ORDER BY month', project.id);
  const set = (at, n) => db.run(`INSERT INTO project_months (project_id, month, budget) VALUES (?,?,?)
    ON CONFLICT (project_id, month) DO UPDATE SET budget=excluded.budget`, project.id, at, n);
  if (!rows.some((r) => r.month === next)) set(next, rows.findLast((r) => r.month < next)?.budget ?? project.budget);
  set(month, cents);
}

const studioCosts = (db) => db.all(`SELECT c.*, u.name AS user_name FROM costs c LEFT JOIN users u ON u.id=c.user_id
  WHERE c.cents>0 AND c.project_id IS NULL ORDER BY c.month DESC, c.id DESC`);

// ---------- subscriptions ----------
// Without a userId these are the studio's. People's own never count in any report or in Earnings.
function subscriptionsWithPrices(db, userId = null) {
  const prices = Map.groupBy(db.all('SELECT * FROM subscription_prices ORDER BY from_month'), (p) => p.subscription_id);
  const renewals = Map.groupBy(db.all('SELECT * FROM subscription_renewals ORDER BY set_on'), (r) => r.subscription_id);
  return db.all('SELECT * FROM subscriptions WHERE user_id IS ? ORDER BY id', userId).map(({ user_id: _, ...s }) => {
    const own = prices.get(s.id) || [];
    return { ...s, renewals: renewals.get(s.id) || [], priceIn: (month) => own.findLast((p) => p.from_month <= month)?.cents ?? 0 };
  });
}
const monthCount = (month) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5));
// The day in a month, or the last one of a month that is too short.
const onDay = (month, day) => {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${String(Math.min(day, new Date(Date.UTC(y, m, 0)).getUTCDate())).padStart(2, '0')}`;
};
// It counts once it has a start date. It is paid in its first month and then every so many months, each time in full. A renewal date someone
// chose starts the counting anew. What was paid before the day it was chosen stays as it was.
const paidIn = (s, month) => {
  if (!s.day || month < s.start || (s.end && month > s.end)) return false;
  const turns = [{ month: s.start, day: s.day }, ...s.renewals.map((r) => ({ month: r.date.slice(0, 7), day: Number(r.date.slice(8)) }))];
  return turns.some((t, i) => {
    if (month < t.month || (monthCount(month) - monthCount(t.month)) % s.every) return false;
    const next = s.renewals[i];
    return !next || (i === 0 && month === s.start) || onDay(month, t.day) < next.set_on;
  });
};
const subscriptionsIn = (subs, month) => subs.filter((s) => paidIn(s, month)).reduce((sum, s) => sum + s.priceIn(month), 0);
// The month whose price is shown and changed: this one, or the nearest in which it is paid.
const priceMonth = (s, now) => (now < s.start ? s.start : s.end && now > s.end ? s.end : now);

export const listSubscriptions = (db, now, userId = null) => subscriptionsWithPrices(db, userId)
  .map(({ priceIn, renewals, ...s }) => ({ ...s, renews: renewals.at(-1)?.date ?? null, paid: paidIn({ ...s, renewals }, now), cents: priceIn(priceMonth(s, now)) }))
  .sort((a, b) => Number(!!a.end && a.end < now) - Number(!!b.end && b.end < now));

// A new price counts from this month on. The first one covers the earlier months too.
export function setSubscriptionPrice(db, s, now, cents) {
  const month = priceMonth(s, now);
  const first = month <= s.start || !db.get('SELECT 1 FROM subscription_prices WHERE subscription_id=? AND cents>0', s.id);
  if (first) db.run('DELETE FROM subscription_prices WHERE subscription_id=? AND from_month<=?', s.id, month);
  db.run(`INSERT INTO subscription_prices VALUES (?,?,?)
          ON CONFLICT (subscription_id, from_month) DO UPDATE SET cents=excluded.cents`, s.id, first ? '0000-00' : month, cents);
}

// period is 'all', 'YYYY' or 'YYYY-MM'. Longer ones add up the months in the list.
export function buildEarnings(db, period) {
  const months = period.length === 7 ? [period] : earningMonths(db).map((m) => m.month).filter((m) => period === 'all' || m.startsWith(period));
  const inPeriod = (month) => months.includes(month);
  const studio = studioCosts(db).filter((c) => inPeriod(c.month));
  const projects = [];
  for (const { month, ...p } of projectMoney(db).filter((x) => inPeriod(x.month))) {
    const same = projects.at(-1)?.id === p.id && projects.at(-1);
    if (same) for (const key of ['budget', 'people', 'tax', 'extra', 'profit']) same[key] += p[key];
    else projects.push(p);
  }
  const sum = (list, key) => list.reduce((s, x) => s + x[key], 0);
  const studioTotal = sum(studio, 'cents');
  const subs = subscriptionsWithPrices(db);
  const subscriptions = months.reduce((s, m) => s + subscriptionsIn(subs, m), 0);
  return {
    period,
    projects,
    // (only for one month: a longer time has many invoices)
    ...(period.length === 7 ? { invoices: [...Map.groupBy(projects.filter((p) => p.client), (p) => p.client)].map(([client, rows]) => ({
      client, ...db.get('SELECT name, icon, tint FROM live_pages WHERE id=?', client), ...invoiceOf(rows),
      ...Object.fromEntries(['budget', 'people', 'tax', 'extra', 'profit'].map((key) => [key, sum(rows, key)])),
    })) } : {}),
    studio,
    totals: {
      budget: sum(projects, 'budget'),
      people: sum(projects, 'people'),
      tax: sum(projects, 'tax'),
      extra: sum(projects, 'extra'),
      studio: studioTotal,
      subscriptions,
      profit: sum(projects, 'profit') - studioTotal - subscriptions,
    },
  };
}

// The months in which a project runs, and those added by hand. Costs and subscriptions count in them, but never add a month.
export function earningMonths(db) {
  const months = new Map();
  const at = (month) => {
    if (!months.has(month)) months.set(month, { month, budget: 0, people: 0, tax: 0, extra: 0, profit: 0, can_remove: false });
    return months.get(month);
  };
  for (const p of db.all("SELECT start, end FROM live_projects WHERE parent_id IS NULL AND for_month=''")) for (const m of monthsBetween(p.start, p.end)) at(m);
  for (const p of projectMoney(db)) {
    const row = at(p.month);
    for (const key of ['budget', 'people', 'tax', 'extra', 'profit']) row[key] += p[key];
  }
  for (const { month } of db.all('SELECT month FROM earning_months')) if (!months.has(month)) at(month).can_remove = true;
  for (const c of studioCosts(db)) {
    const row = months.get(c.month);
    if (row) { row.extra += c.cents; row.profit -= c.cents; }
  }
  const subs = subscriptionsWithPrices(db);
  for (const row of months.values()) {
    const cents = subscriptionsIn(subs, row.month);
    row.extra += cents;
    row.profit -= cents;
  }
  return [...months.values()].sort((a, b) => b.month.localeCompare(a.month));
}
