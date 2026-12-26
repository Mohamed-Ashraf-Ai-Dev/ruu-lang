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
// Counts are asserted by tests/owned_returns_rule.test.js, which also fails if a native with a string
// return is in no class at all. (This comment used to name tools/leak/owned_returns_check.mjs, which is
// not in the tree: a citation to a file nobody can open is a claim with no reader.)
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
// Natives that return a Result they BUILT: the wrapper block and the payload inside it are both the
// callee's own allocations, so the caller owns both - the wrapper can be released as soon as `?` has
// read the payload, and the payload is the binding's to free. Same evidence discipline as the two
// tables above: a row needs the emitter fact, and a native that hands back a block it was given (or
// one it keeps in a static) must not appear here.
export const FRESH_RESULT_RETURNS = new Map([
  // core::ok builds the Result wrapper on every path: the i64 form is std_ok_i64 -> std_res, and the
  // f64 forms call std_res directly, which allocates 16 bytes with ruu_rt_alloc and memcpys the tag
  // and the payload word into it. The payload word may point at a value the caller passed, so this
  // row claims the WRAPPER is fresh and says nothing about the payload.
  ['core::ok', { evidence: 'body-read', why: 'ruu_std_core_ok_i64 is std_ok_i64 -> std_res(0,&v) and ruu_std_core_ok_f/_f_i/_f_u call std_res directly; std_res allocates the 16-byte Result block with ruu_rt_alloc and memcpys the tag and the payload word into it, so every path returns a block the callee built' }],
  ['fs::read_bytes', { evidence: 'body-read', why: 'ruu_std_fs_read_bytes allocates the payload with crypto_block(n) and wraps it with std_ok_ptr, which allocates the Result block; neither aliases an argument and the temp read buffer is libc memory freed before the return' }],
]);

// THE OTHER HALF OF A FRESH RESULT: the payload. FRESH_RESULT_NATIVES proves the wrapper - every return
// path builds a new Result block - and says nothing about the word inside it. For most natives that
// word is a scalar or a block the same call built, so taking it as the binding's own is right. For the
// rows below it is a POINTER INTO AN ARGUMENT, and a caller that frees it frees the value it passed in.
// This table is the veto that keeps those names out of the free while leaving them in the table: the
// wrapper they build is still nobody else's, and refusing both halves would leak it for no reason.
//
// A row here is a body read of the return expression, and the same evidence discipline applies: no
// evidence, no veto, and the gate refuses a name that no table marks (a veto on a name nobody frees
// is a comment, not a rule).
export const BORROWED_RESULT_PAYLOAD = new Map([
  ['json::as_string', { evidence: 'body-read', why: 'ruu_std_json_as_string is std_ok_ptr(js_ptr(v, 1)): the Ok payload is the string stored inside the JsonValue the caller passed, so the caller owns the wrapper and not the payload' }],
]);

export function borrowedResultPayload(name, table = BORROWED_RESULT_PAYLOAD) {
  const row = table.get(name);
  return !!(row && row.evidence);
}

export function freshResultReturn(name, table = FRESH_RESULT_RETURNS) {
  const row = table.get(name);
  return !!(row && row.evidence);
}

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
