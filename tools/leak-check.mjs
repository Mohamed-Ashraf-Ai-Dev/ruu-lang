#!/usr/bin/env node
// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// Memory leak check: run one allocation shape N times and 2N times, read the peak RSS of each
// run, and report the difference per iteration.
//
// Method. Peak RSS (VmHWM from /proc/<pid>/status, which the kernel keeps as a high-water mark)
// is sampled while the child runs and the last sample is kept. Both runs start the same way, so
// the runtime's own baseline cancels in the subtraction and what is left is the memory the loop
// added. A shape that frees what it allocates adds nothing and measures a few bytes per iteration
// at most (allocator rounding, page granularity); a shape that leaks adds its allocation size
// every iteration, which at N = 100,000 is megabytes.
//
// Every shape here is one docs/STABILITY.md says the llvm and wasm backends free, so every shape is
// enforced: a number above the threshold on the llvm backend is a regression and this tool exits 1.
// The threshold is only meaningful at the default N; a much smaller --n measures a shorter loop and
// the same page noise shows up as a few bytes per iteration.
//
// TWO READERS, AND A DISAGREEMENT BETWEEN THEM IS A FAILURE. This gate reads the exact counter
// (tools/leak/mtrack_live.c, an LD_PRELOAD over malloc/calloc/realloc/free that reports the blocks
// and bytes still outstanding at exit) and peak RSS, and it needs both because they fail in
// opposite directions:
//
//   - The exact counter is the sensitive measure. It has no page noise, so its bar is 0.5 B and 0.5
//     blocks per iteration, and it reports a leak as an exact block and byte count instead of as a
//     difference between two RSS readings.
//   - Peak RSS is the backstop, bar 8 B/iteration unchanged. It is the only witness to the counter
//     itself being broken - a side table that loses a free, or an allocation the interposed symbols
//     never see - which would otherwise read clean while the process grows.
//   - "The counter says freed and the process grew" is a red about the INSTRUMENT, not about the
//     program: find out which of the two is lying. It is not clearable by raising the RSS bound, and
//     the bound is deliberately not a parameter of that row, because a red whose only cure is a
//     bigger number in the bound is a red with a mute button.
//   - The other one-sided case - the counter says a shape leaks and RSS is flat - is a normal red
//     about the program, and it says so in its own words. Two messages, never one.
//
// WHAT THIS GATE CANNOT SEE, stated because a gate that only reports what it sees reads as a
// complete answer:
//
//   1. A leak below 8 B per iteration, and this is an argument from the instrument's RESOLUTION
//      rather than a run that demonstrated blindness: RSS's bar is 8 B per iteration and its noise
//      floor is 3.1 B per iteration, so a leak smaller than the bar cannot be reported by it at all.
//      The project has one - the runtime string at about 7 B per element, still open - which sits
//      under the bar on its measured slope. NO SHAPE IN THIS REPOSITORY HAS BEEN SHOWN TO HIDE FROM
//      RSS, and an earlier version of this section claimed one had, with figures that could not be
//      reproduced; that claim is gone. What the counter's case rests on is precision and the two
//      instruments disagreeing, both of which are measured below, not on a blindness demonstration.
//      For the record, and measured: RSS DOES see a 32 B per iteration leak - it reads 19 to 21 on
//      the four declared-leak rows, well over its bar - and it reads 95.4 on rebind-push against
//      64.00 on the counter, so the two disagree in EITHER direction. That is why the pair is the
//      assertion rather than either instrument alone.
//   2. Anything the runtime allocates outside the C allocator. mtrack_live counts only calls that
//      go through malloc/calloc/realloc/free, so an allocation made through mmap directly, or inside
//      zig's own runtime before main, is invisible to the counter - and, for mmap, to RSS until it
//      is touched. There RSS is the only opinion this file has.
//   3. That a disagreement is itself the signal. When the two readers disagree the gate reports it,
//      but it cannot tell you which one is wrong; that is a question for a person and it is the
//      reason the message does not offer a way to clear it.
//   4. Node-hosted rows (interpreter, js, wasm) measure node's heap, not the program's. They print
//      as an upper bound and never pass or fail, and the exact counter is not read for them at all.
//
// usage:
//   node tools/leak-check.mjs                 # every backend, every shape
//   node tools/leak-check.mjs --backend=llvm  # one backend
//   node tools/leak-check.mjs --n=10000       # smaller loop (faster, less sensitive)
//   node tools/leak-check.mjs --json
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { measure } from './leak/measure.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(process.env.LEAK_FIXTURE_ROOT || root, 'examples/leak/leakcheck.ruu');
const argOf = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : dflt;
};
const json = process.argv.includes('--json');
const n = Number(argOf('n', '100000'));
const only = argOf('backend', '');
const shapeOnly = argOf('shape', ''); // one row, for a mutation pass; the default runs every shape
// THE RSS BACKSTOP, and what a green in this column means. It is a backstop for what the counter
// cannot see (the runtime's own accounting missing a region, and the wasm backend), never the verdict
// for a native row: peak RSS is page-committed, and the process already owns about 9.5 MB of heap
// before the loop starts (measured: stringarg at 100k reads 9,632 kB and at 200k 9,656 kB while the
// counter shows 1,493 kB - 693 kB = 800 kB of real leak added between them). So at the default n this
// column can absorb up to that slack - roughly 9.5 MB over 100,000 iterations, about 95 B per
// iteration - and still read flat. A row below that is not evidence of anything; the exact counter is.
const threshold = 8; // RSS backstop: bytes per iteration a freed shape may still show, not a verdict
// A DECLARED SLOPE IS A MEASUREMENT, AND ITS TWO EDGES ARE DERIVED FROM IT. The rows carried a chosen
// floor and, for a while, a chosen ceiling; both were numbers nothing derived, and the ceiling was
// blind where a regression would land: 2 blocks x 1.5 lands exactly on 3, so a shape declaring two
// blocks regressing to three read 3.0 and passed. So:
//   - BLOCKS ARE EXACT, COMPARED AS AN INTEGER OVER THE WHOLE RUN: the difference between the 2n and n
//     runs must equal declBlocks * n. Comparing the per-iteration float is what made a 2.00001 read red
//     under a mutation that moved exactly one block in a hundred thousand iterations - a real red, but
//     reported as a fraction, which invites rounding it away.
//   - BYTES ARE THE MEASUREMENT PLUS ONE ALLOCATION QUANTUM (16 B, the smallest growth the allocator
//     can express), and the measured spread across sizes is recorded with the value. 2x was chosen to
//     dodge a false alarm; the cure for a false alarm is a true declared number, not a looser factor.
// Measured on 7ee7631f, llvm, host x86_64 linux, at n=100,000 unless the row says otherwise.
const QUANTUM = 16;

// TWO READINGS, NOT ONE, WHEN A DECLARED LEAK MEASURES LESS THAN IT DECLARES. A declared leak below its
// floor is not automatically a harness failure: it is either the instrument losing the block, or the
// leak having been fixed, and the second one means the expectation has to move. The count alone cannot
// say which, so the verdict says both out loud instead of naming only the first. Measured on a scratch
// tree where the frame-cell take landed: three rows went from leak to flat and this message was the
// only thing standing between that and a re-declaration that would have hidden it.
const VACUOUS = ': either the instrument lost it, or the leak was fixed and THIS EXPECTATION MUST MOVE';
// The exact counter's assertion is EQUALITY, not a bar: identical [blocks, bytes] at n and 2n. There
// is no noise to clear and no threshold for anyone to move, which is the whole reason it is the
// sensitive measure. A declared-leak row asserts its measured slope instead (floor, floorBlocks).

