// Output printed before os::exit must not be lost, whether stdout is a file or a pipe.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUU = path.join(__dirname, '..', 'bin', 'ruu.js');
const SRC = 'fn main() {\n  for i in 0..3000 { print(to_string(i)); }\n  os::exit(3);\n}\n';
const expected = Array.from({ length: 3000 }, (_, i) => String(i)).join('\n') + '\n';

function setup() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ruu-exit-'));
  const f = path.join(d, 'p.ruu');
  fs.writeFileSync(f, SRC);
  return { d, f };
}
test('os::exit after 3000 lines, stdout to a pipe', () => {
  const { f } = setup();
  const r = spawnSync('node', [RUU, 'run', f], { encoding: 'utf8', maxBuffer: 1 << 26 });
  assert.strictEqual(r.status, 3);
  assert.strictEqual(r.stdout, expected);
});
test('os::exit after 3000 lines, stdout to a file', () => {
  const { d, f } = setup();
  const out = path.join(d, 'out.txt');
  const fd = fs.openSync(out, 'w');
  const r = spawnSync('node', [RUU, 'run', f], { stdio: ['ignore', fd, 'inherit'] });
  fs.closeSync(fd);
  assert.strictEqual(r.status, 3);
  assert.strictEqual(fs.readFileSync(out, 'utf8'), expected);
});
