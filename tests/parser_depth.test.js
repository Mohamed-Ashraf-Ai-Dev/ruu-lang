import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse, ParseError } from '../compiler/parser/parser.js';

const dir = mkdtempSync(join(tmpdir(), 'ruu-depth-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const cli = new URL('../bin/ruu.js', import.meta.url).pathname;
const expr = value => `fn main(){ let x = ${value}; }`;
const cases = {
  unary: expr('-'.repeat(2000) + '1'),
  coalesce: expr('none' + '??none'.repeat(2000)),
  assignment: expr('x='.repeat(2000) + '1'),
  pattern: 'fn main(){match none {' + 'some('.repeat(2000) + 'x' + ')'.repeat(2000) + ' => {}}}',
  parens: expr('('.repeat(2000) + '1' + ')'.repeat(2000)),
};
for (const [name, source] of Object.entries(cases)) {
  test(`deep ${name} gives a located parser diagnostic, not a stack error`, () => {
    assert.throws(() => parse(source), error => error instanceof ParseError && error.line === 1 && error.col > 0 && /expression nested too deeply/.test(error.message));
    const file = join(dir, name + '.ruu');
    writeFileSync(file, source);
    for (const command of ['check', 'run']) {
      const result = spawnSync(process.execPath, [cli, command, file], { encoding: 'utf8' });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /:1:\d+: error\[E\d+\]: expression nested too deeply/);
      assert.doesNotMatch(result.stderr, /internal error|Maximum call stack|RangeError/);
    }
  });
}
test('ordinary expression chains remain usable', () => {
  assert.doesNotThrow(() => parse(expr('1' + '+1'.repeat(50))));
  assert.doesNotThrow(() => parse(expr('-'.repeat(50) + '1')));
  assert.doesNotThrow(() => parse(expr('('.repeat(10) + '1' + ')'.repeat(10))));
});

test('flat binary and postfix chains are not expression nesting',()=>{
 assert.doesNotThrow(()=>parse(expr('1'+'+1'.repeat(9999))));
 assert.doesNotThrow(()=>parse(expr('x'+'.field'.repeat(9999))));
});
test('million-level delimiter nesting fails with a located diagnostic',()=>{
 assert.throws(()=>parse(expr('('.repeat(1000000)+'1'+')'.repeat(1000000))),e=>e instanceof ParseError&&/expression nested too deeply/.test(e.message));
});
