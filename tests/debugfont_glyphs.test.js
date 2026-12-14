import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';
import { cases, reportCases } from './helpers/cases.js';

// The built-in 5x7 debug font, all 95 glyphs, held to the audited table below.
//
// Why this exists: one entry in that table, 'm', was 311923712 - the middle stem was missing, so
// every m drew as n and a screenshot that said "37 ms" read as "37 ns". Numbers were misread off
// it before anyone looked at the font. An audit of all 95 bitmaps found five more entries that
// were not the letter they claimed: M, N, W and w carried a doubled middle row the way m carried a
// missing stem, and a and e were malformed bowls. They are fixed in the same commit as this test.
//
// The table is the audit, not an upstream reference: this font is hand-entered and has none. Each
// value is the 35-bit pattern of one glyph, bit (row * 5 + column) set where the pixel is lit, in
// charset order (ASCII 32 to 126). tests/debugfont/alphabet.ruu renders the charset through
// gfx::draw_text at scale 1 and reads each cell back off the canvas, so this compares what the
// drawing path paints - a wrong bitmap and a character moving position in the charset both fail.
//
// Every glyph is covered, not the six that were wrong: the point is that the next hand edit cannot
// go wrong silently.
const CHARS = ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~';

const EXPECTED = [
  0n, 134353028n, 10570n, 368409920n, 491197888n, //  0- 4   !"#$
  277942561n, 340857920n, 4228n, 136382532n, 71438466n, //  5- 9  %&\'()
  340201792n, 139432064n, 2294284288n, 491520n, 207618048n, // 10-14  *+,-.
  1118464n, 145041732n, 474091716n, 505553190n, 211032335n, // 15-19  /0123
  138908868n, 211033135n, 211065894n, 69341455n, 211065126n, // 20-24  45678
  210183462n, 207624384n, 1147148480n, 272699648n, 15744000n, // 25-29  9:;<=
  71569472n, 134357316n, 202814758n, 311928102n, 244620583n, // 30-34  >?@AB
  210797862n, 244622631n, 504405039n, 34642991n, 479626534n, // 35-39  CDEFG
  311737641n, 474091662n, 211034376n, 307334313n, 504398881n, // 40-44  HIJKL
  588830577n, 589092465n, 211068198n, 34841895n, 8803099942n, // 45-49  MNOPQ
  307471655n, 210897190n, 138547342n, 211068201n, 207922473n, // 50-54  RSTUV
  599442993n, 311630121n, 138553674n, 504434959n, 471926862n, // 55-59  WXYZ[
  8521760n, 478421262n, 324n, 503316480n, 130n, // 60-64  \\]^_`
  1016379392n, 244620321n, 202414080n, 479508744n, 477149184n, // 65-69  abcde
  69437764n, 6921959424n, 311729185n, 474093572n, 4639170568n, // 70-74  fghij
  307336225n, 474091654n, 727362560n, 311729152n, 211064832n, // 75-79  klmno
  1318362112n, 9069443072n, 34905088n, 247576576n, 404823106n, // 80-84  pqrst
  479503360n, 145041408n, 928564224n, 308487168n, 2292491264n, // 85-89  uvwxy
  505560064n, 272767112n, 138547332n, 71446658n, 170n, // 90-94  z{|}~
];

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const zig = process.env.RUU_ZIG || (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const app = join(root, 'tests', 'debugfont', 'alphabet.ruu');
const dir = mkdtempSync(join(tmpdir(), 'ruu-debugfont-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

function shimLib() {
  if (process.env.RUU_SHIMENV && existsSync(process.env.RUU_SHIMENV)) return process.env.RUU_SHIMENV;
  const o = join(dir, 'shim_env.o');
  const r = spawnSync(zig, ['cc', '-O2', '-c', join(root, 'fb', 'shim_env.c'), '-o', o], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return o;
}

test('every glyph in the 5x7 debug font matches the audited table', { skip: !zig ? 'set RUU_ZIG' : false }, () => {
  const out = join(dir, 'build');
  const b = spawnSync('node', [join(root, 'bin', 'ruu.js'), 'build', app, '--backend=llvm', `--link=${shimLib()}`, `--module-root=${join(root, 'engine', 'gpu')}`, '--cap=env', `--out=${out}`], { encoding: 'utf8', env: process.env, cwd: root, timeout: 240000 });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', env: process.env, timeout: 120000, maxBuffer: 8 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.length, EXPECTED.length, `expected ${EXPECTED.length} glyphs, the font reports ${lines.length}`);
  for (const line of cases('debugfont_glyphs', lines)) {
    const m = line.match(/^glyph (\d+) (\d+) ink (\d+)$/);
    assert.ok(m, `unexpected line: ${line}`);
    const k = Number(m[1]);
    const bits = Number(m[2]);
    const ink = Number(m[3]);
    assert.equal(BigInt(bits), EXPECTED[k], `glyph ${k} ('${CHARS[k]}') is ${bits}, the audited bitmap is ${EXPECTED[k]}`);
    if (k !== 0) assert.ok(ink > 0, `glyph ${k} ('${CHARS[k]}') painted nothing`);
  }
});
test.after(() => reportCases('debugfont_glyphs', { skipped: true }));
