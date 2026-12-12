// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// regex: regular expressions on the vendored PCRE2 (8-bit code units, Unicode on).
//
// The engine is a native C library: the llvm backend (host and Android targets) and the wasm
// backend (wasm32-wasi) run PCRE2, so on the interpreter and the js backend these names exist so a
// program typechecks and reports a stable error instead of a missing name - the same shape
// std/sqlite.js uses for SQLite. A program calls the module (import regex; regex::compile(...)).
//
// THE DIALECT, AND THE TABLE THAT SETTLES IT. PCRE2 syntax is the language's syntax. The question
// this backend answers is whether node's RegExp - the only engine here - can stand in for it, and
// the answer was measured: the same 22 patterns were compiled in both engines, and the ten below
// are the ones ECMAScript rejects (PCRE2 accepts all 22).
//
//   a++              possessive quantifier
//   (?>a+)b          atomic group
//   [[:alpha:]]+     POSIX character class
//   (?i)abc          inline flags
//   a\Kb             \K (reset match start)
//   (?R)             recursion
//   \Qa.b\E         literal quoting
//   (?s).+           inline dot-all flag
//   \h+              horizontal whitespace class
//   \Aabc\z          absolute anchors
//
// The other twelve compile in both: literals, classes, greedy and lazy quantifiers, groups,
// alternation, ^ $, \d \w \s \b, named groups (?<n>...) with \k<n>, backreferences, lookahead,
// lookbehind and \p{...}. Running node's engine here would make those ten MATCH DIFFERENTLY on two
// backends instead of failing, so this backend answers Err(rx::unsupported_backend) until there is
// an engine whose agreement is stated and tested rather than assumed. tests/regex.test.js pins both
// halves: the shared core on the native backends, and this refusal.
//
// The other half of the answer is in the build, not here: PCRE2 is compiled with PCRE2_UTF and
// without PCRE2_UCP, so \w, \d and \b are ASCII on the native backends, which is what
// ECMAScript does. With UCP, \w would match Arabic letters on the phone and not in the js backend -
// right on one, wrong on the other, silently. \p{L} is the explicit Unicode escape and agrees.
import { BadArg, safe } from './values.js';

const native = () => { throw new BadArg('rx::unsupported_backend', 'regex:: needs the llvm or wasm backend (PCRE2 is a native C library there; the interpreter and the js backend have no engine whose behaviour matches it)'); };

export function register(reg) {
  reg.define('rx::compile', 2, safe(native));
  reg.define('rx::match', 3, safe(native));
  reg.define('rx::groups', 1, safe(native));
  reg.define('rx::start', 2, safe(native));
  reg.define('rx::end', 2, safe(native));
  reg.define('rx::name_index', 2, safe(native));
  reg.define('rx::free', 1, safe(native));
}