// AN ASSERTION COMPARES AGAINST A SOURCE OF TRUTH THE CODE UNDER TEST CANNOT MUTATE. Two views of the
// same block are one view: a row that frees a block and then checks two names for it still agree reads
// clean on released memory. Assert against the literal, the expected bytes, the checksum, the iteration
// count - never against another name for the same pointer. Then ask what would make the assertion red
// and make that happen; a bad counter that no defect can turn red is a row that has not been written.
const SHAPES = [
  { shape: 'vecint', declAllocs: 2, expect: 'freed', what: 'Vec<int32> local, 8 pushes, dropped' },
  { shape: 'vecgrow', declAllocs: 5, expect: 'freed', what: 'Vec<int32> grown to 64, old buffers dropped' },
  { shape: 'string', declAllocs: 2, expect: 'freed', what: 'concat string compared right away' },
  { shape: 'vecstring', declAllocs: 2, expect: 'leak', declBlocks: 1, declBytes: 8, tracks: 'todo-01M9HGDM8VHC9B045GF8JR0RKW', what: 'Vec<string> with one push (declared: the pushed string is never released; patch 1 rebuilt this fixture from argv, and the leak it measures is the one that rebuild found)' },
  { shape: 'structstring', declAllocs: 1, expect: 'leak', declBlocks: 1, declBytes: 12, tracks: 'todo-01M9HGDM8VHC9B045GF8JR0RKW', what: 'struct holding a string (declared: the string field is never released; patch 1 rebuilt this fixture from argv, and the leak it measures is the one that rebuild found)' },
  { shape: 'closurevec', declAllocs: 4, expect: 'freed', what: 'closure capturing a Vec' },
  { shape: 'movevec', declAllocs: 7, expect: 'freed', what: 'move closure capturing a Vec (original and copy)' },
  { shape: 'vecvec', declAllocs: 4, expect: 'freed', what: 'Vec<Vec<int32>> holding one inner Vec' },
  // DECLARED LEAK, AND IT WAS HIDING. This row concatenated two literals until 6f569aaf, so the concat
  // folded before codegen and the row allocated 13 blocks for a whole n=20,000 run - green, and proving
  // nothing. Built from a runtime value it allocates 40,013 and leaks one block per CALL:
  //   takes_string("a" + to_string(n))      -> 1.00 block / 7-8 B per iteration
  //   let s = ...; takes_string(s)          -> 1.00 block / 7.00 B   (so it is not the argument-position
  //                                           temporary, todo-01M9DQ26AWGSKCS5X1YVQ5EE9R)
  //   let s = ...; if s == "a0" {}          -> 0.00 / 0.00           (concat and compare are clean)
  // takes_string only reads len(s). THE MECHANISM IS THE CALL: a string passed to a function leaks one
  // block per call, wherever the argument was built. Owner: todo-01M9GX7G5QR6R2A5N7532KPBCD. This flips
  // to freed in the same change that lands the fix - otherwise the vacuity clause turns the fix into
  // LEAK MISSING and the cheapest way to clear it is to re-declare the leak.
  // AT THE INSTRUMENT'S RESOLUTION LIMIT: 8 B per iteration is exactly the RSS backstop's bar, so this
  // is the first row where the exact counter is the only reader that can see the defect and the backstop
  // is marginal at best. It is the concrete case for carrying both readers, not the hypothetical one.
  { shape: 'stringarg', declAllocs: 2, expect: 'freed', declBlocks: 0, declBytes: 0, src: 'examples/leak/leakcheck.ruu', args: (k) => ['stringarg', String(k)], what: 'a string passed to a function (freed: the caller releases a fresh argument the callee only borrows; was 1 block / 8 B per call before that free was armed)' },
  { shape: 'stringarg-method', declAllocs: 2, expect: 'freed', declBlocks: 0, declBytes: 0, src: 'examples/leak/leakcheck.ruu', args: (k) => ['stringarg-method', String(k)], what: 'a string built in the argument position and passed to a METHOD (the caller releases it: the method is a named callee, so its body proves the borrow)' },
  { shape: 'stringarg-fnvalue', declAllocs: 2, expect: 'leak', declBlocks: 1, declBytes: 8, tracks: 'todo-01M9HDAKN730R66FHEJ0TXE82N', src: 'examples/leak/leakcheck.ruu', args: (k) => ['stringarg-fnvalue', String(k)], what: 'a string built in the argument position and passed through a FUNCTION VALUE (declared: nothing names the callee at the call site, so no borrow can be proved and the caller releases nothing; this row cannot pass until a fn type can carry that promise)' },
  { shape: 'veccallback', declAllocs: 3, expect: 'freed', what: 'a Vec passed to a closure' },
  // THE OWNERSHIP ROWS. The rule they test is in examples/leak/ownership.ruu's header with the measured
  // table: the caller owns and frees the block it passed, and a callee that keeps the argument copies it
  // at the store. What these three measure today is the caller's half being missing - one block per
  // call, wherever the argument came from and whatever the callee does with it. The fixture also
  // measures the returned, captured and combined positions; those carry one or two blocks MORE than
  // the caller's block and that extra belongs to a second owner, so they are gated when that owner is
  // settled rather than charged to this one.
  // own-ctl-local is the control: the same built string read in main, no call taking it, flat at 2000,
  // 4000 and 100000. Without it a zero here would only mean this fixture cannot see a string at all.
  { shape: 'own-ctl-local', declAllocs: 2, expect: 'freed', src: 'examples/leak/ownership.ruu', args: (k) => ['ctl-local', String(k)], what: 'a built string read in main, no call takes it (control: flat)' },
  { shape: 'own-read', declAllocs: 2, expect: 'freed', src: 'examples/leak/ownership.ruu', args: (k) => ['ctl-read', String(k)], expectOut: (k) => `done ctl-read ${k} bad 0`, what: 'a string passed to a callee that only reads it (measured 1 block / 11.9 B per call)' },
  { shape: 'own-field', declAllocs: 3, expect: 'leak', declBlocks: 1, declBytes: 12, tracks: 'todo-01M9FV058H2V83WPJPYPXKC5VV', src: 'examples/leak/ownership.ruu', args: (k) => ['field', String(k)], expectOut: (k) => `done field ${k} bad 0`, what: 'a string stored in a callee-built struct: the copy is freed and the caller block is not (measured 1 block / 11.9 B per call)' },
  { shape: 'own-vec', declAllocs: 4, expect: 'freed', src: 'examples/leak/ownership.ruu', args: (k) => ['vec', String(k)], expectOut: (k) => `done vec ${k} bad 0`, what: 'a string pushed into a callee Vec: the copy is freed and the caller block is not (measured 1 block / 11.9 B per call)' },
  // THE THREE POSITIONS THAT CARRY MORE THAN THE CALLER'S BLOCK, and each has its own owner because a
  // row names one owner. The closure's cell holds the caller's pointer and its environment declares it
  // owns no cells (flags bit 1 clear, ruu_rt.c ruu_rt_closure_free reads it), so the closure must own a
  // COPY of what it captures before anything may free. That is the capture-cell ownership record, not
  // the escape item: todo-01M999KJ is a closure leaving the declaring block, where FREE_DENY's
  // 'Closure' and the onlyPlainReads bail drop the free entirely - a different mechanism, both open.
  // The returned slot and the combined row carry the returned struct's block as well, which is the
  // returned-struct item. Neither position is freed on today's lifetimes and both stay declared leaks.
  { shape: 'own-closure', declAllocs: 5, expect: 'leak', declBlocks: 2, declBytes: 20, tracks: 'todo-01M979TXQ7C08P4H6NF1BYGC1N', src: 'examples/leak/ownership.ruu', args: (k) => ['closure', String(k)], expectOut: (k) => `done closure ${k} bad 0`, what: 'a callee captures its string parameter and calls the closure: the cell holds the caller block and the env owns no cells (measured 2 blocks / 19.9 B per call)' },
  { shape: 'own-return', declAllocs: 5, expect: 'leak', declBlocks: 3, declBytes: 28, tracks: 'todo-01M9H9W362D7FKJ0TVKPS4C88Y', src: 'examples/leak/ownership.ruu', args: (k) => ['return', String(k)], expectOut: (k) => `done return ${k} bad 0`, what: 'a callee returns a struct holding the caller string pointer, the caller binds it fresh (measured 3 blocks / 27.9 B per call)' },
  { shape: 'own-combined', declAllocs: 7, expect: 'leak', declBlocks: 3, declBytes: 28, tracks: 'todo-01M9H9W362D7FKJ0TVKPS4C88Y', src: 'examples/leak/ownership.ruu', args: (k) => ['combined', String(k)], expectOut: (k) => `done combined ${k} bad 0`, what: 'build, pass, store in a struct, use the struct after the call, and compare the stored bytes digit for digit (measured 3 blocks / 27.9 B per call; its bytes are CORRECT, so what is missing is the free)' },
  // THE FRAME-SCOPE ROWS, from examples/leak/frame_scope.ruu. The pair is the whole point: the same
  // three lines in a callee leak one block an iteration when the body ends in `return`, and are flat
  // when the body ends in a tail expression, so the tail row is the control that this fixture can see
  // zero for this code. Strings only, and llvm and wasm only - a Vec and a struct of two scalars are
  // freed in a callee, and the interpreter and js are flat on both rows.
  { shape: 'own-alias', declAllocs: 4, expect: 'leak', declBlocks: 1, declBytes: 13, tracks: 'todo-01M9DP329TSR47774KTHMEH8XF', src: 'examples/leak/ownership.ruu', args: (k) => ['alias', String(k)], expectOut: (k) => `done alias ${k} bad 0`, what: 'ACCEPTANCE ROW for the corrected free: a second binding aliases the string, the alias is read through a call, the original is read after a decoy allocation. Pass is correct bytes WITH the block retained; bytes correct and the leak gone together mean the free fired on an aliased name' },
  { shape: 'own-escape-closure', declAllocs: 5, expect: 'leak', declBlocks: 3, declBytes: 29, tracks: 'todo-01M979TXQ7C08P4H6NF1BYGC1N', src: 'examples/leak/ownership.ruu', args: (k) => ['escape-closure', String(k)], expectOut: (k) => `done escape-closure ${k} bad 0`, what: 'a callee builds a closure over its string parameter and RETURNS it; the caller calls through it after the call has returned, with a decoy allocation in the gap so a capture pointing into released memory shows' },
  { shape: 'own-escape-struct', declAllocs: 5, expect: 'leak', declBlocks: 3, declBytes: 29, tracks: 'todo-01M9H9W362D7FKJ0TVKPS4C88Y', src: 'examples/leak/ownership.ruu', args: (k) => ['escape-struct', String(k)], expectOut: (k) => `done escape-struct ${k} bad 0`, what: 'a callee returns a struct holding the caller string pointer and the caller keeps it in a vec that outlives the loop, reading an element pushed three iterations earlier' },
  { shape: 'frame-return', declAllocs: 2, expect: 'leak', declBlocks: 1, declBytes: 8, tracks: 'todo-01M9H9NMPFK3TCR7C3PW3BQP9Z', src: 'examples/leak/frame_scope.ruu', args: (k) => ['fn-string', String(k)], what: 'a string local built and dropped inside a callee that returns it through `return` (measured 1 block / 7.9 B per call)' },
  { shape: 'frame-tail', declAllocs: 2, expect: 'freed', src: 'examples/leak/frame_scope.ruu', args: (k) => ['fn-string-tail', String(k)], what: 'the same three lines in a callee whose body ends in a tail expression (control: flat)' },
  // THE BYTES RESULTS THE CALLER NOW OWNS. binary::concat, binary::repeat and binary::zero each build
  // their own block (bin_new) on every return path, so the block nobody else holds belongs to the
  // caller's binding. They were outside FRESH_BYTES_NATIVES because the derivation could not see a
  // block built in a local and returned; the helper-return rule sees it, and these three rows are what
  // proves the free actually lands. The input is built once, outside the loop, so the slope is the
  // shape's own allocation.
  { shape: 'bytes-concat', declAllocs: 1, expect: 'freed', src: 'examples/leak/leakcheck.ruu', args: (k) => ['bytes-concat', String(k)], what: 'binary::concat of a 4-byte block, result read and released' },
  { shape: 'bytes-repeat', declAllocs: 1, expect: 'freed', src: 'examples/leak/leakcheck.ruu', args: (k) => ['bytes-repeat', String(k)], what: 'binary::repeat of a 4-byte block, result read and released' },
  { shape: 'bytes-zero', declAllocs: 1, expect: 'freed', src: 'examples/leak/leakcheck.ruu', args: (k) => ['bytes-zero', String(k)], what: 'binary::zero(4), result read and released' },
  // A COPY MUST COST AN ALLOCATION, and this is the only place the language can say so: bytes have no
  // mutator, so an aliased copy is invisible to a program that only reads. The source is built once
  // outside the loop, so the one allocation an iteration IS the copy: the floor reds while copy returns
  // its argument, which is what llvm did until this commit, and the slope says it is released after.
  { shape: 'bytes-copy', declAllocs: 1, expect: 'freed', src: 'examples/leak/leakcheck.ruu', args: (k) => ['bytes-copy', String(k)], what: 'binary::copy of a 4-byte block: one allocation an iteration, released' },
  // DECLARED LEAKS. These are the shapes that produced every leak number this project quotes, with
  // the number they produce printed on the row. They are red on purpose: a red line that states what
  // is still leaking is worth more than a green line that hides it. Each flips to expect: 'freed' on
  // the day its fix lands, and the pin and its `tracks` line go with it in that same change: a row that
  // owes no fix and still names an owner is refused, so the owner cannot outlive the leak it names.
  //
  // The declared values are MEASURED, not derived: on 7ee7631f, llvm, host x86_64 linux, at n=100,000
  // against n=200,000, each of the 32 B rows grows by exactly one block per iteration, rebind-push by
  // two, and retain-vec-exit by two whose bytes move with the allocator's rounding (96.39 at n=2,000,
  // 98.49 at 100,000, 101.11 at 20,000 - spread 4.72 B, which is why bytes carry a 16 B quantum).
  // declBlocks is exact and declBytes carries +/- QUANTUM, so a shape that stops leaking reds as LEAK
  // MISSING and one that leaks more reds as LEAK GREW.
  { shape: 'holders-source-first', declAllocs: 8, expect: 'leak', declBlocks: 1, declBytes: 32, tracks: 'todo-01M9GEEH1FMC20T2F993N675R6', src: 'examples/leak/holders.ruu', args: (k) => ['source-first', String(k)], what: 'a Vec<Tag> whose source string outlives the push (measured 1 block / 32 B per iteration)' },
  { shape: 'holders-copy-first', declAllocs: 8, expect: 'leak', declBlocks: 1, declBytes: 32, tracks: 'todo-01M9GEEH1FMC20T2F993N675R6', src: 'examples/leak/holders.ruu', args: (k) => ['copy-first', String(k)], what: 'the same, with the copy holder dying first (measured 1 block / 32 B per iteration)' },
  // mixed_push reads 4 bytes lower at both sizes on 7ee7631f than on 76ec78ee - a CONSTANT offset
  // with an identical slope (160,000 B over 5,000 iterations on both trees). A constant that moves
  // while the slope does not is not a leak change and not a fix, and it is written here so nobody
  // later reads it as progress.
  { shape: 'mixed-push', declAllocs: 6, expect: 'leak', declBlocks: 1, declBytes: 32, tracks: 'todo-01M9GEEH1FMC20T2F993N675R6', src: 'examples/leak/mixed_push.ruu', args: (k) => ['x', String(k)], what: 'a mixed holder shape (measured 1 block / 32 B per iteration)' },
  { shape: 'copy-count-shared', declAllocs: 8, expect: 'leak', declBlocks: 1, declBytes: 32, tracks: 'todo-01M9GEEH1FMC20T2F993N675R6', src: 'examples/leak/copy_count.ruu', args: (k) => ['shared', String(k), '1'], what: 'a shared holder counted per read (measured 1 block / 32 B per iteration)' },
  // rebind_push leaks at TWICE the slope of the others - 2 blocks and 64 B per iteration - and that
  // is the expected signature rather than an anomaly: it is the shape that rebinds the source after
  // the push, so it touches two payloads per iteration. Both trees agree to the byte.
  { shape: 'rebind-push', declAllocs: 6, expect: 'leak', declBlocks: 2, declBytes: 64, tracks: 'todo-01M9GEEH1FMC20T2F993N675R6', src: 'examples/leak/rebind_push.ruu', args: (k) => [String(k)], what: 'a holder that rebinds the source after the push (measured 2 blocks / 64 B per iteration)' },
  // A FREED MODE INSIDE A LEAKING FIXTURE, kept on purpose: holders.ruu's literal mode hands the
  // Vec a literal, so nothing is retained and the pair is identical at n and 2n (8 blocks / 4,238
  // bytes at both sizes). It arrived by accident and it is the proof that pair equality is the right
  // assertion - a shape that retains nothing gives the same pair twice. Do not "simplify" it away.
  // THIS IS NOT THE RETENTION CONTROL and the difference is the point: it proves equality is
  // ACHIEVABLE (nothing alive at exit gives the same pair twice), while the control has to prove
  // the gate can SEE something that IS alive at exit. Those are different assertions, and only the
  // first is exercised here; the control is still owed.
  // THE RETENTION CONTROL. It controls the case the whole class exists for: blocks that are still
  // alive when the process ends, because the program left through _exit() and the runtime's cleanup
  // never ran. They are NOT a leak - a program may end holding memory it never released - so the row
  // asserts that the pair GROWS by its measured slope (2 blocks / 96 B per iteration: the inner
  // Vec's buffer plus its header) and that the gate calls it declared retention rather than a leak.
  // Measured at n=1000 and 2000 with the query form of the counter: 2,009 blocks / 100,714 bytes and
  // 4,009 / 196,906. It cannot be fixed away by a compiler change, which is what a control has to be.
  // ITS DECLARED BYTES ARE THE MAXIMUM ACROSS THE SIZES MEASURED, not the default n's reading, so a run
  // at another n cannot breach the ceiling for a reason that is not a leak: 96.39 at n=2,000, 98.49 at
  // 100,000, 101.11 at 20,000. Blocks are stable at 2.00 the whole way.
  // WHAT THE TWO BLOCKS ARE IS NOT SETTLED, and the row must not claim it: removing keep.push() left the
  // row at 2.00 blocks / 88.00 B (measured), so its slope is not the outer Vec's retention. It is the
  // inner Vec's buffer plus one more allocation in the same iteration whose identity is not established
  // here. Any earlier statement that this row is "2 blocks / 96 B of retained outer Vec" is superseded.
  { shape: 'retain-vec-exit', declAllocs: 2, expect: 'retained', endsByExit: true, declBlocks: 2, declBytes: 101.11,
    control: 'no fix is owed: a program may end holding memory it never released, and this row proves the gate SEES blocks still alive at _exit (measured 2 blocks / 96-101 B per iteration, which no compiler change moves)', src: 'examples/leak/retain_vec_exit.ruu', args: (k) => [String(k)], what: 'a Vec<Vec<int32>> still alive at _exit (measured 2 blocks / 96-101 B per iteration; not the C control)' },
  // THE OPTIONAL SHAPE, and the reason this gate was green while every program that returns an
  // optional leaked. A function that returns ?T allocates a box and nothing frees it on the path that
  // consumes it, so each returned optional leaves a live block behind. Both rows are expect: 'freed'
  // because the box is an internal representation and not an ABI: extern "C" refuses ?T as a
  // parameter and as a return type (E0901), and a wasm export refuses it too, so no boundary depends
  // on the box existing. Measured on llvm at n=1,000 and n=2,000, baseline at n=0 subtracted:
  // ?float64 unwrapped with ?? leaves 1 block of 8 B per iteration; ?H read through ?.a ?? 0 leaves
  // 3 blocks (one 48 B struct and two 8 B boxes) and 64 B per iteration. RED TODAY, ON PURPOSE.
  { shape: 'opt-unwrap-float', declAllocs: 1, expect: 'leak', declBlocks: 1, declBytes: 8, tracks: 'todo-01M9H1S4A6JYGFGNDH8ND8TH9W', src: 'examples/leak/opt_unwrap.ruu', args: (k) => ['float-plain', String(k)], what: 'a ?float64 returned and unwrapped with ?? (measured 1 block / 8 B per iteration, unfixed)' },
  { shape: 'opt-unwrap-struct', declAllocs: 3, expect: 'leak', declBlocks: 3, declBytes: 64, tracks: 'todo-01M9H1S4A6JYGFGNDH8ND8TH9W', src: 'examples/leak/opt_unwrap.ruu', args: (k) => ['struct-chain', String(k)], what: 'a ?H returned and read through ?. (measured 3 blocks / 64 B per iteration, unfixed)' },
  // THE RETENTION CONTROL THAT IS ACTUALLY A CONTROL: one 64-byte allocation per iteration made by
  // examples/leak/exit_probe.c's ruu_leak_c(), never freed, process ends through _exit(0). The compiler
  // cannot fix this leak, so the control cannot be invalidated by a fix.
  { shape: 'control-c-retain', declAllocs: 1, expect: 'retained', endsByExit: true, declBlocks: 1, declBytes: 64,
    control: 'no fix is owed: one 64 B C allocation per iteration, never freed, the process ending through _exit(0); the compiler cannot change it, which is what a control has to be', src: 'examples/leak/control_c_retain.ruu', args: (k) => [String(k)], what: 'a 64-byte C allocation per iteration, never freed, alive at _exit (the retention control)' },
  { shape: 'holders-literal', declAllocs: 6, expect: 'freed', src: 'examples/leak/holders.ruu', args: (k) => ['literal', String(k)], what: 'the same fixture with a literal source: retains nothing, identical pair at n and 2n' },
];
// WHO OWNS THE FIX, ON THE ROW THAT DECLARES IT.
// A declared-leak row PASSES while printing its number, and that is the point of declaring one: the
// gate states what is still broken instead of hiding it behind a green line. The cost of that design
// is that "declared" can quietly become "forgotten" - the row keeps printing a number, nothing is red,
// and the fix stops having anyone to land it. So a row whose expectation is leak or retained must
// name, next to its pin, exactly one of:
//   tracks:  the id of the todo that owns the fix and closes the row when the fix lands;
//   control: one sentence saying what the row proves and why no fix is owed. A shape that exists to
//            show the instrument can SEE something - memory alive at _exit, a C allocation the
//            compiler cannot touch - is not a defect, and giving it a todo would be a todo nothing
//            can ever close.
// The id is checked for shape, so a placeholder cannot pass as an owner, and the check runs BEFORE
// anything is built or measured: a declaration list that cannot say who owes the fix measures nothing.
const trackingProblems = (list) => {
  const out = [];
  for (const s of list) {
    const owes = s.expect === 'leak' || s.expect === 'retained';
    if (s.tracks && s.control) { out.push(`${s.shape}: carries both tracks (${s.tracks}) and control - say which it is`); continue; }
    if (!owes) {
      if (s.tracks || s.control) out.push(`${s.shape}: declared ${s.expect} but names ${s.tracks ? `an owner (${s.tracks})` : 'a control'} - a row that owes no fix must not claim one, or the claim outlives the fix it names`);
      continue;
    }
    if (s.tracks) {
      if (!/^todo-[0-9A-Z]{26}$/.test(s.tracks)) out.push(`${s.shape}: tracks "${s.tracks}" is not a todo id`);
      continue;
    }
    if (s.control) {
      if (typeof s.control !== 'string' || s.control.trim().length < 40) out.push(`${s.shape}: control is not a claim - say what the row proves and why no fix is owed`);
      continue;
    }
    out.push(`${s.shape}: declared ${s.expect} and names no owner - a declared leak that is nobody's todo is a leak this gate has forgotten`);
  }
  return out;
};

