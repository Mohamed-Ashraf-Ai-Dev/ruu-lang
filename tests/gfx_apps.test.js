import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { compileFileToIr } from '../compiler/ir/run.js';
import { llvmInternals } from '../compiler/backend/llvm.js';

// The three example apps on gfx.ruu (calculator, todo list, drawing pad), each driven by a
// scripted session of pointer events and key codes. Interpreter and js must agree to the byte.
const dir = mkdtempSync(join(tmpdir(), 'ruu-apps-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');
const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

// THE PINNED VALUE IS A HASH OF THE RENDERED PIXELS, so it moves when the compositing moves - and it
// moved on 25 Dec, when the surface began compositing coverage in the encoded values it stores
// (tests/fixtures/browser_compositing_capture.json). Each value below is the interpreter's output on
// this tree, byte-identical to the js backend's, measured at b09a236d with the coverage series applied;
// the property this file exists for is that the two backends agree, and the pin is what notices when
// the picture changes at all.
const APPS = {
  calc: { checksum: '4195884223', log: ['12+30 -> 42', '*2 -> 84', '7/0 -> div by 0', '9*9 -> 81', '999999999*9 -> overflow', '81<+6 -> 14'] },
  todo: { checksum: '486613964', log: ['[-]buy milk [-]write Ruu [-]watch tv [-]call mom | left 4', '[-]buy milk [x]write Ruu [-]call mom | left 2, typing \'tidy desk\''] },
  pad: { checksum: '1281103554', log: ['after clear: strokes 0', 'strokes 3, color 3, brush 1'] },
};

for (const [name, want] of Object.entries(APPS)) {
  const file = `examples/gfx/${name}_app.ruu`;
  test(`${name} app: scripted session, same output on the interpreter and js`, () => {
    const a = run([RUU, 'run', '--cap=args', file]);
    assert.equal(a.status, 0, a.stderr);
    const lines = a.stdout.trim().split('\n');
    for (const l of want.log) assert.ok(lines.includes(l), `missing line: ${l}`);
    assert.equal(lines[lines.length - 1], `checksum ${want.checksum}`);
    const out = join(dir, name);
    assert.equal(run([RUU, 'build', '--cap=args', file, '--backend=js', `--out=${out}`]).status, 0);
    const prog = join(out, 'program.mjs');
    assert.equal(run([prog]).stdout, a.stdout);
    const pa = run([RUU, 'run', '--cap=args', file, '--', 'ppm']).stdout;
    assert.equal(pa, run([prog, 'ppm']).stdout);
    assert.deepEqual(pa.split('\n').slice(0, 3), ['P3', '240 320', '255']);
  });
  test(`${name} app: the llvm/wasm generator accepts it`, () => {
    const { optimized } = compileFileToIr(file);
    assert.doesNotThrow(() => new llvmInternals.Generator(optimized.env, {}).program(optimized.program));
  });
}
