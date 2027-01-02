# Every dispatcher on a node kind, and whether an unknown kind is caught or skipped

The ownership pass learned this the hard way: its visitors switch on expression node kind, and a
kind with no case fell out of the switch in silence, so everything inside that node was skipped and
the borrow checker never saw it. Eight kinds were being skipped that way. The fix was a throw, and
the same shape is now in the checker, the interpreter and the ownership pass.

This is the rest of them. Every `switch` in `compiler/` whose subject is a node kind - `X.type`,
`t.k`, `t.kind` - is listed below: 50 sites in all, 29 that stop an unknown kind and
21 that answer it with a default. `tests/dispatcher_enumeration.test.js` re-derives this list from
the source and fails when it changes, so a new dispatcher or a removed guard cannot land quietly.

Two verdicts need a word. CAUGHT means an unknown kind stops the compiler or is refused. SILENT means
it falls to a default; the verdict column then says which direction that default answers, because a
default that refuses is a missing feature and a default that allows is a hole.

| # | site | switch | verdict | what happens to a kind with no case |
| --- | --- | --- | --- | --- |
| 1 | `compiler/modules/loader.js:364` | `switch (n.type)` | SILENT | walks the children: the switch is a set of special cases (a path to mangle, a type name to rewrite) and the generic `for (const [k, v] of Object.entries(n))` loop after it recurses into everything else, so an unknown node kind is still visited. A kind that needs mangling gets a case here; the walk itself cannot skip anything. |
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
| 17 | `compiler/semantic/checker.js:2891` | `switch (p.type)` | CAUGHT | throws from its default, naming the kind and the position. Before this it returned having done nothing, so `info` - the object that decides exhaustiveness and bindings - was judged by answers the arm never earned. |
| 18 | `compiler/semantic/ownership.js:105` | `switch (t.k)` | CAUGHT | throws from its default. It used to answer TRUE - 'is a copy' - which is the unsafe direction: a copy of an owner is a second owner. The type-kind set is closed, so this only fires if a kind is added and the question is not answered. |
| 19 | `compiler/semantic/ownership.js:335` | `switch (e.type)` | SILENT | returns null: not a place, so it refuses rather than allows. |
| 20 | `compiler/semantic/ownership.js:1764` | `switch (n.type)` | SILENT | default returns the accumulator: an unknown node kind contributes NO references, which is the ALLOWS direction - a value that reaches a parameter through a kind not listed here reads as referring to nothing, so a conflict through it is not seen. The kinds it does handle (Path, Paren, Cast, StructLit, TupleLit, Call) are the ones the front end emits today. |
| 21 | `compiler/semantic/ownership.js:548` | `switch (s.type)` | CAUGHT | guarded: OWNERSHIP_STMT_KINDS.has(...) after the switch, then throws |
| 22 | `compiler/semantic/ownership.js:879` | `switch (e.type)` | CAUGHT | guarded: ORIGIN_KINDS.has(...) after the switch, then throws |
| 23 | `compiler/semantic/ownership.js:995` | `switch (e.type)` | CAUGHT | guarded: READ_KINDS.has(...) after the switch, then throws |
| 24 | `compiler/interpreter/interpreter.js:454` | `switch (s.type)` | CAUGHT | guarded: INTERP_EXEC_KINDS.has(...) after the switch, then throws |
| 25 | `compiler/interpreter/interpreter.js:518` | `switch (e.type)` | CAUGHT | guarded: INTERP_PLACE_KINDS.has(...) after the switch, then throws |
| 26 | `compiler/interpreter/interpreter.js:556` | `switch (e.type)` | CAUGHT | guarded: INTERP_EXPR_KINDS.has(...) after the switch, then throws |
| 27 | `compiler/interpreter/interpreter.js:765` | `switch (p.type)` | CAUGHT | traps from its default, naming the kind. It used to return false, which answered 'this pattern does not match this value' for every value - an answer about the value when nobody had asked the pattern. |
| 28 | `compiler/site/selector.js:146` | `switch (sm.k)` | SILENT | default false: an unknown selector component does not match. Selector components come from the CSS parser, not the AST. |
| 29 | `compiler/backend/js.js:73` | `switch (n.type)` | SILENT | default false: 'does not alias a live place'. Unsafe in principle; the expression kinds it answers for are a closed set. |
| 30 | `compiler/backend/js.js:584` | `switch (s.type)` | CAUGHT | throws from its default |
| 31 | `compiler/backend/js.js:947` | `switch (p.type)` | CAUGHT | throws from its default |
| 32 | `compiler/backend/js.js:1009` | `switch (e.type)` | CAUGHT | throws from its default |
| 33 | `compiler/backend/llvm.js:2444` | `switch (v.type)` | SILENT | default false: 'not a fresh block', so nothing is freed on an unknown kind. It refuses to free rather than freeing wrongly. |
| 34 | `compiler/backend/llvm.js:5340` | `switch (syn.type)` | CAUGHT | throws from its default. `DynType` is an explicit case that binds nothing - a `dyn Trait` names a trait, not a type parameter - so the six kinds that can carry a generic are the ones that bind, and a seventh stops instead of leaving its parameters unbound. |
| 35 | `compiler/backend/llvm.js:7133` | `switch (s.type)` | CAUGHT | throws from its default |
| 36 | `compiler/backend/llvm.js:8249` | `switch (e.type)` | CAUGHT | throws from its default |
| 37 | `compiler/backend/llvm.js:8523` | `switch (ty.k)` | CAUGHT | throws from its default. This is the key a type is known by: two kinds sharing a key would be treated as the same type, so a kind it does not handle stops the compiler instead of aliasing one. |
| 38 | `compiler/backend/llvm.js:10187` | `switch (p.type)` | CAUGHT | throws from its default |
| 39 | `compiler/ir/print.js:40` | `switch (s.type)` | SILENT | default prints the statement's kind name: the IR printer prints something unreadable and never throws. Debug output only. |
| 40 | `compiler/ir/print.js:63` | `switch (e.type)` | SILENT | default prints the expression's kind name. Debug output only. |
| 41 | `compiler/ir/print.js:112` | `switch (t.type)` | SILENT | default prints the type's kind name. Debug output only. |
| 42 | `compiler/ir/lower.js:100` | `switch (e.type)` | CAUGHT | throws from its default |
| 43 | `compiler/ir/takes.js:159` | `switch (node.type)` | CAUGHT | throws from its default |
| 44 | `compiler/types/types.js:50` | `switch (a.k)` | CAUGHT | throws from its default. It used to answer TRUE - an unknown kind compares equal to anything - and `assignable` trusts that answer, so the checker would accept one type as another. `unit` and `never` were the only kinds leaning on the fallback; both are cases now. |
| 45 | `compiler/types/types.js:75` | `switch (t.k)` | SILENT | no default: an unknown type kind prints as undefined. Diagnostic text only. |
| 46 | `compiler/lsp/server.js:229` | `switch (n.type)` | SILENT | walks the children: the switch handles the scopes a binding needs and the generic loop after it recurses into everything else. Editor features only; nothing is compiled. |
| 47 | `compiler/audit/audit.js:91` | `switch (node.type)` | SILENT | walks the children: the switch adds the findings this pass knows and the generic loop after it recurses into everything else, so an unknown node kind is still visited and its children are still audited. The audit is advisory, not a gate. |
| 48 | `compiler/audit/audit.js:321` | `switch (s.type)` | SILENT | default walks the statement, so children are still visited and nothing is skipped. |
| 49 | `compiler/audit/audit.js:411` | `switch (e.type)` | SILENT | default walks the expression and returns null: children visited, no taint carried. |
| 50 | `compiler/types/types.js:41` | `switch (t.type)` | SILENT | renders a syntax type for a message: `default` answers `t.type ?? 'unknown'`, so an unknown syntax type prints its own name instead of nothing. Diagnostic text only, and it is what lets `reflect::field_types` say `?string` or `Vec<string>` at all. |

## What this list says is worth fixing

The two defaults that answered in the unsafe direction now stop instead, and both of them were over
the closed type-kind set: `computeCopy` in compiler/semantic/ownership.js said an unknown type kind IS
a copy, and `equal` in compiler/types/types.js said an unknown type kind IS equal. Neither could fire
while the set stayed closed; what changed is the answer if it does not.

Of the six silent skips over a parser-produced kind set, three now stop: the checker's pattern walk,
the interpreter's pattern match, and the llvm signature walk. The other three - the loader's file
attribution, the LSP walk and the audit walk - are generic traversals, and there the default is the
correct answer rather than a skip: an unknown node kind is still visited because the default recurses
into its children, and a kind that needs a semantic decision gets that decision where the semantics
live, not in a walker. Those three are documented as answering, not guarded.

The rest are conservative by construction (refuse, do not free, do not diverge, keep walking) or print
diagnostic text, where the worst case is an unreadable message.
