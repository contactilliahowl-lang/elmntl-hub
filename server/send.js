// A calculation puts its numbers into its project: hours into people's reports, the client price, taxes and extra costs into Earnings.
// quotes.sent keeps what was put there last. Only what changed in the calculation since then is put again, so a number
// that someone corrected by hand stays. What is already paid is never touched.
import { settleQuote } from '../public/js/quote.js';
import { priceOf, rateFor, setBudgetIn, setMonthlyBudget } from './money.js';

const MOST = 74_400; // hours in a month, as in reports

const moneyOf = (db, p) => db.get('SELECT status, monthly FROM project_money WHERE project_id=?', p.id) ?? { status: 'unfinished', monthly: 0 };
// Paid once counts in the month the project ends. Paid monthly: this month, or the nearest in which it runs.
function monthFor(p, monthly, now) {
  const [first, last] = [p.start.slice(0, 7), p.end.slice(0, 7)];
  return !monthly || now > last ? last : now < first ? first : now;
}
// A client's project that is paid monthly has a calculation for each month. This is the month of this one, and '' where there is one for the whole project.
export function ownMonth(db, q, p) {
  if (!moneyOf(db, p).monthly) return '';
  return q.month || (p.client_id ? (q.sent?.project_id === p.id && q.sent.month) || monthFor(p, 1, q.created_at.slice(0, 7)) : '');
}
// The month a calculation is listed under: where its project counts, or when it was made if it has none.
export function listMonth(db, q, p) {
  const made = q.created_at.slice(0, 7);
  if (!p) return made;
  const { monthly } = moneyOf(db, p);
  return ownMonth(db, q, p) || (monthly && q.sent?.project_id === p.id && q.sent.month) || monthFor(p, monthly, made);
}
const hoursIn = (db, uid, month, id) => db.get('SELECT hundredths FROM hours WHERE user_id=? AND month=? AND project_id=?', uid, month, id)?.hundredths ?? 0;
const lineIn = (db, uid, month, id) => db.get('SELECT cents, status FROM report_lines WHERE user_id=? AND month=? AND project_id=?', uid, month, id);
const isPaid = (db, uid, month, id) => !!db.get('SELECT 1 FROM paid_months WHERE user_id=? AND month=?', uid, month) || lineIn(db, uid, month, id)?.status === 'paid';

export const ownerIds = (db) => db.all("SELECT id FROM users WHERE role='owner'").map((u) => u.id);
// What this person got for the project in other months than this one.
const earlierPay = (db, uid, month, id) => db.all(`SELECT h.month, h.hundredths, NULL AS cents FROM hours h WHERE h.user_id=? AND h.project_id=? AND h.month<>?
    AND NOT EXISTS (SELECT 1 FROM report_lines l WHERE l.user_id=h.user_id AND l.project_id=h.project_id AND l.month=h.month AND l.cents IS NOT NULL)
  UNION ALL SELECT month, 0, cents FROM report_lines WHERE user_id=? AND project_id=? AND month<>? AND cents IS NOT NULL`, uid, id, month, uid, id, month)
  .map((x) => ({ month: x.month, cents: x.cents ?? priceOf(x.hundredths, rateFor(db, uid, x.month)) }));

