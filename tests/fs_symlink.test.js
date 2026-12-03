// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

// A symlink inside the filesystem root that points outside it must not be a way out, for
// reads, writes and dangling links, on the interpreter, js and native backends.
const base = mkdtempSync(join(tmpdir(), 'ruu-fslink-'));
test.after(() => rmSync(base, { recursive: true, force: true }));
const root = join(base, 'root');
const outside = join(base, 'outside');
mkdirSync(join(root, 'inner'), { recursive: true });
mkdirSync(outside);
writeFileSync(join(outside, 'secret.txt'), 'SECRET');
symlinkSync(outside, join(root, 'inner', 'link'));
symlinkSync(join(base, 'nowhere'), join(root, 'dangling'));
const src = `fn main() {
  print("{fs::read_text("inner/link/secret.txt")}");
  print("{fs::write_text("inner/link/pwn.txt", "x")}");
  print("{fs::write_text("dangling", "x")}");
  print("{fs::write_text("inner/ok.txt", "fine")}");
  print("{fs::read_text("inner/ok.txt")}");
}
`;
writeFileSync(join(root, 's.ruu'), src);
const ruu = (args) => spawnSync(process.execPath, [join(process.cwd(), 'bin/ruu.js'), ...args], { cwd: root, encoding: 'utf8' });
const check = (stdout, who) => {
  const lines = stdout.trim().split('\n');
  assert.match(lines[0], /fs::outside_root/, `${who}: read through the link is refused`);
  assert.match(lines[1], /fs::outside_root/, `${who}: write through the link is refused`);
  assert.match(lines[2], /fs::outside_root/, `${who}: write to a dangling link is refused`);
  assert.equal(lines[3], 'Result::Ok(())', `${who}: ordinary writes still work`);
  assert.equal(lines[4], 'Result::Ok(fine)', `${who}: ordinary reads still work`);
  assert.ok(!existsSync(join(outside, 'pwn.txt')), `${who}: nothing was written outside`);
  assert.equal(readFileSync(join(outside, 'secret.txt'), 'utf8'), 'SECRET');
};

test('interpreter refuses symlink escapes', () => { const r = ruu(['run', 's.ruu']); assert.equal(r.status, 0, r.stderr); check(r.stdout, 'interp'); });
test('js backend refuses symlink escapes', () => {
  const b = ruu(['build', 's.ruu', '--out=bjs']); assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, [join(root, 'bjs/program.mjs')], { cwd: root, encoding: 'utf8' });
  check(r.stdout, 'js');
});
// The native backend needs zig cc; without it there is nothing to build, so skip.
const llvm = getBackend('llvm').available();
test('llvm backend refuses symlink escapes', { skip: llvm.ok ? false : `llvm backend unavailable: ${llvm.reason}` }, () => {
  const b = ruu(['build', 's.ruu', '--backend=llvm', '--out=bll']); assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(root, 'bll/program'), { cwd: root, encoding: 'utf8' });
  check(r.stdout, 'llvm');
});
