// The glyph mask cache keys on (face, gid, size, pen phase). Two properties have to hold for it to
// be safe: the key separates every pair that differs in any of those, and a size the key cannot
// encode is refused instead of packed into a field too narrow.
//
// Both are checked at the boundary rather than in the middle, because the middle is where a narrow
// field looks fine. The pair that a 12-bit size field could not separate is gid 1 at px 4096
// against gid 2 at px 0 - both packed to 8192 - so that pair is asserted apart here, and a draw at
// 4096 px, which that field refused, has to work. One past the widest size has to stop with a
// message that names the limit, so the failure says what the limit is instead of only failing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-mask-size-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function zig() {
  const which = spawnSync('sh', ['-c', 'command -v zig'], { encoding: 'utf8' });
  if (which.status === 0) return which.stdout.trim();
  const env = process.env.RUU_ZIG;
  if (!env) return null;
  const probe = spawnSync('sh', ['-c', `test -x ${env} && echo ${env}`], { encoding: 'utf8' });
  return (probe.stdout ?? '').trim() || null;
}

const ZIG = zig();
const skip = ZIG ? false : 'zig is not installed, so nothing can be built and nothing is claimed';

function shim() {
  const obj = join(dir, 'shim_env.o');
  const lib = join(dir, 'libshimenv.a');
  const cc = spawnSync(ZIG, ['cc', '-O2', '-c', join(root, 'fb/shim_env.c'), '-o', obj], { encoding: 'utf8' });
  assert.equal(cc.status, 0, `fb/shim_env.c compiles:\n${cc.stderr}`);
  const ar = spawnSync('ar', ['rcs', lib, obj], { encoding: 'utf8' });
  assert.equal(ar.status, 0, `libshimenv.a is built:\n${ar.stderr}`);
  return lib;
}

// build <mode> <name>: the same program with MODE baked, so the three runs differ in one constant.
function build(mode, name) {
  const src = join(dir, `${name}.ruu`);
  const text = readFileSync(join(root, 'tests/mask_size/main.ruu'), 'utf8');
  assert.match(text, /var MODE: int64 = 0;/, 'the mode line is in the program, once');
  writeFileSync(src, text.replace('var MODE: int64 = 0;', `var MODE: int64 = ${mode};`));
  const out = join(dir, name);
  const r = spawnSync(process.execPath, [ruu, 'build', src, '--backend=llvm',
    `--module-root=${join(root, 'compiler/stdruu')}`, `--module-root=${join(root, 'tests/fonts')}`,
    `--module-root=${join(root, 'engine/gpu')}`,
    '--cap=env', `--link=${shim()}`, `--out=${out}`], {
    encoding: 'utf8', cwd: root, timeout: 300000, env: { ...process.env, RUU_ZIG: ZIG },
  });
  assert.equal(r.status, 0, `the ${name} build:\n${r.stdout}\n${r.stderr}`);
  return join(out, 'program');
}

function run(bin) {
  const r = spawnSync(bin, [], { encoding: 'utf8', timeout: 120000, cwd: dir });
  return { status: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') };
}

function keys(out) {
  const m = {};
  for (const line of out.split('\n')) {
    const p = /^k_(\w+) (-?\d+)$/.exec(line.trim());
    if (p) m[p[1]] = BigInt(p[2]);
  }
  return m;
}

test('the mask key separates a size the narrow field could not, and refuses one it cannot hold', { skip }, () => {
  const k = keys(run(build(0, 'keys')).out);
  assert.deepEqual(Object.keys(k).sort(),
    ['carry_a', 'carry_b', 'widest', 'widest_gid2', 'widest_less_one'],
    'all five keys were printed');
  assert.notEqual(k.carry_a, k.carry_b,
    'gid 1 at px 4096 and gid 2 at px 0 are different keys: under a 12-bit size field both packed to 8192');
  assert.notEqual(k.widest, k.widest_gid2, 'two glyphs at the widest size are different keys');
  assert.notEqual(k.widest, k.widest_less_one, 'the widest size and its neighbour are different keys');
  for (const [name, v] of Object.entries(k)) assert.ok(v > 0n, `key ${name} is positive`);

  const at4096 = run(build(1, 'px4096'));
  assert.equal(at4096.status, 0, `a draw at 4096 px works, the size the narrow field refused:\n${at4096.out}`);
  assert.match(at4096.out, /drew 4096/, 'it drew rather than returning early');

  const at65535 = run(build(3, 'px65535'));
  assert.equal(at65535.status, 0, `a draw at 65535 px works, the widest size the key holds:\n${at65535.out}`);
  assert.match(at65535.out, /drew 65535/, 'it drew rather than returning early');

  const at65536 = run(build(2, 'px65536'));
  assert.notEqual(at65536.status, 0, `a draw at 65536 px fails:\n${at65536.out}`);
  assert.match(at65536.out, /text size must be at most 65535 px/, `the failure names the limit:\n${at65536.out}`);
  assert.match(at65536.out, /got 65536/, `the failure names the size it was given:\n${at65536.out}`);

  const at0 = run(build(4, 'px0'));
  assert.notEqual(at0.status, 0, `a draw at 0 px fails:\n${at0.out}`);
  assert.match(at0.out, /text size must be at least 1 px/, `the zero rule has its own message:\n${at0.out}`);
  assert.doesNotMatch(at0.out, /65535/, `the zero rule is not described as the key's width:\n${at0.out}`);
});
