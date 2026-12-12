// The runtime C compiles for every target, not just the one this machine runs.
//
// The C block in compiler/backend/llvm.js is compiled for every target whether the program uses the
// feature or not, so a POSIX-only helper in the wrong place takes out a shipped target and the only
// thing that notices is that target's own test - which is how a Windows build broke on b8cf57ad and
// was found by a pull-request run rather than by the lane that wrote it. This file is the cheap
// version: a one-line program, two targets, about a minute, and it FAILS rather than skips when the
// runtime does not compile, naming the target and the first error line.
//
// It is deliberately not gated on vendored device archives. Those are needed to LINK a program that
// calls net:: or img::; a program that prints a line links nothing but the runtime, and the runtime
// is the thing that has to compile everywhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-crosstarget-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The program is one line on purpose: what is under test is the runtime, not the program.
const src = join(dir, 'smoke.ruu');
writeFileSync(src, 'fn main() { print("cross"); }\n');

const TARGETS = [
  { name: 'x86_64-windows', what: 'Windows PE32+' },
  { name: 'aarch64-linux-android', what: 'Android arm64' },
];

for (const t of TARGETS) {
  test(`the runtime compiles for ${t.what} (${t.name})`, () => {
    const out = join(dir, t.name);
    const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', `--target=${t.name}`, `--out=${out}`, src], { encoding: 'utf8', timeout: 300000 });
    if (r.status !== 0) {
      // The first compiler error, with its line, because a red has to name what broke: a target name
      // and "build failed" would send the next person to read a log for the thing this prints.
      const text = `${r.stdout || ''}\n${r.stderr || ''}`;
      const line = (text.split('\n').find((l) => /error:/.test(l)) || text.split('\n').filter(Boolean).slice(-1)[0] || 'no output').trim();
      assert.fail(`the runtime does not compile for ${t.name}: ${line}`);
    }
    assert.match(`${r.stdout}${r.stderr}`, /wrote|program|libprogram/, `the ${t.name} build said nothing about what it wrote`);
  });
}
