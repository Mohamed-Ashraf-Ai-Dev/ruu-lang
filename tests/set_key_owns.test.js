// A set and a map KEEP the key they are given, so the store has to own a copy of it. collections::set_add
// and collections::smap_set go through map_insert, whose insert path stores dup_range(key, strlen(key)),
// so the copy is there; this file is what says so in a way that can fail.
//
// WHY IT IS A COUNT AND NOT AN ALIASING TEST. An aliasing test - add a temporary, drop it, read the key
// back - cannot fail on this tree: nothing frees the caller's string argument yet and the string heap is
// bump-allocated, so there is no reuse window and a stale read is not constructible. A test that cannot
// go red is decoration. A count can go red: if someone replaces dup_range with a raw store, the key
// copies stop being allocated and the number below drops by one block per key.
//
// WHAT THIS PROVES: the store allocates one live block per key (and, for a StrMap, one for the value),
// measured against the same program built from static literals, so the only live blocks in the
// difference are copies.
// WHAT IT DOES NOT PROVE: that a stale read is constructible today. It is not, until the free rule for
// owned string arguments lands; the day it lands, this test is what says whether these three stores
// still copy.
//
// The instrument is tools/leak/mtrack_live.c, the same one tests/live_floor.test.js uses: a malloc
// shim that prints "LIVE total=<blocks> bytes=<bytes>" at exit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const root = new URL('..', import.meta.url).pathname;
const RUU = join(root, 'bin', 'ruu.js');
const shimSrc = join(root, 'tools/leak/mtrack_live.c');
const haveCc = spawnSync('cc', ['--version'], { encoding: 'utf8' }).status === 0;
const dir = mkdtempSync(join(tmpdir(), 'ruu-setkey-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const N = 8;

// Nothing of the program's own: the denominator every figure below is measured against.
const EMPTY = `fn main() {
  print("hi");
}
`;

const SET_LITERALS = `fn main() {
  var s = collections::set_new();
${Array.from({ length: N }, (_, i) => `  s = collections::set_add(s, "k${i}");`).join('\n')}
  print(to_string(collections::set_len(s)));
}
`;

// The same keys, each from a to_string temporary that is never freed.
const SET_TEMPORARIES = `fn main() {
  var s = collections::set_new();
  var i: int64 = 0;
  while i < ${N} { s = collections::set_add(s, to_string(i)); i = i + 1; }
  print(to_string(collections::set_len(s)));
}
`;

const MAP_LITERALS = `fn main() {
  var m = collections::smap_new();
${Array.from({ length: N }, (_, i) => `  m = collections::smap_set(m, "k${i}", "v${i}");`).join('\n')}
  print(to_string(collections::smap_len(m)));
}
`;

const MAP_TEMPORARIES = `fn main() {
  var m = collections::smap_new();
  var i: int64 = 0;
  while i < ${N} { m = collections::smap_set(m, to_string(i), to_string(i)); i = i + 1; }
  print(to_string(collections::smap_len(m)));
}
`;

function instrumented() {
  const a = getBackend('llvm').available();
  if (!haveCc || !a.ok || !existsSync(shimSrc)) return null;
  const shim = join(dir, 'mtrack_live.so');
  const c = spawnSync('cc', ['-O0', '-shared', '-fPIC', '-o', shim, shimSrc, '-ldl'], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stderr);
  return shim;
}

function live(shim, name, source) {
  const file = join(dir, `${name}.ruu`);
  writeFileSync(file, source);
  const out = join(dir, name);
  const b = spawnSync(process.execPath, [RUU, 'build', file, '--backend=llvm', `--out=${out}`], { encoding: 'utf8' });
  assert.equal(b.status, 0, `${name} build failed:\n${b.stdout}\n${b.stderr}`);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: shim } });
  assert.equal(r.status, 0, `${name} run failed:\n${r.stdout}\n${r.stderr}`);
  const m = /LIVE total=(\d+) bytes=(\d+)/.exec(`${r.stdout ?? ''}${r.stderr ?? ''}`);
  assert.ok(m, `${name}: no LIVE line: ${r.stdout}${r.stderr}`);
  return Number(m[1]);
}

test('a set and a map allocate one live block per stored key, because they copy it', { timeout: 300000 }, (t) => {
  const shim = instrumented();
  if (!shim) { t.skip('needs cc and the llvm backend'); return; }
  const base = live(shim, 'empty', EMPTY);
  const setLit = live(shim, 'set_lit', SET_LITERALS);
  const setTmp = live(shim, 'set_tmp', SET_TEMPORARIES);
  const mapLit = live(shim, 'map_lit', MAP_LITERALS);
  const mapTmp = live(shim, 'map_tmp', MAP_TEMPORARIES);

  // Structure only: what 8 keys cost before any key copy is counted. Measured, not assumed.
  const STRUCTURE = 9;

  assert.equal(setLit - base, N + STRUCTURE,
    `a StrSet holding ${N} keys from literals sits ${setLit - base} blocks above an empty program, and a ` +
    `copy per key plus ${STRUCTURE} of structure is ${N + STRUCTURE}. If this is ${STRUCTURE} the store kept ` +
    `the caller's pointer instead of copying it (dup_range gone from map_insert's insert path), and every ` +
    `set built from a temporary holds a block that is already dead.`);

  assert.equal(mapLit - base, 2 * N + STRUCTURE,
    `a StrMap holding ${N} keys from literals sits ${mapLit - base} blocks above an empty program: ${N} key ` +
    `copies and ${N} value copies plus ${STRUCTURE} of structure. A raw key store would land at ${N + STRUCTURE}.`);

  // The temporaries themselves are never freed, so a program built from them holds one more block per
  // temporary than the same program built from literals. This half says the copies and the temporaries
  // are separate blocks; the two assertions above say the copies exist.
  assert.equal(setTmp - setLit, N, 'one unfreed temporary per key, on top of the key copies');
  assert.equal(mapTmp - mapLit, 2 * N, 'one unfreed temporary per key and per value, on top of the copies');
});
