// How a project's price is worked out. The page and the server both use this, so they always agree.
// Money is in cents and hours in hundredths. coef is what the client's market multiplies sell prices by; the rest are percentages.
// rate is what the studio pays an hour of someone. Only owners get to see it, so for others the sums that need it mean nothing.
export function priceQuote(d) {
  const part = (cents, percent) => Math.round((cents * percent) / 100);
  const total = (list, of) => list.reduce((s, x) => s + of(x), 0);
  const given = total(d.lines, (l) => l.hours);
  const rest = Math.max(0, total(d.tasks, (t) => t.hours) - given); // hours of the tasks that nobody has yet
  const restCost = Math.round((rest * (d.rest_rate ?? 0)) / 100);
  const restSell = Math.round((rest * sellPrice(d.hour, d)) / 100);
  const people = total(d.lines, lineCost) + restCost;
  const work = total(d.lines, (l) => lineSell(l, d)) + restSell;
  const rush = d.rush_on ? part(work, d.rush) : 0;
  const manager = part(work + rush, d.manager);
  const extra = total(d.extras, (x) => x.cents);
  const price = work + rush + manager + extra;
  const tax = part(price, d.tax);
  return {
    hours: given + rest, rest, restCost, restSell, people, work, rush, manager, extra, price, tax,
    keep: price - people - manager - extra - tax,
    least: Math.ceil((people + manager + extra) / (1 - d.tax / 100)),
  };
}
export const sellPrice = (cents, d) => Math.round(cents * d.coef);
export const lineCost = (l) => Math.round((l.hours * (l.rate ?? 0)) / 100);
export const lineSell = (l, d) => Math.round((l.hours * sellPrice(l.sell, d)) / 100);
