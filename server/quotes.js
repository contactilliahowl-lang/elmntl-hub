// The price calculator: what is saved, and what a new calculation starts with.

// hour: what clients pay for an hour of anyone without a sell price of their own. sells: those prices, by user id.
// eu and usa: how many times more a client from there pays.
export const FIRST_DEFAULTS = { hour: 3200, sells: {}, eu: 1.7, usa: 2.5, manager: 10, tax: 7, rush: 25 };
export const MARKETS = ['UA', 'EU', 'USA'];
// The most each percentage can be.
export const LIMITS = { manager: 100, tax: 90, rush: 300 };
export const MAX_COEF = 100;

const preset = (tasks, extras) => ({
  tasks: tasks.map(([name, hours]) => ({ name, hours: hours * 100 })),
  lines: [],
  extras: extras.map((name) => ({ name, cents: 0 })),
});
export const PRESETS = {
  Cinematic: preset([
    ['Idea and script', 6], ['Storyboard and animatic', 12], ['Models and assets', 30], ['Materials and lighting', 16], ['Animation and camera', 30],
    ['Simulations and effects', 14], ['Rendering', 6], ['Compositing and color', 16], ['Edit and sound', 10], ['Calls and management', 8],
  ], ['Music and sounds', 'Render farm', 'Bought models']),
  Branding: preset([
    ['Brief and research', 8], ['Moodboard and direction', 8], ['Logo concepts', 20], ['Final logo', 8], ['Colors and type', 6],
    ['Key visuals and patterns', 12], ['Mockups', 8], ['Brand guide', 14], ['Final files', 4], ['Calls and management', 6],
  ], ['Fonts', 'Stock and mockups']),
};

// Calculations of V1.20.0 were lists of tasks, each with its person. Now people and tasks are apart.
export function splitLines(old) {
  if (old.tasks) return old;
  const people = new Map();
  for (const l of old.lines) if (l.user_id) people.set(l.user_id, (people.get(l.user_id) ?? 0) + l.hours);
  return {
    tasks: old.lines.map(({ name, hours }) => ({ name, hours })),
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
  if (!d || !list(d.lines) || !list(d.tasks) || !list(d.extras)) return null;
  // A sell price is the one before the market, so it can have a fraction of a cent.
  if (!d.lines.every((l) => whole(l.user_id, 1e9) && whole(l.hours, 1_000_000) && upTo(l.sell, 100_000_000) && (l.rate === undefined || whole(l.rate, 100_000_000)))) return null;
  if (new Set(d.lines.map((l) => l.user_id)).size < d.lines.length) return null;
  if (!d.tasks.every((t) => name(t.name) && whole(t.hours, 1_000_000))) return null;
  if (!d.extras.every((x) => name(x.name) && whole(x.cents, 10_000_000_000))) return null;
  if (!Object.entries(LIMITS).every(([k, max]) => upTo(d[k], max)) || !upTo(d.hour, 100_000_000)) return null;
  if (!MARKETS.includes(d.market) || !upTo(d.coef, MAX_COEF) || !d.coef || typeof d.rush_on !== 'boolean') return null;
  return {
    lines: d.lines.map((l) => ({ user_id: l.user_id, hours: l.hours, sell: l.sell, rate: l.rate })),
    tasks: d.tasks.map((t) => ({ name: t.name.trim(), hours: t.hours })),
    extras: d.extras.map((x) => ({ name: x.name.trim(), cents: x.cents })),
    ...Object.fromEntries(Object.keys(LIMITS).map((k) => [k, Math.round(d[k] * 100) / 100])),
    hour: d.hour, market: d.market, coef: d.coef, rush_on: d.rush_on,
  };
}
