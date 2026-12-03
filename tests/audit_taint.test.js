import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dir = mkdtempSync(join(tmpdir(), 'ruu-taint-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function audit(src) {
  const p = join(dir, `t${Math.random().toString(36).slice(2)}.ruu`);
  writeFileSync(p, src);
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'audit', p], { encoding: 'utf8' });
  const lines = r.stdout.split('\n').filter((l) => l.includes('E-A110'));
  const errs = r.stderr.split('\n').filter((l) => l.includes('E-A110'));
  return { findings: [...lines, ...errs], status: r.status, out: r.stdout, err: r.stderr };
}

test('a file read printed out is reported with a position', () => {
  const r = audit(`fn main() {
  match fs::read_text("notes.txt") {
    Result::Ok(text) => { print(text); }
    Result::Err(e) => { print(e.code); }
  }
}`);
  assert.equal(r.status, 0, 'a taint finding is a warning, not a build failure');
  assert.equal(r.findings.length, 1);
  assert.match(r.findings[0], /:\d+:\d+: warning\[E-A110\]: untrusted text from a file read \(fs::read_text\) reaches print/);
});

test('taint follows a local, a concatenation and a struct field', () => {
  const r = audit(`struct Note { body: string }
fn main() {
  match io::read_line() {
    Result::Ok(line) => {
      let tagged = "user: " + line;
      var n = Note { body: tagged };
      print(n.body);
      print("clean");
    }
    Result::Err(e) => { print(e.code); }
  }
}`);
  assert.equal(r.findings.length, 1);
  assert.match(r.findings[0], /terminal input \(io::read_line\) reaches print/);
});

test('taint reaches a vector element and a filesystem path', () => {
  const r = audit(`fn main() {
  match io::read_line() {
    Result::Ok(line) => {
      var parts: Vec<string> = Vec::new();
      for w in string::split(line, " ") { parts.push(w); }
      print(parts[0]);
      match fs::write_text(line, "x") { Result::Ok(_) => { } Result::Err(e) => { print(e.code); } }
    }
    Result::Err(e) => { print(e.code); }
  }
}`);
  assert.equal(r.findings.length, 2);
  assert.ok(r.findings.some((f) => /reaches print/.test(f)));
  assert.ok(r.findings.some((f) => /reaches a file write|filesystem path/.test(f)));
});

test('clean text stays clean', () => {
  const r = audit(`fn main() {
  let a = "hello";
  let b = a + " world";
  print(b);
  print(to_string(1 + 2));
}`);
  assert.deepEqual(r.findings, []);
});

test('a tainted number is not reported, because a number cannot carry text', () => {
  const r = audit(`fn main() {
  match io::read_line() {
    Result::Ok(line) => { print(to_string(string::char_len(line))); }
    Result::Err(e) => { print(e.code); }
  }
}`);
  assert.deepEqual(r.findings, []);
});
