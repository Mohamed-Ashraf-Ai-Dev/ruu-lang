# extern "C": calling a C library

`mylib.c` is a tiny C library and `mylib_demo.ruu` is its Ruu binding (the "header": one
`extern "C" fn` line per C function) plus a program that calls it. Build and run:

    zig cc -c examples/c_abi/mylib.c -o /tmp/mylib.o
    zig ar rcs /tmp/libmylib.a /tmp/mylib.o
    ruu build examples/c_abi/mylib_demo.ruu --backend=llvm --link=/tmp/libmylib.a --out=/tmp/demo
    /tmp/demo/program

See docs/C_ABI.md for the rules.
