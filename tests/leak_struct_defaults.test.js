// What a struct field default costs at run time, measured with both instruments and the detector.
//
// A default is a constant literal copied into the literal that omits the field, so the claim is
// narrow and worth pinning exactly: it allocates nothing, it frees nothing, and the program that
// omits the field has the same numbers as the program that names it. That last part is the one a
// single measurement cannot make, so there are two fixtures and their numbers are compared:
//
//   tests/leak-struct-defaults/default_field_loop.ruu   builds S { n: i } - s comes from its default
//   tests/leak-struct-defaults/named_field_loop.ruu     builds S { s: "d", n: i } - nothing omitted
//
// Three instruments, because one of them alone is a partial result (tools/leak/INSTRUMENTS.md):
//   - tools/leak/mtrack_live.c sees libc malloc: a string's character buffer, and nothing the
//     emitter allocates through ruu_rt_alloc;
//   - RUU_SITE_INSTR=1 sees the emitter's blocks, which is the struct itself: its site must show
//     total >= n and live == 0, or the block the literal builds is not being freed;
//   - tools/leak/dfree.c sees a block freed twice, which neither counter can see.
//
// The two counters need separate builds and separate runs. The site instrumentation allocates its
// own table through libc malloc, so a run with both on adds a megabyte to the malloc counter and
// prints a site summary on stdout; measured together, each instrument reports the other one.
//
// The default's own value is a string literal, which the backend points at the program's read-only
// data rather than copying, so a correct run shows no new allocation at all. That is the number
// this file pins: the default adds no block, and the two shapes are indistinguishable.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = join(root, 'tests/leak-struct-defaults');
const RUU = join(root, 'bin/ruu.js');
const SIZES = [2000, 4000];
const SHAPES = ['default_field_loop', 'named_field_loop'];

// A missing toolchain or C compiler is a red lane here, not a skip: this file is the only pin on
// what a default costs, and a skipped test exits 0.
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const requireTools = () => {
  assert.ok(zigOk, 'zig is missing: the llvm lane is the only backend these instruments can measure');
  assert.ok(have('cc'), 'a C compiler is missing: the counters are built from tools/leak/*.c');
};

const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-leak-defaults-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

const shim = (src, name) => {
  const so = join(tempDir(), name);
  const r = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak', src), '-ldl'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return so;
};

// Two builds per fixture and no more: one plain, which the malloc counter and the detector read,
// and one with the emitter's site counters linked, which only the site counter reads.
const builds = new Map();
const build = (name, sites) => {
  const key = `${name}:${sites}`;
  if (builds.has(key)) return builds.get(key);
  const out = join(tempDir(), 'out');
  const b = spawnSync(process.execPath, [RUU, 'build', join(fixtures, `${name}.ruu`), '--backend=llvm', '--cap=args', `--out=${out}`], {
    encoding: 'utf8', cwd: root, env: { ...process.env, ...(sites ? { RUU_SITE_INSTR: '1' } : {}) },
  });
  assert.equal(b.status, 0, `${name}: ${b.stdout}${b.stderr}`);
  const program = join(out, 'program');
  builds.set(key, program);
  return program;
};

const run = (program, n, { preload = null, sites = false } = {}) => spawnSync(program, [String(n)], {
  encoding: 'utf8',
  env: { ...process.env, ...(sites ? { RUU_SITE_INSTR: '1' } : {}), ...(preload ? { LD_PRELOAD: preload } : {}) },
});

// The accumulator is the program's own output. A site-instrumented build prints its summary on
// stdout after it, so the claim is read from the first line and the rest is not mistaken for it.
const accumulator = (stdout) => Number(stdout.split('\n')[0].trim());

const live = (stderr) => {
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(stderr);
  assert.ok(m, `no counter line: ${stderr}`);
  return { blocks: Number(m[1]), bytes: Number(m[2]) };
};

const sites = (stderr) => {
  const out = [];
  for (const line of stderr.split('\n')) {
    const m = /^SITELIVE (\d+) total=(\d+) live=(\d+)/.exec(line.trim());
    if (m) out.push({ id: Number(m[1]), total: Number(m[2]), live: Number(m[3]) });
  }
  return out;
};

test('a defaulted field costs no block and no byte per iteration', () => {
  requireTools();
  const mtrack = shim('mtrack_live.c', 'mtrack_live.so');
  const rows = {};
  for (const name of SHAPES) {
    const program = build(name, false);
    rows[name] = {};
    for (const n of SIZES) {
      const r = run(program, n, { preload: mtrack });
      assert.equal(r.status, 0, `${name} at n=${n} exited ${r.status}: ${r.stderr}`);
      // The loop ran: n * 1 (the defaulted string is one byte) + 0+1+...+(n-1).
      assert.equal(accumulator(r.stdout), n + (n * (n - 1)) / 2, `${name} at n=${n} printed the wrong accumulator`);
      rows[name][n] = live(r.stderr);
    }
  }
  for (const name of SHAPES) {
    assert.deepEqual(rows[name][SIZES[1]], rows[name][SIZES[0]], `${name}: the counter moved between ${SIZES[0]} and ${SIZES[1]}, so something leaks per iteration`);
  }
  assert.deepEqual(rows.default_field_loop, rows.named_field_loop, 'omitting the field costs something that naming it does not');
});

test('the struct block a literal with a default builds is freed, at both sizes', () => {
  requireTools();
  for (const name of SHAPES) {
    const program = build(name, true);
    for (const n of SIZES) {
      const r = run(program, n, { sites: true });
      assert.equal(r.status, 0, `${name} at n=${n} exited ${r.status}: ${r.stderr}`);
      const list = sites(r.stderr);
      assert.ok(list.length, `${name} at n=${n}: no SITELIVE lines, so the site counter measured nothing`);
      const busy = list.filter((s) => s.total >= n);
      assert.ok(busy.length, `${name} at n=${n}: no site was allocated ${n} times: ${JSON.stringify(list)}`);
      for (const s of busy) assert.equal(s.live, 0, `${name} at n=${n}: site ${s.id} allocated ${s.total} blocks and kept ${s.live}`);
    }
  }
});

test('no block is freed twice, on either shape', () => {
  requireTools();
  const dfree = shim('dfree.c', 'dfree.so');
  for (const name of SHAPES) {
    const program = build(name, false);
    for (const n of SIZES) {
      const r = run(program, n, { preload: dfree });
      const both = r.stdout + r.stderr;
      assert.doesNotMatch(both, /DOUBLE FREE/, `${name} at n=${n}: ${both}`);
      assert.match(r.stderr, /DFREE fires=0/, `${name} at n=${n}: the detector did not report a run: ${r.stderr}`);
    }
  }
});
