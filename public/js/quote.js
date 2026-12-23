// How a project's price is worked out. The page and the server both use this, so they always agree.
// Money is in cents and hours in hundredths. coef is what the client's market multiplies sell prices by; the rest are percentages.
// rate is what the studio pays an hour of someone. Only owners get to see it, so for others the sums that need it mean nothing.
export function priceQuote(d) {
  const part = (cents, percent) => Math.round((cents * percent) / 100);
  const total = (list, of) => list.reduce((s, x) => s + of(x), 0);
  const people = total(d.lines, lineCost);
  const work = total(d.lines, (l) => lineSell(l, d));
  const rush = d.rush_on ? part(work, d.rush) : 0;
  const extra = total(d.extras, (x) => x.cents);
  const full = work + rush + extra; // what it should cost
  const price = d.budget || full; // a budget someone typed is what the client pays, whatever the hours come to
  const own = price - extra; // extra costs only pass through: they change neither the taxes nor what the studio keeps
  const tax = part(Math.max(0, own), d.tax);
  const keep = own - people - tax;
  return {
    hours: total(d.lines, (l) => l.hours), people, work, rush, extra, full, price, tax,
    keep, share: own > 0 ? Math.round((keep / own) * 100) : 0,
    least: Math.ceil(people / (1 - d.tax / 100)) + extra,
  };
}
// What an hour is sold for when nobody typed a price: the margin is the share of it that stays after paying the person.
// In whole dollars. Someone without a rate goes for the standard price.
export const marginPrice = (rate, d) => (rate ? Math.round(rate / (1 - d.margin / 100) / 100) * 100 : d.hour);
// auto is that same price, worked out by the server for those who may not see the rate and the margin.
export const sellPrice = (l, d) => Math.round((l.sell ?? l.auto ?? marginPrice(l.rate, d)) * d.coef);
export const lineCost = (l) => Math.round((l.hours * (l.rate ?? 0)) / 100);
export const lineSell = (l, d) => Math.round((l.hours * sellPrice(l, d)) / 100);

// The same, with what an owner gets when that isn't their usual pay. There are two cases, both with a client's budget:
// it doesn't cover what everyone usually gets, and then the studio keeps nothing, or someone typed which percentage the studio
// keeps (d.keep). The others are paid as always and an owner gets what is left. rest is that, { user_id, cents }, otherwise null.
// owners: ids of those whose pay can change. Nobody else's ever does by itself.
export function settleQuote(d, owners) {
  const t = priceQuote(d);
  const own = t.price - t.extra;
  const chosen = d.budget && typeof d.keep === 'number';
  const hoursOf = (uid) => d.lines.find((l) => l.user_id === uid)?.hours ?? 0;
  const [most] = [...owners].sort((a, b) => hoursOf(b) - hoursOf(a) || a - b);
  const who = chosen && owners.includes(d.lead) ? d.lead : most;
  if (!who || !(chosen || (d.budget && t.keep < 0 && hoursOf(who)))) return { ...t, rest: null };
  const line = d.lines.find((l) => l.user_id === who);
  const usual = line ? lineCost(line) : 0;
  const goal = chosen ? Math.round((Math.max(0, own) * d.keep) / 100) : 0;
  const cents = Math.max(0, usual + t.keep - goal);
  const keep = t.keep + usual - cents;
  return { ...t, people: t.people - usual + cents, keep, share: own > 0 ? Math.round((keep / own) * 100) : 0, rest: { user_id: who, cents } };
}

// The budget of a calculation. One that someone typed stays (d.follows is null). One that the page filled in follows the rest:
// 'price' is what everything comes to, a number is the price at which the studio keeps that percentage.
export function followBudget(d) {
  const { follows = null } = d;
  if (follows !== 'price' && typeof follows !== 'number') return d.budget ?? null;
  const { people, extra, full } = priceQuote({ ...d, budget: null });
  const part = 1 - (d.tax + follows) / 100;
  return (people && part > 0.01 ? Math.ceil(people / part / 100) * 100 + extra : full) || null;
}

// How many hours one helper usually gets. The cube stays within this when the budget allows it.
export const HELPER_HOURS = [9, 20];
// Hours for a client's budget: as close to it as whole hours get, and never above it. Prices are what an hour costs the client.
// helpers: { sell, hours }, with the hours wished for each. The one who does most of the work gets the rest.
// Hours that someone typed stay: those of a helper with fixed, and leadHours for the one who does most.
// A small budget gives helpers fewer hours than wished, so that nobody has more than the one who does most.
// Null when it doesn't even pay for one hour of everyone.
export function fitBudget(d, budget, leadSell, helpers, leadHours = null) {
  const [least, most] = HELPER_HOURS;
  const extra = d.extras.reduce((s, x) => s + x.cents, 0);
  const room = (budget - extra) / (1 + (d.rush_on ? d.rush / 100 : 0));
  const within = (n, low = 1) => Math.min(most, Math.max(low, Math.round(n)));
  const rest = (hours) => room - hours.reduce((s, n, i) => s + n * helpers[i].sell, 0);
  const own = (hours) => leadHours ?? Math.floor(rest(hours) / leadSell);
  const over = (hours) => rest(hours) - own(hours) * leadSell;
  const free = helpers.flatMap((p, i) => (p.fixed ? [] : [i]));
  const fits = (hours) => (leadHours === null ? own(hours) >= Math.max(1, ...free.map((i) => hours[i])) : over(hours) >= 0);
  const wish = helpers.map((p) => (p.fixed ? p.hours : within(p.hours)));
  while (!fits(wish)) { // too much help for this budget: take an hour from whoever has the most
    const top = Math.max(0, ...free.map((i) => wish[i]));
    // Typed hours can cost more than the budget. The others then get what they would without them.
    if (top <= 1) return leadHours !== null && leadSell ? fitBudget(d, budget, 0, helpers, leadHours) : null;
    wish[free.find((i) => wish[i] === top)]--;
  }
  // A few hours more or less for the first helper can bring the sum closer to the budget.
  let best = null;
  for (const by of free.length && leadHours === null ? [0, 1, -1, 2, -2, 3, -3] : [0]) {
    const hours = wish.map((n, i) => (i === free[0] ? within(n + by, Math.min(least, n)) : n));
    if (fits(hours) && (!best || over(hours) < best.over)) best = { over: over(hours), hours: [own(hours), ...hours] };
  }
  return best.hours.map((n) => Math.round(n * 100));
}
