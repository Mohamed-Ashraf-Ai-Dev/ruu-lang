// A RENDER OF A BINDING IS A READ OF IT - for the types whose to_string builds its own block, and
// only those. The binding's exit free used to be withheld for every type alike, because the proofs
// that decide it run before types are resolved and could not tell a render that reads the value from
// a render that hands the value's own pointer back.
//
// THE THREE THAT ARE NOT A READ. `to_string(s)` on a string emits no call at all - toStringOf ends
// with `if (v.lty === 'ptr') return v` - so the result IS the argument's block; a secure_id is the
// same pointer by the same ladder; and ruu_rt_opt_tos returns `elem(o)` for a present optional, so an
// opt<string> render is the OPTION'S OWN buffer. Freeing the binding under any of those would leave
// the result dangling, or double-free it when the result is freed. They keep the veto, and their rows
// below would go red if someone lifted it for them too.
//
// AND WHAT THIS DOES NOT CLOSE, asserted so it cannot be read as closed: an enum's remaining block,
// a Vec's, and an array binding, which leaks with no render at all. Those are separate rules at the
// same site, and pinning their numbers here is the difference between a patch and a claim.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZIG = process.env.RUU_ZIG;
const dir = mkdtempSync(join(tmpdir(), 'ruu-render-free-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const digits = (n) => { let t = 0; for (let i = 0; i < n; i++) t += String(i).length; return t; };

// blocksPer/bytesPer are the slope between n=2,000 and n=4,000. A row with 0/0 is a shape this patch
// closes; a row that still leaks says so with its number.
const ROWS = [
  { f: 'render_struct_1', ans: (n) => `done ${n} ${10 * n}`, blocksPer: 0, bytesPer: 0, note: 'struct with one field: was 1.00 block / 8.00 B a call' },
  { f: 'render_struct_2', ans: (n) => `done ${n} ${16 * n}`, blocksPer: 0, bytesPer: 0, note: 'two fields: was 1.00 / 16.00' },
  { f: 'render_struct_3', ans: (n) => `done ${n} ${22 * n}`, blocksPer: 0, bytesPer: 0, note: 'three fields: was 1.00 / 24.00' },
  { f: 'render_tuple', ans: (n) => `done ${n} ${6 * n}`, blocksPer: 0, bytesPer: 0, note: '(7, 8) rendered: was 1.00 / 16.00' },
  { f: 'render_enum', ans: (n) => `done ${n} ${4 * n}`, blocksPer: 1, bytesPer: 8, note: 'E::A rendered: was 2.00 / 16.00 - the box is freed now, the remaining 8 B is not this patch' },
  { f: 'render_vec', ans: (n) => `done ${n} ${3 * n}`, blocksPer: 5, bytesPer: 13, note: 'a one-element Vec rendered: was 7.00 / 101.00 - improved, not closed' },
  { f: 'render_array', ans: (n) => `done ${n} ${9 * n}`, blocksPer: 1, bytesPer: 24, note: '[1,2,3] rendered: unchanged, and it leaks with no render at all - a different defect' },
  { f: 'render_string', ans: (n) => `done ${n} ${digits(n)}`, blocksPer: 1, bytesPer: 5, note: 'THE STRING: the render is the identity, so the veto stays - this row going to 0/0 would be the bug' },
  { f: 'render_opt_string', ans: (n) => `done ${n} ${digits(n)}`, blocksPer: 2, bytesPer: 13, note: 'THE OPT OF A STRING: ruu_rt_opt_tos returns elem(o), the option\'s own buffer, so the veto stays' },
  { f: 'bind_owned_control', ans: (n) => `done ${n} ${digits(n)}`, blocksPer: 1, bytesPer: 5, note: 'CONTROL: a binding whose string field was built by a call - the block is freed, the field buffer is not, and this patch must not change it' },
];

test('a render is a read for the types that build a block, and not for the ones that do not', { skip: !ZIG && 'RUU_ZIG is unset', timeout: 900000 }, () => {
  const so = join(dir, 'mtrack.so');
  const cc = spawnSync('cc', ['-shared', '-fPIC', '-O2', '-o', so, join(root, 'tools/leak/mtrack_live.c'), '-ldl'], { encoding: 'utf8' });
  assert.equal(cc.status, 0, cc.stdout + cc.stderr);

  for (const row of ROWS) {
    const src = join(root, 'tests/fixtures/render_binding_free', `${row.f}.ruu`);
    const out = join(dir, row.f);
    const b = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', src, '--backend=llvm', '--cap=args', `--out=${out}`], { encoding: 'utf8' });
    assert.equal(b.status, 0, `${row.f} build: ${(b.stdout ?? '')}${(b.stderr ?? '')}`.split('\n').slice(0, 3).join(' '));
    const at = (n) => {
      const r = spawnSync(join(out, 'program'), [String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
      assert.equal(r.status, 0, `${row.f} n=${n} exited ${r.status}: ${r.stdout}${r.stderr}`);
      assert.equal(r.stdout.trim(), row.ans(n), `${row.f} n=${n}: the printed answer changed`);
      const m = /LIVE total=(\d+) bytes=(\d+)/.exec(r.stderr);
      assert.ok(m, `${row.f} n=${n}: no counter line: ${r.stderr}`);
      return { blocks: Number(m[1]), bytes: Number(m[2]) };
    };
    const a = at(2000), c = at(4000);
    const blocksPer = (c.blocks - a.blocks) / 2000, bytesPer = (c.bytes - a.bytes) / 2000;
    assert.equal(blocksPer, row.blocksPer, `${row.f}: ${blocksPer} blocks an iteration, expected ${row.blocksPer} (${row.note})`);
    assert.equal(bytesPer, row.bytesPer, `${row.f}: ${bytesPer} B an iteration, expected ${row.bytesPer} (${row.note})`);
  }
});
