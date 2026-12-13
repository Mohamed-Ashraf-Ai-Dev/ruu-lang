// A filesystem root baked into an Android build is a directory on the machine that built it: the
// phone has no such path, so the same artifact reads files on the host and reads nothing on the
// device, and a program that handles the miss falls back to its own defaults. A device run of the
// probe came back as two 600-frame runs on default parameters because the file that would have set
// 200 and 400 was never read. The build now refuses, by name, and the tests below hold both sides
// of that: the refusal bites on Android with a root, and it stays out of the way of a host build and
// of --fs-open.
import test from 'node:test';
import assert from 'node:assert/strict';
import { getBackend, UnsupportedByBackend } from '../compiler/backend/index.js';
import { llvmInternals } from '../compiler/backend/llvm.js';

const backend = getBackend('llvm');
const androidTarget = llvmInternals.resolveTarget('aarch64-linux-android');

test('an Android build refuses a baked filesystem root instead of shipping a host path', () => {
  let err = null;
  try {
    // emit() refuses before it looks for a toolchain, so this needs no zig and no SDK.
    backend.emit({}, { target: 'aarch64-linux-android', fsRoot: '/home/runner/work/ruu/ruu/app', fsOpen: false });
  } catch (e) {
    err = e;
  }
  assert.ok(err instanceof UnsupportedByBackend, `expected the build to refuse, got ${err}`);
  assert.match(err.message, /--fs-root=\/home\/runner\/work\/ruu\/ruu\/app/);
  assert.match(err.message, /phone/);
  assert.match(err.message, /RUU_FS_ROOT/);
});

test('the refusal is about the baked root, not about Android: --fs-open and a host build are untouched', () => {
  assert.equal(llvmInternals.bakedRootRefusal(androidTarget, { fsOpen: true }), null, '--fs-open defines no root, so there is nothing to bake');
  assert.equal(llvmInternals.bakedRootRefusal(androidTarget, { fsRoot: '/tmp/x' , fsOpen: true }), null, '--fs-open wins over --fs-root, as it does in fsRootGlobals');
  assert.equal(llvmInternals.bakedRootRefusal(null, { fsRoot: '/tmp/x' }), null, 'a host build bakes the root of the machine it runs on, which is the same machine');
  assert.match(llvmInternals.bakedRootRefusal(androidTarget, { fsRoot: '/tmp/x' }), /--fs-root/);
});

test('the refusal names a root that would have been baked, resolved, not as typed', () => {
  const msg = llvmInternals.bakedRootRefusal(androidTarget, { fsRoot: 'app' });
  assert.ok(msg.includes('/app'), `expected a resolved path in ${msg}`);
  assert.ok(!msg.includes('--fs-root=app '), 'a relative --fs-root must be shown resolved, because the baked value is');
});
