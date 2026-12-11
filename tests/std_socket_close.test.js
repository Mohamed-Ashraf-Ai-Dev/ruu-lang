// The worst cell in the std survey: net::tcp_close and net::ws_close answered 0 on the backends
// that have no sockets, so a program that checked the return value was told the socket closed.
// They refuse now, like every other socket call on those backends.
//
// What this pins, in the order it matters:
//   the interpreter  - a located runtime error naming the function and the reason, non-zero exit
//   js               - no success reported: the text says unsupported_backend, not 0.0
//   llvm             - unchanged: a close that can happen still happens
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'tests/std-refusal/close.ruu');
const have = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('the interpreter refuses net::tcp_close instead of reporting success', { timeout: 120000 }, () => {
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'run', src], { encoding: 'utf8' });
  const out = (r.stdout || '') + (r.stderr || '');
  assert.notEqual(r.status, 0, `the interpreter exited 0 on a close it cannot perform: ${out}`);
  assert.match(out, /net::unsupported_backend/, `no refusal code in: ${out}`);
  assert.match(out, /net::tcp_close/, `the refusal does not name the function: ${out}`);
  assert.ok(!/returned 0\.0/.test(out), `it still reported success: ${out}`);
});

test('js does not report a close it cannot perform as success', { timeout: 120000 }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-close-'));
  try {
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=js', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    const r = spawnSync(process.execPath, [join(d, 'out/program.mjs')], { encoding: 'utf8' });
    const out = (r.stdout || '') + (r.stderr || '');
    assert.match(out, /net::unsupported_backend/, `no refusal code in: ${out}`);
    assert.ok(!/returned 0\.0/.test(out), `it still reported success: ${out}`);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('llvm still closes: the refusal did not reach the backend that has sockets', { skip: !zigOk || !have('cc'), timeout: 300000 }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-close-llvm-'));
  try {
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', `--out=${join(d, 'out')}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, b.stdout + b.stderr);
    const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8' });
    assert.equal(r.status, 0, `llvm exited ${r.status}: ${r.stdout}${r.stderr}`);
    assert.ok(!/unsupported_backend/.test((r.stdout || '') + (r.stderr || '')), 'llvm refused a close it can perform');
  } finally { rmSync(d, { recursive: true, force: true }); }
});
