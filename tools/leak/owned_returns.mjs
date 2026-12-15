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
// Natives that return a Result they BUILT: the wrapper block and the payload inside it are both the
// callee's own allocations, so the caller owns both - the wrapper can be released as soon as `?` has
// read the payload, and the payload is the binding's to free. Same evidence discipline as the two
// tables above: a row needs the emitter fact, and a native that hands back a block it was given (or
// one it keeps in a static) must not appear here.
export const FRESH_RESULT_RETURNS = new Map([
  ['fs::read_bytes', { evidence: 'body-read', why: 'ruu_std_fs_read_bytes allocates the payload with crypto_block(n) and wraps it with std_ok_ptr, which allocates the Result block; neither aliases an argument and the temp read buffer is libc memory freed before the return' }],
]);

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
  ['collections::contains_string', { c: 'ruu_std_vec_contains_string', why: 'strcmp over the Vec elements; nothing is stored' }],
  ['collections::index_of_string', { c: 'ruu_std_vec_index_of_string', why: 'strcmp over the Vec elements; returns an index in an opt' }],
  ['collections::map_get', { c: 'ruu_std_map_get', why: 'pm_find compares the key; returns an opt around the stored value' }],
  ['collections::map_has', { c: 'ruu_std_map_has', why: 'pm_find compares the key and returns a bool' }],
  ['collections::map_remove', { c: 'ruu_std_map_remove', why: 'pm_remove finds the key and unlinks the node; it stores nothing of the caller key' }],
  ['collections::set_has', { c: 'ruu_std_set_has', why: 'map_search compares the key and returns a bool' }],
  ['collections::set_remove', { c: 'ruu_std_set_remove', why: 'map_search then map_remove_at; the caller key is only compared' }],
  // json::str copies the text into the JsonValue (js_str_dup), so it keeps nothing of the caller's
  // block and the caller may free it the moment the call returns. Before the copy this was a store:
  // a row here would have freed a block the JsonValue still pointed at.
  ['json::str', { c: 'ruu_std_json_str', why: 'copies the text into the JsonValue; the caller pointer is not kept' }],
  ['string::compare', { c: 'ruu_std_str_compare', why: 'compares the bytes of both arguments and returns an int' }],
  // The predicates and searches below were added on 2026-12-12, each from its C body. Every one walks
  // the bytes and returns a bool, a count or an index; none stores a pointer, and none returns one into
  // the argument. That last half matters as much as the first: a native that returned a slice OF the
  // argument would leave the caller's free dangling the result, so `why` states it explicitly.
  ['string::contains', { c: 'ruu_std_str_contains', why: 'return strstr(s, n) != NULL; reads both, stores neither, returns a bool' }],
  ['string::starts_with', { c: 'ruu_std_str_starts_with', why: 'return strncmp(s, p, strlen(p)) == 0; reads both, returns a bool' }],
  ['string::ends_with', { c: 'ruu_std_str_ends_with', why: 'strlen on both, then memcmp over the tail; reads both, returns a bool' }],
  ['string::split', { c: 'ruu_std_str_split', why: 'walks with strstr and pushes each piece through std_vec_push_range = std_vec_push_ptr(v, dup_range(s, n)), so every piece is a fresh block and the input pointer is not kept' }],
  ['binary::from_utf8', { c: 'ruu_std_bin_from_utf8', why: 'bin_from((const unsigned char*)s, strlen(s)) = crypto_block(n) + memcpy of the bytes, so the result is a new block and no pointer into s is kept' }],
  ['string::is_empty', { c: 'ruu_std_str_is_empty', why: 'return s[0] == 0; reads one byte, returns a bool' }],
  ['string::is_ascii', { c: 'ruu_std_str_is_ascii', why: 'walks the bytes and returns 0 at the first one over 0x80; reads, returns a bool' }],
  ['string::is_digit', { c: 'ruu_std_str_is_digit', why: 'std_all_in walks the code points against a range table; reads, returns a bool' }],
  ['string::is_alphabetic', { c: 'ruu_std_str_is_alphabetic', why: 'std_all_in over the alpha ranges; reads, returns a bool' }],
  ['string::is_whitespace', { c: 'ruu_std_str_is_whitespace', why: 'std_all_in over the whitespace ranges; reads, returns a bool' }],
  ['string::is_alphanumeric', { c: 'ruu_std_str_is_alphanumeric', why: 'std_all_in over the alpha and digit ranges; reads, returns a bool' }],
  ['string::is_uppercase', { c: 'ruu_std_str_is_uppercase', why: 'std_all_in over the uppercase ranges; reads, returns a bool' }],
  ['string::is_lowercase', { c: 'ruu_std_str_is_lowercase', why: 'std_all_in over the lowercase ranges; reads, returns a bool' }],
  ['string::is_punctuation', { c: 'ruu_std_str_is_punctuation', why: 'std_all_in over the punctuation ranges; reads, returns a bool' }],
  ['string::is_valid_identifier', { c: 'ruu_std_str_is_ident', why: 'walks s[i] and returns a bool; no store' }],
  ['string::hash', { c: 'ruu_std_str_hash', why: 'walks the bytes into a hash and returns it; no store' }],
  ['string::count', { c: 'ruu_std_str_count', why: 'strlen on both, then a strstr walk counting matches; reads both, returns a count' }],
  ['string::find', { c: 'ruu_std_str_find', why: 'strstr then std_cp_index, returning an OPTION OF AN INDEX - not a pointer into s; reads, keeps nothing' }],
  ['string::rfind', { c: 'ruu_std_str_rfind', why: 'memcmp walk over the tail, returning an option of an index; reads, keeps nothing' }],
  ['string::chars', { c: 'ruu_std_str_chars', why: 'builds a Vec and pushes each code point through std_vec_push_range = std_vec_push_ptr(v, dup_range(...)), so every piece is a fresh block and no pointer into s is kept' }],
  // The file calls take the path and the text as strings and only read them: fs_abs copies the path, and
  // the bytes are written straight out of the argument. None of the three returns a pointer into either.
  ['fs::write_text', { c: 'ruu_std_fs_write_text', why: 'fs_abs(p) copies the path, then fs_write_all(a, (const unsigned char*)s, strlen(s), O_TRUNC, ...) writes the argument\'s bytes; nothing is stored' }],
  ['fs::append_text', { c: 'ruu_std_fs_append_text', why: 'the same body with O_APPEND: fs_abs(p) then fs_write_all over the argument\'s bytes; nothing is stored' }],
  ['fs::read_text', { c: 'ruu_std_fs_read_text', why: 'fs_abs(p) copies the path and fs_read_all fills a fresh block that is returned; no pointer into the argument is kept' }],
  // The two the table's safety question was about: both build their result from the argument's bytes.
  ['string::slice', { c: 'ruu_std_str_slice', why: 'walks the argument to the range, then returns std_ok_ptr(dup_range(p, q - p)) - a COPY of the range in a fresh block; the error paths build their own message blocks, and no path returns a pointer into s' }],
  // The net calls read the url (and the body) and build the request in a local buffer. net_fetch_raw
  // parses the url into local char arrays, net_call memcpy's the body into its own request block, and the
  // only statics are a message buffer written with snprintf and the socket table - no pointer to either
  // argument is stored.
  ['net::http_get', { c: 'ruu_std_net_http_get', why: 'net_call("GET", url, NULL, ...) -> net_fetch_raw parses url into local arrays and builds the request in a local buffer; no store of the pointer' }],
  ['net::https_get', { c: 'ruu_std_net_https_get', why: 'the same path as http_get with TLS; url is parsed, not stored' }],
  ['net::http_post', { c: 'ruu_std_net_http_post', why: 'net_call("POST", url, body, ...) - url parsed into locals, body memcpy\'d into the request buffer; neither pointer is stored' }],
  // The trim/case/reverse/lines family: each builds a result from the argument's bytes and keeps nothing.
  ['string::trim', { c: 'ruu_std_str_trim', why: 'std_trim(s, 1, 1) ends in dup_range, so the result is a fresh block; s is read' }],
  ['string::trim_start', { c: 'ruu_std_str_trim_start', why: 'std_trim(s, 1, 0), the same dup_range result' }],
  ['string::trim_end', { c: 'ruu_std_str_trim_end', why: 'std_trim(s, 0, 1), the same dup_range result' }],
  ['string::to_upper', { c: 'ruu_std_str_to_upper', why: 'std_case(s, 1) allocates its output block; s is read' }],
  ['string::to_lower', { c: 'ruu_std_str_to_lower', why: 'std_case(s, 0) allocates its output block; s is read' }],
  ['string::reverse', { c: 'ruu_std_str_reverse', why: 'allocates n+1 and writes the reversed bytes into it; s is read' }],
  ['string::lines', { c: 'ruu_std_str_lines', why: 'builds a Vec and pushes each line through std_vec_push_range = push_ptr(dup_range(...)); s is read' }],
  ['string::split_whitespace', { c: 'ruu_std_str_split_whitespace', why: 'builds a Vec and pushes each run through std_vec_push_range = push_ptr(dup_range(...)); s is read' }],
  ['string::insert', { c: 'ruu_std_str_insert', why: 'ruu_rt_alloc(head + insn + tail + 1) then copies both strings into it; s and ins are read' }],
  ['string::has_control_chars', { c: 'ruu_std_str_has_ctl', why: 'walks the bytes and returns a bool; no store' }],
  ['string::is_numeric_text', { c: 'ruu_std_str_is_numtext', why: 'walks the bytes for digits and returns a bool; no store' }],
  ['string::max_len_ok', { c: 'ruu_std_str_max_len_ok', why: 'counts code points against a limit and returns a bool; no store' }],
  // The io family and the testing assertions: each reads the string it is given. The two that could have
  // kept it do not - std_err duplicates both the code and the message (`dup_range` on each) and tst_fail
  // snprintf's into a fresh block before handing it to std_err.
  ['io::print', { c: 'ruu_std_io_print', why: 'fputs(s, stdout), or the Android log call on that target; keeps no reference' }],
  ['io::print_line', { c: 'ruu_std_io_print_line', why: 'fputs(s, stdout) then fputc(newline); keeps no reference' }],
  ['io::eprint', { c: 'ruu_std_io_eprint', why: 'fputs(s, stderr); keeps no reference' }],
  ['io::eprint_line', { c: 'ruu_std_io_eprint_line', why: 'fputs(s, stderr) then fputc(newline); keeps no reference' }],
  ['testing::check', { c: 'ruu_std_testing_check', why: 'on failure builds its message with ruu_rt_alloc + snprintf, then std_err duplicates code and message with dup_range' }],
  ['testing::eq_int', { c: 'ruu_std_testing_eq_int', why: 'compares two ints; the message path goes through tst_fail, which snprintf\'s into a fresh block and std_err duplicates it' }],
  ['testing::eq_string', { c: 'ruu_std_testing_eq_string', why: 'strcmp on the two strings, then tst_fail on mismatch; nothing stored' }],
  ['testing::eq_bool', { c: 'ruu_std_testing_eq_bool', why: 'compares two bools, then tst_fail on mismatch; nothing stored' }],
  ['testing::fail', { c: 'ruu_std_testing_fail', why: 'std_err("test::failed", what), and std_err dup_range\'s both the code and the message' }],
  ['string::parse_int', { c: 'ruu_std_str_parse_int', why: 'std_trim(s, 1, 1) copies first and the digits are read from the copy; every error goes through std_quoted_err, which allocates a block, snprintf\'s the message into it and returns std_err(code, block) - so s is read and never stored, and the ok path returns std_ok_i64' }],
]);

// Whether this native only reads its string parameters. Null when there is no row, which every
// caller treats as "may keep it".
export function stringParamRead(name, table = STRING_PARAM_READS) {
  return table.get(name) ?? null;
}
