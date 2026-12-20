// kit rtl inheritance: a direction set on a container governs the containers inside it.
//
// The device capture of the rtl tree was left-anchored: the root carried rtl=true and every card and
// row below it laid out left-to-right, so the balance label sat at the card's left padding edge
// (x=96) and the row label at the row's left edge (x=144). The fix makes layout_into set rtl on each
// child it mirrors, so the flag inherits the way `dir` does on the web.
//
// The probe prints the SAME tree twice, mirrored and not, so these assertions cannot pass on a tree
// that ignores direction: the ltr pass is the control and it must read the old values.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ZIG = process.env.RUU_ZIG;

test('kit rtl inherits into nested containers', { skip: !ZIG && 'needs RUU_ZIG' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'ruu-kitrtl-'));
  const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
  const src = new URL('./kit/text_default/rtl_rects.ruu', import.meta.url).pathname;
  const b = spawnSync('node', [ruu, 'build', src, '-o', join(d, 'p'), '--backend=llvm'], { env: { ...process.env, RUU_ZIG: ZIG } });
  assert.equal(b.status, 0, String(b.stdout) + String(b.stderr));
  const out = String(spawnSync(join(d, 'p', 'program')).stdout);
  const line = (dir, txt) => {
    const m = out.split('\n').find((l) => l.startsWith(dir + ' ') && l.endsWith('txt=' + txt));
    assert.ok(m, `no ${dir} line for ${txt}`);
    return Number(/ x=(-?\d+)/.exec(m)[1]);
  };
  // mirrored: the 178-wide label sits at the 984-wide card's right padding edge (1032 - 48 - 178)
  assert.equal(line('rtl', 'الرصيد الحالي'), 806);
  // and the row label starts at the row's right edge (984 - 48 - 59)
  assert.equal(line('rtl', 'قهوة'), 877);
  // control: the same tree without the flag keeps the old left-anchored rects
  assert.equal(line('ltr', 'الرصيد الحالي'), 96);
  assert.equal(line('ltr', 'قهوة'), 144);
});
