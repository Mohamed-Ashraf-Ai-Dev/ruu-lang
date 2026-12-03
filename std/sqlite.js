// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// sql: an embedded relational database (one file or in-memory), on the vendored SQLite
// amalgamation. The engine is a native C library: it runs on the llvm backend (host and
// android targets), so on the interpreter and the js backend these names exist so programs
// typecheck and report a stable error instead of a missing name.
//
//   sql::open(path) -> Result<int64>          database handle; ":memory:" for a private in-memory db
//   sql::close(h) -> int64                    0 on success; finalizes the db's statements first
//   sql::exec(h, sql) -> Result<int64>        runs one or more statements; Ok = rows changed
//   sql::prepare(h, sql) -> Result<int64>     statement handle
//   sql::bind_text/int/float/null/bytes(st, i, v) -> int64   sqlite result code, 0 ok; i is 1-based
//   sql::step(st) -> int64                    1 a row, 0 done, -<sqlite error code>
//   sql::reset(st) / sql::clear_bindings(st) -> int64
//   sql::column_count(st) -> int64
//   sql::column_name(st, i) -> string         i is 0-based; "" out of range
//   sql::column_type(st, i) -> int64          1 integer, 2 float, 3 text, 4 blob, 5 null
//   sql::column_int/float/text/bytes(st, i)   the value; 0/0.0/""/empty out of range
//   sql::finalize(st) -> int64                releases the statement
//   sql::errmsg(h) -> string                  the db's last error message
//   sql::changes(h) -> Result<int64>          rows changed by the last statement
//   sql::last_insert_id(h) -> Result<int64>   rowid of the last insert
//   sql::libversion() -> string               the SQLite engine version
import { BadArg, safe } from './values.js';

const native = () => { throw new BadArg('sql::unsupported_backend', 'sql:: needs the llvm backend (SQLite is a native C library there; the interpreter and the js backend have no engine)'); };

export function register(reg) {
  reg.define('sql::open', 1, safe(native));
  reg.define('sql::close', 1, safe(native));
  reg.define('sql::exec', 2, safe(native));
  reg.define('sql::prepare', 2, safe(native));
  reg.define('sql::bind_text', 3, safe(native));
  reg.define('sql::bind_int', 3, safe(native));
  reg.define('sql::bind_float', 3, safe(native));
  reg.define('sql::bind_null', 2, safe(native));
  reg.define('sql::bind_bytes', 3, safe(native));
  reg.define('sql::step', 1, safe(native));
  reg.define('sql::reset', 1, safe(native));
  reg.define('sql::clear_bindings', 1, safe(native));
  reg.define('sql::column_count', 1, safe(native));
  reg.define('sql::column_name', 2, safe(native));
  reg.define('sql::column_type', 2, safe(native));
  reg.define('sql::column_int', 2, safe(native));
  reg.define('sql::column_float', 2, safe(native));
  reg.define('sql::column_text', 2, safe(native));
  reg.define('sql::column_bytes', 2, safe(native));
  reg.define('sql::finalize', 1, safe(native));
  reg.define('sql::errmsg', 1, safe(native));
  reg.define('sql::changes', 1, safe(native));
  reg.define('sql::last_insert_id', 1, safe(native));
  reg.define('sql::libversion', 0, safe(native));
}
