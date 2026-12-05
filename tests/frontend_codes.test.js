// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The diagnostic code registry must match the compiler: no code ships undeclared, no
// declared code is dead, and every number sits inside its band.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CODES, BANDS, bandOf, describe } from '../compiler/semantic/codes.js';

// Every .js file under compiler/, so a code emitted anywhere in the compiler has to be
// declared, not only one emitted by the front end.
const ROOTS = [new URL('../compiler/', import.meta.url).pathname];
const REGISTRY = 'codes.js';

function jsFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) jsFiles(p, out);
    else if (name.endsWith('.js') && name !== REGISTRY) out.push(p);
  }
  return out;
}

const emitted = new Map();
for (const file of ROOTS.flatMap((r) => jsFiles(r))) {
  for (const m of readFileSync(file, 'utf8').matchAll(/\bE\d{4}\b/g)) {
    if (!emitted.has(m[0])) emitted.set(m[0], file);
  }
}

test('every code the compiler emits is declared in the registry', () => {
  const missing = [...emitted.keys()].filter((c) => !(c in CODES));
  assert.deepEqual(missing, [], 'undeclared codes: ' + missing.map((c) => `${c} (${emitted.get(c)})`).join(', '));
});

test('every declared code is emitted somewhere', () => {
  const dead = Object.keys(CODES).filter((c) => !emitted.has(c));
  assert.deepEqual(dead, [], 'declared but never emitted: ' + dead.join(', '));
});

test('every code sits inside a band, and band titles are unique', () => {
  for (const code of Object.keys(CODES)) {
    const band = bandOf(code);
    assert.ok(band, `${code} is outside every band`);
    assert.ok(band.title.length > 0);
  }
  const titles = BANDS.map((b) => b.title);
  assert.equal(new Set(titles).size, titles.length, 'two bands share a title');
});

test('describe() gives one line per code', () => {
  assert.match(describe('E0400'), /parsed/);
  assert.match(describe('E0706'), /assigned/);
  assert.equal(describe('E9999'), null);
  for (const [code, text] of Object.entries(CODES)) {
    assert.ok(text.length > 10 && !text.includes('\n'), `${code} needs a one-line description`);
  }
});
