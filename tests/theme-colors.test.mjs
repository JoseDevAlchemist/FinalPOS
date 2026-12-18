import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// The Tailwind colour tokens are literal hex so Chrome 109 gets translucent
// fallbacks for bg-primary/10 and friends (it has no color-mix()). Each one
// is annotated with the --pedigree-* primitive it mirrors; they must match.
const css = await readFile(new URL('../app/globals.css', import.meta.url), 'utf8');
const root = css.slice(css.indexOf(':root {'), css.indexOf('\n}', css.indexOf(':root {')));
const theme = css.slice(css.indexOf('@theme inline {'), css.indexOf('\n}', css.indexOf('@theme inline {')));
const primitives = Object.fromEntries([...root.matchAll(/--(pedigree-[\w-]+):\s*(#[0-9a-f]{3,8})\s*;/gi)].map(([, name, value]) => [name, value.toLowerCase()]));
const tokens = [...theme.matchAll(/--(color-[\w-]+):\s*([^;]+);(?:\s*\/\*\s*=\s*--(pedigree-[\w-]+)\s*\*\/)?/g)];

test('every theme colour is a literal, never var()', () => {
  assert.ok(tokens.length >= 15, 'colour tokens found');
  for (const [, name, value] of tokens) assert.match(value.trim(), /^#[0-9a-f]{3,8}$/i, `${name} must be a literal hex colour`);
});

test('every mirrored theme colour equals its --pedigree-* primitive', () => {
  for (const [, name, value, primitive] of tokens) {
    if (!primitive) continue;
    assert.equal(value.trim().toLowerCase(), primitives[primitive], `${name} drifted from --${primitive}`);
  }
});
