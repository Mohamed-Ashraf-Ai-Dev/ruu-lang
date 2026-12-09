// The RTL layout memo keeps the text's content in integer columns, not the caller's string.
//
// The defect this guards is a dangling read, not a crash: the memo used to hold the caller's string
// in a module-level Vec<string>, and after the base-block string free that pointer can point into a
// released block. A heap-dependent read cannot be made to fail on demand, so what is pinned here is
// the behaviour the fix must preserve, which is also the behaviour a length-only key would break:
// same text hits, different text of the same byte length misses with its own glyphs, and a text
// laid out from a function that has since returned does not make the next one a hit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./kit/memo_key.ruu', import.meta.url).pathname;
const fonts = new URL('./fonts', import.meta.url).pathname;
const gpu = new URL('../engine/gpu', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-memo-key-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function fields(line) {
  const out = {};
  for (const part of line.split(/[|\s]+/).slice(1)) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}
function lines(out) {
  const got = {};
  for (const line of String(out).split('\n')) {
    const i = line.indexOf('|');
    if (i > 0) got[line.slice(0, i)] = fields(line);
  }
  return got;
}
function run(backend) {
  const roots = ['--module-root=' + fonts, '--module-root=' + gpu];
  let r;
  if (backend === 'interp') {
    r = spawnSync(process.execPath, [ruu, 'run', src, ...roots], { encoding: 'utf8' });
  } else {
    const out = join(dir, backend);
    const b = spawnSync(process.execPath, [ruu, 'build', src, `--backend=${backend}`, `--out=${out}`, ...roots], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${backend} build: ${b.stdout}${b.stderr}`);
    r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
  }
  assert.equal(r.status, 0, `${backend} run: ${r.stdout}${r.stderr}`);
  return lines(r.stdout);
}

for (const backend of ['interp', 'js']) {
  test(`the RTL layout memo is keyed on content, not on the caller's string (${backend})`, { timeout: 900000 }, () => {
    const got = run(backend);
    for (const k of ['key', 'first', 'second', 'other', 'local', 'after', 'bound']) {
      assert.ok(got[k], `missing the ${k} line in ${backend}:\n${JSON.stringify(got)}`);
    }
    // The two texts really are the same byte length, or the third assertion proves nothing.
    assert.equal(got.key.alen, got.key.blen, `${backend}: the two texts are the same byte length`);
    // Same text twice: a hit, and the same glyphs.
    assert.equal(got.first.hits, '0', `${backend}: first layout misses`);
    assert.equal(got.second.hits, '1', `${backend}: second layout of the same text hits`);
    assert.equal(got.second.gid, got.first.gid, `${backend}: and returns the same first glyph`);
    // A different text of the same length: a miss with its own glyphs. A length-only key, or a key
    // that compared a prefix, would answer this with the first text's glyphs.
    assert.equal(got.other.hits, '1', `${backend}: the other text is not served from the first one's entry`);
    assert.notEqual(got.other.gid, got.first.gid, `${backend}: and its glyphs differ`);
    // A text laid out from a function that has returned must not make the next text a hit: the memo
    // holds content, not the caller's pointer, so nothing stale can match.
    assert.equal(got.after.hits, '1', `${backend}: nothing stale matches after a caller's local was released`);
    assert.notEqual(got.after.gid, got.local.gid, `${backend}: the following text gets its own glyphs`);
    // The bound is unchanged: 200 distinct texts, at most MEMO_MAX entries.
    assert.equal(got.bound.entries, '64', `${backend}: the memo is still bounded at MEMO_MAX entries`);
  });
}
