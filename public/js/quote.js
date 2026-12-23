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

// How many hours one helper gets on a project when the hours come from a budget.
export const HELPER_HOURS = [9, 20];
// Hours for a client's budget: as close to it as whole hours get, and never above it. Prices are what an hour costs the client.
// helpers: { sell, hours }, with the hours wished for each. The one who does most of the work gets the rest.
// Null when the budget is too small for that, so when a helper would have more hours than they do.
export function fitBudget(d, budget, leadSell, helpers) {
  const [least, most] = HELPER_HOURS;
  const extra = d.extras.reduce((s, x) => s + x.cents, 0);
  const room = (budget - extra) / (1 + (d.rush_on ? d.rush / 100 : 0));
  const within = (n) => Math.min(most, Math.max(least, Math.round(n)));
  const rest = (hours) => room - hours.reduce((s, n, i) => s + n * helpers[i].sell, 0);
  const own = (hours) => Math.floor(rest(hours) / leadSell);
  const fits = (hours) => own(hours) >= Math.max(1, ...hours);
  const wish = helpers.map((p) => within(p.hours));
  while (!fits(wish)) { // too much help for this budget: take an hour from whoever has the most
    const top = Math.max(0, ...wish);
    if (top <= least) return null;
    wish[wish.indexOf(top)]--;
  }
  // A few hours more or less for the first helper can bring the sum closer to the budget.
  let best = null;
  for (const by of helpers.length ? [0, 1, -1, 2, -2, 3, -3] : [0]) {
    const hours = wish.map((n, i) => (i ? n : within(n + by)));
    const over = rest(hours) - own(hours) * leadSell;
    if (fits(hours) && (!best || over < best.over)) best = { over, hours: [own(hours), ...hours] };
  }
  return best.hours.map((n) => n * 100);
}
