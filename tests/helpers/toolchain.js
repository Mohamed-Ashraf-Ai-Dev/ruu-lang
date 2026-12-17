// The toolchain the llvm and wasm legs need, and the rule for what its absence means, in one place.
//
// A MISSING PRECONDITION IS A THIRD OUTCOME WHEN THE ENVIRONMENT DOES NOT PROMISE IT, AND A FAILURE
// WHEN IT DOES. A skip is the honest answer to "this machine cannot run it"; it is the dishonest
// answer to "this machine was supposed to run it". On a laptop nothing promises zig, so a suite
// names it and skips. In CI the lane exports RUU_ZIG, so its absence is a fact about the build being
// broken, and tools/skip-gate.mjs fails the lane for the named skip rather than letting it pass.
//
// Two shapes, because two kinds of suite need them:
//   skipWithoutZig()  for a suite that has an interpreter-only path worth running: returns false
//                     when a compiler is there, and the reason string to hand `{ skip: ... }` when
//                     it is not.
//   requireZig()      for a suite whose whole point is the native backends: throws, because there is
//                     nothing left to prove without them. RUU_ALLOW_NO_ZIG=1 is the documented way
//                     for a machine that genuinely cannot have zig to opt out; CI never sets it.
import { llvmInternals } from '../../compiler/backend/llvm.js';

export const ZIG = llvmInternals.findZig();

export const NO_ZIG_REASON = 'zig not found (set RUU_ZIG or put zig on PATH): this backend did not run';

// false when a compiler resolves, the reason string when it does not.
export const skipWithoutZig = () => (ZIG ? false : NO_ZIG_REASON);

export function requireZig() {
  if (ZIG) return true;
  if (process.env.RUU_ALLOW_NO_ZIG === '1') return false;
  throw new Error(
    'RUU_ZIG is not set, so the llvm and wasm lanes cannot run. A missing toolchain must fail the '
    + 'lane rather than skip it: set RUU_ZIG to a zig binary, or RUU_ALLOW_NO_ZIG=1 on a machine '
    + 'that cannot have zig.',
  );
}