// What would change. Someone's hours are { name, from, to }, the budget is { from, to }, costs are the new list.
// Who gets what is left of a budget has pay, an amount instead of hours.
export function planSend(db, q, p, now) {
  const { status, monthly } = moneyOf(db, p);
  const own = ownMonth(db, q, p);
  const month = own || monthFor(p, monthly, now);
  const last = q.sent?.project_id === p.id ? q.sent : null;
  const sent = last?.month === month ? last : { hours: {}, extras: [], price: null, tax: null };
  const next = { project_id: p.id, month, hours: { ...sent.hours }, extras: sent.extras, price: sent.price, tax: sent.tax ?? null, ...(own ? { own: true } : {}) };
  const out = { month, hours: [], costs: null, budget: null, tax: null, paid: [], next };
  // Without anyone's hours it is empty or was just reset. That never clears a report. A client's budget counts also before there are hours.
  const worked = q.data.lines.some((l) => l.hours);
  if (!worked && !q.data.budget) return out;

  const { price, tax, rest } = settleQuote(q.data, ownerIds(db));
  const counts = worked || rest || Object.values(sent.hours).some((x) => !x.hours);
  const lines = new Map(q.data.lines.map((l) => [l.user_id, l]));
  for (const uid of counts ? new Set([...lines.keys(), ...Object.keys(sent.hours).map(Number), ...(rest ? [rest.user_id] : [])]) : []) {
    const was = sent.hours[uid];
    const { hours, rate } = lines.get(uid) ?? { hours: 0, rate: was?.rate ?? 0 };
    const pay = rest?.user_id === uid ? rest.cents : null;
    if (was ? was.hours === hours && was.rate === rate && (was.pay ?? null) === pay : !hours && !pay) continue;
    const user = db.get('SELECT name FROM users WHERE id=?', uid);
    if (!user) continue;
    if (isPaid(db, uid, month, p.id)) { out.paid.push(user.name); continue; }
    // The calculation is for the whole project, so hours already in other months count as part of it.
    let other = 0;
    let got = 0;
    if (!monthly) {
      other = db.get('SELECT COALESCE(SUM(hundredths),0) AS n FROM hours WHERE user_id=? AND project_id=? AND month<>?', uid, p.id, month).n;
      const comes = last && last.month !== month && last.hours[uid] && hoursIn(db, uid, last.month, p.id) === last.hours[uid].put && !isPaid(db, uid, last.month, p.id);
      got = earlierPay(db, uid, month, p.id).reduce((s, x) => (comes && x.month === last.month ? s : s + x.cents), 0);
      if (comes) other -= last.hours[uid].put; // (its end date changed: these come along)
    }
    const to = pay !== null ? 0 : Math.min(MOST, Math.max(0, hours - other));
    const from = hoursIn(db, uid, month, p.id);
    const cents = pay !== null ? Math.max(0, pay - got) || null : to && rate && rate !== rateFor(db, uid, month) ? priceOf(to, rate) : null;
    if (hours || pay) next.hours[uid] = { hours, rate, pay, put: to, cents }; else delete next.hours[uid];
    out.hours.push({ user_id: uid, name: user.name, from, to, cents, pay: pay === null ? null : cents ?? 0, same: from === to && (lineIn(db, uid, month, p.id)?.cents ?? null) === cents });
  }

  const costs = q.data.extras.filter((x) => x.cents).map((x) => ({ label: x.name || 'Extra cost', cents: x.cents }));
  if (JSON.stringify(costs) !== JSON.stringify(sent.extras.map(({ label, cents }) => ({ label, cents })))) out.costs = costs;

  const percent = q.data.tax ?? 0;
  if (price !== sent.price || percent !== next.tax) {
    const rows = monthly ? db.all('SELECT month, budget, status, tax FROM project_months WHERE project_id=? ORDER BY month', p.id) : [];
    const here = rows.find((r) => r.month === month);
    const done = monthly ? here?.status : status;
    if (done === 'paid') out.paid.push('The client');
    else {
      if (price !== sent.price) {
        const from = rows.findLast((r) => r.budget !== null && r.month <= month)?.budget ?? p.budget;
        out.budget = { from, to: price, monthly: !!monthly, same: from === price };
      }
      next.price = price;
      out.tax = { percent, cents: tax, same: percent === ((own ? here?.tax : null) ?? db.get('SELECT tax FROM project_money WHERE project_id=?', p.id)?.tax ?? 0) };
      next.tax = percent;
    }
  }
  return out;
}
export const hasChanges = (plan) => plan.hours.some((x) => !x.same) || !!plan.costs || (!!plan.budget && !plan.budget.same) || (!!plan.tax && !plan.tax.same);

const setTaxIn = (db, id, month, percent) => db.run(`INSERT INTO project_months (project_id, month, tax) VALUES (?,?,?)
  ON CONFLICT (project_id, month) DO UPDATE SET tax=excluded.tax`, id, month, percent);

