// Every native whose declared return is a string, classified by what the body hands back. The
// string-free rule may only release a call's result when the callee BUILT that block: a native that
// returns its own argument hands back a pointer somebody else owns, and freeing it would corrupt
// memory the caller still holds. Default is not owned; a native joins the fresh set only after its
// body was read, and the `verified` field says how far that reading went.
//
// Three classes, and the third is the dangerous one:
//   fresh       the body allocates and returns a block of its own -> the caller owns it
//   arg         the body returns one of its own arguments -> freeing it is a double free
//   static      the body returns a literal or a table entry with no owner -> nothing to free
//   borrowed    the body returns a pointer that belongs to a value the caller passed in
//               (a field of the Result, a string stored in the enum) -> freeing it corrupts that value
//   unknown     not established -> treated as not owned, which leaks rather than corrupts
//
// Only 'fresh' may ever enable a free. 'static' and 'borrowed' are facts worth having because they
// stop the next reader looking again; 'unknown' is a debt, and the check refuses an entry that
// moves to 'fresh' without an evidence field.
//
// Counts are asserted by tools/leak/owned_returns_check.mjs, which also fails if a native with a
// string return is in no class at all.
export const OWNED_STRING_RETURNS = new Map([
  ['string::trim', { kind: 'fresh', verified: 'body-read', why: 'std_trim ends in dup_range, so every path copies' }],
  ['string::trim_start', { kind: 'fresh', verified: 'body-read', why: 'std_trim ends in dup_range' }],
  ['string::trim_end', { kind: 'fresh', verified: 'body-read', why: 'std_trim ends in dup_range' }],
  ['string::trim_matches', { kind: 'fresh', verified: 'body-read', why: 'returns dup_range over the trimmed span' }],
  ['string::replace', { kind: 'fresh', verified: 'body-read', why: 'std_replace allocates its output block' }],
  ['string::replace_all', { kind: 'fresh', verified: 'body-read', why: 'std_replace allocates its output block' }],
  ['string::to_upper', { kind: 'fresh', verified: 'body-read', why: 'std_case allocates its output block' }],
  ['string::to_lower', { kind: 'fresh', verified: 'body-read', why: 'std_case allocates its output block' }],
  ['string::pad_left', { kind: 'fresh', verified: 'body-read', why: 'std_pad allocates, or dup_range when the width is already met' }],
  ['string::pad_right', { kind: 'fresh', verified: 'body-read', why: 'std_pad allocates, or dup_range when the width is already met' }],
  ['string::repeat', { kind: 'fresh', verified: 'body-read', why: 'allocates len*k+1 and fills it' }],
  ['string::new', { kind: 'fresh', verified: 'body-read', why: 'allocates the one-byte block (string::new contract)' }],
  ['string::reverse', { kind: 'fresh', verified: 'body-read', why: 'allocates n+1 and fills it' }],
  ['string::join', { kind: 'fresh', verified: 'body-read', why: 'builds the result in a block of its own' }],
  ['string::format_int', { kind: 'fresh', verified: 'body-read', why: 'builds the digits in a block of its own' }],
  // zip:: name: every path ends in dup_range - the entry's name copied out of the archive's own
  // buffer, or the empty string when the index is out of range. The archive's bytes belong to the
  // reader handle, so the copy is the only thing the caller may hold.
  ['mz::name', { kind: 'fresh', verified: 'body-read', why: 'ruu_std_zip_name returns dup_range of the name, or dup_range("", 0) out of range' }],
  // sdl3:: is the vendored SDL3 under sdl:: (host only). Every string it hands back is a copy:
  // SDL's driver names point into SDL's own static table and SDL_GetError points into a thread-local
  // buffer, so neither outlives a quit and neither belongs to the caller.
  ['sdl3::driver_name', { kind: 'fresh', verified: 'body-read', why: 'ruu_std_sdl_driver_name returns dup_range of SDL_GetVideoDriver, or dup_range("", 0) out of range' }],
  ['sdl3::current', { kind: 'fresh', verified: 'body-read', why: 'ruu_std_sdl_current returns dup_range of SDL_GetCurrentVideoDriver, or dup_range("", 0)' }],
  ['sdl3::version', { kind: 'fresh', verified: 'body-read', why: 'ruu_std_sdl_version formats SDL_GetVersion into a local buffer and returns dup_range of it' }],
  ['sdl3::error', { kind: 'fresh', verified: 'body-read', why: 'ruu_std_sdl_error returns dup_range of SDL_GetError, or dup_range("", 0)' }],
  ['sql::column_name', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['sql::column_text', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['sql::errmsg', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['sql::libversion', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['fs::join', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['fs::basename', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['fs::dirname', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['os::platform', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['time::format_month_name', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['time::weekday', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['json::kind', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['testing::describe', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['path::separator', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['path::normalize', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['path::file_name', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['path::extension', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['path::stem', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['path::parent', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['path::with_extension', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['binary::hex_encode', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['binary::base64_encode', { kind: 'fresh', verified: 'body-read', why: 'body returns a block it allocated' }],
  ['time::format_iso', { kind: 'fresh', verified: 'return-expression', why: 'return expression is a formatter that builds a new block; alloc site not read' }],
  ['time::format_date', { kind: 'fresh', verified: 'return-expression', why: 'return expression is a formatter that builds a new block; alloc site not read' }],
  ['time::format_time', { kind: 'fresh', verified: 'return-expression', why: 'return expression is a formatter that builds a new block; alloc site not read' }],
  ['math::decimal_format', { kind: 'fresh', verified: 'return-expression', why: 'return expression is a formatter that builds a new block; alloc site not read' }],
  ['core::type_name', { kind: 'static', verified: 'runtime-builtin', why: 'typeNameOf returns a literal (int, float, bool, ...), so there is no block to own' }],
  ['core::error_code', { kind: 'borrowed', verified: 'runtime-builtin', why: 'errorField reads a field out of the error value the caller passed in; freeing it would corrupt that value' }],
  ['core::error_message', { kind: 'borrowed', verified: 'runtime-builtin', why: 'errorField reads a field out of the error value the caller passed in; freeing it would corrupt that value' }],
  ['reflect::variant_name', { kind: 'borrowed', verified: 'runtime-builtin', why: 'returns the tag string stored inside the enum value, which the value owns' }],
]);

export const OWNED_RETURN_CLASSES = ['fresh', 'arg', 'static', 'borrowed', 'unknown'];

// The aggregate half of the same rule: a call whose result is a struct the caller owns. A separate
// table because the evidence is a different kind - a Ruu-bodied callee is proved by reading its
// returns, a builtin by reading its emitter - and a reader must be able to tell which one backs a
// row without following a comment. Every row states its `evidence`; a row without one is refused by
// the gate below, so the next row someone adds has to say why it is there.
export const OWNED_AGG_RETURNS = new Map([
  ['core::clone', { kind: 'fresh', evidence: 'emitter-read', why: 'makeClone allocates %out with ruu_rt_alloc and returns it on every path; nothing in the helper aliases the argument' }],
]);

// A row enables a free only when it says fresh AND carries its evidence, and only when the result is
// an owning aggregate: clone of an int64 hands back a scalar and there is no block to own. Anything
// else refuses, and refusing is the safe direction - it leaks instead of corrupting.
export function ownedAggReturn(name, ty, isAggType, table = OWNED_AGG_RETURNS) {
  const row = table.get(name);
  if (!row || row.kind !== 'fresh' || !row.evidence) return null;
  if (!ty || !isAggType(ty)) return null;
  return row;
}

// The other direction: a call that provably does NOT keep a pointer it is handed. The borrow veto is
// default-deny - a local passed to a call is not freed, because the callee might store the pointer -
// so this is an exception list, and a callee joins it only with the emitter fact that shows it reads
// the argument and allocates its own block instead of storing the pointer. Same evidence discipline.
export const OWNED_NON_RETAINING = new Map([
  ['core::clone', { evidence: 'emitter-read', why: 'makeClone loads the argument slots and writes a new block it allocated; the argument pointer is never stored in the result or anywhere else' }],
]);

export function nonRetainingCallee(name, table = OWNED_NON_RETAINING) {
  const row = table.get(name);
  if (!row || !row.evidence) return null;
  return row;
}

// A native that only READS a string parameter: it walks the bytes and returns a count or a bool, or
// compares two strings, and it stores no pointer to either argument and returns none of them. The
// caller keeps ownership, so a caller-side free of that block is safe.
//
// This is the evidence a caller needs before it frees a string it handed to a native. Default is
// deny: a native with no row is treated as one that may keep the pointer, so the block leaks rather
// than being freed while the callee still holds it. Every row names the C function the emitter maps
// the native to, so the claim can be checked against the implementation instead of the name.
export const STRING_PARAM_READS = new Map([
  ['print', { c: 'ruu_rt_print', why: 'fputs writes the bytes to stdout and keeps no reference to the argument' }],
  ['len', { c: 'ruu_rt_len', why: 'walks the bytes and returns a count' }],
  ['string::byte_len', { c: 'ruu_std_str_byte_len', why: 'strlen(s): reads the bytes, returns a count' }],
  ['string::char_len', { c: 'ruu_rt_len', why: 'walks the bytes and returns a count' }],
  ['string::compare', { c: 'ruu_std_str_compare', why: 'compares the bytes of both arguments and returns an int' }],
]);

// Whether this native only reads its string parameters. Null when there is no row, which every
// caller treats as "may keep it".
export function stringParamRead(name, table = STRING_PARAM_READS) {
  return table.get(name) ?? null;
}
