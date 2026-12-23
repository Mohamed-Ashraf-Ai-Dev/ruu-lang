// The two ownership tables are evidence only while something checks them against the runtime source.
// This test is that check. It runs the generator the tables are built from and fails when the two
// disagree in either direction, and it proves the check can fail by mutating a copy of llvm.js and
// pointing the generator at it with --llvm: a marked native whose return stops proving must be named
// in the use-after-free direction, not silently dropped.
//
// The mutation is deliberately in the SOURCE, not in the table: removing a mark would only show that
// the reader notices a missing name, while the danger this file exists for is a mark that no longer
// holds, which is a mark the source cannot back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const llvm = join(root, 'compiler/backend/llvm.js');
const gen = join(root, 'compiler/backend/fresh-result-natives.mjs');
const run = (args) => spawnSync(process.execPath, [gen, ...args], { encoding: 'utf8', timeout: 120000 });

test('the tables agree with the runtime source', () => {
  const r = run([]);
  const out = `${r.stdout}${r.stderr}`;
  assert.equal(r.status, 0, out);
  assert.match(out, /MARKED BUT NOT FRESH \(0\)/, 'a marked native the source does not prove');
  // The Result table's debt is cleared: every native the resolver proves is marked. The bytes table is
  // still being worked off, so this is asserted per table rather than over the whole output.
  const resultSection = out.split('FRESH_BYTES_NATIVES')[0];
  assert.match(resultSection, /FRESH BUT UNMARKED \(0\)/, 'a Result native the table could free and does not');
  // The debt direction is asserted as a number that matches the table, not as zero yet: 35 natives are
  // proven and unmarked while the marks are landing in batches, and the commit that clears the last
  // batch tightens this to FRESH BUT UNMARKED (0). Until then the printed drift is the record.
  const table = /const FRESH_RESULT_NATIVES = new Set\(\[([\s\S]*?)\]\);/.exec(readFileSync(llvm, 'utf8'))[1];
  const marked = new Set([...table.matchAll(/'([^']+)'/g)].map((x) => x[1]).filter((n) => /^ruu_std_/.test(n))).size;
  const line = /TABLE: (\d+) marked, (\d+) the resolver can prove, (\d+) proven but unmarked/.exec(out);
  assert.ok(line, `the drift line is missing from the generator output:\n${out}`);
  assert.equal(Number(line[1]), marked, 'the generator counts a different number of marked entries than the table holds');
  assert.ok(Number(line[2]) >= marked, 'the resolver proves fewer natives than are marked');
  assert.equal(Number(line[2]) - Number(line[1]), Number(line[3]), 'the unmarked count does not follow from the two others');
});

test('a mark whose return stops proving is named, not dropped', () => {
  const src = readFileSync(llvm, 'utf8');
  // Cut one marked native's body out by index and make its success return unreadable. Index
  // arithmetic rather than a regex over the whole file, so the mutation lands in that one function.
  const at = src.indexOf('char* ruu_std_zip_add(');
  assert.ok(at > 0, 'ruu_std_zip_add is not in the runtime source any more; retarget this test');
  const end = src.indexOf('\n}', at);
  const body = src.slice(at, end);
  const mutated = body.replace(/return std_ok_i64\(0\);/, 'return NULL;');
  assert.notEqual(mutated, body, 'the mutation did not land; the test would pass for the wrong reason');
  const dir = mkdtempSync(join(tmpdir(), 'ruu-fresh-'));
  const copy = join(dir, 'llvm.js');
  writeFileSync(copy, src.slice(0, at) + mutated + src.slice(end));

  const r = run(['--llvm', copy]);
  const out = `${r.stdout}${r.stderr}`;
  assert.equal(r.status, 1, `the generator must fail on a mark the source no longer proves\n${out}`);
  assert.match(out, /MARKED BUT NOT FRESH \([1-9]/, out);
  assert.match(out, /ruu_std_zip_add\s+NOT FRESH ON EVERY RETURN PATH/, out);
});

test('dup_range stays out of the bytes table', () => {
  // Its bytes are malloc'd, not a bin block: a different claim, and freeing them as a bin block is a
  // crash rather than a fix. The generator cannot express that distinction, so the test holds it.
  const r = run([]);
  const table = /const FRESH_BYTES_NATIVES = new Set\(\[([\s\S]*?)\]\);/.exec(readFileSync(llvm, 'utf8'))[1];
  assert.ok(!/'dup_range'/.test(table), 'dup_range in FRESH_BYTES_NATIVES: its block is not a bin block');
  assert.ok(!/^\s+dup_range\b/m.test(r.stdout.split('FRESH_BYTES_NATIVES')[1] || ''), 'the generator proves dup_range into the bytes table');
});

test('--write reproduces the tables it is given, and never subtracts', () => {
  // The writer is only safe while its output IS the table. Run it on a copy and require the same names
  // back: a write that dropped a mark would be a leak turned into nothing, which is the direction this
  // whole file exists to prevent.
  const src = readFileSync(llvm, 'utf8');
  const dir = mkdtempSync(join(tmpdir(), 'ruu-freshwrite-'));
  const copy = join(dir, 'llvm.js');
  writeFileSync(copy, src);
  const w = run(['--llvm', copy, '--write']);
  assert.equal(w.status, 0, `${w.stdout}${w.stderr}`);
  const names = (text, t) => {
    const m = new RegExp(`const ${t} = new Set\\(\\[([\\s\\S]*?)\\]\\);`).exec(text);
    return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).filter((n) => /^ruu_std_/.test(n)).sort();
  };
  const after = readFileSync(copy, 'utf8');
  for (const t of ['FRESH_RESULT_NATIVES', 'FRESH_BYTES_NATIVES']) {
    assert.deepEqual(names(after, t), names(src, t), `--write changed the ${t} set`);
  }
  const again = run(['--llvm', copy]);
  assert.equal(again.status, 0, `${again.stdout}${again.stderr}`);
  assert.match(again.stdout.split('FRESH_BYTES_NATIVES')[0], /FRESH BUT UNMARKED \(0\)/);
});
