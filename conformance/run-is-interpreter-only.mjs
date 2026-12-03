// `ruu run` is interpreter-only and rejects build flags: `--backend=`, `--target=`, `--jni-class=` are
// build flags, and `ruu run --backend=llvm prog.ruu` must exit 2 with a message pointing at `build`.
// It must never execute and print output as if a backend had been used: that would look like cross-backend
// evidence while being the interpreter. Cross-backend evidence is `ruu build --backend=X` plus running the
// artifact, which run.js does. Exit 0 when the guard holds, 1 when it does not.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'bin', 'ruu.js');
const d = mkdtempSync(join(tmpdir(), 'ruu-runflag-')); copyFileSync(join(ROOT, 'conformance', 'programs', '103_opt_float64.ruu'), join(d, 'prog.ruu'));
const go = (...a) => spawnSync(process.execPath, [CLI, ...a], { cwd: d, encoding: 'utf8' });
let bad = 0;
const plain = go('run', 'prog.ruu');
if (plain.status !== 0) { console.log('FAIL: plain `ruu run prog.ruu` did not succeed'); bad++; }
for (const flag of ['--backend=llvm', '--target=host', '--jni-class=a.b.C']) {
  const r = go('run', flag, 'prog.ruu');
  const ok = r.status === 2 && /build/.test(r.stderr) && r.stdout === '';
  console.log(`${ok ? 'ok  ' : 'FAIL'} ruu run ${flag} prog.ruu -> exit ${r.status}, stdout ${JSON.stringify(r.stdout)}, stderr ${JSON.stringify(r.stderr.trim().slice(0, 160))}`);
  if (!ok) bad++;
}
const b = go('build', '--backend=js', '--out=o', 'prog.ruu');
console.log(`${b.status === 0 ? 'ok  ' : 'FAIL'} ruu build --backend=js --out=o prog.ruu -> exit ${b.status} (build still accepts them)`);
if (b.status !== 0) bad++;
process.exit(bad ? 1 : 0);
