// The wrapper's version reply carries SERVICES (MainActivity.java): every name it speaks. A merge
// can leave that list and the code out of step in either direction - a name advertised that nothing
// answers, or a service answered that nothing advertises. The second is the shape a lost merge
// takes: the capability works and no program can find it, so nothing goes red.
//
// A name is accounted for if handleChan dispatches it, the body's alias rule routes it into one
// service, or the wrapper emits it as an event. On this tree that balance is exact:
//
//   59 dispatched + 5 aliases (camera_open, camera_seq, camera_grab, camera_still, camera_close,
//   all routed into `camera`) + 1 event-only (ptouch, emitted by the pointer path and claimed by
//   compiler/stdruu/touch.ruu through channel::claim(["touch","ptouch"]), never requested by a
//   program) = 65 advertised.
//
// So a plain `advertised == dispatched` is the wrong check, and it is the tempting one. SERVICES is
// what the wrapper speaks, not what it answers: making the two sets equal would mean deleting
// ptouch from the version reply and breaking the touch module that waits on it. The three-way
// account is the tree's, not a convenience. The manifest side of the same question - which of these need a permission or a
// component - is held by android_manifest_parity, android_manifest_permissions, call_manifest and
// call_screen_manifest; toast and battery need nothing declared, so it is not this file's job.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, 'compiler/backend/apk/wrapper/dev/ruu/app0/MainActivity.java');
const src = readFileSync(file, 'utf8');

function advertised() {
  const at = src.indexOf('static final String SERVICES =');
  assert.notEqual(at, -1, 'SERVICES is declared in MainActivity.java');
  const end = src.indexOf(';', at);
  assert.ok(end > at, 'the SERVICES declaration is terminated');
  const lits = [...src.slice(at, end).matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  return lits.join(' ').split(/\s+/).filter(Boolean);
}

// Brace-matched, so a comparison elsewhere in the file is not counted as a dispatch.
function handleChanBody() {
  const at = src.indexOf('private void handleChan()');
  assert.notEqual(at, -1, 'handleChan is declared in MainActivity.java');
  const open = src.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  throw new Error('handleChan body never closes');
}

// Every svc.equals("name") in the body. Any other form the body compares the service name with is
// named rather than ignored: an unread form is how a whole family would drop out of this check.
function dispatched(body) {
  const names = [...body.matchAll(/svc\.equals\("([a-z_]+)"\)/g)].map((m) => m[1]);
  const otherForms = [...body.matchAll(/svc\.(startsWith|matches|contains)\(/g)].map((m) => m[1]);
  return { names, otherForms };
}

// Aliases the body routes into one service: `svcRaw.startsWith("camera_")` plus the ops it accepts.
// Read from the source so an alias added later is covered without editing this test.
function aliases(body) {
  const prefix = /svcRaw\.startsWith\("([a-z]+_)"\)/.exec(body);
  if (!prefix) return [];
  const blockAt = body.indexOf(prefix[0]);
  const blockEnd = body.indexOf('}', blockAt);
  const ops = [...body.slice(blockAt, blockEnd).matchAll(/op\.equals\("([a-z]+)"\)/g)].map((m) => m[1]);
  return ops.map((op) => prefix[1] + op);
}

const adv = advertised();
const body = handleChanBody();
const { names, otherForms } = dispatched(body);
const disp = [...new Set(names)];
const alias = aliases(body);
const events = [...new Set([...src.matchAll(/evt\("([a-z_]+)"/g)].map((m) => m[1]))];

test('every service the version reply advertises is answered or emitted, and every answered one is advertised', () => {
  // Non-empty first, on all three reads: a set comparison where every side came back empty is green
  // having checked nothing, which is the failure this test exists to catch elsewhere.
  assert.ok(adv.length > 0, 'SERVICES parsed to nothing, so this test would compare empty sets');
  assert.ok(disp.length > 0, 'no svc.equals() dispatch parsed out of handleChan, so this test would compare empty sets');
  assert.ok(events.length > 0, 'no evt() emission parsed out of the wrapper, so an event-only name would look unaccounted');
  assert.equal(disp.length, names.length, `handleChan dispatches ${names.length} names but only ${disp.length} are distinct`);
  assert.deepEqual(otherForms, [], `handleChan compares the service name with ${otherForms.join(', ')}, which this test cannot read`);

  console.log(`wrapper services: ${adv.length} advertised, ${disp.length} dispatched, ${alias.length} aliased (${alias.join(' ')}), ${events.length} emitted`);

  const answerable = new Set([...disp, ...alias, ...events]);
  const advertisedNothing = adv.filter((n) => !answerable.has(n));
  const answeredNothing = disp.filter((n) => !adv.includes(n));

  assert.deepEqual(advertisedNothing, [], `advertised in the version reply but nothing answers or emits it: ${advertisedNothing.join(' ')}`);
  assert.deepEqual(answeredNothing, [], `answered by handleChan but not advertised, so no program can find it: ${answeredNothing.join(' ')}`);
  assert.equal(new Set(adv).size, adv.length, 'SERVICES names a service twice');
});
