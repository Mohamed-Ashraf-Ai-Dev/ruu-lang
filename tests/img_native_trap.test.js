// Every img:: name on a backend without the native image code exists so a program typechecks and
// stops with one stable message. VALUE_ONLY is what turns that Err into a trap; a name missing from
// it hands the Err back as a value where the declared return type is int64, so the program keeps
// going with a Result in an int64 variable. img::blit_rect and img::blit_rect_scaled were missing.
//
// TWO BACKENDS, TWO FAILURE MODES, and each one gets its own test because they are not the same
// fact and do not happen at the same stage:
//   the interpreter has no build step, so the call compiles and the program stops AT THE CALL;
//   the js backend knows at build time that stb_image is native, so it REFUSES THE BUILD and names
//   the file, the line and the column. A program that compiles and then dies on its first call is
//   worse than one that does not compile, and wasm already refuses the same class.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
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

function write() {
  const file = join(dir, 'blit.ruu');
  writeFileSync(file, PROG);
  return file;
}

test('the interpreter stops the program at the call', () => {
  const run = spawnSync(process.execPath, [ruu, 'run', write()], { encoding: 'utf8' });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stderr, /img::blit_rect: img::decode needs the llvm backend/);
  assert.doesNotMatch(run.stdout, /Result::Err/, 'the Err must not be handed back as a value');
});

test('the js backend refuses the build, naming the file, the line and the column', () => {
  const out = join(dir, 'js');
  const built = spawnSync(process.execPath, [ruu, 'build', write(), `--out=${out}`], { encoding: 'utf8' });
  assert.notEqual(built.status, 0, built.stdout + built.stderr);
  assert.match(
    built.stderr,
    /blit\.ruu:4:33: error\[E-BACKEND\]: js cannot compile Call at 4:33: 'img::blit_rect' is not in this backend: /,
  );
  assert.ok(!existsSync(join(out, 'program.mjs')), 'a refused build must not leave a program to run');
});
