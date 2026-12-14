// A clone of an enum whose payload is BYTES must copy the CONTENTS, not the length word.
//
// A bytes block is length-prefixed: an i64 length at offset 0 and the bytes at offset 8. The enum
// clone used the string copy routine, which reads a block as NUL-terminated text - so it copied the
// LENGTH WORD and left the contents zero. The copy kept the right length and held zeros, which is
// why this was a wrong value rather than a crash: binary_all printed "ok 000000" where the
// interpreter prints "ok 00ff10", and fs_natives died part-way through.
//
// The shape is ordinary: a call result passed by value to a function, which the caller copies. The
// assertion is the exact printed line, because a length-only check would pass on a block of zeros -
// which is the defect itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'ruu-bytesclone-')); dirs.push(d); return d; };
test.after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const zigOk = (() => { try { execFileSync(process.env.RUU_ZIG || 'zig', ['version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('an enum clone copies a bytes payload, not its length word', { timeout: 600000 }, () => {
  assert.ok(zigOk, 'zig is missing: this is the only regression guard for the bytes payload copy');
  const d = tempDir();
  const src = join(root, 'tests/leak-struct-fields/enum_bytes_payload_clone.ruu');
  const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', `--out=${join(d, 'out')}`, '--cap=args'], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stdout + b.stderr);
  const r = spawnSync(join(d, 'out/program'), [], { encoding: 'utf8', env: { ...process.env, MALLOC_CHECK_: '3' } });
  assert.equal(r.status, 0, `exited ${r.status}: ${r.stdout}${r.stderr}`);
  assert.equal(r.stdout.trim(), 'ok 00ff10\nok 68656c6c6f\nok 68656c6c6f', `the contents after the copy: ${JSON.stringify(r.stdout)}`);
});
