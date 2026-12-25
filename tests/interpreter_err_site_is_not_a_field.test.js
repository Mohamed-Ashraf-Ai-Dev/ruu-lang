import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// THE RAISING SITE IS NOT A FIELD OF THE ERROR, AND THAT IS THE WHOLE POINT OF IT.
//
// `ruu run` now prints the site an unhandled Err was raised at, the way a trap prints one. The site
// is carried on the wrapper with Object.defineProperty and enumerable: false, because struct
// equality iterates the fields: a site in `f` would make two StdErrors that compare equal today
// compare unequal, and it would grow a field the language does not have.
//
// Nothing held that property before this file. It is a property no other test can see - the pinned
// stderr lines assert what is PRINTED, and a site promoted to a field would leave every one of them
// green while every user program that compares two Results silently changed behaviour.
//
// Two assertions, and they are the two failure modes:
//   1. two Errs from the same stdlib failure at two DIFFERENT call sites compare equal, both ways.
//      Different sites are the point: if the site were a field, the two would differ in it.
//   2. the fields the program can see are exactly { code, message }. `to_string` renders the field
//      set, so a promoted `site` appears here the moment it is promoted.
//
// Both were seen failing before they were trusted, and the mutation that fails them is the one that
// matters: putting the site IN `f` - `r.vals[0].f.site = ...` in compiler/interpreter/interpreter.js -
// makes test 1 read `equal false` / `reverse false` and test 2 render
// `StdError { code: ..., message: ..., site: ... }`. Reverted, both are green again.
//
// ONE MUTATION THAT DID NOT MOVE THEM, recorded because it corrects the reason in the commit that
// introduced the site: flipping `enumerable: false` to `true` on the same defineProperty leaves both
// tests green. Struct equality and `to_string` read the fields object `f`, not the wrapper's own
// properties, so what protects the property is WHERE the site lives, not whether it is enumerable.
// The guard is "not in f", and that is what these two assertions hold.

const dir = mkdtempSync(join(tmpdir(), 'ruu-err-site-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const RUU = join(process.cwd(), 'bin', 'ruu.js');

function runProgram(src, name) {
  const p = join(dir, name);
  writeFileSync(p, src);
  const r = spawnSync(process.execPath, [RUU, 'run', p], { encoding: 'utf8' });
  assert.equal(r.status, 0, `the program runs: ${r.stderr}`);
  return r.stdout.trim().split('\n');
}

// The two calls are on different lines, so their sites differ by line as well as by column, and
// the SECOND is inside a function so the columns differ too - which is the case a field would expose
// most obviously. The input is the same "x" for both, because two failures with different messages
// differ for a reason that has nothing to do with the site and would hide the question.
const TWO_SITES = `fn twice() -> Result<int64> { return string::parse_int("x"); }
fn main() {
  let a = string::parse_int("x");
  let b = twice();
  match a {
    Ok(n) => { print("a ok " + to_string(n)); }
    Err(e) => {
      match b {
        Ok(m) => { print("b ok " + to_string(m)); }
        Err(f) => {
          print("equal " + to_string(e == f));
          print("reverse " + to_string(f == e));
        }
      }
    }
  }
}`;

test('two Errs raised at different sites compare equal, in both directions', () => {
  const out = runProgram(TWO_SITES, 'two.ruu');
  assert.deepEqual(out, ['equal true', 'reverse true'], out.join(' | '));
});

test('the fields the program can see are exactly code and message, so no site was promoted', () => {
  const out = runProgram(`fn main() {
  match string::parse_int("x") {
    Ok(n) => { print("ok " + to_string(n)); }
    Err(e) => { print(to_string(e)); }
  }
}`, 'fields.ruu');
  assert.equal(out.length, 1, out.join(' | '));
  assert.match(out[0], /^StdError \{ code: std::bad_number, message: "x" is not an integer \}$/, out[0]);
  assert.doesNotMatch(out[0], /site/, out[0]);
});