// The rule above has its own runnable table, because a refusal nobody has seen fire is a paragraph.
// Run: node tools/leak-check.mjs --selftest-tracking
if (process.argv.includes('--selftest-tracking')) {
  const cases = [
    ['an owner named', [{ shape: 'a', expect: 'leak', tracks: 'todo-01M9H1S4A6JYGFGNDH8ND8TH9W' }], null],
    ['a control with a claim', [{ shape: 'a', expect: 'retained', control: 'no fix is owed: a C allocation the compiler cannot touch, alive at _exit, so the gate can be seen to see it' }], null],
    ['a freed row', [{ shape: 'a', expect: 'freed' }], null],
    ['no owner at all', [{ shape: 'a', expect: 'leak', declBlocks: 1 }], /names no owner/],
    ['a placeholder for an owner', [{ shape: 'a', expect: 'leak', tracks: 'TODO-1' }], /is not a todo id/],
    ['a control with no claim', [{ shape: 'a', expect: 'retained', control: 'leaks' }], /is not a claim/],
    ['a freed row claiming an owner', [{ shape: 'a', expect: 'freed', tracks: 'todo-01M9H1S4A6JYGFGNDH8ND8TH9W' }], /must not claim one/],
    ['both at once', [{ shape: 'a', expect: 'leak', tracks: 'todo-01M9H1S4A6JYGFGNDH8ND8TH9W', control: 'no fix is owed: this shape exists only to prove the counter can see it' }], /carries both/],
  ];
  let bad = 0;
  for (const [what, list, want] of cases) {
    const got = trackingProblems(list);
    const ok = want ? got.some((g) => want.test(g)) : got.length === 0;
    console.log(ok ? `selftest-tracking: ok ${what}${want ? ` - ${got[0]}` : ''}` : `selftest-tracking: FAILED ${what}, got ${JSON.stringify(got)}`);
    if (!ok) bad += 1;
  }
  process.exit(bad === 0 ? 0 : 1);
}

