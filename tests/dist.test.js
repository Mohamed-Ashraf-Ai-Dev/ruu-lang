import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { llvmInternals } from '../compiler/backend/llvm.js';

// Building a standalone tarball downloads the official Node.js distribution (~30 MB), so
// the test skips without network access or on a non-Linux host (it extracts and runs the
// linux-x64 artifact it builds).
async function online() {
  if (process.env.RUU_DIST_TEST_OFFLINE) return false;
  try {
    const res = await fetch('https://nodejs.org/dist/', { method: 'HEAD', signal: AbortSignal.timeout(8000) });
    return res.ok;
  } catch {
    return false;
  }
}
const isLinux64 = process.platform === 'linux' && process.arch === 'x64';
const skipReason = !isLinux64 ? 'the standalone smoke runs the linux-x64 artifact' : !(await online()) ? 'nodejs.org is unreachable' : false;
const opts = { skip: skipReason || undefined, timeout: 600000 };

const dir = mkdtempSync(join(tmpdir(), 'ruu-dist-test-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const cli = new URL('../tools/dist.mjs', import.meta.url).pathname;
const PKG = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('tools/dist.mjs builds a self-contained linux-x64 tarball that runs with no system Node', opts, async () => {
  const out = join(dir, 'out'), cache = join(dir, 'cache');
  const b = spawnSync(process.execPath, [cli, '--platforms=linux-x64', `--out=${out}`, `--cache=${cache}`], { encoding: 'utf8', timeout: 480000 });
  assert.equal(b.status, 0, b.stderr);
  const tarball = join(out, `ruu-lang-${PKG.version}-linux-x64.tar.gz`);
  assert.ok(existsSync(tarball), 'the tarball exists');

  // SHA256SUMS.txt is sha256sum -c compatible and covers the artifact.
  const sums = readFileSync(join(out, 'SHA256SUMS.txt'), 'utf8');
  const line = sums.split('\n').find((l) => l.endsWith(`ruu-lang-${PKG.version}-linux-x64.tar.gz`));
  assert.ok(line, 'the artifact has a checksum line');
  const got = createHash('sha256').update(readFileSync(tarball)).digest('hex');
  assert.equal(line.split(/\s+/)[0], got);

  // Extract and smoke it with a PATH that has no node on it: the launcher must run on
  // the runtime bundled inside the tarball.
  const x = join(dir, 'x');
  mkdirSync(x);
  execFileSync('tar', ['-xzf', tarball, '-C', x]);
  const root = join(x, `ruu-lang-${PKG.version}-linux-x64`);
  const barePath = join(dir, 'no-bin');
  mkdirSync(barePath);
  const env = { PATH: barePath, HOME: x };
  const run = (args, o = {}) => spawnSync(join(root, 'bin', 'ruu'), args, { encoding: 'utf8', env, ...o });

  const v = run(['--version']);
  assert.equal(v.status, 0, v.stderr);
  assert.match(v.stdout, new RegExp(`ruu ${PKG.version} \\(build ${PKG.buildId}\\)`));

  writeFileSync(join(x, 'fib.ruu'), readFileSync(new URL('../examples/fib.ruu', import.meta.url), 'utf8'));
  const r = run(['run', join(x, 'fib.ruu')]);
  assert.equal(r.status, 0, r.stderr);
  const c = run(['check', join(x, 'fib.ruu')]);
  assert.equal(c.status, 0, c.stderr);
  const jb = run(['build', join(x, 'fib.ruu'), '--backend=js', `--out=${join(x, 'jsb')}`]);
  assert.equal(jb.status, 0, jb.stderr);
  const jr = spawnSync(join(root, 'runtime', 'bin', 'node'), [join(x, 'jsb', 'program.mjs')], { encoding: 'utf8', env });
  assert.equal(jr.status, 0, jr.stderr);
  assert.equal(jr.stdout, r.stdout, 'the js backend agrees with the interpreter');

  // A zig distribution unpacked next to lib/ is found with no RUU_ZIG and no PATH: the
  // llvm backend builds and the binary runs.
  const zig = llvmInternals.findZig();
  if (zig) {
    const zigDir = join(zig, '..');
    symlinkSync(join(zigDir), join(root, 'zig'), 'dir');
    const lb = run(['build', join(x, 'fib.ruu'), '--backend=llvm', `--out=${join(x, 'lb')}`]);
    assert.equal(lb.status, 0, lb.stderr);
    const lr = spawnSync(join(x, 'lb', 'program'), [], { encoding: 'utf8', env });
    assert.equal(lr.status, 0, lr.stderr);
    assert.equal(lr.stdout, r.stdout, 'the llvm backend agrees with the interpreter');
  }
});

test('tools/dist.mjs refuses an unknown platform and requires --platforms', () => {
  const bad = spawnSync(process.execPath, [cli, '--platforms=plan9'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /unknown platform 'plan9'; known:/);
  const none = spawnSync(process.execPath, [cli], { encoding: 'utf8' });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /--platforms is required/);
});
