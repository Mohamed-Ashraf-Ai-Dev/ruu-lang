// Every img:: name on a backend without the native image code exists so a program typechecks and
// stops with one stable message. VALUE_ONLY is what turns that Err into a trap; a name missing from
// it hands the Err back as a value where the declared return type is int64, so the program keeps
// going with a Result in an int64 variable. img::blit_rect and img::blit_rect_scaled were missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ruu = join(root, 'bin/ruu.js');
const dir = mkdtempSync(join(tmpdir(), 'ruu-imgtrap-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const PROG = `fn main() {
  var px: Vec<uint32> = Vec::new();
  px.push(0x00FF0000 as uint32);
  print(to_string(img::blit_rect(px, 1, 0, 0, 1, 1, 0, 0)));
}
`;

test('img::blit_rect stops the program on the interpreter and on the js backend', () => {
  const file = join(dir, 'blit.ruu');
  writeFileSync(file, PROG);
  const run = spawnSync(process.execPath, [ruu, 'run', file], { encoding: 'utf8' });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stderr, /img::blit_rect: img::decode needs the llvm backend/);
  assert.doesNotMatch(run.stdout, /Result::Err/, 'the Err must not be handed back as a value');
  const out = join(dir, 'js');
  const built = spawnSync(process.execPath, [ruu, 'build', file, `--out=${out}`], { encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout + built.stderr);
  const js = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  assert.equal(js.status, 1, js.stdout + js.stderr);
  assert.match(js.stderr, /img::blit_rect: img::decode needs the llvm backend/);
  assert.doesNotMatch(js.stdout, /Result::Err/);
});
