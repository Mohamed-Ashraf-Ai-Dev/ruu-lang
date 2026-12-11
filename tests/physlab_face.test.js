import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// physlab draws text through one primitive (txt) and one centred primitive (txtc), each with the
// failover in the open: the real face when the app resolved one, gfx::draw_text when it did not.
// A host has no /system/fonts, so the app's own build_device resolves nothing - which is why this
// probe hands physlab a real face directly and asks the only question a host can answer: does the
// outline branch change the frame, or does it silently draw nothing?
const ZIG = process.env.RUU_ZIG;
const dir = mkdtempSync(join(tmpdir(), 'ruu-physlab-face-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('physlab draws through the real face when it has one, and the frame shows it', (t) => {
  if (!ZIG || !process.env.RUU_SHIM) return t.skip('set RUU_ZIG and RUU_SHIM (fb/shim_env.o)');
  const build = spawnSync(process.execPath, [join(process.cwd(), 'bin', 'ruu.js'), 'build',
    'tests/physlab_face/main.ruu', '--backend=llvm', '--link=' + process.env.RUU_SHIM, '--cap=env',
    '--module-root=compiler/stdruu', '--module-root=examples/physlab',
    '--module-root=examples/apkraf', '--module-root=engine/gpu', '--out=' + dir],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const r = spawnSync(join(dir, 'program'), [], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /face ok=true/, r.stdout);
  assert.match(r.stdout, /A==B \(did the bitmap scene draw anything\)=false/, r.stdout);
  assert.match(r.stdout, /B==C \(does the face change the frame\)=false/, r.stdout);
  t.diagnostic(r.stdout.trim().replace(/\n/g, ' | '));
});
