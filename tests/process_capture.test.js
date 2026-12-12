// proc::run_output: a child's two streams and its exit code, with a deadline that kills.
//
// The kill is the part worth testing hardest, and it is tested by its effect rather than by asking
// the call whether it thinks it killed something: the child is told to write a file two seconds
// after it starts, the deadline is 200 ms, and the test waits past those two seconds and asserts the
// file is not there. A timeout that returned while leaving the child running would leave the file
// behind, which is the hang this call exists to prevent wearing a different name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { llvmInternals } from '../compiler/backend/llvm.js';

const ZIG = (() => { try { return llvmInternals.findZig(); } catch { return null; } })();
const ruu = new URL('../bin/ruu.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'ruu-proc-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const env = { ...process.env, ...(ZIG ? { RUU_ZIG: ZIG } : {}) };

const run = (cmd, args) => new Promise((resolve) => {
  const p = spawn(cmd, args, { env });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (status) => resolve({ status, stdout: out, stderr: err }));
});

const marker = join(dir, 'marker.txt');

// A Vec<string>, built the way a program builds one: an array literal is a different type and the
// call takes the Vec.
const argv = (items) => `var a: Vec<string> = Vec::new(); ${items.map((i) => `a.push(${i});`).join(' ')}`;

const SHOW = `  match CALL {
    Ok(r) => { print("code " + to_string(r.code)); print("out " + r.out); print("err " + r.err) }
    Err(e) => { print("err " + e.code) }
  }`;

const program = (name, prelude, call) => {
  const f = join(dir, `${name}.ruu`);
  writeFileSync(f, `import proc;\nfn main() {\n  ${prelude}\n${SHOW.replace('CALL', call)}\n}\n`);
  return f;
};

const cases = [
  {
    name: 'streams-and-code',
    // The streams stay apart: a merged capture would print the same lines only if the child wrote
    // them in this order to one stream, which it does not have to.
    src: program('streams', argv(['"sh"', '"-c"', '"echo hi; echo oops 1>&2; exit 3"']), 'proc::run_output(a)'),
    expected: 'code 3\nout hi\n\nerr oops\n\n',
  },
  {
    name: 'timeout-kills',
    src: program('kill', argv(['"sh"', '"-c"', `"sleep 2; echo late > ${marker}"`]), 'proc::run_output_ms(a, 200)'),
    expected: 'err process::timeout\n',
    after: async () => {
      await new Promise((r) => setTimeout(r, 2400));
      assert.equal(existsSync(marker), false, 'the child survived the deadline: a timeout that does not kill is the hang with a nicer name');
    },
  },
  {
    name: 'missing-program',
    src: program('missing', argv(['"definitely-not-a-program-xyz"']), 'proc::run_output(a)'),
    expected: 'err process::not_found\n',
  },
  {
    name: 'empty-argv',
    src: program('empty', 'var a: Vec<string> = Vec::new();', 'proc::run_output(a)'),
    expected: 'err std::bad_arg\n',
  },
  {
    name: 'wait-out-of-range',
    src: program('range', argv(['"sh"', '"-c"', '"true"']), 'proc::run_output_ms(a, 700000)'),
    expected: 'err std::bad_arg\n',
  },
  {
    name: 'large-output-drains',
    // 200 KB down each pipe. A capture that drains one stream to its end before touching the other
    // deadlocks here, because the child blocks writing the stream nobody is reading. The lengths are
    // printed rather than the bytes: a 200 KB line in the test's own output would be unreadable and
    // the number is the assertion.
    src: (() => {
      const f = join(dir, 'large.ruu');
      writeFileSync(f, `import proc;\nfn main() {\n  ${argv(['"sh"', '"-c"', '"yes a | head -c 200000; yes b | head -c 200000 1>&2"'])}\n  match proc::run_output(a) {\n    Ok(r) => { print("code " + to_string(r.code)); print("olen " + to_string(string::byte_len(r.out))); print("elen " + to_string(string::byte_len(r.err))) }\n    Err(e) => { print("err " + e.code) }\n  }\n}\n`);
      return f;
    })(),
    expected: 'code 0\nolen 200000\nelen 200000\n',
  },
];

for (const c of cases) {
  for (const backend of ['interp', 'js', 'llvm']) {
    test(`${backend}: ${c.name}`, { skip: backend === 'llvm' && !ZIG ? 'needs RUU_ZIG' : false }, async () => {
      let cmd, args;
      if (backend === 'interp') { cmd = process.execPath; args = [ruu, 'run', '--cap=spawn', c.src]; }
      else {
        const out = join(dir, `${backend}-${c.name}`);
        const b = await run(process.execPath, [ruu, 'build', `--backend=${backend}`, '--cap=spawn', `--out=${out}`, c.src]);
        assert.equal(b.status, 0, (b.stdout + b.stderr).slice(-800));
        if (backend === 'js') { cmd = process.execPath; args = [join(out, 'program.mjs')]; }
        else { cmd = join(out, 'program'); args = []; }
      }
      const r = await run(cmd, args);
      assert.equal(r.status, 0, r.stderr);
      if (c.check) c.check(r.stdout);
      else assert.equal(r.stdout, c.expected);
      if (c.after) await c.after();
    });
  }
}
