// is_rtl decides which way a string is drawn, and it is asked once per label per frame, so it has two
// ways to be wrong: the answer, and the cost of the answer. The cost is measured elsewhere (the kit's
// frame probe); this file pins the ANSWER, with literals, because a differential against a second
// implementation in the same file drifts with the file it is compared to.
//
// Every case below is one a hand-rolled UTF-8 decoder gets wrong: it steps past a 4-byte character into
// the middle of the next one, or reads the wrong continuation bytes for a 2-byte one, or forgets a range.
// The ranges are bidi.ruu's: 1424-1983 (Hebrew, Arabic, Syriac and the Arabic supplement), 1872-1919,
// 64336-65023 and 65136-65279 (the Arabic presentation forms - the second of those is the one a naive
// decoder loses, because its lead byte looks like an ordinary Arabic letter's).
//
// WHAT THIS CANNOT COVER, said here rather than implied by a test that looks like it does: a malformed
// UTF-8 sequence. A Ruu string is valid UTF-8 by construction, so the only path to a stray continuation
// byte is a string built from bytes read outside the language.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { built, tmp, clean } from './_fourway.js';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const src = new URL('./bidi_is_rtl/main.ruu', import.meta.url).pathname;

// The literals in the order tests/bidi_is_rtl/main.ruu pushes them, with the answer each one has and the
// name of the case. The Arabic here is real text, not escapes: what is pinned is what a reader can see.
const CASES = [
  ['', false, 'the empty string has no direction'],
  ['ا', true, 'a single Arabic letter (U+0627)'],
  ['a', false, 'a single Latin letter'],
  ['1', false, 'a digit alone is not a strong letter'],
  ['1ا', true, 'a digit before a letter does not stop the letter counting'],
  ['،ا', true, 'Arabic punctuation before a letter is not a direction of its own'],
  ['ّ', true, 'a combining mark alone lands in the Arabic block'],
  ['‏', false, 'the RLM control is not a letter and is not in the ranges'],
  ['ﺍ', true, 'an Arabic presentation form (U+FE8D) is still Arabic'],
  ['א', true, 'Hebrew (U+05D0) sits inside the same range'],
  ['é', false, 'a Latin letter with a diacritic is a 2-byte character and stays LTR'],
  ['office', false, 'an all-Latin word'],
  ['abc العربية', true, 'Latin then Arabic: the Arabic decides'],
  ['مرحبا 123', true, 'Arabic then digits: the Arabic decides'],
  ['😀', false, 'a 4-byte character alone'],
  ['😀ا', true, 'a 4-byte character followed by Arabic: the Arabic is still seen'],
  ['123', false, 'digits only'],
  ['...', false, 'punctuation only'],
];

// THE SAME TABLE ON THE OTHER THREE BACKENDS. The answer comes from a native now (string::is_rtl,
// ruu_std_str_is_rtl on llvm and the same walk in the js and interpreter tables), and a native that
// exists on one backend and not another is a program that answers differently per target - which is
// exactly what this table is here to catch. The interpreter case above stays as the oracle it was.
test('is_rtl: the same answers on js, llvm and wasm', () => {
  const dir = tmp();
  try {
    for (const backend of ['js', 'llvm', 'wasm']) {
      const r = built(src, backend, dir);
      assert.equal(r.status, 0, `${backend}: ${String(r.out)}\n${String(r.err)}`);
      const got = new Map();
      for (const line of String(r.out).split('\n')) {
        const m = /^(\d+)\|([01])$/.exec(line.trim());
        if (m) got.set(Number(m[1]), m[2] === '1');
      }
      assert.equal(got.size, CASES.length, `${backend}: one line per literal:\n${r.out}`);
      const wrong = [];
      CASES.forEach(([s, want, why], i) => {
        const have = got.get(i);
        if (have !== want) wrong.push(`${backend}: ${JSON.stringify(s)} (${why}): expected ${want}, got ${have}`);
      });
      assert.deepEqual(wrong, [], `is_rtl disagrees with the table on ${backend}:\n${wrong.join('\n')}`);
    }
  } finally {
    clean(dir);
  }
});

test('is_rtl: the direction of a string, over the cases a hand-rolled decoder gets wrong', () => {
  const r = spawnSync(process.execPath, [ruu, 'run', src], { encoding: 'utf8' });
  assert.equal(r.status, 0, String(r.stdout) + String(r.stderr));
  const got = new Map();
  for (const line of String(r.stdout).split('\n')) {
    const m = /^(\d+)\|([01])$/.exec(line.trim());
    if (m) got.set(Number(m[1]), m[2] === '1');
  }
  assert.equal(got.size, CASES.length, `one line per literal:\n${r.stdout}`);
  const wrong = [];
  CASES.forEach(([s, want, why], i) => {
    const have = got.get(i);
    if (have !== want) wrong.push(`${JSON.stringify(s)} (${why}): expected ${want}, got ${have}`);
  });
  assert.deepEqual(wrong, [], `is_rtl disagrees with the table:\n${wrong.join('\n')}`);
});
