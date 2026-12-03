// reactive.ruu (signals, effects, owners, flush) gives the same output on the js and wasm backends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
const dir = mkdtempSync(join(tmpdir(), 'ruu-reactive-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const cli = new URL('../../bin/ruu.js', import.meta.url).pathname;
const src = `import reactive;
var a: uint64 = 0;
var runs: int32 = 0;
var inner: int32 = 0;
fn main() {
  a = reactive::signal();
  let b = reactive::signal();
  reactive::effect(|| {
    reactive::read(a);
    runs += 1;
    reactive::effect(|| { reactive::read(b); inner += 1; });
    reactive::cleanup(|| { print("cleanup"); });
  });
  print("runs " + to_string(runs) + " inner " + to_string(inner));
  reactive::write(a); reactive::write(a); reactive::write(b);
  reactive::flush();
  print("runs " + to_string(runs) + " inner " + to_string(inner));
  reactive::untrack(|| { reactive::read(a); });
  reactive::write(a);
  reactive::flush();
  print("runs " + to_string(runs) + " inner " + to_string(inner));
}`;
const H = 'rx_schedule:f=>queueMicrotask(f),rx_guard:f=>f(),rx_report:m=>process.stderr.write(m)';
const expected = 'runs 1 inner 1\ncleanup\nruns 2 inner 2\ncleanup\nruns 3 inner 3\n';
for (const backend of ['js', 'wasm']) {
  test(`reactive core on ${backend}`, (t) => {
    const file = join(dir, `p-${backend}.ruu`), out = join(dir, `o-${backend}`);
    writeFileSync(file, src);
    const b = spawnSync(process.execPath, [cli, 'build', file, `--backend=${backend}`, `--out=${out}`], { encoding: 'utf8', timeout: 90000 });
    if (backend === 'wasm' && b.status !== 0 && /zig/.test(b.stderr + b.stdout)) return t.skip('no zig');
    assert.equal(b.status, 0, b.stderr);
    let r;
    if (backend === 'js') {
      writeFileSync(join(out, 'host.mjs'), `globalThis.ruuHost={out:s=>process.stdout.write(s),err:s=>process.stderr.write(s),exit:c=>{process.exitCode=c;},${H}};await import("./program.mjs");`);
      r = spawnSync(process.execPath, [join(out, 'host.mjs')], { encoding: 'utf8' });
    } else {
      writeFileSync(join(out, 'host.mjs'), `export default {${H}};`);
      r = spawnSync(process.execPath, [join(out, 'program.mjs')], { encoding: 'utf8' });
    }
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, expected);
  });
}
