# Every dispatcher on a node kind, and whether an unknown kind is caught or skipped

The ownership pass learned this the hard way: its visitors switch on expression node kind, and a
kind with no case fell out of the switch in silence, so everything inside that node was skipped and
the borrow checker never saw it. Eight kinds were being skipped that way. The fix was a throw, and
the same shape is now in the checker, the interpreter and the ownership pass.

This is the rest of them. Every `switch` in `compiler/` whose subject is a node kind - `X.type`,
`t.k`, `t.kind` - is listed below: 47 sites in all, 23 that stop an unknown kind and
24 that answer it with a default. `tests/dispatcher_enumeration.test.js` re-derives this list from
the source and fails when it changes, so a new dispatcher or a removed guard cannot land quietly.

Two verdicts need a word. CAUGHT means an unknown kind stops the compiler or is refused. SILENT means
it falls to a default; the verdict column then says which direction that default answers, because a
default that refuses is a missing feature and a default that allows is a hole.

| # | site | switch | verdict | what happens to a kind with no case |
| --- | --- | --- | --- | --- |
| 1 | `compiler/modules/loader.js:364` | `switch (n.type)` | SILENT | skips: an unknown node's children are not walked. This walk only attributes a file to each node for diagnostics, so a miss costs a wrong file name in a message, not a check. |
| 2 | `compiler/parser/parser.js:742` | `switch (t.kind)` | CAUGHT | throws from its default |
| 3 | `compiler/semantic/checker.js:58` | `switch (e.type)` | SILENT | safe default false: an unknown kind is treated as not diverging, which can only under-report dead code. |
| 4 | `compiler/semantic/checker.js:79` | `switch (e.type)` | SILENT | safe default false: an unknown kind is not a pure read, so a bare expression statement is still flagged. |
| 5 | `compiler/semantic/checker.js:214` | `switch (e.type)` | SILENT | safe default [e]: an unknown kind is its own leaf, which keeps the secret-shield walk conservative. |
| 6 | `compiler/semantic/checker.js:235` | `switch (t.k)` | SILENT | default false, over the type-kind set. That set is closed (prim, named, opt, ref, array, tuple, fn, dyn, unit, never, err, range) and a new kind would answer 'holds no fn' without notice. |
| 7 | `compiler/semantic/checker.js:289` | `switch (t.k)` | SILENT | no default, so an unknown type kind falls out and returns undefined (falsy). Same closed set as containsFn. |
| 8 | `compiler/semantic/checker.js:438` | `switch (t.type)` | CAUGHT | guarded: CHECKER_TYPEWALK_KINDS.has(...) after the switch, then throws |
| 9 | `compiler/semantic/checker.js:496` | `switch (it.type)` | CAUGHT | guarded: CHECKER_ITEM_KINDS.has(...) after the switch, then throws |
| 10 | `compiler/semantic/checker.js:546` | `switch (t.type)` | CAUGHT | guarded: CHECKER_RESOLVE_KINDS.has(...) after the switch, then throws |
| 11 | `compiler/semantic/checker.js:1034` | `switch (tn.type)` | CAUGHT | guarded: CHECKER_INFER_KINDS.has(...) after the switch, then throws |
| 12 | `compiler/semantic/checker.js:1072` | `switch (tn.type)` | CAUGHT | guarded: CHECKER_MENTIONS_KINDS.has(...) after the switch, then throws |
| 13 | `compiler/semantic/checker.js:1301` | `switch (it.type)` | CAUGHT | guarded: CHECKER_SIGNATURE_KINDS.has(...) after the switch, then throws |
| 14 | `compiler/semantic/checker.js:1549` | `switch (s.type)` | CAUGHT | guarded: CHECKER_STMT_KINDS.has(...) after the switch, then throws |
| 15 | `compiler/semantic/checker.js:1705` | `switch (e.type)` | CAUGHT | guarded: CHECKER_EXPR_KINDS.has(...) after the switch, then throws |
| 16 | `compiler/semantic/checker.js:2282` | `switch (e.type)` | SILENT | returns null: not a place. An unknown kind cannot be assigned to, so it refuses rather than allows. |
| 17 | `compiler/semantic/checker.js:2891` | `switch (p.type)` | SILENT | SKIPS: an unknown pattern kind matches nothing and binds nothing. Pattern kinds are parser-produced and closed (wildcard, binding, or, literal, range, tuple, optional, variant). |
| 18 | `compiler/semantic/ownership.js:105` | `switch (t.k)` | SILENT | default TRUE, over the type-kind set: an unknown kind answers 'is a copy'. That is the unsafe direction - a copy is never freed twice and a move is - so this is one of the two defaults in the compiler that answer for the wrong side if a type kind is ever added. |
| 19 | `compiler/semantic/ownership.js:335` | `switch (e.type)` | SILENT | returns null: not a place, so it refuses rather than allows. |
| 20 | `compiler/semantic/ownership.js:548` | `switch (s.type)` | CAUGHT | guarded: OWNERSHIP_STMT_KINDS.has(...) after the switch, then throws |
| 21 | `compiler/semantic/ownership.js:879` | `switch (e.type)` | CAUGHT | guarded: ORIGIN_KINDS.has(...) after the switch, then throws |
| 22 | `compiler/semantic/ownership.js:995` | `switch (e.type)` | CAUGHT | guarded: READ_KINDS.has(...) after the switch, then throws |
| 23 | `compiler/interpreter/interpreter.js:454` | `switch (s.type)` | CAUGHT | guarded: INTERP_EXEC_KINDS.has(...) after the switch, then throws |
| 24 | `compiler/interpreter/interpreter.js:518` | `switch (e.type)` | CAUGHT | guarded: INTERP_PLACE_KINDS.has(...) after the switch, then throws |
| 25 | `compiler/interpreter/interpreter.js:556` | `switch (e.type)` | CAUGHT | guarded: INTERP_EXPR_KINDS.has(...) after the switch, then throws |
| 26 | `compiler/interpreter/interpreter.js:765` | `switch (p.type)` | SILENT | SKIPS: an unknown pattern kind returns undefined, so the pattern never matches - a wrong answer at run time, in the reference interpreter only. |
| 27 | `compiler/site/selector.js:146` | `switch (sm.k)` | SILENT | default false: an unknown selector component does not match. Selector components come from the CSS parser, not the AST. |
| 28 | `compiler/backend/js.js:73` | `switch (n.type)` | SILENT | default false: 'does not alias a live place'. Unsafe in principle; the expression kinds it answers for are a closed set. |
| 29 | `compiler/backend/js.js:584` | `switch (s.type)` | CAUGHT | throws from its default |
| 30 | `compiler/backend/js.js:947` | `switch (p.type)` | CAUGHT | throws from its default |
| 31 | `compiler/backend/js.js:1009` | `switch (e.type)` | CAUGHT | throws from its default |
| 32 | `compiler/backend/llvm.js:2444` | `switch (v.type)` | SILENT | default false: 'not a fresh block', so nothing is freed on an unknown kind. It refuses to free rather than freeing wrongly. |
| 33 | `compiler/backend/llvm.js:5340` | `switch (syn.type)` | SILENT | no default: an unknown syntax kind binds no generics and the signature is left unresolved. Syntax kinds are parser-produced and closed. |
| 34 | `compiler/backend/llvm.js:7133` | `switch (s.type)` | CAUGHT | throws from its default |
| 35 | `compiler/backend/llvm.js:8249` | `switch (e.type)` | CAUGHT | throws from its default |
| 36 | `compiler/backend/llvm.js:10187` | `switch (p.type)` | CAUGHT | throws from its default |
| 37 | `compiler/ir/print.js:40` | `switch (s.type)` | SILENT | default prints the statement's kind name: the IR printer prints something unreadable and never throws. Debug output only. |
| 38 | `compiler/ir/print.js:63` | `switch (e.type)` | SILENT | default prints the expression's kind name. Debug output only. |
| 39 | `compiler/ir/print.js:112` | `switch (t.type)` | SILENT | default prints the type's kind name. Debug output only. |
| 40 | `compiler/ir/lower.js:100` | `switch (e.type)` | CAUGHT | throws from its default |
| 41 | `compiler/ir/takes.js:159` | `switch (node.type)` | CAUGHT | throws from its default |
| 42 | `compiler/types/types.js:50` | `switch (a.k)` | SILENT | default TRUE: an unknown type kind compares equal. Unsafe direction, over the same closed type-kind set as computeCopy - the other of the two wrong-side defaults. |
| 43 | `compiler/types/types.js:75` | `switch (t.k)` | SILENT | no default: an unknown type kind prints as undefined. Diagnostic text only. |
| 44 | `compiler/lsp/server.js:229` | `switch (n.type)` | SILENT | skips: an unknown node's children are not walked. Editor features only; nothing is compiled. |
| 45 | `compiler/audit/audit.js:91` | `switch (node.type)` | SILENT | skips: an unknown node's children are not walked, so the audit misses findings under it. The audit is advisory, not a gate. |
| 46 | `compiler/audit/audit.js:321` | `switch (s.type)` | SILENT | default walks the statement, so children are still visited and nothing is skipped. |
| 47 | `compiler/audit/audit.js:411` | `switch (e.type)` | SILENT | default walks the expression and returns null: children visited, no taint carried. |

## What this list says is worth fixing

Two defaults answer in the unsafe direction, both over the closed type-kind set: `computeCopy` in
compiler/semantic/ownership.js says an unknown type kind IS a copy, and `equal` in compiler/types/types.js
says an unknown type kind IS equal. Neither can fire today - the type-kind set is closed and every kind
has a case - but if a kind is ever added they answer for the wrong side instead of stopping.

Six silent skips walk a parser-produced kind set with no guard: the checker's pattern walk, the
interpreter's pattern match, the loader's file attribution, the llvm signature walk, the LSP walk and
the audit walk. Each is the shape the ownership pass had before its throw: a new node kind joins it in
silence. None of them is a soundness hole today because the kinds they dispatch on are exactly the
kinds the parser produces, and the parser's kind set is what a new kind would extend.

The rest are conservative by construction (refuse, do not free, do not diverge, keep walking) or print
diagnostic text, where the worst case is an unreadable message.
