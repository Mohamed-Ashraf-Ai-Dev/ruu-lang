import test from 'node:test';
import assert from 'node:assert/strict';
import { checkSource } from '../compiler/semantic/checker.js';
const setup = 'var v:Vec<int64> =Vec::new();v.push(1);';
for (const [name, source] of Object.entries({
  parameter: 'fn show(v:&Vec<int64>)->string{return to_string(v);}fn main(){'+setup+'print(show(&v));}',
  local: 'fn main(){'+setup+'let r=&v;print(to_string(r));}',
  interpolation: 'fn main(){'+setup+'let r=&v;print("vec {r}");}',
  tuple: 'fn main(){'+setup+'let r=&v;print(to_string((r,1)));}',
})) test(`borrowed Vec string conversion is a located type error: ${name}`, () => {
  const errors = checkSource(source).diagnostics.filter(d => d.severity === 'error');
  assert.ok(errors.some(d => d.code === 'E0200' && /borrowed Vec/.test(d.message) && d.line === 1 && d.col > 0), JSON.stringify(errors));
});
test('ordinary scalar formatting remains accepted', () => {
  assert.deepEqual(checkSource('fn main(){print(to_string(2));}').diagnostics.filter(d=>d.severity==='error'), []);
});
