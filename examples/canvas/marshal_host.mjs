// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
export default {
  t_add: (a, b) => a + b,
  t_neg_u: (a) => (4294967296 - a) >>> 0,
  t_big: (a) => a + 1n,
  t_half: (x) => x / 2,
  t_not: (b) => !b,
  t_shout: (s) => s.toUpperCase() + '!',
  t_len: (s) => new TextEncoder().encode(s).length,
  t_rev: (b) => Uint8Array.from(b).reverse(),
  t_sum: (b) => b.reduce((n, x) => n + x, 0),
  t_call: (f) => { f(); },
  t_call_s: (f) => { f('from host: ünï'); },
  t_call_f: (f) => { f(16.5); },
  t_note: (s) => { process.stdout.write('note ' + s + '\n'); },
};
