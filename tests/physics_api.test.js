// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
//
// Every public function in compiler/stdruu/physics.ruu must be either exercised by a fixture under
// tests/ or listed in tests/game/physics_api_exempt.json with a reason. A function that is neither is
// a capability the module offers and nothing proves, and a game that leans on it is leaning on
// unverified behaviour.
//
// Why this is a gate rather than a report: a census is true only on the day it is taken. A function
// added next month would be unprovable again and nobody would notice, which is exactly how the 32
// uncalled functions on this branch accumulated. The exemption file is where "we know, and here is
// why" lives; the absence of both a fixture and an entry is a red.
//
// The census counts `physics::<name>` in the test tree. It cannot see a fixture that calls a getter
// and ignores the result, so passing this gate is a floor on coverage, not a ceiling on doubt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const modulePath = join(root, 'compiler', 'stdruu', 'physics.ruu');
const exemptPath = join(root, 'tests', 'game', 'physics_api_exempt.json');

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { walk(p, out); continue; }
    if (/\.(ruu|js|mjs|cjs)$/.test(name)) { out.push(p); }
  }
  return out;
}

test('every public physics function is either exercised by a fixture or exempt with a reason', () => {
  const src = readFileSync(modulePath, 'utf8');
  const api = [...new Set([...src.matchAll(/^pub fn ([a-z_0-9]+)/gm)].map((m) => m[1]))].sort();
  assert.ok(api.length > 100, `expected the module to expose many functions, parsed ${api.length}`);

  const exempt = JSON.parse(readFileSync(exemptPath, 'utf8'));
  const exemptNames = Object.keys(exempt).filter((k) => !k.startsWith('_'));

  const testFiles = walk(join(root, 'tests'), []).filter((p) => p !== exemptPath);
  const corpus = testFiles.map((p) => readFileSync(p, 'utf8')).join('\n');

  const gaps = [];
  const exercised = [];
  for (const name of api) {
    const used = new RegExp(`physics::${name}\\b`).test(corpus);
    if (used) { exercised.push(name); continue; }
    if (!exemptNames.includes(name)) { gaps.push(name); }
  }

  // An exemption for a function that no longer exists is stale and would hide a real gap under a
  // name nobody can find. An exemption with no reason is a silent skip.
  const stale = exemptNames.filter((n) => !api.includes(n));
  const thin = exemptNames.filter((n) => typeof exempt[n] !== 'string' || exempt[n].trim().length < 40);

  assert.deepEqual(stale, [], `exemptions naming functions that no longer exist: ${stale.join(', ')}`);
  assert.deepEqual(thin, [], `exemptions without a usable reason: ${thin.join(', ')}`);
  assert.deepEqual(
    gaps,
    [],
    `public physics functions with no fixture and no exemption: ${gaps.join(', ')}\n` +
      `Write a fixture that would go red if the function broke, or add an entry to ` +
      `tests/game/physics_api_exempt.json saying why its behaviour is unproven.`,
  );
  // A function that is BOTH exercised and exempt is the failure this census exists to prevent: the
  // exemption outlives the gap it was written for and goes on saying "unproven" about a function a
  // fixture now covers, so the day that fixture stops covering it nothing reddens. Name the overlap
  // rather than leaving it to arithmetic: "184 + 27 != 209" is a subtraction, not a finding, and it
  // was the two names clear_joint_motor and pair_points sitting in both lists.
  const both = exemptNames.filter((n) => exercised.includes(n));
  assert.deepEqual(both, [],
    `exempted functions that a fixture now exercises: ${both.join(', ')} - remove the exemption, ` +
      `because an exemption for a covered function hides the day it stops being covered`);
  assert.ok(exercised.length + exemptNames.length === api.length,
    `census arithmetic: ${exercised.length} exercised + ${exemptNames.length} exempt != ${api.length} public`);
});
