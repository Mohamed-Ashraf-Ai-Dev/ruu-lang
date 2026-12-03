import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-aconst-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function audit(src) {
  const p = join(dir, `t${Math.random().toString(36).slice(2)}.ruu`);
  writeFileSync(p, src);
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'audit', p], { encoding: 'utf8' });
  const all = `${r.stdout}\n${r.stderr}`.split('\n').filter((l) => l.includes('E-A105'));
  return { findings: all, status: r.status };
}

test('assert on a literal condition is reported, through the parentheses', () => {
  const r = audit(`fn main() {
  assert(true);
}`);
  assert.equal(r.status, 0);
  assert.equal(r.findings.length, 1);
  assert.match(r.findings[0], /:\d+:\d+: warning\[E-A105\]: assert on a constant condition/);
});

test('verify on a constant comparison is reported', () => {
  const r = audit(`fn main() {
  verify(1 == 1);
}`);
  assert.equal(r.findings.length, 1);
  assert.match(r.findings[0], /warning\[E-A105\]: verify on a constant condition/);
});

test('a condition that depends on an argument is not reported', () => {
  const r = audit(`fn check(n: int64) {
  assert(n > 0);
}
fn main() { check(1); }`);
  assert.equal(r.findings.length, 0);
});
