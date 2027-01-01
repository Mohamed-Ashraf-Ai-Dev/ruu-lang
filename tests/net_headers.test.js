// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The header block a request may carry, and the four things it may not: a line that is not a
// header, a control character inside one, and a value for Host, Content-Length or Connection - the
// three headers that decide how the request is framed and read. Every refusal names the code
// net::bad_header, on every backend that has a socket, so a program reads the same failure
// whichever one ran it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { getBackend } from '../compiler/backend/index.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-net-headers-'));
test.after(() => rmSync(dir, { force: true, recursive: true }));

// Each case posts to a port nothing is listening on: the refusal has to happen before the connect,
// so the error code proves the header was refused rather than the connection failing.
const CASES = [
  ['not a header', 'no-colon-here'],
  ['empty line', 'a: 1\n\nb: 2'],
  ['control character', 'a: 1\u0007b'],
  ['host override', 'Host: evil.example'],
  ['content-length override', 'content-length: 999'],
  ['connection override', 'Connection: keep-alive'],
];

const program = join(dir, 'main.ruu');
writeFileSync(program, [
  'import http;',
  '',
  'fn try(label: string, headers: string) {',
  '  match http::post_headers("http://127.0.0.1:1/x", "body", headers, 5000) {',
  '    Ok(r) => { print(label + " ok " + to_string(r.status)); },',
  '    Err(e) => { print(label + " " + e.code); },',
  '  }',
  '}',
  '',
  'fn main() {',
  ...CASES.map(([label, h]) => `  try("${label}", "${h.replace(/\n/g, '\\n').replace(/\u0007/g, '\\u{7}')}");`),
  '}',
  '',
].join('\n'));

const EXPECTED = CASES.map(([label]) => `${label} net::bad_header`).join('\n');

function run(exe, args, cwd) {
  const p = spawnSync(exe, args, { cwd, encoding: 'utf8', timeout: 110000 });
  return { status: p.status, out: `${p.stdout ?? ''}${p.stderr ?? ''}`.trim() };
}

for (const b of ['interp', 'js', 'llvm']) {
  const available = b === 'interp' ? { ok: true } : getBackend(b).available();
  const skip = !available.ok && available.reason;
  test(`a header block is refused by name on ${b}`, { skip }, () => {
    let r;
    if (b === 'interp') {
      r = run(process.execPath, [resolve('bin/ruu.js'), 'run', program, '--net-allow=127.0.0.1'], dir);
    } else {
      const out = join(dir, b);
      const built = run(process.execPath, [resolve('bin/ruu.js'), 'build', program, `--backend=${b}`, `--out=${out}`, '--net-allow=127.0.0.1'], dir);
      assert.equal(built.status, 0, built.out);
      r = b === 'llvm' ? run(join(out, 'program'), [], dir) : run(process.execPath, [join(out, 'program.mjs')], dir);
    }
    assert.equal(r.status, 0, r.out);
    assert.equal(r.out, EXPECTED);
  });
}
