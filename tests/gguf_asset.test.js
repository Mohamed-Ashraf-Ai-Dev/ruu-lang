// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The model that ships inside the app: gguf_load::load_asset reads it out of the APK's assets in
// pieces, and outside the Android wrapper it must refuse with asset::no_wrapper so a program can
// fall back to fs. That refusal is what the four backend cases check, with no phone and no model
// file: the point is the code path a host build takes.
//
// The bytes path is the last case here, against the same wrapper stand-in tests/android_asset.test.js
// uses: a real GGUF placed in assets/ has to arrive over the channel bridge and parse into a Model
// with the model's own shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-gguf-asset-'));
test.after(() => rmSync(dir, { force: true, recursive: true }));

const moduleRoot = resolve('compiler/stdruu');
const cmd = resolve('bin/ruu.js');

function run(exe, args, cwd) {
  const p = spawnSync(exe, args, { cwd, encoding: 'utf8', timeout: 110000 });
  assert.ifError(p.error);
  assert.equal(p.status, 0, p.stderr + p.stdout);
  return p.stdout.trim();
}

// A program that asks for the model as an asset and prints whatever comes back.
function programThatAsks(path, body) {
  writeFileSync(path, [
    'import gguf;',
    'import gguf_load;',
    'import llama;',
    '',
    'fn main() {',
    body,
    '}',
    '',
  ].join('\n'));
}

const refusal = join(dir, 'refuse.ruu');
programThatAsks(refusal, [
  '  match gguf_load::load_asset("model.gguf", 1024) {',
  '    Ok(m) => print("loaded " + to_string(m.file_size as int64)),',
  '    Err(e) => print(e.code + " " + e.message)',
  '  }',
].join('\n'));

for (const b of ['interp', 'js', 'llvm', 'wasm']) {
  const available = b === 'interp' ? { ok: true } : getBackend(b).available();
  const skip = !available.ok && available.reason;
  test(`load_asset refuses with asset::no_wrapper outside the wrapper on ${b}`, { skip }, () => {
    const out = join(dir, b);
    if (b !== 'interp') run(process.execPath, [cmd, 'build', refusal, `--backend=${b}`, `--out=${out}`, `--module-root=${moduleRoot}`, '--cap=env'], dir);
    const text = b === 'interp'
      ? run(process.execPath, [cmd, 'run', refusal, '--cap=env', `--module-root=${moduleRoot}`], dir)
      : b === 'llvm'
        ? run(join(out, 'program'), [], dir)
        : run(process.execPath, [join(out, 'program.mjs')], dir);
    assert.match(text, /^asset::no_wrapper /, `expected asset::no_wrapper, got: ${text}`);
  });
}

// The fixtures are committed, so a required gate never depends on a download. The three variables
// still win when they are set, which is how a different model is tried without editing a test.
const FIXTURES = resolve('tests/fixtures/gguf');
function fixture(name, envVar) {
  const fromEnv = process.env[envVar];
  if (fromEnv) return resolve(fromEnv);
  const path = join(FIXTURES, name);
  return existsSync(path) ? path : null;
}
const realModel = fixture('stories260K.gguf', 'RUU_GGUF_SAMPLE');
const fakeWrapper = resolve('tests/android_asset/fake_asset.js');

test('load_asset parses a real model that arrives from assets/', { skip: !realModel ? 'no fixture at tests/fixtures/gguf/stories260K.gguf (set RUU_GGUF_SAMPLE to use another model)' : false }, async () => {
  const app = mkdtempSync(join(tmpdir(), 'ruu-asset-model-'));
  mkdirSync(join(app, 'assets'));
  copyFileSync(realModel, join(app, 'assets', 'model.gguf'));
  const prog = join(app, 'main.ruu');
  programThatAsks(prog, [
    '  match gguf_load::load_asset("model.gguf", 67108864) {',
    '    Ok(m) => {',
    '      match llama::config(m.data, &m.header) {',
    '        Ok(cfg) => print("asset-model bytes=" + to_string(m.file_size as int64) + " layers=" + to_string(cfg.n_layer as int64) + " width=" + to_string(cfg.n_embd as int64) + " vocab=" + to_string(cfg.n_vocab as int64)),',
    '        Err(e) => print("config " + e.code + " " + e.message)',
    '      }',
    '    },',
    '    Err(e) => print(e.code + " " + e.message)',
    '  }',
  ].join('\n'));
  const out = join(app, 'bin');
  const built = spawnSync(process.execPath, [cmd, 'build', prog, '--backend=llvm', `--out=${out}`, `--module-root=${moduleRoot}`, '--cap=env', '--fs-open'], { cwd: app, encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr + built.stdout);
  const text = await new Promise((res) => {
    const fw = spawn('node', [fakeWrapper, app]);
    let got = '';
    setTimeout(() => {
      const p = spawn(join(out, 'program'), [], { cwd: app, env: { ...process.env, GFX_DIR: app } });
      p.stdout.on('data', (x) => { got += x; });
      p.stderr.on('data', (x) => { got += x; });
      p.on('close', () => { fw.kill(); res(got.trim()); });
      setTimeout(() => { p.kill(); fw.kill(); res(got.trim()); }, 90000);
    }, 400);
  });
  assert.match(text, /^asset-model bytes=1185376 layers=5 width=64 vocab=512$/, text);
  rmSync(app, { force: true, recursive: true });
});
