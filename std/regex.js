// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// regex: regular expressions on the vendored PCRE2 (8-bit code units, Unicode on).
//
// The engine is a native C library: the llvm backend (host and Android targets) and the wasm
// backend (wasm32-wasi) run PCRE2, so on the interpreter and the js backend these names exist so a
// program typechecks and reports a stable error instead of a missing name - the same shape
// std/sqlite.js uses for SQLite. A program calls the module (import regex; regex::compile(...)).
//
// The dialect question, answered here rather than left to be discovered: PCRE2 syntax is the
// language's syntax, and node's RegExp (which is what the js backend would use) agrees with PCRE2 on
// the core - literals, classes, quantifiers, groups, alternation, anchors, \d \w \s \b, named
// groups, backreferences, lookahead and lookbehind, \p{...} - and does not on possessive
// quantifiers (a++), atomic groups (?>...), \K, recursion, \Q...\E, \A \z, \h, POSIX classes and
// inline flags. Using node's engine here would make those patterns MATCH DIFFERENTLY on two
// backends instead of failing, so this backend answers Err(regex::unsupported_backend) until there
// is an engine whose agreement is stated and tested, not assumed.
import { BadArg, safe } from './values.js';

const native = () => { throw new BadArg('regex::unsupported_backend', 'regex:: needs the llvm or wasm backend (PCRE2 is a native C library there; the interpreter and the js backend have no engine whose behaviour matches it)'); };

export function register(reg) {
  reg.define('rx::compile', 2, safe(native));
  reg.define('rx::match', 3, safe(native));
  reg.define('rx::groups', 1, safe(native));
  reg.define('rx::start', 2, safe(native));
  reg.define('rx::end', 2, safe(native));
  reg.define('rx::name_index', 2, safe(native));
  reg.define('rx::free', 1, safe(native));
}
