import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// build_over takes the faces as data, which is the only way the ORDER can be tested on a host with
// no /system/fonts. Plex has no Arabic and Amiri does, so [Plex, Amiri] is the chain that tells a
// real selection from an implementation that takes chain[0] twice: the positive test below passes
// either way, and the rtlface assertion is the one that fails for it.
const ZIG = process.env.RUU_ZIG;
const dir = mkdtempSync(join(tmpdir(), 'ruu-kitfont-chain-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

// The host shim is RUU_SHIMENV: that is the name ci.yml exports to the test lanes (lines 165, 524,
// 1218, 1844) and the name the sibling suites that link this shim already read. This guard used to
// read RUU_SHIM, which no job sets, so the suite skipped in CI and the lane's skip gate failed the
// lane - a check that could not run and did not say so. When the variable is unset the shim is
// built from fb/shim_env.c with the same zig the llvm backend uses, so the suite runs wherever zig
// does instead of skipping.
function shimLib() {
  if (process.env.RUU_SHIMENV && existsSync(process.env.RUU_SHIMENV)) return process.env.RUU_SHIMENV;
  const o = join(dir, 'shim_env.o');
  const r = spawnSync(ZIG, ['cc', '-O2', '-c', join(process.cwd(), 'fb', 'shim_env.c'), '-o', o], { encoding: 'utf8' });
  assert.equal(r.status, 0, 'building fb/shim_env.c: ' + r.stderr);
  return o;
}
const RUU = join(process.cwd(), 'bin', 'ruu.js');

function run() {
  const build = spawnSync(process.execPath, [RUU, 'build', 'tests/kitfont_chain/main.ruu',
    '--backend=llvm', '--link=' + shimLib(), '--cap=env',
    '--module-root=compiler/stdruu', '--module-root=examples/apkraf', '--module-root=engine/gpu',
    '--out=' + dir], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const r = spawnSync(join(dir, 'program'), [], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = {};
  for (const line of r.stdout.trim().split('\n')) {
    const parts = line.split(/\s+/);
    let group = parts.shift();
    // a line with no group is "key=value": itemized=0,1,0
    const g = group.indexOf('=');
    if (g > 0 && parts.length === 0) { out[group.slice(0, g)] = group.slice(g + 1); continue; }
    for (const token of parts) {
      const i = token.indexOf('=');
      if (i > 0) out[group + '.' + token.slice(0, i)] = token.slice(i + 1);
    }
  }
  return out;
}

test('build_over selects by capability, and an empty chain is a state the caller can see', (t) => {
  if (!ZIG) return t.skip('set RUU_ZIG to a zig binary directory');
  const o = run();
  // [Plex, Amiri]
  assert.equal(o['both.ok'], 'true');
  assert.equal(o['both.rtl'], 'true');
  assert.equal(o['both.app'], '2');
  assert.equal(o['both.primary'], o['both.plex'], 'the primary face is chain[0]');
  // THE NEGATIVE: Plex has no Arabic, so an implementation that took chain[0] for both faces
  // would put Plex here and this is the assertion that fails.
  assert.equal(o['both.rtlface'], o['both.amiri'], 'the RTL face is the second face, chosen by capability');
  assert.notEqual(o['both.rtlface'], o['both.primary'], 'the RTL face is not the primary face');
  // [Plex] alone: a face, no Arabic
  assert.equal(o['plex.ok'], 'true');
  assert.equal(o['plex.rtl'], 'false');
  assert.equal(o['plex.app'], '1');
  // [] : ok=false, and it does not reach for an embedded face
  assert.equal(o['none.ok'], 'false');
  assert.equal(o['none.app'], '0');
  // a Latin-Arabic-Latin string itemizes as 0,1,0 through this chain: the mis-index check
  assert.equal(o['itemized'], '0,1,0');
});
