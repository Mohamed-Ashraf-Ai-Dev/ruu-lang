// The docs build into the tree on purpose: docs/INSTALL.md and docs/QUICKSTART.md show
// `ruu build ... --out=native` and `--out=wasm` from the repo root, and tests/docs_transcripts.test.js
// replays those sessions. That test removes the top-level entries a session created when it finishes,
// so a completed run leaves nothing behind - but an interrupted one does, and a compiled binary that
// `git add -A` can reach is a commit waiting to happen. The ignore rules are the second line, and
// this checks them against git rather than asserting the text of the file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const inGitCheckout = existsSync('.git');
const OUTPUTS = [
  'native/program',
  'native/program.ll',
  'native/program.o',
  'wasm/program.ll',
  'wasm/program.wasm',
  'wasm/program.mjs',
];

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

test('the docs build outputs are ignored, and nothing is tracked under those directories', { skip: !inGitCheckout && 'not a git checkout' }, () => {
  for (const p of OUTPUTS) {
    assert.doesNotThrow(() => execFileSync('git', ['check-ignore', '-q', p], { stdio: 'ignore' }), `${p} is not ignored`);
  }
  assert.equal(git(['ls-files', 'native', 'wasm']), '', 'no file under native/ or wasm/ is tracked');
});