const declarationProblems = trackingProblems(SHAPES);
if (declarationProblems.length) {
  for (const p of declarationProblems) console.log(`REFUSED ${p}`);
  console.log(`REFUSED declarations: ${declarationProblems.length} declared row(s) cannot say who owns the fix - a declared leak with no owner is a leak the gate has forgotten, so nothing was built and nothing was measured`);
  process.exit(2);
}

// --list-shapes prints the declarations themselves, one per line, as `<shape>\t<expectation>`. A reader
// that decides whether a run measured what the tool declares must take the list from here rather than
// carry its own copy: a hardcoded count goes stale the moment a shape lands, and a hardcoded list goes
// stale the moment one is renamed. What the reader still has to check is the thing this cannot say -
// that every shape printed here actually RAN, and that nothing ran that is not printed here.
if (process.argv.includes('--list-shapes')) {
  // Three fields, because two were not enough: a reader that wants to run a declared shape needs to
  // know WHICH PROGRAM it lives in, and without that it either hardcodes a list of shapes it can run
  // or skips the rest in silence. A shape with no `src` lives in the shared leakcheck.ruu.
  for (const s of SHAPES) console.log(`${s.shape}\t${s.expect}\t${s.src || 'examples/leak/leakcheck.ruu'}`);
  process.exit(0);
}

const work = mkdtempSync(join(tmpdir(), 'ruu-leakcheck-'));
const build = (backend, out, from = src, extra = []) => {
  const full = from.startsWith('/') ? from : join(process.env.LEAK_FIXTURE_ROOT || root, from);
  const text = readFileSync(full, 'utf8');
  const needsProbe = text.includes('ruu_probe_phase') || text.includes('ruu_die');
  const link = needsProbe && !probeErr ? [`--link=${probeLib}`] : [];
  const r = spawnSync(process.execPath, [join(root, 'bin/ruu.js'), 'build', full, `--backend=${backend}`, `--out=${out}`, '--cap=args', ...link, ...extra], { encoding: 'utf8' });
  return r.status === 0 ? null : (r.stdout + r.stderr).trim().split('\n').slice(-3).join(' | ');
};
// One program per (backend, fixture): the ten shapes share leakcheck.ruu, the declared-leak rows
// bring their own fixture. Built lazily, once each.
const programFor = (backend, from) => {
  const key = `${backend}:${from}`;
  if (!programs.has(key)) {
    const out = join(work, `${backend}-${from.replace(/[^a-z0-9]+/gi, '_')}`);
    const err = build(backend, out, from);
    programs.set(key, err ? { error: err } : { cmd: backend === 'llvm' ? join(out, 'program') : join(out, 'program.mjs') });
  }
  return programs.get(key);
};
const programs = new Map();
// The fixtures that declare extern "C" fn ruu_probe_phase need a definition to link against. The
// shim allocates nothing, so it cannot move a count; it is committed next to them.
const probeLib = join(work, 'liballoc_probe.a');
const probeErr = (() => {
  const o = join(work, 'alloc_probe.o');
  const objs = [];
  for (const c of ['alloc_probe.c', 'exit_probe.c']) {
    const o = join(work, c.replace(/\.c$/, '.o'));
    const r = spawnSync(process.env.CC || 'cc', ['-c', '-fPIC', '-O1', '-o', o, join(process.env.LEAK_FIXTURE_ROOT || root, 'examples/leak', c)], { encoding: 'utf8' });
    if (r.status !== 0) return `could not compile examples/leak/${c}`;
    objs.push(o);
  }
  const r2 = spawnSync('ar', ['rcs', probeLib, ...objs], { encoding: 'utf8' });
  return r2.status === 0 ? null : 'could not archive the probe shims';
})();

const BACKENDS = [];
{
  const interp = { name: 'interpreter', cmd: process.execPath, pre: [join(root, 'bin/ruu.js'), 'run', src, '--cap=args', '--'] };
  BACKENDS.push(interp);
  const jsOut = join(work, 'js');
  const jsErr = build('js', jsOut);
  if (!jsErr) BACKENDS.push({ name: 'js', cmd: process.execPath, pre: [join(jsOut, 'program.mjs')] });
  else BACKENDS.push({ name: 'js', error: jsErr });
  const wasmOut = join(work, 'wasm');
  const wasmErr = build('wasm', wasmOut);
  if (!wasmErr) BACKENDS.push({ name: 'wasm', cmd: process.execPath, pre: [join(wasmOut, 'program.mjs')] });
  else BACKENDS.push({ name: 'wasm', error: wasmErr });
  const llvmOut = join(work, 'llvm', 'program');
  const llvmErr = build('llvm', llvmOut);
  if (!llvmErr) BACKENDS.push({ name: 'llvm', cmd: join(llvmOut, 'program'), pre: [] });
  else BACKENDS.push({ name: 'llvm', error: llvmErr });
}

