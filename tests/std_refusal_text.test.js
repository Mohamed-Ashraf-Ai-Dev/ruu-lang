// ONE SENTENCE PER MODULE, and this is what keeps it one.
//
// Each std module exports UNAVAILABLE_REASON and builds its run-time refusal from it; the compiler's
// build refusal reads the same string through compiler/backend/std_refusals.js. This test compares
// the two ends for every function in the table: the message the module produces must CONTAIN the
// table's reason byte for byte. Not "both mention the backend" - the exact sentence, because a
// drift between them is how a program gets told two different things about the same call.
import test from 'node:test';
import assert from 'node:assert/strict';
import { STD_REFUSALS } from '../compiler/backend/std_refusals.js';
import * as net from '../std/network.js';
import * as img from '../std/image.js';
import * as sql from '../std/sqlite.js';
import * as text from '../std/text.js';
import * as ffi from '../std/ffi.js';

const MODULES = [net, img, sql, text, ffi];

function registered(mod) {
  const map = new Map();
  mod.register({ define: (name, arity, fn) => map.set(name, fn), netAllow: null });
  return map;
}

test('every refusal the table names is produced by its module, with the same sentence', () => {
  let checked = 0;
  for (const mod of MODULES) {
    const fns = registered(mod);
    assert.ok(mod.UNAVAILABLE.length > 0, `${mod.UNAVAILABLE_REASON}: the module lists no unavailable function`);
    for (const name of mod.UNAVAILABLE) {
      const fn = fns.get(name);
      assert.ok(fn, `${name} is in UNAVAILABLE and the module does not register it`);
      let message = null;
      try {
        const r = fn(0, 0, 0, 0, 0, 0);
        message = r && r.vals && r.vals[0] && (r.vals[0].f?.message ?? r.vals[0].message);
        if (!message && r && typeof r === 'object') message = r.message ?? null;
      } catch (err) { message = err && err.message; }
      assert.ok(message, `${name}: the call neither threw nor returned an error message`);
      assert.ok(message.includes(mod.UNAVAILABLE_REASON), `${name}: the message does not carry the module's reason\n  message: ${message}\n  reason:  ${mod.UNAVAILABLE_REASON}`);
      assert.ok(STD_REFUSALS.get(name) === mod.UNAVAILABLE_REASON, `${name}: the table carries a different sentence than the module`);
      checked += 1;
    }
  }
  assert.equal(checked, STD_REFUSALS.size, `the modules cover ${checked} of the table's ${STD_REFUSALS.size} functions`);
});
