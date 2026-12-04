// The leak check runs a small loop at n and 2n on every backend and reports the memory the loop
// added, per iteration (tools/leak-check.mjs explains the method). This test pins the claim that
// matters for a release: on the native backend, the shapes docs/STABILITY.md says are freed cost
// nothing per iteration, and the tool itself exits 0.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zig = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('freed allocation shapes cost nothing per iteration on the native backend', { skip: !zig || !have('python3'), timeout: 600000 }, () => {
  const r = spawnSync(process.execPath, [join(root, 'tools/leak-check.mjs'), '--n=100000', '--backend=llvm', '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const { rows, threshold } = JSON.parse(r.stdout);
  const byShape = Object.fromEntries(rows.map((x) => [x.shape, x]));
  for (const shape of ['vecint', 'vecgrow', 'string', 'vecstring', 'structstring', 'closurevec', 'movevec']) {
    const row = byShape[shape];
    assert.ok(row && !row.error, `${shape}: ${row && row.error}`);
    assert.ok(row.perIter <= threshold, `${shape} added ${row.perIter.toFixed(1)} B per iteration, over the ${threshold} B allowance`);
  }
  // Every shape must be zero now. The guard against a check that measures nothing is the shape
  // count itself: seven shapes, each built and run twice at 100,000 and 200,000 iterations.
});

// The threshold test above allows 8 B per iteration at n=100000, which is a loose bar and covers
// only the native backend. This one is the "zero" claim: each freed shape runs at 1M and 4M
// iterations on the native AND the wasm backend, and the peak memory may not grow by more than
// 1 MiB between them (a leak of even 1 byte per iteration would add 3 MiB). Peak RSS is read the
// way tools/leak-check.mjs reads it. wasm runs under node, whose own baseline cancels in the subtraction.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
const SHAPES0 = ['vecint', 'vecgrow', 'string', 'vecstring', 'structstring', 'closurevec', 'movevec'];
const RU = 'import resource,subprocess,sys\nr=subprocess.run(sys.argv[1:],capture_output=True)\nif r.returncode!=0: sys.exit(r.returncode)\nprint("maxrss",resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss)\n';
const rss = (cmd, args) => {
  const r = spawnSync('python3', ['-c', RU, cmd, ...args], { encoding: 'utf8' });
  const m = /maxrss (\d+)/.exec(r.stdout || '');
  assert.ok(r.status === 0 && m, `run failed: ${cmd} ${args.join(' ')}: ${(r.stderr || '') + (r.stdout || '')}`);
  return Number(m[1]); // kB
};
test('freed shapes show no growth between 1M and 4M iterations, native and wasm', { skip: !zig || !have('python3'), timeout: 900000 }, (t) => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-leak0-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const src = join(root, 'examples/leak/leakcheck.ruu');
  for (const be of ['llvm', 'wasm']) {
    const out = join(d, be);
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, `--backend=${be}`, `--out=${out}`, '--cap=args'], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    const [cmd, pre] = be === 'llvm' ? [join(out, 'program'), []] : [process.execPath, [join(out, 'program.mjs')]];
    // wasm runs under node: V8's baseline and the wasm memory high-water mark (64 KiB pages,
    // never returned) make a 1M-vs-4M comparison read one-time warm-up as growth. Measured on
    // vecstring at 1M/4M/8M/16M: 65412/65676/65300/65420 kB - flat, so no per-iteration leak,
    // but a single small-vs-big pair can jitter past 1 MiB on a loaded runner. wasm therefore
    // compares 4M against 16M: warm-up cancels, and a real leak would be 4x more visible.
    const [smallN, bigN, span] = be === 'wasm' ? ['4000000', '16000000', 12000000] : ['1000000', '4000000', 3000000];
    for (const shape of SHAPES0) {
      const small = rss(cmd, [...pre, shape, smallN]);
      const big = rss(cmd, [...pre, shape, bigN]);
      assert.ok(big - small <= 1024, `${be} ${shape}: peak memory grew ${big - small} kB between ${smallN} and ${bigN} iterations (that is a leak of about ${((big - small) * 1024 / span).toFixed(2)} B per iteration)`);
    }
  }
});
