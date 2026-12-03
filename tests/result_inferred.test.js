import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// None of these programs annotate a type: the Result comes from inference on a std call.
const dir = mkdtempSync(join(tmpdir(), 'ruu-res-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function ruu(cmd, src) {
  const p = join(dir, `t${Math.random().toString(36).slice(2)}.ruu`);
  writeFileSync(p, src);
  const r = spawnSync(process.execPath, ['bin/ruu.js', cmd, p], { encoding: 'utf8' });
  return { out: r.stdout, err: r.stderr, status: r.status };
}

test('unannotated binding from a std call can be matched', () => {
  const r = ruu('run', `fn main() {
  let r = math::abs_int(-4);
  match r { Result::Ok(v) => { print(to_string(v)); } Result::Err(e) => { print(e.code); } }
}`);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, '4\n');
});

test('a std call matched inline', () => {
  const r = ruu('run', `fn main() {
  match math::abs_int(-4) { Result::Ok(v) => { print(to_string(v)); } Result::Err(e) => { print(e.message); } }
}`);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, '4\n');
});

test('decimal_parse result goes straight into a match, both arms', () => {
  const ok = ruu('run', `fn main() {
  match math::decimal_parse("12.50") { Result::Ok(n) => { print(to_string(n)); } Result::Err(e) => { print(e.message); } }
}`);
  assert.equal(ok.status, 0, ok.err);
  assert.equal(ok.out, '12.50\n');
  const bad = ruu('run', `fn main() {
  match math::decimal_parse("zz") { Result::Ok(n) => { print(to_string(n)); } Result::Err(e) => { print(e.code); } }
}`);
  assert.equal(bad.status, 0, bad.err);
  assert.match(bad.out, /\S/);
});

test('inferred Result match missing an arm is a diagnostic, not a crash', () => {
  const r = ruu('check', `fn main() {
  let r = math::abs_int(-4);
  match r { Result::Ok(v) => { print(to_string(v)); } }
}`);
  assert.equal(r.status, 1);
  assert.match(r.err, /non-exhaustive/);
  assert.doesNotMatch(r.err, /TypeError|<error>|at .*\.js:/);
});
