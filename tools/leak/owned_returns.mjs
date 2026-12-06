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
