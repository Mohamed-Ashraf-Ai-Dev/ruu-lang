// A probe whose picture was not written must not exit 0.
//
// WHY THIS TEST EXISTS. tests/subpixel_cases/phases.ruu and examples/gfxq/scene8.ruu wrote their PPM
// with `match fs::write_text(..) { Ok(_) => .., Err(e) => { print("write failed"); } }`. The Err arm
// printed four words and fell through, so a refused write still ended with status 0. Anything that
// reads the file afterwards - a person, a recipe, a script - then gets whatever an earlier run left
// there, or nothing, with a zero status saying it went fine. Measured on a55e1f0c before the fix:
// run in a read-only working directory, the program printed "write failed" and exited 0.
//
// THIS IS A PROOF, NOT A NET. The assertion is the exit status on the refused path. On the pre-fix
// tree that status is 0, so this test is red there for the reason it names. The writable run is the
// control: it must stay 0 and must still produce the file, so a fix that simply exits 1 cannot pass.
//
// fs:: is rooted at the process's working directory (compiler/backend/runtime.js, setFsRoot), so a
// read-only cwd is the cheapest way to refuse the write without touching the program's arguments.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hostShim } from './_shim.js';
import { mkdtempSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG, SHIM = hostShim();
const ROOT = (process.getuid && process.getuid() === 0) &&
  'running as root: a read-only directory does not refuse a write, so the refused path cannot be built';

test('probe: a refused write exits non-zero, and a good one still writes and exits 0',
  { skip: (!ZIG || !SHIM || !existsSync(SHIM)) ? 'needs RUU_ZIG and the host shim' : ROOT }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-probe-write-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./subpixel_cases/phases.ruu', import.meta.url).pathname;
  const gpu = new URL('../engine/gpu', import.meta.url).pathname;
  const fonts = new URL('./fonts', import.meta.url).pathname;
  // The same flags tests/subpixel_position.test.js uses, deliberately: no --cap=env. A probe that
  // reaches for an environment variable here would fail this build, and that test's build too.
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm', `--link=${SHIM}`,
    `--module-root=${gpu}`, `--module-root=${fonts}`], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));

  // CONTROL: a writable directory. Status 0 and the file is there.
  const ok = spawnSync(join(d, 'p', 'program'), [], { cwd: d });
  assert.equal(ok.status, 0, 'the control run must still succeed: ' + String(ok.stdout) + String(ok.stderr));
  assert.ok(existsSync(join(d, 'subpixel.ppm')), 'the control run must write its picture');
  assert.match(String(ok.stdout), /wrote subpixel\.ppm/, String(ok.stdout));

  // THE PROOF: the same program, the same arguments, a working directory that refuses the write.
  const ro = mkdtempSync(join(tmpdir(), 'ruu-probe-ro-'));
  chmodSync(ro, 0o555);
  const refused = spawnSync(join(d, 'p', 'program'), [], { cwd: ro });
  chmodSync(ro, 0o755);
  const said = String(refused.stdout) + String(refused.stderr);

  assert.notEqual(refused.status, 0,
    'a refused write exited 0, so a caller cannot tell the picture was never written: ' + said);
  assert.match(said, /write failed: fs::/, 'the failure must name the fs error it hit: ' + said);
  assert.match(said, /subpixel\.ppm/, 'the failure must name the file it could not write: ' + said);
  assert.ok(!existsSync(join(ro, 'subpixel.ppm')), 'nothing may be left behind in the refused directory');
});
