// How a project's price is worked out. The page and the server both use this, so they always agree.
// Money is in cents and hours in hundredths. The rest are percentages, and rounds is a number of revision rounds.
export function priceQuote(d) {
  const part = (cents, percent) => Math.round((cents * percent) / 100);
  const people = d.lines.reduce((s, l) => s + lineCost(l), 0);
  const buffer = part(people, d.buffer);
  const cost = people + buffer;
  const base = Math.round(cost / (1 - d.profit / 100)); // profit is a share of the price, not something added to the cost
  const rush = d.rush_on ? part(base, d.rush) : 0;
  const usage = d.usage_on ? part(base, d.usage) : 0;
  const revisions = part(base, d.rounds * d.round);
  const extra = d.extras.reduce((s, x) => s + x.cents, 0);
  const price = base + rush + usage + revisions + extra;
  const least = cost + part(cost, d.rounds * d.round) + extra; // extra rounds are work too, so they cost something
  return {
    people, buffer, base, rush, usage, revisions, extra, price, least, keep: price - least,
    hours: d.lines.reduce((s, l) => s + l.hours, 0),
    unpriced: d.lines.filter((l) => l.hours && !l.rate).length,
  };
}
export const lineCost = (l) => Math.round((l.hours * (l.rate ?? 0)) / 100);
