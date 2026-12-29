// The js backend must never surface a raw RangeError. A call that exhausts the real stack is
// reported as the same trap the interpreter, llvm and wasm give for the 10000-call limit, and
// a frame with hundreds of locals runs as deep as the language allows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runMain, enterCall } from '../compiler/backend/runtime.js';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-jsstack-'));

function fat(locals, depth) {
  const o = ['fn deep(n: int64) -> int64 {'];
  for (let i = 0; i < locals; i++) o.push(`  let a${i}: int64 = n + ${i};`);
  o.push('  if n == 0 { return a0; }', '  let r = deep(n - 1);', `  return r + a1 - a${locals - 1} + 1;`, '}', `fn main() { print("{deep(${depth})}"); }`);
  return o.join('\n');
}
function both(name, locals, depth) {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, fat(locals, depth));
  const out = join(dir, `${name}-out`);
  const b = spawnSync('node', [ruu, 'build', file, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, b.stderr);
  const js = spawnSync('node', [join(out, 'program.mjs')], { encoding: 'utf8', timeout: 110000 });
  // Locals here exist to fill a frame and are mostly never read; --no-warn keeps the comparison
  // about the stack trap rather than about the interpreter's front end.
  const it = spawnSync('node', [ruu, 'run', '--no-warn', file], { encoding: 'utf8', timeout: 110000 });
  return { js, it };
}

test('a raw stack RangeError becomes the call-depth trap', () => {
  const errs = [];
  const orig = process.stderr.write;
  process.stderr.write = (s) => { errs.push(String(s)); return true; };
  const code = process.exitCode;
  try {
    enterCall({ file: 'p.ruu', line: 3, col: 7 });
    runMain(function recurse() { return recurse() + 1; });
  } finally { process.stderr.write = orig; }
  const exit = process.exitCode;
  process.exitCode = code;
  assert.match(errs.join(''), /p\.ruu:3:7: runtime error \[stack\] call depth limit exceeded/);
  assert.equal(exit, 1);
});

test('600 locals x 6000 deep: js and the interpreter agree', () => {
  const { js, it } = both('d6000', 600, 6000);
  assert.equal(js.stderr, '');
  assert.equal(js.status, 0);
  assert.equal(js.stdout, it.stdout);
  assert.match(js.stdout.trim(), /^-?\d+$/);
});

test('600 locals x 16000 deep: js traps exactly like the interpreter', () => {
  const { js, it } = both('d16000', 600, 16000);
  assert.equal(js.status, 1);
  assert.equal(it.status, 1);
  assert.equal(js.stderr, it.stderr);
  assert.match(js.stderr, /runtime error \[stack\] call depth limit exceeded/);
  assert.doesNotMatch(js.stderr, /RangeError|Maximum call stack/);
});
