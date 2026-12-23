import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

// A browser refuses the whole app when one file asks another for something it doesn't have.
test('the files of the page find everything they take from each other', () => {
  const dir = new URL('../public/js/', import.meta.url);
  const files = new Map(readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]));
  const names = (list) => list.split(',').map((x) => x.trim()).filter(Boolean);
  const has = (file) => new Set([
    ...[...files.get(file).matchAll(/^export (?:async )?(?:function\*?|const|let|class) (\w+)/gm)].map((m) => m[1]),
    ...[...files.get(file).matchAll(/^export \{([^}]*)\}/gm)].flatMap((m) => names(m[1]).map((x) => x.split(' as ').at(-1))),
  ]);
  let found = 0;
  for (const [file, code] of files) {
    for (const [, list, from] of code.matchAll(/^import \{([^}]*)\} from '\.\/([\w.-]+)'/gm)) {
      assert.ok(files.has(from), `${file} takes from ${from}`);
      for (const x of names(list)) { found++; assert.ok(has(from).has(x.split(' as ')[0]), `${file} takes ${x} from ${from}`); }
    }
  }
  assert.ok(found > 50);
});

test('every Solar icon can be saved and holds only a drawing', async () => {
  const { SOLAR } = await import('../public/js/solar.js');
  for (const [name, body] of Object.entries(SOLAR)) {
    assert.match(`i:${name}:blue`, /^i:[a-z]+:[a-z]+$/);
    assert.ok(!/<(?!\/?(path|g|circle|ellipse|rect)\b)|\s(on\w+|href|id|style)=|url\(/i.test(body), name);
  }
  // Icons that the pages show by themselves.
  const dir = new URL('../public/js/', import.meta.url);
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    for (const [, name] of readFileSync(new URL(f, dir), 'utf8').matchAll(/'i:([a-z]+):[a-z]+'/g)) assert.ok(SOLAR[name], `${f}: ${name}`);
  }
});
