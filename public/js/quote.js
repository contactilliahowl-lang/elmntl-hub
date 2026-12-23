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
  const price = work + rush + extra;
  const own = work + rush; // extra costs only pass through: they change neither the taxes nor what the studio keeps
  const tax = part(own, d.tax);
  const keep = own - people - tax;
  return {
    hours: total(d.lines, (l) => l.hours), people, work, rush, extra, price, tax,
    keep, share: own ? Math.round((keep / own) * 100) : 0,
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

// Hours for a client's budget: as close to it as whole hours get, and never above it. people: the one who does most of the work
// first, each with sell, what an hour costs the client, and weight, their share of the hours. Null when the budget is too small.
export function fitBudget(d, budget, people) {
  const extra = d.extras.reduce((s, x) => s + x.cents, 0);
  const room = (budget - extra) / (1 + (d.rush_on ? d.rush / 100 : 0));
  const [lead, ...helpers] = people;
  const each = room / people.reduce((s, p) => s + p.sell * p.weight, 0);
  const wish = helpers.map((p) => Math.max(1, Math.round(p.weight * each)));
  let best = null;
  // A few hours more or less for the first helper can bring the sum closer to the budget.
  for (const by of helpers.length ? [0, 1, -1, 2, -2, 3, -3] : [0]) {
    const hours = wish.map((n, i) => (i ? n : n + by));
    if (hours.some((n) => n < 1)) continue;
    const left = room - hours.reduce((s, n, i) => s + n * helpers[i].sell, 0);
    const own = Math.floor(left / lead.sell);
    if (own >= 1 && (!best || left - own * lead.sell < best.over)) best = { over: left - own * lead.sell, hours: [own, ...hours] };
  }
  return best && best.hours.map((n) => n * 100);
}
