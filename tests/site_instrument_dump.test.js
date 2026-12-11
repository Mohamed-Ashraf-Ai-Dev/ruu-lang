// THE SITE TABLE HAS TO BE ASKABLE FOR, AND ASKING MUST COST NOTHING WHEN THERE IS NO INSTRUMENT.
//
// Two defects in one place, both found by the Masrofy lane:
//   - the table went to fd 2, and an Android app's fd 2 is not the log, so on a device the run would
//     have printed nothing and read as "no sites";
//   - the table only printed from a destructor, and an app is a library inside an activity that
//     cannot exit, so on a device the destructor never runs either. A stream fix alone would have
//     produced a second clean-looking empty result from a table nobody asked for.
//
// So the dump is a function the runtime calls through a WEAK symbol when the program prints
// "site dump", and the destructor is one caller of it. This test pins the host half of that:
//
//   instrumented build, program prints "site dump"  -> the table is in the output
//   instrumented build, program never asks          -> the table still appears at exit, as before
//   plain build, program prints "site dump"         -> no table, the literal text prints, exit 0
//
// The third one is the weak symbol: a build with no instrument must link and run, and pay nothing.
// It is a weak DEFINITION that answers 0 ("nothing printed"), not a weak declaration that resolves to
// null: a declaration leaves an UND entry in libprogram.so, and an Android library may not carry an
// UND symbol bionic does not export. The 0 is what keeps the program's own line printing, since the
// guard can no longer be "is the symbol null".
//
// NOT TESTED, recorded rather than implied: the RUU_ANDROID branch of RUUS_EMIT (__android_log_write)
// and the no-destructor case on a device need an Android target, which this suite does not have. What
// is tested here is the mechanism they depend on - that the dump is a callable function and that the
// weak symbol is null without the instrument.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { llvmInternals } from '../compiler/backend/llvm.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'ruu-site-dump-'));
const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();

const ASK = `fn main() -> Result<()> {
  var v: Vec<int64> = Vec::new();
  var i = 0;
  while i < 100 { v.push(i as int64); i += 1; }
  print("work {v.len()}");
  print("site dump");
  print("after");
  return core::ok(());
}
`;
const QUIET = `fn main() -> Result<()> {
  var v: Vec<int64> = Vec::new();
  var i = 0;
  while i < 100 { v.push(i as int64); i += 1; }
  print("work {v.len()}");
  return core::ok(());
}
`;

const build = (name, src, instrument) => {
  const fixture = join(dir, `${name}.ruu`);
  writeFileSync(fixture, src);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', fixture, '--backend=llvm', `--out=${out}`], {
    encoding: 'utf8', env: { ...process.env, ...(instrument ? { RUU_SITE_INSTR: '1' } : {}) },
  });
  assert.equal(b.status, 0, `${name} did not build: ${(b.stdout + b.stderr).trim().split('\n').slice(-2).join(' | ')}`);
  // One pipe for both streams, so the ORDER of the table against the program's own lines is real.
  const r = spawnSync('/bin/sh', ['-c', `${join(out, 'program')} 2>&1`], { encoding: 'utf8' });
  assert.equal(r.status, 0, `${name} failed: ${(r.stdout || '').trim().split('\n').slice(-2).join(' | ')}`);
  return { combined: r.stdout || '' };
};

test('the site table is printed when asked, and costs nothing without the instrument', { skip: !ZIG && 'Zig unavailable' }, () => {
  const asked = build('asked', ASK, true);
  // The program's own lines are buffered and flush at exit, so the table cannot be ordered against
  // them in a merged pipe. What CAN be read: the table is printed twice - once when the program asks,
  // once from the destructor - and the figures a site that saw no new work shows in both must be the
  // same. An accumulating dump would print 198 where the first print said 99.
  const rows = [...asked.combined.matchAll(/SITELIVE (\d+) total=(\d+) live=(\d+)/g)].map((m) => ({ id: +m[1], total: +m[2], live: +m[3] }));
  assert.ok(rows.length > 0, 'an instrumented build that prints "site dump" printed no table');
  // A table starts where a site id repeats (a table is one pass over the table, in slot order).
  const prints = [];
  let cur = [];
  for (const r of rows) {
    if (cur.some((x) => x.id === r.id)) { prints.push(cur); cur = []; }
    cur.push(r);
  }
  prints.push(cur);
  assert.ok(prints.length >= 2, `the table was printed ${prints.length} time(s): the request and the destructor are not both firing`);
  const busy = prints[0].find((r) => r.total === 100);
  assert.ok(busy, 'the fixture no longer allocates enough to show a site');
  const again = prints[1] && prints[1].find((r) => r.id === busy.id);
  assert.ok(again, 'the second print lost the busiest site');
  assert.equal(again.live, busy.live, 'the same site shows a different live count on the second print - the dump is accumulating instead of recomputing');

  const quiet = build('quiet', QUIET, true);
  assert.ok(rows.length / 2 > 0 && quiet.combined.match(/SITELIVE \d+/), 'the destructor no longer prints the table at exit');

  const plain = build('plain', ASK, false);
  assert.equal((plain.combined.match(/SITELIVE \d+/g) || []).length, 0, 'a build with no instrument printed a table');
  assert.match(plain.combined, /^site dump$/m, "a build with no instrument swallowed the program's own line - the runtime's stub did not answer 0");
});
