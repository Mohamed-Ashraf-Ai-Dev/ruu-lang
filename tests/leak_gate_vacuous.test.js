// A ROW THAT MEASURED NOTHING MUST BE REFUSED BY NAME, on the gate that ships.
//
// Three ways a row can be vacuous and one that used to be invisible:
//   DID NOT ALLOCATE      the row made no allocation between n and 2n, so it had nothing to leak and
//                         nothing to measure. Its [blocks, bytes] pair is the program's start-up, and
//                         it is flat for a reason that has nothing to do with the shape. This is the
//                         stringarg row's story: green while allocating nothing.
//   ALLOCATED NOTHING     a declared-leak row under BOTH of its floors.
//   the byte floor alone  a row above its block floor and under its byte floor. The old filter read
//                         the block floor only, so this row was neither red nor vacuous and passed.
//
// The gate is run against a crafted log rather than against the real table, because the real table
// must stay green: a permanently red row on main is not a check, it is noise. What is asserted is the
// gate's own behaviour on input that measures nothing, which is the property the item asks for.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const row = (over) => ({ backend: 'llvm', expect: 'leak', kind: 'leak', instrument: 'exact counter',
  blocksPer: 2, bytesPer: 20, allocsPer: 5, floorBlocks: 1, floor: 8, exactErr: null, ran: true,
  baselineBlocks: 7, rowN: 1000, ...over });
const gate = (rows) => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-gate-vacuous-'));
  try {
    const log = join(d, 'log.json');
    writeFileSync(log, JSON.stringify({ n: 100000, threshold: 8, rows }));
    const r = spawnSync(process.execPath, [join(root, 'tools/leak-gate.mjs'), `--check-only=${log}`, '--n=1000'], { encoding: 'utf8' });
    return `${r.stdout}${r.stderr}`;
  } finally { rmSync(d, { recursive: true, force: true }); }
};

test('a row that allocated nothing is refused by name', () => {
  const out = gate([row({ shape: 'vacuousshape', expect: 'freed', kind: 'freed', blocksPer: 0, bytesPer: 0, allocsPer: 0 })]);
  assert.match(out, /DID NOT ALLOCATE: vacuousshape made 0 allocations per iteration/,
    'the gate must refuse a row that made no allocation, by name, and say the count it made');
});

test('a declared-leak row under both floors is refused by name', () => {
  const out = gate([row({ shape: 'underbothfloors', blocksPer: 0.5, bytesPer: 2 })]);
  assert.match(out, /ALLOCATED NOTHING: underbothfloors .* under both floors/);
});

test('a row above its block floor and under its byte floor is refused, not passed as clean', () => {
  const out = gate([row({ shape: 'byteflooronly', blocksPer: 2, bytesPer: 1 })]);
  assert.match(out, /ALLOCATED NOTHING: byteflooronly 2\.00 blocks \/ 1\.00 B per iteration is under its byte floor/,
    'reading only the block floor is what let this row pass as neither red nor vacuous');
});

test('a row that allocates and clears both floors is not refused', () => {
  const out = gate([row({ shape: 'healthy', blocksPer: 2, bytesPer: 20, allocsPer: 5 })]);
  assert.doesNotMatch(out, /DID NOT ALLOCATE|ALLOCATED NOTHING/, 'the checks must not fire on a row that measured something');
});
