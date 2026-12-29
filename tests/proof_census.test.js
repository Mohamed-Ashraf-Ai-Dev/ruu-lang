// THE CENSUS MUST PROVE IT CAN SEE A MISS BEFORE ANY ZERO IT REPORTS MEANS ANYTHING.
//
// tools/proof-census.mjs measures which of the emitter's proofs ever miss, by reading the build's own
// summary-deny line. A census that reads nothing reports zero for everything, which is exactly the
// shape of a check that cannot fail - and this lane produced one itself earlier tonight by grepping
// a log the harness never wrote to. So the tool takes --expect-fire and refuses to report a corpus
// unless that program fires.
//
// These cases pin both directions: the known-miss program fires and the corpus is reported; a
// program that never misses is REFUSED as a capture proof, so the guard cannot quietly stop working.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const tool = new URL('../tools/proof-census.mjs', import.meta.url).pathname;

function run(files) {
  const r = spawnSync(process.execPath, [tool, ...files], { encoding: 'utf8' });
  return { status: r.status, out: r.stdout + r.stderr };
}

test('a known miss is counted, and the corpus is reported only after it fires', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-census-t-'));
  try {
    // `string::trim` is a std native: the backend holds no declaration for it, so the proofs that ask
    // for one on the way past record an absence.
    const miss = join(dir, 'miss.ruu');
    writeFileSync(miss, `fn main() {
  let s = "abc";
  let t = string::trim(s);
  print(t);
}
`);
    const r = run(['--expect-fire', miss, miss]);
    assert.equal(r.status, 0, `the census must report: ${r.out}`);
    assert.match(r.out, /noDecl=[1-9]/, `the miss is counted: ${r.out}`);
    assert.match(r.out, /TOTAL over \d+ program/, `the corpus total is printed: ${r.out}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a capture proof that does not fire is refused, so a zero can never be quoted from a blind census', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ruu-census-t2-'));
  try {
    // Nothing here asks any proof for a declaration or a signature.
    const quiet = join(dir, 'quiet.ruu');
    writeFileSync(quiet, `fn main() {
  let a = "x" + "y";
  print(a);
}
`);
    const r = run(['--expect-fire', quiet]);
    assert.equal(r.status, 2, `the census must refuse: ${r.out}`);
    assert.match(r.out, /THE CAPTURE DID NOT FIRE/, r.out);
    assert.match(r.out, /Refusing to report the corpus/, r.out);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