// Removes what the calculation put into a project, except what is paid or was changed by hand since. The budget stays.
export function takeBack(db, sent) {
  const { project_id: id, month } = sent;
  for (const [key, { put, cents }] of Object.entries(sent.hours)) {
    const uid = Number(key);
    if (isPaid(db, uid, month, id) || hoursIn(db, uid, month, id) !== put) continue;
    db.run('DELETE FROM hours WHERE user_id=? AND month=? AND project_id=?', uid, month, id);
    if (cents !== null) db.run('UPDATE report_lines SET cents=NULL WHERE user_id=? AND month=? AND project_id=? AND cents=?', uid, month, id, cents);
    tidy(db, uid, month);
  }
  if (sent.own) {
    if (db.get('SELECT status FROM project_months WHERE project_id=? AND month=?', id, month)?.status !== 'paid') setTaxIn(db, id, month, 0);
  } else if (moneyOf(db, { id }).status !== 'paid') db.run('UPDATE project_money SET tax=0 WHERE project_id=?', id);
  for (const x of sent.extras) db.run('DELETE FROM costs WHERE id=? AND user_id IS NULL AND project_id=? AND label=? AND cents=?', x.id, id, x.label, x.cents);
}
// The same for the budget: back to 0, unless the client paid or someone typed another one since.
export function clearBudget(db, p, { month, price, own: alone }) {
  const { status, monthly } = moneyOf(db, p);
  const own = monthly ? db.all('SELECT month, budget, status FROM project_months WHERE project_id=? ORDER BY month', p.id) : [];
  const done = monthly ? own.find((r) => r.month === month)?.status : status;
  const now = own.findLast((r) => r.budget !== null && r.month <= month)?.budget ?? p.budget;
  if (done === 'paid' || now !== price) return;
  if (monthly) (alone ? setBudgetIn : setMonthlyBudget)(db, p, month, 0);
  else db.run('UPDATE projects SET budget=0 WHERE id=?', p.id);
}
const tidy = (db, uid, month) => db.run("DELETE FROM report_lines WHERE user_id=? AND month=? AND cents IS NULL AND note='' AND status='not_paid'", uid, month);

// Call it inside a transaction.
export function send(db, q, p, now) {
  if (q.sent && q.sent.project_id === p.id && !moneyOf(db, p).monthly && q.sent.month !== monthFor(p, 0, now) && (q.data.lines.some((l) => l.hours) || typeof q.data.keep === 'number')) {
    takeBack(db, q.sent);
    q = { ...q, sent: null };
  }
  const plan = planSend(db, q, p, now);
  const { month, next } = plan;
  for (const { user_id: uid, to, cents, same } of plan.hours) {
    if (!same) {
      if (to) {
        db.run(`INSERT INTO hours (user_id, month, project_id, hundredths) VALUES (?,?,?,?)
                ON CONFLICT (user_id, month, project_id) DO UPDATE SET hundredths=excluded.hundredths`, uid, month, p.id, to);
      } else db.run('DELETE FROM hours WHERE user_id=? AND month=? AND project_id=?', uid, month, p.id);
      // A price of its own only where the calculation pays something else than the person's usual rate.
      db.run(`INSERT INTO report_lines (user_id, month, project_id, cents) VALUES (?,?,?,?)
              ON CONFLICT (user_id, month, project_id) DO UPDATE SET cents=excluded.cents`, uid, month, p.id, cents);
      tidy(db, uid, month);
    }
    if ((to || cents) && uid !== p.lead_id && db.get('SELECT 1 FROM users WHERE id=? AND active=1', uid)) db.run('INSERT OR IGNORE INTO project_members VALUES (?,?)', p.id, uid);
  }
  if (plan.costs) {
    // Each cost keeps its line: first the one that is the same, then the one with its name, then any that is left.
    const left = [...next.extras];
    const found = plan.costs.map(() => null);
    for (const fits of [(a, b) => a.label === b.label && a.cents === b.cents, (a, b) => a.label === b.label, () => true]) {
      plan.costs.forEach((x, i) => {
        const at = found[i] ? -1 : left.findIndex((y) => fits(x, y));
        if (at >= 0) [found[i]] = left.splice(at, 1);
      });
    }
    for (const x of left) db.run('DELETE FROM costs WHERE id=? AND user_id IS NULL AND project_id=?', x.id, p.id);
    next.extras = plan.costs.map((x, i) => {
      const old = found[i];
      if (old?.label === x.label && old.cents === x.cents) return old;
      if (old && db.run('UPDATE costs SET label=?, cents=? WHERE id=? AND user_id IS NULL AND project_id=?', x.label, x.cents, old.id, p.id).changes) return { ...x, id: old.id };
      return { ...x, id: Number(db.run('INSERT INTO costs (project_id, month, label, cents) VALUES (?,?,?,?)', p.id, month, x.label, x.cents).lastInsertRowid) };
    });
  }
  if (plan.budget && !plan.budget.same) {
    if (plan.budget.monthly) (next.own ? setBudgetIn : setMonthlyBudget)(db, p, month, plan.budget.to);
    else db.run('UPDATE projects SET budget=? WHERE id=?', plan.budget.to, p.id);
  }
  if (plan.tax && !plan.tax.same && next.own) setTaxIn(db, p.id, month, plan.tax.percent);
  else if (plan.tax && !plan.tax.same) db.run('INSERT INTO project_money (project_id, tax) VALUES (?,?) ON CONFLICT (project_id) DO UPDATE SET tax=excluded.tax', p.id, plan.tax.percent);
  db.run('UPDATE quotes SET sent=? WHERE id=?', JSON.stringify(next), q.id);
}
