// A `return` inside an expression-position match (or if) leaves the language function, on
// every backend. The js backend emits those expressions inside an IIFE, so the return is a
// thrown RuuReturn the function wrapper catches; the interpreter and llvm do it directly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-matchret-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const SRC = `fn pick(r: Result<int32>) -> int32 {
  let v = match r {
    Ok(d) => d,
    Err(e) => { print("arm returns"); return 0 - 1; }
  };
  return v;
}
fn choose(c: bool) -> int32 {
  let v = if c { 7 } else { print("else returns"); return 0 - 2; };
  return v;
}
fn main() {
  print(to_string(pick(core::err("e::x", "boom"))));
  print(to_string(pick(core::ok(41))));
  print(to_string(choose(false)));
  print(to_string(choose(true)));
}
`;
const WANT = 'arm returns\n-1\n41\nelse returns\n-2\n7\n';

test('return inside a match/if expression arm leaves the function (interpreter)', () => {
  const p = join(dir, 'm.ruu');
  writeFileSync(p, SRC);
  const r = spawnSync(process.execPath, [ruu, 'run', p], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, WANT);
});

test('return inside a match/if expression arm leaves the function (js backend)', () => {
  const p = join(dir, 'm.ruu');
  writeFileSync(p, SRC);
  const out = join(dir, 'js');
  const b = spawnSync(process.execPath, [ruu, 'build', p, '--backend=js', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, WANT);
});

test('return inside a match/if expression arm leaves the function (llvm backend)', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const p = join(dir, 'm.ruu');
  writeFileSync(p, SRC);
  const out = join(dir, 'llvm');
  const b = spawnSync(process.execPath, [ruu, 'build', p, '--backend=llvm', `--out=${out}`], { env: { ...process.env, RUU_ZIG: ZIG }, encoding: 'utf8', timeout: 120000 });
  assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-400));
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, WANT);
});
