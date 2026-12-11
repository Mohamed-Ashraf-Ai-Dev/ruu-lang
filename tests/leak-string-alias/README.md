# Negative controls for the string borrow proof

Every change in this area moves one way: more "does not keep" answers, therefore more frees, therefore a
lower leak count whether the proof got better or worse. The leak number cannot tell those apart. These
fixtures can. Build them with the llvm backend and run them under `tools/leak/mtrack_live.c` at 2000 and
4000 iterations; blocks per iteration is the answer.

| fixture | what it holds the proof to | measured 11 Dec |
| --- | --- | --- |
| `temp_keep_repeat.ruu` | the callee calls `string::repeat(s, 1)` AND keeps the caller's pointer in a global | 1.00 block / 13.19 bytes an iteration, live 2,004 -> 4,004: the caller does NOT free, so the `string::repeat` row does not blind the proof |
| `temp_keep_from_utf8.ruu` | the same with `binary::from_utf8` | 2.00 blocks / 26.19 bytes an iteration, live 4,004 -> 8,004: the caller's string is not freed; the second block is the bytes value the callee builds |
| `borrow_alias_kept.ruu` | a callee that binds `let q = &s;` and hands `q` on, with the argument passed as a LOCAL | 0.00 blocks / 0.00 bytes, live 3 -> 3. This one does NOT isolate the borrow rule: the caller's local is freed at scope end by the base-block rule, so 0.00 is that rule doing its job |
| `borrow_alias_temp.ruu` | the same callee, with the argument passed as a TEMPORARY so no scope-end free can explain the answer | 0.00 blocks / 0.00 bytes, live 3 -> 3, on a tree that does NOT carry the withdrawn borrow narrowing |

THE FOURTH ROW IS THE OPEN ONE, and the first version of it was read wrongly. Its 0.00 means the caller
frees a temporary it handed to a callee that took the parameter's address into a local and passed that
local on. It is not a demonstrated corruption: this callee stores nothing, so freeing after the call is
safe here. What it shows is that the proof does not see the parameter behind an alias - the borrow binds a
LOCAL that aliases it, and the later call mentions `q`, not `s` - so a callee that really did keep the
reference would be judged the same way. Whether that is unsound depends on whether a `&string` can escape
a call in this language at all, which is the compiler lane's question, not this fixture's.

The rule this area needs is alias tracking: a binding that aliases the parameter makes every later use of
that name a mention. The rule that has always been there refuses every `Borrow` node in the body - crudely,
but safely - and that is the argument for why the replacement has to be a real analysis.