const RUSAGE = 'import resource,subprocess,sys\n' +
  'r = subprocess.run(sys.argv[1:])\n' +
  'if r.returncode != 0: sys.exit(r.returncode)\n' +
  'print("maxrss", resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss)\n';

// Peak RSS in bytes for one run: the kernel's max resident set for that child, in kB on Linux.
function peak(cmd, args) {
  const r = spawnSync('python3', ['-c', RUSAGE, cmd, ...args], { encoding: 'utf8' });
  const m = /maxrss (\d+)/.exec(r.stdout || '');
  if (r.status !== 0 || !m) {
    const why = ((r.stderr || '') + (r.stdout || '')).trim().split('\n').slice(-2).join(' | ');
    return { err: `exit ${r.status}: ${why}` };
  }
  return Number(m[1]) * 1024;
}

// The exact counter. mtrack_live.c interposes the allocator and prints "LIVE total=<blocks>
// bytes=<bytes>" for what is still outstanding at exit. If it will not build, this gate cannot
// measure exactly, and that is a failure rather than a quieter measurement.
const mtrackSo = join(work, 'mtrack.so');
// The counter's SOURCE HASH travels with every number it produces. A stale binary named after a source
// file is worse than no provenance at all: it looks like provenance. Measured once, printed in every
// header, so a reading can never be attributed to a file it was not built from.
const mtrackSrc = process.env.LEAK_MTRACK_SRC || join(root, 'tools/leak/mtrack_live.c');
const mtrackHash = existsSync(mtrackSrc) ? createHash('sha256').update(readFileSync(mtrackSrc)).digest('hex') : 'NO-SOURCE';
const shimTag = `mtrack_live.c@${mtrackHash.slice(0, 12)}`;
const mtrackBuild = (() => {
  for (const cc of [process.env.CC || 'cc', 'cc', 'gcc']) {
    const r = spawnSync(cc, ['-shared', '-fPIC', '-O1', '-o', mtrackSo, process.env.LEAK_MTRACK_SRC || join(root, 'tools/leak/mtrack_live.c')], { encoding: 'utf8' });
    if (r.status === 0) return null;
  }
  return 'no C compiler could build tools/leak/mtrack_live.c';
})();

function exact(cmd, args, iterations, endsByExit) {
  if (mtrackBuild) return { err: mtrackBuild };
  // One code path for a row and for a hand-run: measure() withholds the number unless the program
  // exited 0, the counter printed a total, and the program echoed the iteration count it was given.
  // The echoed count is the check that catches a fixture which ran zero iterations and exited 0.
  // A row that ends through _exit() cannot print, so the echo check is off for it by name; its
  // baseline floor is what proves it iterated (see the endsByExit rows).
  const r = measure({ cmd, args, preload: mtrackSo, expectEcho: endsByExit ? null : iterations });
  if (r.refused) return { err: r.refused };
  // A LIVE COUNT IS ONLY WORTH SOMETHING ON A CLEAN ALLOCATOR HISTORY. A double free decrements a
  // block that is still allocated when the chunk was reused in between (measured: total=0 with the
  // block still live and writable, and the double-free count itself stayed 0, so the under-count is
  // silent), and an unknown free means the counter was handed a pointer it never issued. Neither can
  // be certified, so the row refuses rather than reporting a number that looks clean.
  const hist = /LIVE unknown_free=(\d+) double_free=(\d+)/.exec(r.stderr || '');
  if (hist && (Number(hist[1]) > 0 || Number(hist[2]) > 0)) {
    return { err: `the allocator history is not clean (unknown_free=${hist[1]} double_free=${hist[2]}), so the live count cannot be certified` };
  }
  if (/LIVE SATURATED/.test(r.stderr || '')) {
    const sat = /LIVE SATURATED lost=(\d+) cap=(\d+)/.exec(r.stderr);
    return { err: `the counter's side table is full: ${sat[1]} allocations of ${sat[2]} slots could not be recorded, so this size cannot be judged exactly (lower --n, or raise CAP in tools/leak/mtrack_live.c)` };
  }
  return { blocks: r.blocks, bytes: r.bytes, allocs: r.allocs, ran: true, out: r.tail };
}

// SELF-TEST OF THE REFUSAL. The history check above is the only rule in this file that turns a
// clean-looking number into a refusal, so it is exercised on a program built to trip it: the
// contract fixture's double-free mode, which frees one small block twice. Remove the check and this
// exits 1 with the row judged instead; a refusal here is the check working.
if (process.argv.includes('--selftest')) {
  const cbin = join(work, 'contract');
  const built = spawnSync(process.env.CC || 'cc', ['-O1', '-o', cbin, join(root, 'tools/leak/contract.c')], { encoding: 'utf8' });
  if (built.status !== 0) { console.error('selftest: could not build tools/leak/contract.c'); process.exit(1); }
  // THREE REFUSALS, and the second and third are the ones that matter most: a child that dies on a
  // signal prints no LIVE line, and a gate that read a missing total as 0/0 would report a
  // segfaulting shape as a perfect non-leak. Each case must produce NO number at all.
  const cases = [
    ['double-free', /cannot be certified/, 'an unclean allocator history'],
    ['double-free-big', /died on SIGSEGV/, 'a child that segfaults above the mmap threshold'],
    ['abort-signal', /died on SIGABRT/, 'a child that aborts before printing a total'],
  ];
  let bad = 0;
  for (const [mode, want, what] of cases) {
    const r = exact(cbin, [mode], 0, true);
    const ok = Boolean(r.err) && want.test(r.err) && r.blocks === undefined && r.bytes === undefined;
    console.log(ok ? `selftest: refused ${what} - ${r.err}` : `selftest: FAILED for ${what}, got ${JSON.stringify(r)}`);
    if (!ok) bad += 1;
  }
  process.exit(bad === 0 ? 0 : 1);
}


// THE EXECUTABLE TABLE. tools/leak/MUTATIONS.md is a set of claims; this makes the claims run. Each
// mutation names the file it edits, the exact text it replaces, the rows it should red, and the red
// each row must show. --mutate=<id> applies it to a TEMP COPY (never the tree), runs only the affected
// rows, and fails unless the observed red is the expected one. --mutate=all runs every mutation.
//
// Three rules, each from a failure already seen:
//   - the patch must PROVE IT APPLIED. A textual mutation that matches nothing produces an unmutated
//     run, whose normal reading then compares unequal and looks like a caught defect, or matches the
//     expectation and looks like proof. A patch that changes no bytes is its own refusal.
//   - the tree must be clean BEFORE and AFTER. A mutation left in place makes the next run measure a
//     mutated fixture, silently.
//   - the expectation is written here by a person and the observation comes from the run; the table is
//     never generated from the run.
const MUTATIONS = [
  {
    id: 'A',
    what: 'the counter stops decrementing the live count on free, so freed blocks look live',
    file: 'tools/leak/mtrack_live.c', instrument: true,
    from: '  account_del((size_t)h->req);', to: '  /* MUTANT A */',
    rows: [
      { shape: 'vecint', expect: /LEAK \(exact counter\)/ },
      { shape: 'holders-source-first', expect: /LEAK GREW \(160000 blocks over n, declared 20000\)/ },
      { shape: 'retain-vec-exit', expect: /RETENTION GREW/ },
    ],
  },
  {
    id: 'floor',
    what: 'the counter stops counting allocations, so every row falls under its derived floor',
    file: 'tools/leak/mtrack_live.c', instrument: true,
    from: '  allocs_total++;\n  account_add(n);', to: '  account_add(n);',
    rows: [{ shape: 'vecint', expect: /COULD NOT MEASURE EXACTLY: the shape allocated only 0 blocks/ }],
  },
  {
    id: 'D',
    what: "vecint's inner loop runs zero iterations, so the shape stops doing its work",
    file: 'examples/leak/leakcheck.ruu', instrument: false,
    from: '  while i < 8 { v.push(i); i += 1; }', to: '  while i < 0 { v.push(i); i += 1; }',
    rows: [{ shape: 'vecint', expect: /COULD NOT MEASURE EXACTLY: the shape allocated only 20013 blocks/ }],
  },
  {
    id: 'F',
    what: 'the C control frees the block it is supposed to leak',
    file: 'examples/leak/exit_probe.c', instrument: false,
    from: 'if (p) { ((char *)p)[0] = 1; hold = p; }', to: 'if (p) { ((char *)p)[0] = 1; hold = p; free(p); }',
    rows: [{ shape: 'control-c-retain', expect: /RETENTION LOST \(0 blocks over n, declared 20000\)/ }],
  },
  {
    id: 'G',
    what: 'exactly one extra 64 B C allocation per iteration on rebind-push: the +1 block case',
    file: 'examples/leak/rebind_push.ruu', instrument: false,
    from: 'extern "C" fn ruu_probe_phase(phase: int64);',
    to: 'extern "C" fn ruu_probe_phase(phase: int64);\nextern "C" fn ruu_leak_c();',
    also: { from: '  while i < n {\n', to: '  while i < n {\n    unsafe { ruu_leak_c(); }\n' },
    rows: [{ shape: 'rebind-push', expect: /LEAK GREW \(60000 blocks over n, declared 40000\)/ }],
  },
];


