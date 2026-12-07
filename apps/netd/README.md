# netd - a networked service, in Ruu

An HTTP/1.1 JSON key-value store. The server listens on a real TCP socket, parses real
requests, answers with real status codes and persists its state to a JSON file between runs.

```
GET    /health      -> 200 {"ok":true}
GET    /stats       -> 200 {"keys":N,"writes":M}
GET    /kv          -> 200 ["key", ...]
GET    /kv/<key>    -> 200 {"key":..,"value":..} | 404 {"error":"no such key"}
PUT    /kv/<key>    -> 201 {"created":..} | 200 {"updated":..}   (request body is the value)
POST   /kv/<key>    -> same as PUT
DELETE /kv/<key>    -> 200 {"deleted":..} | 404
other  /kv/<key>    -> 405
```

## What is Ruu and what is C

Everything except four socket calls is Ruu: the request parser (`lib/http.ruu`), the store,
the router, the JSON persistence (`lib/store.ruu`), and every byte of every reply. The four
socket calls live in `shim/ruu_netd.c` because the language has no server side:

| what the server needs | what Ruu's stdlib has |
| --- | --- |
| `listen(port)` | nothing |
| `accept(fd)` | nothing |
| read a request into a buffer | nothing (and no way to pass a pointer across the FFI boundary) |
| write a reply | nothing |

`net::tcp_connect` / `tcp_send` / `tcp_recv` / `tcp_close` exist and are a client only. There
is no `net::listen`, `net::accept`, `net::bind` and no `net::Server`. So the shim is declared
`extern "C"` and linked with `--link`, which is the language's documented escape hatch
(`docs/C_ABI.md`). This is the one workaround in this app; it is the gap, and it is small and
declared at the top of `main.ruu` rather than hidden.

## Build and run

```sh
# 1. compile the four socket calls (zig cc, or any C compiler)
zig cc -O2 -c shim/ruu_netd.c -o /tmp/ruu_netd.o

# 2. build the server natively, linking the shim
export RUU_ZIG=$PWD/zig/zig
node bin/ruu.js build apps/netd/main.ruu --backend=llvm --out=/tmp/netd --cap=args --link=/tmp/ruu_netd.o

# 3. run it
/tmp/netd/program --port=8099 --file=/tmp/netd/kv.json

# 4. talk to it
curl -s -X PUT --data-binary 'Ruu says hi' http://127.0.0.1:8099/kv/greeting
curl -s http://127.0.0.1:8099/kv/greeting
curl -s http://127.0.0.1:8099/kv
curl -s http://127.0.0.1:8099/stats
curl -s -X DELETE http://127.0.0.1:8099/kv/greeting
```

`--cap=args` is required: `os::args` is capability-gated and a build without it aborts with
`os::denied` at the first call. `--port` defaults to 8080, `--file` to `kv.json`.

## Tests

```sh
node bin/ruu.js test apps/netd/tests.ruu
# 6 passed, 0 failed
```

The tests cover the request-line parser (method, path, query, body), the reply shape
(status line, `Content-Length`, `Connection: close`), the routes (200/201/404/405), full CRUD
against the store, JSON escaping of quotes, and a store JSON round trip. No sockets, so they
run on the interpreter and on every backend.

## Verified

Run on 2026-12-07 on this machine, native build at `/tmp/netd/program`:

- `GET /health` -> `{"ok":true}` 200; `PUT` a new key -> 201; `PUT` again -> 200; `GET` -> the
  value; `GET /kv` -> the key list; `GET /stats` -> `{"keys":2,"writes":3}`; missing key -> 404;
  `DELETE` -> 200; `DELETE` again -> 404.
- `kv.json` written after every write: `{"version":1,"writes":4,"keys":["greeting"],"values":["Ruu says hi again"]}`.
- Restart: a second process on the same file answered `{"key":"greeting","value":"Ruu says hi again"}`
  and `{"keys":1,"writes":4}`, so state survives the process.
- 100 sequential `PUT`s: 100/100 answered 200 or 201, 0 errors; `writes` went 4 -> 104; the five
  rotating keys each held their last value.

Limits, stated plainly: one connection at a time (the accept loop is sequential, which is fine
for this workload and is what a single-threaded server does), no keep-alive (`Connection: close`
on every reply), and values are capped at 64 KiB with a 413.

## Language gaps found here

1. **No server side of the network API.** `net` has `tcp_connect`, `tcp_send`, `tcp_recv`,
   `tcp_close` and no `listen`, `accept` or `bind`, so no program written in Ruu alone can
   accept a connection. Worked around with four `extern "C"` declarations and `--link`; the
   gap is a listener, not a whole networking stack.
2. **No bytes or pointers across the FFI boundary.** A C function cannot fill a buffer the Ruu
   side owns, so `ruu_read_request` has to `malloc` and hand back a `char *` that Ruu adopts as
   a `string`. Reading into a caller-provided slice would be the natural shape and is not
   expressible.
3. **A string literal containing `{` must double it** (`"{{\"ok\":true}}"`), because `{` starts
   an interpolation hole. Hand-writing JSON in Ruu is therefore slightly awkward; building the
   tree with `json::obj` avoids it.
4. **`??` binds tighter than `==`**: `map_get(..) ?? "" == "Ruu"` is a type error, and
   `(map_get(..) ?? "") == "Ruu"` is what you mean. Worth knowing before it costs an hour.
5. **Modules are referenced by base name, not by import path**: `import lib.http;` gives you
   `http::parse_request`, not `lib::http::parse_request` and not `lib.http::`.
6. `Result<()>` from a std function cannot be `?`-propagated into a `Result<bool>` function here
   without care, so `store::save` matches on `fs::write_text` explicitly. (See the ledger app's
   note: user-written `Result<()>` does not lower on llvm at all.)
