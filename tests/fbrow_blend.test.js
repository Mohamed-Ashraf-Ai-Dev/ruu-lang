import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// THE FIFTH COPY OF THE BLEND, CHECKED WHERE IT IS CHEAP TO CHECK. img::blit goes through
// compiler/backend/fbrow/blend_row.h - a C file no Ruu suite compiles, which is how it stayed on the
// sRGB lerp while the four Ruu copies moved to light, and how a green local suite sat next to a red
// android job. This test compiles that header with cc and compares it to gfx::blend on the same
// inputs: a few seconds, no device, no APK.
//
// The instrument is a sweep, not a handful of cases: every alpha from 0 to 255 against two
// destinations, so a table off by one somewhere shows up instead of hiding between typed samples.
//
// THIS HEADER IS SPLICED INTO A FREESTANDING RUNTIME AND CANNOT INCLUDE math.h. The first version of
// the light tables in it computed them with pow() and <math.h>; the Android freestanding
// configuration refused that outright - "call to undeclared function 'pow'" while compiling
// ruu_rt.freestanding.c, the same runtime this header is spliced into - and it surfaced as four red
// tests in gfx-backends, not as a compile error anyone expected. Whoever reaches for libm in that
// header next: there is no libm there.
const dir = mkdtempSync(join(tmpdir(), 'ruu-fbrow-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ROOT = process.cwd();

const CASES = [
  { d: [13, 15, 19], s: [200, 120, 40] },
  { d: [96, 96, 96], s: [255, 90, 90] },
];

const C_SRC = `#include <stdio.h>
#include <stdint.h>
#include <stddef.h>
#include <math.h>
#include "compiler/backend/fbrow/blend_row.h"
int main(void) {
${CASES.map((c, i) => `  for (int a = 0; a <= 255; a++) {
    unsigned char fb[4] = {${c.d[0]}, ${c.d[1]}, ${c.d[2]}, 255};
    unsigned char src[4] = {${c.s[0]}, ${c.s[1]}, ${c.s[2]}, (unsigned char)a};
    ruu_fb_blend_row_impl(fb, 1, 1, 0, 0, 1, src);
    printf("c${i}|%d,%d,%d\\n", fb[0], fb[1], fb[2]);
  }`).join('\n')}
  return 0;
}
`;

const RUU_SRC = `import gfx;
fn main() {
${CASES.map((c, i) => `  var a${i}: int64 = 0;
  while a${i} <= 255 {
    let v = gfx::blend(gfx::rgb(${c.d[0]}, ${c.d[1]}, ${c.d[2]}), gfx::with_alpha(gfx::rgb(${c.s[0]}, ${c.s[1]}, ${c.s[2]}), 255), a${i} as uint32);
    print("c${i}|" + to_string(gfx::red(v)) + "," + to_string(gfx::green(v)) + "," + to_string(gfx::blue(v)));
    a${i} += 1;
  }`).join('\n')}
}
`;

test('the C row blend and the Ruu blend agree on every alpha', (t) => {
  const cFile = join(dir, 'row.c');
  const cBin = join(dir, 'row');
  writeFileSync(cFile, C_SRC);
  const cc = spawnSync('cc', ['-O1', '-o', cBin, cFile, '-I' + ROOT, '-lm'], { encoding: 'utf8' });
  assert.equal(cc.status, 0, 'cc: ' + cc.stderr);

  const rFile = join(dir, 'blend.ruu');
  writeFileSync(rFile, RUU_SRC);
  const r = spawnSync(process.execPath, ['bin/ruu.js', 'run', rFile, '--cap=args', '--module-root=engine/gpu'],
    { encoding: 'utf8', cwd: ROOT, maxBuffer: 16 * 1024 * 1024 });
  assert.equal(r.status, 0, 'ruu run: ' + r.stdout + r.stderr);

  const c = spawnSync(cBin, [], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stderr);

  const cLines = c.stdout.split('\n').filter((l) => l.includes('|'));
  const rLines = r.stdout.split('\n').filter((l) => l.includes('|'));
  assert.equal(cLines.length, 256 * CASES.length, `C printed ${cLines.length} lines`);
  assert.equal(rLines.length, cLines.length, `Ruu printed ${rLines.length} lines`);
  const bad = [];
  for (let i = 0; i < cLines.length; i++) {
    if (cLines[i] !== rLines[i]) bad.push(`alpha ${i % 256}, case ${Math.floor(i / 256)}: C ${cLines[i]} vs Ruu ${rLines[i]}`);
  }
  assert.deepEqual(bad.slice(0, 5), [], `${bad.length} of ${cLines.length} alphas differ; first five above`);
  t.diagnostic(`${cLines.length} alphas compared, 0 differ`);
});
