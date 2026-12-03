// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
let last = null;
const row = (label, top) => { if (last !== null) console.log(`${String((top - last) >>> 0).padStart(10)} bytes  ${label}`); last = top; };
export default {
  t_mark(label) { row(label, this.exports().ruu_heap_top()); },
  t_len: (s) => s.length,
  t_const: () => 'a constant string from the host',
  t_cycle: (i) => 'string number ' + (i % 16),
  t_uniq: (i) => 'unique string number ' + i,
  t_bytes: (b) => b,
  t_cb: (f) => { f('constant callback text'); },
  t_cb_cycle: (f, i) => { f('callback text ' + (i % 16)); },
  t_cb_uniq: (f, i) => { f('unique callback text ' + i); },
};
