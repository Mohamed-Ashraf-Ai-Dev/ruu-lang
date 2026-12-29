import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostShim } from './_shim.js';
import { LIGHT, srgbToLinearInt } from './helpers/ink.js';

// THE TWO COPIES OF THE INK DECODE MUST AGREE.
//
// Ink is measured in linear light, and the decode exists twice because the probes run on two sides:
// tests/helpers/ink.ruu for the Ruu probes, tests/helpers/ink.js for the JS ones. A copy that drifts
// is exactly how a measurement starts reporting per cent of ink as missing, so this builds the Ruu
// copy and holds every byte of it to the JS copy.
//
// The bound is 1 in LIGHT (one millionth of full light): the two are the same curve evaluated by two
// floating-point libraries, so the last digit of the scaled value may differ by one, and nothing
// larger is rounding.
const zig = process.env.RUU_ZIG;
const shim = hostShim();
const dir = mkdtempSync(join(tmpdir(), 'ruu-ink-light-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

test('the Ruu ink decode and the JS ink decode are the same curve on all 256 bytes',
  { skip: !zig || !shim ? 'no zig to build the host shim' : false }, () => {
    const out = join(dir, 'build');
    const b = spawnSync('node', ['bin/ruu.js', 'build', 'tests/helpers/ink_light.ruu', '--backend=llvm',
      `--link=${shim}`, '--android-gfx', '--cap=env', '--module-root=compiler/stdruu',
      '--module-root=engine/gpu', '--module-root=tests/helpers', `--out=${out}`],
      { encoding: 'utf8', env: process.env });
    assert.equal(b.status, 0, b.stderr);
    const r = spawnSync(join(out, 'program'), [], { encoding: 'utf8', timeout: 60000, env: process.env });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const seen = new Map();
    let scale = null;
    for (const line of r.stdout.trim().split('\n')) {
      const f = {};
      for (const kv of line.trim().split(' ').slice(1)) {
        const i = kv.indexOf('=');
        if (i > 0) f[kv.slice(0, i)] = kv.slice(i + 1);
      }
      if (f.light !== undefined) scale = Number(f.light);
      else if (f.v !== undefined) seen.set(Number(f.v), Number(f.lin));
    }
    assert.equal(scale, LIGHT, 'the Ruu helper scales light by the same LIGHT as the JS one');
    assert.equal(seen.size, 256, 'the probe printed a row for every byte: ' + r.stdout);
    const bad = [];
    for (let v = 0; v <= 255; v++) {
      const want = srgbToLinearInt(v);
      const got = seen.get(v);
      if (Math.abs(got - want) > 1) bad.push(`byte ${v}: ruu ${got}, js ${want}`);
    }
    assert.deepEqual(bad, [], 'the two ink decodes disagree by more than one millionth of full light:\n  ' + bad.join('\n  '));
  });