// Run one mutation from the table above against a TEMP COPY and compare what each affected row says
// with what the table says it should say. Nothing in the tree is ever written.
function runMutation(m) {
  const dirty = () => (spawnSync('git', ['-C', root, 'status', '--porcelain'], { encoding: 'utf8' }).stdout || '').trim();
  const before = dirty();
  if (before) return { id: m.id, ok: false, why: `the tree is dirty before the mutation run:\n${before}` };
  const tmp = mkdtempSync(join(tmpdir(), 'ruu-mut-'));
  let text = readFileSync(join(root, m.file), 'utf8');
  for (const p of [{ from: m.from, to: m.to }, ...(m.also ? [m.also] : [])]) {
    if (!text.includes(p.from)) return { id: m.id, ok: false, why: `the patch matched nothing in ${m.file}, so the run would have been unmutated` };
    text = text.replace(p.from, p.to);
  }
  const env = { ...process.env };
  if (m.instrument) {
    const p = join(tmp, 'mtrack_live.c');
    writeFileSync(p, text);
    env.LEAK_MTRACK_SRC = p;
  } else {
    const dst = join(tmp, 'examples', 'leak');
    mkdirSync(dst, { recursive: true });
    for (const f of readdirSync(join(root, 'examples', 'leak'))) {
      const from = join(root, 'examples', 'leak', f);
      try { copyFileSync(from, join(dst, f)); } catch { /* directories: none today */ }
    }
    writeFileSync(join(dst, basename(m.file)), text);
    env.LEAK_FIXTURE_ROOT = tmp;
  }
  const results = [];
  for (const row of m.rows) {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--backend=llvm', `--shape=${row.shape}`, '--n=20000'], { encoding: 'utf8', env });
    const line = (r.stdout || '').split('\n').find((l) => l.startsWith('llvm'));
    const observed = line ? line.split(/\s{2,}/).pop().trim() : `(no row printed; the run said: ${((r.stderr || '').trim().split('\n').pop() || 'nothing')})`;
    results.push({ shape: row.shape, ok: row.expect.test(observed), expect: row.expect.source, observed });
  }
  const after = dirty();
  const ok = results.every((x) => x.ok) && !after;
  return { id: m.id, what: m.what, ok, results, why: after ? `the tree was dirty AFTER the run:\n${after}` : null };
}



// SITE ATTRIBUTION: the same live set, split by the program frames that asked for each block.
// The instrument walks the stack with backtrace() (no frame pointer needed - the frames are the APP's),
// hashes from bt[3] so the key is the program's own frames, and prints raw base-relative offsets that
// are resolved afterwards with addr2line. Two assertions are made here and they are different:
//   (1) the site totals equal mtrack_live's totals for the SAME run, and the offsets are identical
//       across two runs of the same binary - attribution, provable with no symbols at all;
//   (2) at least one offset resolves to a line in the fixture that caused the allocation - attribution
//       to the right place. (2) is RED today on every fixture tried: the generated module carries no
//       DILocation, so the deepest named frame is the runtime helper that performs the allocation.
const siteShape = argOf('site', '');
if (siteShape) {
  const s = SHAPES.find((x) => x.shape === siteShape);
  if (!s) { console.error(`no shape named ${siteShape}`); process.exit(2); }
  const siteSrc = process.env.LEAK_SITE_SRC || join(root, 'tools/leak/mtrack_site.c');
  const siteSo = join(work, 'site.so');
  const bs = spawnSync(process.env.CC || 'cc', ['-shared', '-fPIC', '-O2', '-o', siteSo, siteSrc, '-ldl', '-lpthread'], { encoding: 'utf8' });
  if (bs.status !== 0) { console.error(`could not build mtrack_site.c: ${(bs.stderr || '').trim().split('\n').pop()}`); process.exit(1); }
  // --mode=debug for THIS build only: addr2line needs a line table, and one row's evidence does not
  // change what any other row measures.
  const out = join(work, 'site-debug');
  const err = build('llvm', out, s.src || src, ['--mode=debug']);
  if (err) { console.error(`could not build the fixture with --mode=debug: ${err}`); process.exit(1); }
  const cmd = join(out, 'program');
  const args = s.args ? s.args(n) : [s.shape, String(n)];
  const siteEnv = { ...process.env, LD_PRELOAD: siteSo, MTRK_LO: '1', MTRK_HI: '4096' };
  const parseSites = (txt) => [...txt.matchAll(/SITE cnt=(\d+) bytes=(\d+) bt=([^\n]*)/g)]
    .map((m) => ({ cnt: Number(m[1]), bytes: Number(m[2]), bt: m[3].trim() }));
  const r1 = spawnSync(cmd, args, { encoding: 'utf8', env: siteEnv });
  const r2 = spawnSync(cmd, args, { encoding: 'utf8', env: siteEnv });
  const live = spawnSync(cmd, args, { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: mtrackSo } });
  const sites = parseSites(r1.stderr || ''), sites2 = parseSites(r2.stderr || '');
  const mt = /LIVE total=(\d+) bytes=(\d+)/.exec(live.stderr || '');
  if (!mt || sites.length === 0) {
    console.log(`site ${siteShape} at n=${n}: COULD NOT ATTRIBUTE (${sites.length} sites, counter ${mt ? 'reported' : 'printed no total'})`);
    process.exit(1);
  }
  const sb = sites.reduce((a, x) => a + x.cnt, 0), sy = sites.reduce((a, x) => a + x.bytes, 0);
  const sumsMatch = sb === Number(mt[1]) && sy === Number(mt[2]);
  // bt[0..2] are the shim's own frames and are mapped at a different address every run (ASLR), so
  // the comparison starts at bt[3] - the first program frame, and the first frame the site hash uses.
  // A program frame prints as its base-relative offset; any other frame carries a leading '~' (the
  // shim's own frames and libc's move with ASLR every run, and comparing them made a stable
  // attribution read as an unstable one). The comparison uses the program frames only.
  const progFrames = (x) => x.bt.split('<').filter((f) => f && !f.startsWith('~')).join('<');
  const stable = sites.length === sites2.length && sites.every((x, i) => progFrames(x) === progFrames(sites2[i]));
  console.log(`site ${siteShape} at n=${n} (${shimTag}, ${siteSrc.endsWith('mtrack_site.c') ? 'mtrack_site.c' : siteSrc}, --mode=debug build)`);
  console.log(`  ${sites.length} sites: ${sb} blocks / ${sy} B, counter ${mt[1]} blocks / ${mt[2]} B -> ${sumsMatch ? 'MATCH' : 'DISAGREE'}`);
  console.log(`  program-frame offsets identical across two runs (shim and libc frames are marked '~' and excluded): ${stable ? 'YES' : 'NO'}`);
  // Resolution pass, after the run and outside the allocator.
  const files = new Map();
  for (const x of sites) {
    for (const off of x.bt.split('<').filter((f) => f && !f.startsWith('~'))) {
      const r = spawnSync('addr2line', ['-f', '-C', '-e', cmd, `0x${off}`], { encoding: 'utf8' });
      const [fn, loc] = (r.stdout || '').trim().split('\n');
      const file = (loc || '').replace(/:\d+.*$/, '');
      files.set(file, (files.get(file) || 0) + 1);
    }
  }
  const inFixture = [...files].filter(([f]) => f.endsWith('.ruu'));
  console.log(`  resolved frames: ${[...files].map(([f, c]) => `${f || '(none)'} x${c}`).join(', ') || 'none'}`);
  console.log(`  attribution to the fixture: ${inFixture.length} file(s) - ${inFixture.length ? 'GREEN' : 'RED: no frame names a line in the program; the generated module carries no DILocation, so the deepest named frame is the runtime helper'}`);
  process.exit(sumsMatch && stable ? 0 : 1);
}

// CROSS-INSTRUMENT: one fixture, both shims, live totals must agree EXACTLY. mtrack_live keeps the
// count in a header in front of each block; dfree.c keeps an open-addressed live SET and no header at
// all. Two different structures answering the same question is evidence; one instrument agreeing with
// its own fixture only proves it can count something nobody frees. Any difference at all is a failure,
// because a counter that reports the wrong thing is invisible to every row in the table.
const crossShape = argOf('cross', '');
if (crossShape) {
  const s = SHAPES.find((x) => x.shape === crossShape);
  if (!s) { console.error(`no shape named ${crossShape}`); process.exit(2); }
  const dfreeSo = join(work, 'dfree.so');
  const bd = spawnSync(process.env.CC || 'cc', ['-shared', '-fPIC', '-O2', '-o', dfreeSo, process.env.LEAK_DFREE_SRC || join(root, 'tools/leak/dfree.c'), '-ldl'], { encoding: 'utf8' });
  if (bd.status !== 0) { console.error(`could not build tools/leak/dfree.c: ${(bd.stderr || '').trim().split('\n').pop()}`); process.exit(1); }
  const prog = programFor('llvm', s.src || src);
  if (prog.error) { console.error(`could not build the fixture: ${prog.error}`); process.exit(1); }
  const args = s.args ? s.args(n) : [s.shape, String(n)];
  const runUnder = (so) => spawnSync(prog.cmd, args, { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: so } });
  const a = runUnder(mtrackSo);
  const d = runUnder(dfreeSo);
  const mt = /LIVE total=(\d+) bytes=(\d+)/.exec(a.stderr || '');
  const df = /DFREE fires=(\d+) live=(\d+) bytes=(\d+)/.exec(d.stderr || '');
  if (!mt || !df) {
    console.log(`cross ${crossShape}: COULD NOT COMPARE (mtrack ${mt ? 'reported' : 'printed no total'}, dfree ${df ? 'reported' : 'printed no live total'})`);
    process.exit(1);
  }
  const same = mt[1] === df[2] && mt[2] === df[3];
  console.log(`cross ${crossShape} at n=${n}: mtrack ${mt[1]} blocks / ${mt[2]} B, dfree ${df[2]} blocks / ${df[3]} B (fires=${df[1]}) -> ${same ? 'MATCH' : 'DISAGREE'}`);
  process.exit(same ? 0 : 1);
}


