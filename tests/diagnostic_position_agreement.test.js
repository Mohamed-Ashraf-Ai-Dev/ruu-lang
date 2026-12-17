// THE SAME FAILING PROGRAM, FOUR WAYS, MUST NAME THE SAME POSITION.
//
// Each backend can report a trap from a different place in its own pipeline - the callee's node, the
// call's node, the extern declaration, the import wrapper - and every one of those is plausible on
// its own. The only thing that makes them agree is a test that runs one fixture through all of them
// and compares the position, which is why this file exists: the js backend named the CALLEE's column
// for an extern call while the interpreter named the call's, and nothing in the tree could see the
// difference until a suite happened to look at both.
//
// The fixture puts the callee and the call on different columns, so a backend reporting the wrong
// node cannot accidentally agree: `f` is the callee, the `(` after it is the call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const cli = join(root, 'bin', 'ruu.js');

const SRC = 'extern "js" fn f()->int32;fn main(){print(to_string(f()));}';
const POSITION = /([\w.-]+\.ruu):(\d+):(\d+): runtime error \[(?:extern|host)\]/;

function dir(t) {
  const d = mkdtempSync(join(tmpdir(), 'ruu-posagree-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

function build(d, backend) {
  const file = join(d, 'prog.ruu');
  writeFileSync(file, SRC);
  const out = join(d, backend);
  const b = spawnSync(process.execPath, [cli, 'build', file, '--backend=' + backend, '--out=' + out], { encoding: 'utf8' });
  assert.equal(b.status, 0, backend + ' build: ' + b.stdout + b.stderr);
  return { file, out };
}

// The two backends read their host from different places and run it from different entry points: the
// js build's program.mjs reads globalThis.ruuHost, and the wasm build's program.mjs is a harness that
// imports host.mjs's DEFAULT export. One file cannot serve both (the wasm harness would import the
// program that imports it), so each gets the host in its own shape. Both hosts are empty of `f`.
const STDIO = 'out:s=>process.stdout.write(s),err:s=>process.stderr.write(s),exit:c=>{process.exitCode=c;}';

function runJs(out) {
  writeFileSync(join(out, 'host.mjs'), 'globalThis.ruuHost={' + STDIO + '};\nawait import("./program.mjs");\n');
  const r = spawnSync(process.execPath, [join(out, 'host.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 1, 'js: expected a trap, got exit ' + r.status + ': ' + r.stderr);
  return r.stderr;
}

function runWasm(out) {
  writeFileSync(join(out, 'host.mjs'), 'export default {' + STDIO + '};\n');
  const r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(r.status, 1, 'wasm: expected a trap, got exit ' + r.status + ': ' + r.stderr);
  return r.stderr;
}

function position(stderr, who) {
  const m = POSITION.exec(stderr);
  assert.ok(m, who + ': no located trap in stderr: ' + stderr);
  return m[2] + ':' + m[3];
}

test('a host trap names the same line and column on js, wasm and the interpreter', { timeout: 600000 }, (t) => {
  const d = dir(t);
  const js = build(d, 'js');
  const wasm = build(d, 'wasm');

  const interp = spawnSync(process.execPath, [cli, 'run', js.file], { encoding: 'utf8' });
  assert.equal(interp.status, 1, 'the interpreter must refuse an extern: ' + interp.stderr);
  const interpPos = position(interp.stderr, 'interpreter');
  const jsPos = position(runJs(js.out), 'js');
  const wasmPos = position(runWasm(wasm.out), 'wasm');

  assert.equal(jsPos, interpPos, 'js reports ' + jsPos + ' and the interpreter reports ' + interpPos);
  assert.equal(wasmPos, interpPos, 'wasm reports ' + wasmPos + ' and the interpreter reports ' + interpPos);
  assert.equal(jsPos, wasmPos, 'js reports ' + jsPos + ' and wasm reports ' + wasmPos);
});
