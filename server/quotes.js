// The price calculator: what is saved, and what a new calculation starts with.

// margin: the share of a sell price that stays after paying the person. sells: people with a price of their own instead, by user id.
// hour: the sell price of someone without a rate. eu and usa: how many times more a client from there pays.
export const FIRST_DEFAULTS = { margin: 32, hour: 3200, sells: {}, eu: 1.3, usa: 1.7, tax: 7, rush: 25 };
export const MARKETS = ['UA', 'EU', 'USA'];
// The most each percentage can be.
export const LIMITS = { margin: 90, tax: 90, rush: 300 };
export const MAX_COEF = 100;

// Calculations of V1.20.0 were lists of tasks, each with its person. Now they are lists of people.
export function splitLines(old) {
  if (!old.lines.some((l) => 'name' in l)) return old;
  const people = new Map();
  for (const l of old.lines) if (l.user_id) people.set(l.user_id, (people.get(l.user_id) ?? 0) + l.hours);
  return {
    lines: [...people].map(([user_id, hours]) => ({ user_id, hours })),
    extras: old.extras,
    ...('rush' in old ? { rush: old.rush, rush_on: !!old.rush_on } : {}),
  };
}

// Gives back only what belongs in a calculation, or null when something in it is wrong. rate is checked by who saves it.
export function cleanQuote(d) {
  const whole = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
  const upTo = (v, max) => typeof v === 'number' && v >= 0 && v <= max;
  const name = (v) => typeof v === 'string' && v.length <= 200;
  const list = (v) => Array.isArray(v) && v.length <= 100 && v.every((x) => x && typeof x === 'object');
  if (!d || !list(d.lines) || !list(d.extras)) return null;
  // A sell price is empty when it follows the margin. It is the one before the market, so it can have a fraction of a cent.
  if (!d.lines.every((l) => whole(l.user_id, 1e9) && whole(l.hours, 1_000_000) && (l.sell === null || upTo(l.sell, 100_000_000)) && (l.rate === undefined || whole(l.rate, 100_000_000)))) return null;
  if (new Set(d.lines.map((l) => l.user_id)).size < d.lines.length) return null;
  if (!d.extras.every((x) => name(x.name) && whole(x.cents, 10_000_000_000))) return null;
  if (!Object.entries(LIMITS).every(([k, max]) => upTo(d[k], max)) || !upTo(d.hour, 100_000_000)) return null;
  if (!MARKETS.includes(d.market) || !upTo(d.coef, MAX_COEF) || !d.coef || typeof d.rush_on !== 'boolean') return null;
  // budget: what the client can pay. lead: who does most of the work, by user id.
  // keep: the percentage the studio keeps of that budget, when an owner chose it.
  const [budget, lead, keep] = [d.budget ?? null, d.lead ?? null, d.budget ? d.keep ?? null : null];
  if ((budget !== null && !whole(budget, 10_000_000_000)) || (lead !== null && !whole(lead, 1e9)) || (keep !== null && !upTo(keep, 100))) return null;
  // follows: null when someone typed the budget, otherwise what it goes by (followBudget in quote.js).
  const follows = d.follows ?? null;
  if (follows !== null && follows !== 'price' && !upTo(follows, 100)) return null;
  return {
    lines: d.lines.map((l) => ({ user_id: l.user_id, hours: l.hours, sell: l.sell, rate: l.rate, ...(l.fixed ? { fixed: true } : {}) })), // fixed: typed by someone, so the cube leaves it
    extras: d.extras.map((x) => ({ name: x.name.trim(), cents: x.cents })),
    ...Object.fromEntries(Object.keys(LIMITS).map((k) => [k, Math.round(d[k] * 100) / 100])),
    hour: d.hour, market: d.market, coef: d.coef, rush_on: d.rush_on, budget, lead, keep, follows,
  };
}
