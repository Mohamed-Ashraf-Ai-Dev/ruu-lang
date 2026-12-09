// `Result::Ok(())` is legal - the interpreter runs it - but the llvm and wasm backends stored the
// unit payload into the enum's slot, emitting `store void void`, and clang rejects the whole module
// with "void type only allowed for function results". So any program that wrote Result::Ok(())
// anywhere failed to build on both native backends, whether or not anything used it: a defined but
// never-called function was enough. The store is skipped now, and nothing reads that slot because
// the payload reader returns early for a void payload.
//
// The check is the IR: `store void void` must not appear. The negative control is the same
// constructor with a non-unit payload, which built before the fix and must keep building.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-unit-ctor-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

const source = `fn ok_only() -> Result<()> { return Result::Ok(()); }

fn main() {
  Result::Ok(());
  let r: Result<()> = Result::Ok(());
  match r { Ok(_) => print("unit"), Err(e) => print(e.message) }
  Result::Ok(());
  print("after");
}`;

test('a unit payload is not stored, so Result::Ok(()) compiles and runs on every backend', { timeout: 600000 }, () => {
  for (const backend of ['interp', 'js', 'llvm', 'wasm']) {
    if (backend !== 'interp' && backend !== 'js') assert.ok(zigOk, `zig is missing: the ${backend} backend cannot be built, and this test must not be skipped silently`);
    const d = tempDir();
    const file = join(d, 'main.ruu');
    writeFileSync(file, source);
    const out = join(d, 'out');
    let r;
    if (backend === 'interp') r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', file], { encoding: 'utf8', timeout: 300000 });
    else {
      const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 300000 });
      assert.equal(b.status, 0, `${backend} build: ${b.stdout}${b.stderr}`);
      r = backend === 'llvm'
        ? spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 300000, env: { ...process.env, MALLOC_CHECK_: '3', MALLOC_PERTURB_: '165' } })
        : spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 300000 });
    }
    assert.equal(r.status, 0, `${backend}: ${r.stdout}${r.stderr}`);
    assert.equal(r.stdout, 'unit\nafter\n', `${backend}: Result::Ok(()) did not run`);
  }
});

test('the emitted IR carries no store of a void value', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the IR guard for the unit payload and must not be skipped silently');
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, source);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', '--emit-ir', `--out=${join(d, 'out')}`], { encoding: 'utf8', timeout: 300000 });
  assert.equal(b.status, 0, `${b.stdout}${b.stderr}`);
  const ir = readFileSync(join(d, 'out/program.ll'), 'utf8');
  assert.doesNotMatch(ir, /store void /, 'a void value is being stored: clang rejects the module');
});

// The control: a non-unit payload was fine before the change and must stay fine. It is not a check
// for this defect - it is the guard that the skip did not widen into "never store an enum payload".
test('an enum constructor with a real payload still stores it', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this test is the control for the unit-payload skip and must not be skipped silently');
  const d = tempDir();
  const file = join(d, 'main.ruu');
  writeFileSync(file, `fn main() {
  let r: Result<bool> = Result::Ok(true);
  match r { Ok(v) => print(to_string(v)), Err(e) => print(e.message) }
}`);
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', file, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8', timeout: 300000 });
  assert.equal(b.status, 0, `${b.stdout}${b.stderr}`);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', timeout: 300000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'true\n');
});
