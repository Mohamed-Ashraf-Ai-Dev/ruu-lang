# extern "C": a real library's own getters

`main.ruu` binds four SQLite functions and calls them. Each one returns a pointer the library
owns - a static buffer inside `libsqlite3.a`, never ours to free - so each is declared
`-> borrowed string`. Ruu copies the bytes at the call and leaves the C pointer alone.

Build and run against the vendored amalgamation:

    ruu build examples/sqlite-ffi/main.ruu --backend=llvm \
      --link=compiler/backend/vendor/sqlite/libsqlite-host.a --out=/tmp/sqlite-ffi
    /tmp/sqlite-ffi/program

The same program cross-compiles for Android with the arm64 archive
(`libsqlite-android.a`), which is build-verified in `tests/c_abi.test.js`.

Why the declaration says `borrowed`: `-> string` adopts the pointer and frees it at scope end,
which is right for `strdup` and wrong for every getter in the list above. See docs/C_ABI.md.
