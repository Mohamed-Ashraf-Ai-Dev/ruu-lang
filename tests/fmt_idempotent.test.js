import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { cases, reportCases } from './helpers/cases.js';

// `ruu fmt f && ruu fmt --check f` has to be clean, for every example: a formatter that is
// not idempotent turns one run into a diff and the next run into another one.
const dir = mkdtempSync(join(tmpdir(), 'ruu-fmt-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const ruu = (args) => spawnSync(process.execPath, ['bin/ruu.js', ...args], { encoding: 'utf8' });

test('fmt is idempotent and --check agrees, for every example', () => {
  const exDir = join(process.cwd(), 'examples');
  // The loop's own length is the count this suite reports: an examples directory that came back empty
  // used to make this suite pass having formatted nothing.
  const examples = cases('fmt_idempotent', readdirSync(exDir).filter((f) => f.endsWith('.ruu')));
  for (const name of examples) {
    const once = join(dir, `once-${name}`);
    copyFileSync(join(exDir, name), once);
    assert.equal(ruu(['fmt', once]).status, 0, `${name}: fmt runs`);
    const first = readFileSync(once, 'utf8');
    assert.equal(ruu(['fmt', once]).status, 0, `${name}: fmt runs twice`);
    assert.equal(readFileSync(once, 'utf8'), first, `${name}: a second fmt changes nothing`);
    assert.equal(ruu(['fmt', once, '--check']).status, 0, `${name}: --check is clean after fmt`);
  }
});

test('fmt leaves a file that is already formatted byte-identical', () => {
  const p = join(dir, 'clean.ruu');
  const src = 'fn main() {\n  print(to_string(1));\n}\n';
  writeFileSync(p, src);
  assert.equal(ruu(['fmt', p]).status, 0);
  assert.equal(readFileSync(p, 'utf8'), src);
});

test('fmt preserves multiline string bytes and output, including interpolation',()=>{
 const p=join(dir,'multiline.ruu');
 const src='fn main() {\nlet n=7;\nlet text="first  \nsecond\n  third {n}\n\nlast  ";\nprint(text);\nprint("nested {len("a\nb")}\nend");\n}\n';
 writeFileSync(p,src);
 const before=ruu(['run',p]);assert.equal(before.status,0,before.stderr);
 assert.equal(ruu(['fmt',p]).status,0);
 const once=readFileSync(p,'utf8');
 assert.ok(once.includes('"first  \nsecond\n  third {n}\n\nlast  "'));
 const after=ruu(['run',p]);assert.equal(after.status,0,after.stderr);assert.equal(after.stdout,before.stdout);
 assert.equal(ruu(['fmt',p]).status,0);assert.equal(readFileSync(p,'utf8'),once);
 assert.equal(ruu(['fmt',p,'--check']).status,0);
});
test('fmt handles multiple inputs and --check reports every dirty file',()=>{
 const a=join(dir,'multi-a.ruu'),b=join(dir,'multi-b.ruu');
 writeFileSync(a,'fn main() {\nprint("a");\n}\n');writeFileSync(b,'fn main() {\nprint("b");\n}\n');
 const check=ruu(['fmt','--check',a,b]);assert.equal(check.status,1);assert.ok(check.stderr.includes(a));assert.ok(check.stderr.includes(b));
 assert.equal(ruu(['fmt',a,b]).status,0);
 assert.equal(ruu(['fmt',a,b,'--check']).status,0);
 assert.ok(readFileSync(a,'utf8').includes('  print'));assert.ok(readFileSync(b,'utf8').includes('  print'));
});
test('multi-file fmt validates all inputs before writing any of them',()=>{
 const a=join(dir,'staged-a.ruu'),b=join(dir,'staged-b.ruu');
 const original='fn main() {\nprint("a");\n}\n';writeFileSync(a,original);writeFileSync(b,'fn main() {print("unterminated);');
 const r=ruu(['fmt',a,b]);assert.equal(r.status,1);assert.equal(readFileSync(a,'utf8'),original);assert.ok(r.stderr.includes(b));
});
test.after(() => reportCases('fmt_idempotent'));
