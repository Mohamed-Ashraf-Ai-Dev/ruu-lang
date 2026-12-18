# Finding where a compiled program dies

Two instruments for the case where a built program crashes and there is no debugger on the box (there
is no gdb, lldb or valgrind here), plus one conclusion about copying that came out of using them.
Written 18 Dec after a use-after-free in the field-read stack cost an hour of "it segfaults" with no
stack at all.

## 1. A symbolised stack from a stripped build

The build links with `-Wl,--strip-all`, so a core or a fault address names nothing. Relink the SAME
objects without stripping and with `-rdynamic`, then preload a handler that prints the backtrace.

`tools/segv-trace.c`:

    #define _GNU_SOURCE
    #include <signal.h>
    #include <execinfo.h>
    #include <stdio.h>
    #include <unistd.h>
    static void h(int sig, siginfo_t *si, void *uc) {
      void *bt[48]; int n = backtrace(bt, 48);
      fprintf(stderr, "SIG %d at addr %p\n", sig, si->si_addr);
      backtrace_symbols_fd(bt, n, 2);
      _exit(139);
    }
    __attribute__((constructor)) static void init(void) {
      struct sigaction sa; sa.sa_sa_handler = 0; sa.sa_sigaction = h; sa.sa_flags = SA_SIGINFO;
      sigemptyset(&sa.sa_mask); sigaction(SIGSEGV, &sa, 0); sigaction(SIGABRT, &sa, 0);
    }

    cc -shared -fPIC -O1 -o /tmp/segh.so tools/segv-trace.c -ldl

Relink the program from the objects the build already wrote (`<out>/program.o`, the runtime object
under `$HOME/.cache/ruu/rt/<hash>/ruu_rt.o`, the host shim, and any linked C library), adding
`-rdynamic -g` and `-lm`:

    cc -pie -Wl,-z,relro -Wl,-z,now -Wl,-z,noexecstack -rdynamic -g program.o <rt.o> <shim.o> <libs> -lm -o program_dbg
    LD_PRELOAD=/tmp/segh.so ./program_dbg

That produced a five-frame symbolised stack in one shot where the stripped binary produced nothing.

## 2. The output-buffering trap, which is worse than the missing stack

THE RUNTIME BUFFERS `print`. A program that dies at line 59 prints NOTHING, so it looks like it died at
the end. `stdbuf -o0` does not help - the buffer is the runtime's, not libc's.

Consequence: truncating a program to find where it dies is a FALSE METHOD here. The truncations "pass"
because they are different allocation patterns, not because the removed code was the fault. It happened
on 18 Dec: eleven truncations all passed, and the real fault was in a statement executed by every one of
them.

What to do instead: read the fault's STACK (instrument 1) and trust it over any bisect of the source.

## 3. The ASAN recipe, and the sentence that earned it

A program-only ASAN build gives a CLEAN RUN AND A WRONG ANSWER, because the runtime's own allocations
and the code that reads them are not instrumented. That is NO RESULT rather than a negative one. So
instrument BOTH halves:

    # the IR the compiler emitted (append the fs root global the CLI appends when fs is not open)
    cp program.ll pa.ll && printf '@ruu_fs_root_default = constant ptr null\n' >> pa.ll
    zig cc -O1 -g -fsanitize=address -c pa.ll -o pa.o
    # the runtime the compiler cached for this build (newest hash under ~/.cache/ruu/rt/)
    zig cc -O1 -g -fsanitize=address -c <rt>/ruu_rt.c -o rt_asan.o
    cc -fsanitize=address -pie -Wl,-z,relro -Wl,-z,now -Wl,-z,noexecstack \
       pa.o rt_asan.o <shim.o> <libstb-host.a> -lm -o program_asan
    GFX_DIR=... SHIM_W=360 SHIM_H=170 ASAN_OPTIONS=detect_leaks=0 ./program_asan

That found, in one shot, what eleven source truncations and three malloc interposers did not: a
heap-buffer-overflow three bytes past a four-byte region, with the allocation stack naming the copy
that produced it.

## 4. The copy-on-read conclusion (18 Dec)

A field read that is copied so the consumer owns its own block is RIGHT FOR A STRING and WRONG FOR A
`bytes`:

- repr: a string block is a headerless NUL-terminated buffer; a bytes block carries an 8-byte length word
  in front of its payload. A string copy of a bytes produces a block that `binary::get` reads as a
  header, and the read lands past the allocation (a segfault when unmapped, a silently failed parse
  when it is not).
- cost: a bytes is the whole buffer, and a parser reads one byte of a 319 kB face through a field read
  in a loop, so a copy at every aliased read is O(size) per byte. A bytes-copy version of the fix does
  not crash, it OOMs.

The fix that landed: `isBlockOwnerTy` returns `'string'` only, so a `bytes` field read stays a borrow.
If a bytes field should be copied, the copy belongs at the BINDING once, never at the read. ANY FUTURE
CHANGE TO THE READ RULE HAS TO SAY WHICH OWNED KIND IT IS TALKING ABOUT.
