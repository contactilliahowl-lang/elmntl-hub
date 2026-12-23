// The price calculator: what is saved, and what a new calculation starts with.

// hour: what an hour costs for leads, managers and owners, and where nobody is chosen yet. Only owners set it.
export const FIRST_DEFAULTS = { hour: 0, buffer: 15, profit: 50, rush: 25, usage: 50, round: 10 };
// The most each percentage can be. At 100% profit there would be no price at all.
export const LIMITS = { buffer: 100, profit: 90, rush: 300, usage: 500, round: 100 };

const preset = (lines, extras) => ({
  lines: lines.map(([name, hours]) => ({ name, hours: hours * 100, user_id: null, rate: null })),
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

// Gives back only what belongs in a calculation, or null when something in it is wrong.
export function cleanQuote(d) {
  const whole = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
  const name = (v) => typeof v === 'string' && v.length <= 200;
  const list = (v) => Array.isArray(v) && v.length <= 100 && v.every((x) => x && typeof x === 'object');
  if (!d || !list(d.lines) || !list(d.extras)) return null;
  if (!d.lines.every((l) => name(l.name) && whole(l.hours, 1_000_000) && (l.rate === null || whole(l.rate, 100_000_000)) && (l.user_id === null || whole(l.user_id, 1e9)))) return null;
  if (!d.extras.every((x) => name(x.name) && whole(x.cents, 10_000_000_000))) return null;
  if (!Object.entries(LIMITS).every(([k, max]) => typeof d[k] === 'number' && d[k] >= 0 && d[k] <= max)) return null;
  if (typeof d.rush_on !== 'boolean' || typeof d.usage_on !== 'boolean' || !whole(d.rounds, 50)) return null;
  return {
    lines: d.lines.map((l) => ({ name: l.name.trim(), hours: l.hours, user_id: l.user_id, rate: l.rate })),
    extras: d.extras.map((x) => ({ name: x.name.trim(), cents: x.cents })),
    ...Object.fromEntries(Object.keys(LIMITS).map((k) => [k, Math.round(d[k] * 100) / 100])),
    rush_on: d.rush_on, usage_on: d.usage_on, rounds: d.rounds,
  };
}
