// A call this backend cannot run is a BUILD error, not a program that compiles and dies.
//
// Before this, 66 std functions compiled on the js backend and then failed at run time with "needs
// the llvm backend": the worst shape a library call can have, because it looks like it works until it
// is run, and a program that checks its build is told nothing. Each case here is a program the
// PROGRAM writes - the same families reached through a stdruu module (sqlite.ruu wraps sql::,
// zip.ruu wraps the archive half of mz::) keep their run-time answer, because the module is compiled
// whole and refusing there would make `import zip;` fail for a program that only wanted gzip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-refuse-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const build = (backend, src, name) => {
  const f = join(dir, `${name}.ruu`);
  writeFileSync(f, src);
  return spawnSync(process.execPath, [ruu, 'build', `--backend=${backend}`, `--out=${join(dir, `${name}-${backend}`)}`, f], { encoding: 'utf8', timeout: 240000 });
};

// One representative per family, each with the sentence the run time used to say.
const CASES = [
  ['sql::libversion', 'fn main() { print(sql::libversion()); }', /SQLite is a native library/],
  ['text::font_load', 'fn main() { let f = text::font_load(binary::zero(0)); }', /FreeType, HarfBuzz and SheenBidi/],
  ['sdl3::init', 'fn main() { print(to_string(sdl3::init())); }', /needs the llvm backend on the host/],
  ['rx::groups', 'fn main() { let g = rx::groups(0); }', /PCRE2 is a native library/],
  ['img::decode', 'fn main() { let h = img::decode(binary::zero(0)); }', /stb_image is a native library/],
  ['mz::count', 'fn main() { let c = mz::count(0); }', /miniz's central-directory reader/],
  ['net::tcp_close', 'fn main() { print(to_string(net::tcp_close(1))); }', /interactive sockets are native there/],
];

for (const [name, src, why] of CASES) {
  test(`${name} is refused at build on the js backend, not at run time`, () => {
    const r = build('js', src, name.replace('::', '-'));
    assert.notEqual(r.status, 0, `${name} compiled on js: it will fail at run time instead`);
    assert.match(r.stderr, /E-BACKEND/, 'the refusal is a located build error');
    assert.match(r.stderr, why, 'the message names the reason');
    assert.match(r.stderr, new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'the message names the function');
  });
}

test('a stdruu module that wraps a refused family still builds on js', () => {
  // `import zip;` compiles the whole module, including its archive half. A program that only wants
  // the stream functions must still build, and the archive calls it does not make must not be refused
  // on its behalf.
  const src = `import zip;\nfn main() { let g = zip::gzip(binary::from_utf8("abc")); }`;
  const r = build('js', src, 'zip-crc32');
  assert.equal(r.status, 0, r.stderr);
});

test('the interpreter still answers a named error rather than a trap with no code', () => {
  // The interpreter IS the run, so its answer is the run-time one; what it must not do is answer
  // success for an operation it cannot perform (net::tcp_close and net::ws_close used to return 0).
  const f = join(dir, 'interp.ruu');
  writeFileSync(f, 'fn main() { print(to_string(net::tcp_close(1))); }');
  const r = spawnSync(process.execPath, [ruu, 'run', f], { encoding: 'utf8', timeout: 120000 });
  assert.notEqual(r.status, 0);
  assert.match(`${r.stdout}${r.stderr}`, /net::unsupported_backend/);
});
