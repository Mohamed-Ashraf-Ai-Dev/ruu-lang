// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// The shape table, in one place, because two readers need it: tools/leak-check.mjs measures
// every row here, and tools/leak-gate.mjs decides whether the measurement covers the table.
// The gate derives its expected set from this list and keeps its own MUST_HAVE presence check,
// so a row added here is expected there with no edit, and a row deleted here still reds it.
export const SHAPES = [
  { shape: 'vecint', expect: 'freed', what: 'Vec<int32> local, 8 pushes, dropped' },
  { shape: 'vecgrow', expect: 'freed', what: 'Vec<int32> grown to 64, old buffers dropped' },
  { shape: 'string', expect: 'freed', what: 'concat string compared right away' },
  { shape: 'vecstring', expect: 'freed', what: 'Vec<string> with one push' },
  { shape: 'structstring', expect: 'freed', what: 'struct holding a string' },
  { shape: 'closurevec', expect: 'freed', what: 'closure capturing a Vec' },
  { shape: 'movevec', expect: 'freed', what: 'move closure capturing a Vec (original and copy)' },
  { shape: 'vecvec', expect: 'freed', what: 'Vec<Vec<int32>> holding one inner Vec' },
  { shape: 'stringarg', expect: 'freed', what: 'a fresh concat string passed to a function' },
  { shape: 'veccallback', expect: 'freed', what: 'a Vec passed to a closure' },
  // These are expected to leak today, so they are registered as 'leaks': the number is printed and
  // compared, and the run does not fail on it. A shape listed as 'freed' is enforced.
  { shape: 'structcopy', expect: 'leaks', what: 'a struct holding an int64 and a 3-element Vec, copied out of a Vec in a loop' },
  { shape: 'nestedcopy', expect: 'leaks', what: 'the same copy with the owned field one level down, inside another struct (383.8 B/iteration, 12 blocks a call)' },
  { shape: 'stringloop', expect: 'leaks', what: 'a bare string created per call and reassigned in the base scope' },
];
