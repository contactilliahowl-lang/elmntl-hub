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
  const price = d.budget ? Math.min(full, d.budget) : full; // a client never pays more than their budget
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

// The same, for when the client's budget doesn't cover what everyone usually gets. Then the studio keeps nothing: the others are paid
// as always, and the owner with the most hours gets what is left. rest is that, { user_id, cents }, or null when there is enough.
// owners: ids of those who can get less. Nobody else's pay ever gets smaller by itself.
export function settleQuote(d, owners) {
  const t = priceQuote(d);
  const own = d.budget && t.keep < 0 && d.lines.filter((l) => l.hours && owners.includes(l.user_id)).sort((a, b) => b.hours - a.hours)[0];
  if (!own) return { ...t, rest: null };
  const usual = lineCost(own);
  const cents = Math.max(0, usual + t.keep);
  return { ...t, people: t.people - usual + cents, keep: t.keep + usual - cents, rest: { user_id: own.user_id, cents } };
}

// How many hours one helper usually gets. The cube stays within this when the budget allows it.
export const HELPER_HOURS = [9, 20];
// Hours for a client's budget: as close to it as whole hours get, and never above it. Prices are what an hour costs the client.
// helpers: { sell, hours }, with the hours wished for each. The one who does most of the work gets the rest.
// A small budget gives helpers fewer hours than wished, so that nobody has more than the one who does most.
// Null when it doesn't even pay for one hour of everyone.
export function fitBudget(d, budget, leadSell, helpers) {
  const [least, most] = HELPER_HOURS;
  const extra = d.extras.reduce((s, x) => s + x.cents, 0);
  const room = (budget - extra) / (1 + (d.rush_on ? d.rush / 100 : 0));
  const within = (n, low = 1) => Math.min(most, Math.max(low, Math.round(n)));
  const rest = (hours) => room - hours.reduce((s, n, i) => s + n * helpers[i].sell, 0);
  const own = (hours) => Math.floor(rest(hours) / leadSell);
  const fits = (hours) => own(hours) >= Math.max(1, ...hours);
  const wish = helpers.map((p) => within(p.hours));
  while (!fits(wish)) { // too much help for this budget: take an hour from whoever has the most
    const top = Math.max(0, ...wish);
    if (top <= 1) return null;
    wish[wish.indexOf(top)]--;
  }
  // A few hours more or less for the first helper can bring the sum closer to the budget.
  let best = null;
  for (const by of helpers.length ? [0, 1, -1, 2, -2, 3, -3] : [0]) {
    const hours = wish.map((n, i) => (i ? n : within(n + by, Math.min(least, n))));
    const over = rest(hours) - own(hours) * leadSell;
    if (fits(hours) && (!best || over < best.over)) best = { over, hours: [own(hours), ...hours] };
  }
  return best.hours.map((n) => n * 100);
}
