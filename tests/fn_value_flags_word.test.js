// A function value is a pointer to a block whose word 0 is a code pointer. For a closure that block
// is a heap environment; for a bare function it is static data. A drop site that frees every value
// of a function type would call free() on static data, so the block carries a flags word at index 1
// and 0 means "a bare function, nothing to free". This is the first half of that layout: the static
// block grows from one word to two, and the call site is unchanged because the code pointer stays
// at word 0.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;

function build(src) {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-fnvalue-'));
  const file = join(dir, 'main.ruu');
  writeFileSync(file, src);
  const r = spawnSync(process.execPath, [ruu, 'build', '--backend=llvm', '--cap=args', `--out=${join(dir, 'out')}`, file], {
    encoding: 'utf8', env: { ...process.env, RUU_ZIG: ZIG },
  });
  let ll = '';
  if (r.status === 0) ll = readFileSync(join(dir, 'out', 'program.ll'), 'utf8');
  return { dir, status: r.status, stderr: r.stderr ?? '', ll, exe: join(dir, 'out', 'program') };
}

const SRC = 'fn bump(x: int64) -> int64 { x + 1 }\nfn main() {\n  let g = bump;\n  print("{g(1)}");\n}\n';

test('a bare function value is a static block with a null flags word', () => {
  const r = build(SRC);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.ll, /internal global \[2 x ptr\] \[ptr @\w+, ptr null\]/, 'the flags word must be present and zero');
});

test('calling through a function value still works with the flags word in place', () => {
  const r = build(SRC);
  assert.equal(r.status, 0, r.stderr);
  const out = spawnSync(r.exe, [], { encoding: 'utf8' });
  assert.equal(out.status, 0);
  assert.equal(out.stdout.trim(), '2');
});