// THE SIZE HISTOGRAM, with the bucket boundaries printed beside the counts. mtrack_live bins by
// floor(size/16), so a row printed as "16" is 16 to 31 bytes - a bucket labelled by its lower bound gets
// read as its contents, and it was, twice. This prints the range and the mean so the label cannot be
// mistaken for the size.
if (process.argv.includes('--histogram')) {
  const seen = new Map();
  for (const s of SHAPES) {
    if (s.endsByExit) continue; // no destructor, no per-class rows
    // EACH ROW'S OWN FIXTURE: the ten shared shapes share leakcheck.ruu, the declared rows do not, and
    // building them all from the shared file ran the wrong program for every declared row.
    const prog = programFor('llvm', s.src || src);
    if (prog.error) { console.error(`could not build ${s.src || 'leakcheck.ruu'}: ${prog.error}`); process.exit(1); }
    const r = spawnSync(prog.cmd, s.args ? s.args(n) : [s.shape, String(n)], { encoding: 'utf8', env: { ...process.env, LD_PRELOAD: mtrackSo } });
    for (const m of (r.stderr || '').matchAll(/LIVE size=(\d+) count=(\d+) bytes=(\d+)/g)) {
      const k = Number(m[1]);
      const row = seen.get(k) || { shapes: [], count: 0, bytes: 0 };
      row.shapes.push(s.shape); row.count += Number(m[2]); row.bytes += Number(m[3]);
      seen.set(k, row);
    }
  }
  console.log(`size histogram at n=${n} (${shimTag} bins by floor(size/16); 99999 is the >=4 KiB bin)`);
  console.log('bucket            blocks      bytes   mean B  rows');
  for (const k of [...seen.keys()].sort((a, b) => a - b)) {
    const row = seen.get(k);
    // mtrack_live prints the BYTE size (k*16), not the class index, so the bucket is [size, size+15].
    const label = k === 99999 ? '>= 4096' : `${k}-${k + 15}`;
    console.log(`${label.padEnd(16)} ${String(row.count).padStart(7)} ${String(row.bytes).padStart(10)} ${(row.bytes / row.count).toFixed(1).padStart(7)}  ${row.shapes.join(', ')}`);
  }
  process.exit(0);
}

const mutOnly = argOf('mutate', '');
if (mutOnly) {
  const pick = mutOnly === 'all' ? MUTATIONS : MUTATIONS.filter((m) => m.id === mutOnly);
  if (!pick.length) { console.error(`no mutation named ${mutOnly}: the table has ${MUTATIONS.map((m) => m.id).join(', ')}`); process.exit(2); }
  let bad = 0;
  for (const m of pick) {
    const r = runMutation(m);
    console.log(`mutation ${r.id}: ${r.what || m.what}`);
    if (r.why) { console.log(`  REFUSED: ${r.why}`); bad += 1; continue; }
    for (const x of r.results) {
      console.log(`  ${x.shape.padEnd(20)} expected ${x.expect}`);
      console.log(`  ${''.padEnd(20)} observed ${x.observed}   ${x.ok ? 'MATCH' : 'MISMATCH'}`);
      if (!x.ok) bad += 1;
    }
  }
  console.log(bad === 0 ? `\nmutations: ${pick.length} applied, every row showed the red the table names` : `\nmutations: ${bad} disagreement(s) between the table and the run`);
  process.exit(bad === 0 ? 0 : 1);
}

const rows = [];
for (const b of BACKENDS) {
  if (only && b.name !== only) continue;
  for (const s of SHAPES) {
    if (shapeOnly && s.shape !== shapeOnly) continue;
    if (b.error) { rows.push({ backend: b.name, ...s, error: b.error }); continue; }
    // A row with its own fixture gets its own program; the ten shared shapes use the one built above.
    let cmd = b.cmd, pre = b.pre;
    if (s.src) {
      const p = programFor(b.name === 'interpreter' ? 'js' : b.name, s.src);
      if (p.error) { rows.push({ backend: b.name, ...s, error: p.error }); continue; }
      pre = b.name === 'interpreter' ? [join(root, 'bin/ruu.js'), 'run', s.src.startsWith('/') ? s.src : join(process.env.LEAK_FIXTURE_ROOT || root, s.src), '--cap=args', '--'] : [];
      cmd = b.name === 'interpreter' ? process.execPath : p.cmd;
    }
    const argsFor = (k) => (s.args ? s.args(k) : [s.shape, String(k)]);
    const a = peak(cmd, [...pre, ...argsFor(n)]);
    const c = peak(cmd, [...pre, ...argsFor(n * 2)]);
    if (typeof a !== 'number' || typeof c !== 'number') {
      rows.push({ backend: b.name, ...s, error: (a.err || c.err || 'run failed') });
      continue;
    }
    const perIter = (c - a) / n;
    // The exact pair, native rows only: on node it counts node's heap, which is not the program's.
    let blocksPer = null, bytesPer = null, allocs = null, blocksDelta = null, exactErr = null, baselineBlocks = null, ran = null, tail = '';
    if (b.name === 'llvm') {
      const e1 = exact(cmd, [...pre, ...argsFor(n)], n, !!s.endsByExit);
      const e2 = exact(cmd, [...pre, ...argsFor(n * 2)], n * 2, !!s.endsByExit);
      // A SHAPE THAT ALLOCATED NOTHING PROVES NOTHING, and its 0/0 is indistinguishable from a shape
      // that frees correctly. THE FLOOR IS DERIVED FROM THE DECLARATION, not chosen: a row declared to
      // allocate k blocks per iteration must show at least k*n total allocations at n. Measured at
      // n=20,000: vecint 40,013 allocations (2 per iteration, over its floor), string and stringarg 13
      // - the runtime's own startup, nothing per iteration. Those two rows were passing as evidence
      // that strings free correctly while exercising nothing, and the runtime's 13 is exactly why a
      // "zero allocations" test would have missed them.
      // THE FLOOR IS THE SHAPE'S OWN ALLOCATION COUNT, measured, not a single block: a freed shape
      // allocates a buffer AND a header, so a floor of 1*n let vecint pass after its inner loop was
      // made to run zero times (measured: 20,013 allocations, green, 0.00 blocks) - the floor could not
      // tell "allocated its buffer" from "allocated only its header". Each row carries the count the
      // counter reads on the named tree at the default n.
      const floorAllocs = n * (s.declAllocs ?? s.declBlocks ?? 1);
      if (e1.err || e2.err) exactErr = e1.err || e2.err;
      else if (e1.allocs < floorAllocs) exactErr = `the shape allocated only ${e1.allocs} blocks over ${n} iterations (floor ${floorAllocs}), so it did not run the shape it is named for`;
      else {
        blocksDelta = e2.blocks - e1.blocks; blocksPer = blocksDelta / n; bytesPer = (e2.bytes - e1.bytes) / n; allocs = e1.allocs;
        baselineBlocks = e1.blocks; ran = e1.ran && e2.ran; tail = e1.out;
      }
    }
    rows.push({ backend: b.name, ...s, peakN: a, peak2N: c, perIter, blocksPer, bytesPer, allocs, blocksDelta, exactErr, baselineBlocks, ran, tail });
  }
}

