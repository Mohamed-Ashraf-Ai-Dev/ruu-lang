// The security page prints the refusal each capability produces, and a page that quotes a message
// the compiler no longer produces is the defect this whole documentation pass exists to stop. These
// are the rows of that table, run: the capability, the program, and the exact answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin', 'ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-security-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function run(source, name, extra = [], file = {}) {
  const app = join(dir, `${name}.ruu`);
  writeFileSync(app, source);
  for (const [n, body] of Object.entries(file)) writeFileSync(join(dir, n), body);
  const r = spawnSync(process.execPath, [cli, 'run', app, ...extra], { cwd: dir, encoding: 'utf8', timeout: 60000 });
  for (const n of Object.keys(file)) rmSync(join(dir, n));
  return r;
}

test('os::env without --cap=env traps with os::denied and names the flag', () => {
  const r = run('fn main() { print(os::env("HOME") ?? "unset"); }\n', 'env');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /os::env: os::env needs the capability: run with --cap=env \(os::denied\)/);
});

test('os::args without --cap=args traps the same way', () => {
  const r = run('fn main() { print(to_string(os::args().len())); }\n', 'args');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /os::args: os::args needs the capability: run with --cap=args \(os::denied\)/);
});

test('process::spawn without --cap=spawn answers Err(process::denied) and keeps running', () => {
  const r = run('fn main() {\n  match process::spawn(Vec::from(["/bin/true"])) {\n    Ok(_) => { print("spawned"); }\n    Err(e) => { print("err " + e.code); }\n  }\n}\n', 'spawn');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'err process::denied\n');
});

test('net:: without --net-allow answers Err(net::denied)', () => {
  const r = run('fn main() {\n  match net::http_get("http://example.com/") {\n    Ok(b) => { print("ok"); }\n    Err(e) => { print("err " + e.code); }\n  }\n}\n', 'net');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'err net::denied\n');
});

test('a path outside the fs root is Err(fs::outside_root), not a trap', () => {
  const r = run('fn main() {\n  match fs::read_text("/etc/hostname") {\n    Ok(t) => { print("read"); }\n    Err(e) => { print("err " + e.code); }\n  }\n}\n', 'outside');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'err fs::outside_root\n');
});

test('a caps file that does not grant fs.read stops the build with E-C001', () => {
  const r = run('fn main() {\n  match fs::read_text("notes.txt") {\n    Ok(t) => { print(to_string(string::byte_len(t))); }\n    Err(e) => { print("err " + e.code); }\n  }\n}\n', 'caps',
    [], { 'ruu.caps.json': '{ "root": ["io.stdout"] }\n', 'notes.txt': 'inside\n' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /error\[E-C001\]: \(root program\) uses fs::read_text and needs the 'fs\.read' capability, which it was not granted/);
  assert.match(r.stderr, /grant it by adding "fs\.read" to "root" in ruu\.caps\.json, or pass --allow=fs\.read/);
});
