import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
const zig = llvmInternals.findZig();
const opts = { skip: !zig && 'Zig unavailable' };
const dir = mkdtempSync(join(tmpdir(), 'ruu-strfree-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const env = { ...process.env, NODE_NO_WARNINGS: '1' };
const ruu = (...a) => spawnSync(process.execPath, ['bin/ruu.js', ...a], { encoding: 'utf8', env });
const ALIAS = 'tests/fixtures/string_free_alias.ruu';
const LOOP = 'tests/fixtures/string_free_loop.ruu';
function build(file, backend, name) {
  const out = join(dir, name);
  const b = ruu('build', file, `--backend=${backend}`, `--out=${out}`);
  assert.equal(b.status, 0, b.stderr + b.stdout);
  return backend === 'wasm' ? [process.execPath, [join(out, 'program.mjs')]] : [join(out, 'program'), []];
}
// Peak resident memory of a child, read from /proc while it runs.
function peakMb(cmd, args) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env });
    let out = '', peak = 0;
    p.stdout.on('data', (d) => { out += d; });
    const t = setInterval(() => {
      try { const m = /VmHWM:\s+(\d+) kB/.exec(readFileSync(`/proc/${p.pid}/status`, 'utf8')); if (m) peak = Math.max(peak, Number(m[1]) / 1024); } catch { /* exited */ }
    }, 20);
    p.on('exit', (code) => { clearInterval(t); resolve({ code, out, peak }); });
  });
}
// A temporary string that something keeps (Vec element, struct field, closure capture, returned
// value, a local used later) must survive: same output as `ruu run` on both native backends.
for (const backend of ['llvm', 'wasm']) {
  test(`${backend}: strings kept by a Vec, a struct, a closure, a return or a later use are never freed`, opts, () => {
    const want = ruu('run', ALIAS);
    assert.equal(want.status, 0, want.stderr);
    const [cmd, args] = build(ALIAS, backend, `alias-${backend}`);
    const r = spawnSync(cmd, args, { encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, want.stdout);
    assert.equal(r.stderr, want.stderr);
  });
}
// 3M iterations of unique temporary strings used to hold about 800 MB (llvm) and 900 MB (wasm).
test('llvm: a loop of unique temporary strings runs in flat memory', { ...opts, skip: opts.skip || !existsSync('/proc/self/status') && 'no /proc' }, async () => {
  const [cmd, args] = build(LOOP, 'llvm', 'loop-llvm');
  const r = await peakMb(cmd, args);
  assert.equal(r.code, 0);
  assert.equal(r.out, '98666670\n');
  assert.ok(r.peak < 120, `peak ${r.peak.toFixed(0)} MB`);
});
test('wasm: a loop of unique temporary strings runs in flat memory', { ...opts, skip: opts.skip || !existsSync('/proc/self/status') && 'no /proc' }, async () => {
  const [cmd, args] = build(LOOP, 'wasm', 'loop-wasm');
  const r = await peakMb(cmd, args);
  assert.equal(r.code, 0);
  assert.equal(r.out, '98666670\n');
  assert.ok(r.peak < 300, `peak ${r.peak.toFixed(0)} MB`);
});
// A `let` of a fresh string is freed at its block end only when the block merely reads it.
const SCOPE = 'tests/fixtures/string_free_scope.ruu';
const LETLOOP = 'tests/fixtures/string_free_let_loop.ruu';
for (const backend of ['llvm', 'wasm']) {
  test(`${backend}: a let string kept by a Vec, struct, closure, alias, call or early exit is not freed at block end`, opts, () => {
    const want = ruu('run', SCOPE);
    assert.equal(want.status, 0, want.stderr);
    const [cmd, args] = build(SCOPE, backend, `scope-${backend}`);
    const r = spawnSync(cmd, args, { encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, want.stdout);
    assert.equal(r.stderr, want.stderr);
  });
}
test('llvm: a loop that lets a fresh string and only reads it runs in flat memory', { ...opts, skip: opts.skip || !existsSync('/proc/self/status') && 'no /proc' }, async () => {
  const [cmd, args] = build(LETLOOP, 'llvm', 'letloop-llvm');
  const r = await peakMb(cmd, args);
  assert.equal(r.code, 0);
  assert.equal(r.out, '55888890\n');
  assert.ok(r.peak < 60, `peak ${r.peak.toFixed(0)} MB`);
});