const mb = (b) => (b / 1048576).toFixed(1).padStart(7);
if (json) {
  console.log(JSON.stringify({ n, threshold, rows }, null, 2));
} else {
  console.log(`leak check: peak RSS at n=${n} and n=${n * 2}, difference per iteration`);
  console.log(`counter: ${shimTag} (sha256 of the source this run's counter was built from: ${mtrackHash})`);
  console.log(`bar: the exact counter asserts EQUALITY - the same [blocks, bytes] at n and 2n - and has no bar to move;`);
  console.log(`     peak RSS ${threshold} B/iteration stays as the backstop, and the two disagreeing is a failure;`);
  console.log(`     a shape declared leak or retained must match its declared blocks exactly and its bytes within 16, or this tool exits 1;`);
  console.log(`     node-hosted rows are node's peak RSS, an upper bound, and never pass or fail`);
  // THE ASSUMPTION THE WHOLE COLUMN RESTS ON, stated once per run rather than once per row: a person
  // reading a 0/0 row reads a fact, and this is the fact's precondition. It is not established by the
  // instrument, and a row whose allocator history is unclean refuses rather than certifying it.
  console.log(`assumption: the LIVE counts are exact only for a program whose allocator history is clean, and this`);
  console.log(`     instrument cannot establish that: a double free that reused the chunk is silent and can move`);
  console.log(`     the count EITHER way. A child that dies on a signal, or prints no LIVE line, is refused and`);
  console.log(`     never read as 0/0. The shapes are compiler output except copy-count-shared, rebind-push and`);
  console.log(`     retain-vec-exit and control-c-retain, which link hand-written C (examples/leak/alloc_probe.c, exit_probe.c).`);
  console.log(`shapes (${SHAPES.length}):`);
  for (const s of SHAPES) console.log(`  ${s.shape.padEnd(14)} ${s.what}${s.tracks ? ` [owed: ${s.tracks}]` : s.control ? ' [control: no fix owed]' : ''}`);
  console.log('');
  console.log('backend      shape          expect  peak(n)  peak(2n)  RSS B/it  exact blocks/it  exact B/it   allocs  result');
  for (const r of rows) {
    if (r.error) {
      console.log(`${r.backend.padEnd(12)} ${r.shape.padEnd(14)} ${r.expect.padEnd(7)} ${''.padStart(7)}  ${''.padStart(8)}  ${''.padStart(11)}  SKIPPED: ${r.error}`);
      continue;
    }
    // Only the native backend measures the program's own allocator; on node the number belongs to
    // node's heap, which grows lazily and is collected later, so it is an upper bound and never a
    // pass or a failure. The exact wasm figure is tests/wasm_leak.test.js, which reads the wasm heap.
    const exact = r.backend === 'llvm';
    // Pair equality, not a slope and not a bar: a shape that retains nothing reports the SAME
    // [blocks, bytes] at n and at 2n, because every constant cancels exactly and only a
    // per-iteration term survives. There is no number to derive and no threshold to move.
    const exactFreed = exact && r.blocksPer === 0 && r.bytesPer === 0;
    const rssFreed = r.perIter <= threshold;
    let result = !exact ? 'upper bound (node GC)'
      : r.exactErr ? `COULD NOT MEASURE EXACTLY: ${r.exactErr}`
      // A row that ends through _exit() cannot print: the runtime's flush never runs, so its stdout
      // is empty by design. For those the baseline is the proof it iterated - a shape holding two
      // blocks per iteration cannot show a hundred thousand of them without having built them.
      : r.ran === false && !r.endsByExit ? `THE SHAPE DID NOT RUN (its last line was "${r.tail}")`
      // DID IT RUN, OR DID IT STOP LEAKING? Those are different findings and the live-block count
      // cannot tell them apart: a shape that leaked 1 block per iteration holds about n blocks, so a
      // below-floor count was read as THE SHAPE DID NOT RUN - which means the day a fix lands, the
      // gate reports a harness failure instead of a fix. The evidence that it ran is the program's
      // own echo of the iteration count it was given (measured: with holders.ruu's source-first
      // branch disabled, the echo is still there and the count is 8 blocks, so the row must say LEAK
      // MISSING, not DID NOT RUN). endsByExit rows cannot echo after _exit, so they echo before it.
      : r.expect === 'freed'
        ? (!exactFreed ? 'LEAK (exact counter)'
          : !rssFreed ? 'DISAGREEMENT: the counter says freed and the process grew - find out which of the two is lying'
          : 'zero')
      : (r.expect === 'leak' || r.expect === 'retained')
        ? (r.blocksDelta !== r.declBlocks * n
          ? (r.blocksDelta < r.declBlocks * n
            ? (r.expect === 'leak' ? `LEAK MISSING (${r.blocksDelta} blocks over n, declared ${r.declBlocks * n})${VACUOUS}` : `RETENTION LOST (${r.blocksDelta} blocks over n, declared ${r.declBlocks * n})${VACUOUS}`)
            : (r.expect === 'leak' ? `LEAK GREW (${r.blocksDelta} blocks over n, declared ${r.declBlocks * n})` : `RETENTION GREW (${r.blocksDelta} blocks over n, declared ${r.declBlocks * n})`))
          : r.bytesPer < r.declBytes - QUANTUM
            ? (r.expect === 'leak' ? `LEAK MISSING (${r.bytesPer.toFixed(2)} B under ${r.declBytes} - ${QUANTUM})${VACUOUS}` : `RETENTION LOST (${r.bytesPer.toFixed(2)} B under ${r.declBytes} - ${QUANTUM})${VACUOUS}`)
            : r.bytesPer > r.declBytes + QUANTUM
              ? (r.expect === 'leak' ? `LEAK GREW (${r.bytesPer.toFixed(2)} B over ${r.declBytes} + ${QUANTUM})` : `RETENTION GREW (${r.bytesPer.toFixed(2)} B over ${r.declBytes} + ${QUANTUM})`)
              : (r.expect === 'leak' ? `leak, declared (${r.declBlocks} blocks, ${r.declBytes} B per iteration)` : `retained, declared (${r.declBlocks} blocks, ${r.declBytes} B per iteration)`))
      : 'unknown expectation';
    // A FREE CAN MAKE A ROW LOOK CLEANER THAN IT IS, AND THE COUNTER CANNOT SEE IT. The counter measures
    // what is still held, so a wrong free reds nothing here - at worst it turns a declared leak into
    // LEAK MISSING, and the cheapest way to clear that is to re-declare. So a row whose program asserts
    // something about its own bytes declares what it must print, and that is compared before any other
    // verdict. Measured on a scratch tree where the return-path free fired on the name alone: the
    // counter read a clean 8 blocks while every iteration of the program read a released block.
    const wantOut = r.expectOut ? (typeof r.expectOut === 'function' ? r.expectOut(n) : r.expectOut) : null;
    if (wantOut && r.tail !== wantOut) {
      result = `OUTPUT CHANGED ("${r.tail}" against the pinned "${wantOut}") - a free that corrupts what the row reads cannot pass as clean`;
    }
    const ex = (v) => (v === null || v === undefined ? '       n/a' : v.toFixed(2).padStart(10));
    const owner = (r.expect === 'leak' || r.expect === 'retained') ? (r.tracks ? ` [owed: ${r.tracks}]` : ' [control: no fix owed]') : '';
    console.log(`${r.backend.padEnd(12)} ${r.shape.padEnd(14)} ${r.expect.padEnd(7)} ${mb(r.peakN)}  ${mb(r.peak2N)}  ${r.perIter.toFixed(1).padStart(8)}  ${ex(r.blocksPer)}       ${ex(r.bytesPer)}  ${String(r.allocs ?? 'n/a').padStart(8)}  ${result}${owner}`);
  }
}
const native = rows.filter((r) => !r.error && r.backend === 'llvm');
// One row belongs to one bucket: a declared-leak row that falls under its floor is counted as
// vacuous, not as both vacuous and a program red.
const programRed = native.filter((r) => r.expect === 'freed'
  ? (!r.exactErr && (r.blocksPer === null || r.blocksPer !== 0 || r.bytesPer !== 0))
  : ((r.expect === 'leak' || r.expect === 'retained') && !r.exactErr && r.blocksPer !== null
    && (r.blocksDelta > r.declBlocks * n || (r.blocksDelta === r.declBlocks * n && r.bytesPer > r.declBytes + QUANTUM))));
// A row the counter refused to judge is counted on its own, whichever expectation it carries: a
// leak row that could not be measured is not a leak and not a clean shape either.
const saturated = native.filter((r) => r.exactErr && /side table is full/.test(r.exactErr));
const unmeasured = native.filter((r) => r.exactErr && !/side table is full/.test(r.exactErr));
// The instrument red: the exact counter says the shape frees and the process still grew. It is not
// clearable by raising the RSS bound, which is why it is counted separately and exits 1 on its own.
const instrumentRed = native.filter((r) => r.expect === 'freed' && !r.exactErr && r.blocksPer === 0 && r.bytesPer === 0 && r.perIter > threshold);
// The other direction of vacuity: a shape declared to leak (or to retain) that stopped showing its
// number. Without this, the fixture can quietly stop exercising what it was written for and every
// line still reads green.
const vacuous = native.filter((r) => (r.expect === 'leak' || r.expect === 'retained') && r.blocksDelta !== null && r.blocksDelta < r.declBlocks * n);
// A row that did not run is neither a leak nor a clean shape: it is a fixture that stopped
// exercising anything, and it is the one failure mode that looks exactly like a fix.
const didNotRun = native.filter((r) => !r.exactErr && (r.ran === false && !r.endsByExit));
// A row this gate could not measure is not a green: a missing toolchain, a broken build or a
// missing fixture all read as "nothing to report" otherwise, which is how a gate measures nothing
// and still passes. Node-hosted rows are exempt only because they are never judged.
const skipped = rows.filter((r) => r.error && r.backend === 'llvm');
// Saturation is its own bucket: it is not a missing toolchain, it is a size this gate cannot judge,
// and calling it "skipped" would hide it among builds that never happened.

const declaredRows = native.filter((r) => r.expect === 'leak' || r.expect === 'retained').length;
// The count of declared rows is printed on every run, next to the reds: the owner check stops a
// declaration being added SILENTLY, and this number makes one visible to whoever reads the run
// without reading the diff.
const summary = `${programRed.length} program red, ${instrumentRed.length} instrument red (counter and RSS disagree), ${declaredRows} declared (leak or retained, each naming its owner), ${vacuous.length} vacuous, ${didNotRun.length} did not run, ${skipped.length} skipped, ${unmeasured.length} could not be measured, ${saturated.length} counter saturated (too many live blocks for this size)`;
if (json) console.error(`summary: ${summary}`);
else { console.log(''); console.log(`summary: ${summary}`); }
process.exit(programRed.length || instrumentRed.length || vacuous.length || didNotRun.length || skipped.length || unmeasured.length || saturated.length ? 1 : 0);
