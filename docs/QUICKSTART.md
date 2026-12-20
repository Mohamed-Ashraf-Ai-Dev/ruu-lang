# Quickstart

Ruu needs Node.js 20 or newer. Native and WebAssembly builds also need `zig`, found through
`$RUU_ZIG` or the `PATH` (docs/BACKENDS.md has the one download); the interpreter and the
JavaScript backend need nothing else.

Every command on this page was run once on a clean install from the release tarball, in a
directory that was not the source checkout. The outputs below are what those runs printed,
on Linux x86_64, node 22.23.5 and zig 0.17.1. Paths in the output are the ones from that run.

## 1. Install

    $ npm i -g --prefix /tmp/qsprefix ./ruu-lang-<version>.tgz
    added 1 package in 1s
    $ /tmp/qsprefix/bin/ruu --version
    ruu <version> (build <version>-<short sha>)

If `ruu` is not on your `PATH`, `npm config get prefix` prints the prefix and `<prefix>/bin`
is the directory to add. The validation run installed with `--prefix /tmp/qsprefix` so it did
not touch the machine's global prefix; the package and its output are the same.

`ruu backends` says what each backend produces and whether it can run on this machine:

    $ ruu backends
    interpreted  works              ready
                 target: the IR, executed in this process
                 Interprets the optimized IR. Covers every construct the front end accepts.
    js           works              ready
                 target: a standalone JavaScript program for node
                 Compiles to JavaScript you can run with node, for a documented subset of the language.
    llvm         works              ready
                 target: a native executable for this machine, through LLVM IR and zig cc
                 Compiles to LLVM IR and links a native binary with zig cc, for a documented subset of the language.
    wasm         works              ready
                 target: a WebAssembly module (wasm32-wasi) plus a node harness that runs it
                 Compiles to WebAssembly through the llvm backend's lowering; runs on node:wasi.

Without zig the last two say `unavailable: zig cc not found` and everything else still works.

## 2. Hello world

    $ mkdir hello && cd hello
    $ cat > hello.ruu <<'EOF'
    fn greet(name: string) -> string {
      return "hello, " + name;
    }

    fn test_greet() {
      assert greet("world") == "hello, world", "greeting";
    }

    fn main() {
      print(greet("world"));
    }
    EOF
    $ ruu check hello.ruu
    $ ruu run hello.ruu
    hello, world
    $ ruu test hello.ruu
    ok   test_greet
    1 passed, 0 failed

`check` prints nothing when the program is clean and exits 0; a diagnostic names the file,
line and column and exits 1. `run` executes the optimized IR, so the optimizer is on the path
of every program you run.

## 3. Compile it

The default backend is `js`. It writes a standalone program that needs node and its own
runtime file, not the compiler:

    $ ruu build hello.ruu --out=build
    wrote build/program.mjs
    wrote build/ruu-runtime.mjs
    program.mjs imports ./ruu-runtime.mjs from the same directory
    run it with: node build/program.mjs
    $ node build/program.mjs
    hello, world

`--backend=llvm` writes LLVM IR, an object file and a native executable:

    $ ruu build hello.ruu --backend=llvm --out=native
    wrote native/program.ll
    wrote native/program.o
    wrote native/program
    program is a native executable for this machine; program.ll is the LLVM IR it was built from
    run it with: native/program
    $ ./native/program
    hello, world

`--backend=wasm` writes a wasm32-wasi module and a harness that runs it on `node:wasi`:

    $ ruu build hello.ruu --backend=wasm --out=wasm
    wrote wasm/program.ll
    wrote wasm/program.wasm
    wrote wasm/program.mjs
    program.mjs runs program.wasm on node:wasi (node 20+); stdout, stderr and the exit code pass through
    run it with: node wasm/program.mjs
    $ node wasm/program.mjs
    (node:33936) ExperimentalWarning: WASI is an experimental feature and might change at any time
    (Use `node --trace-warnings ...` to show where the warning was created)
    hello, world

The warning is node's, printed twice: once for the harness and once for the module. It does
not come from Ruu and does not affect the output or the exit code.

A backend refuses what it cannot compile exactly, with a located `E-BACKEND` error naming the
construct; it never approximates. `docs/BACKENDS.md` lists what each one accepts.

## 4. A page with a route

A site is a directory with `src/main.ruu`. This one has two routes:

    $ mkdir -p site/src && cd site
    $ cat > src/main.ruu <<'EOF'
    import web;
    import ui;

    fn home(p: web::Node) {
      let box = ui::container(p);
      ui::h1(box, "Hello from Ruu");
      ui::p(box, "This page is a Ruu program. It has two routes.");
      ui::link(box, "/about", "About this page");
    }

    fn about(p: web::Node) {
      let box = ui::container(p);
      ui::h1(box, "About");
      ui::p(box, "One source file, two routes, and no JavaScript written by hand.");
      ui::link(box, "/", "Back home");
    }

    fn main() {
      let root = ui::mount();
      ui::use_base_css();
      let routes = Vec::from([
        ui::route("/", "Hello from Ruu", home),
        ui::route("/about", "About - Hello from Ruu", about),
      ]);
      ui::outlet(root, routes, |p: web::Node| {
        let box = ui::container(p);
        ui::h1(box, "Not found");
        ui::link(box, "/", "Back home");
      });
    }
    EOF
    $ ruu site build .
    wrote /tmp/qs-run/site/dist/assets/app.mjs
    wrote /tmp/qs-run/site/dist/assets/ruu-runtime.mjs
    wrote /tmp/qs-run/site/dist/assets/web_host.js
    wrote /tmp/qs-run/site/dist/assets/site_host.js
    wrote /tmp/qs-run/site/dist/assets/boot.js
    wrote /tmp/qs-run/site/dist/index.html
    wrote /tmp/qs-run/site/dist/about/index.html
    wrote /tmp/qs-run/site/dist/404.html
    site built: 2 route(s) [/ /about] + 404.html, 0 asset file(s) -> /tmp/qs-run/site/dist

Each route is prerendered to real HTML (`dist/index.html`, `dist/about/index.html`, and
`404.html`), and the program takes over navigation in the browser. Serve the output over http
because module scripts do not run from `file://`:

    $ ruu site serve . --port=8080
    built 2 route(s) [/ /about]
    serving /tmp/qs-run/site at http://127.0.0.1:8080/ (watching for changes)

Open `http://127.0.0.1:8080/` and `http://127.0.0.1:8080/about`. The server rebuilds when a
project file changes and reloads the page; a compiler error shows on the page instead. An
unknown path answers with `404.html` and status 404. Stop it with Ctrl-C.

Any static server works too; `dist/` is plain files. For a single page with no prerendering,
`ruu build app.ruu --backend=js --target=html --out=page` writes one self-contained
`page/program.html` that runs from `file://` (docs/WEB.md, docs/BACKENDS.md).

## 5. Capabilities

`os::args`, `os::env`, `fs::`, `net::` and `extern` are default-deny capabilities, checked
before anything runs. This program asks for the environment and the arguments:

    $ cd ../cap
    $ cat > who.ruu <<'EOF'
    fn main() {
      let who = os::env("Ruu_USER") ?? "nobody";
      print("hello, " + who);
      print("arguments: " + to_string(os::args().len()));
    }
    EOF
    $ ruu run who.ruu
    who.ruu:2:13: runtime error [std] os::env: os::env needs the capability: run with --cap=env (os::denied)
    $ Ruu_USER=sam ruu run who.ruu --cap=env,args -- one "two words"
    hello, sam
    arguments: 2

`--cap` grants the program's own calls; everything after a bare `--` is the program's
`os::args()` and never grants anything. `--allow` is the opposite: a ceiling for the whole
process that nothing may exceed, whatever a `ruu.caps.json` says:

    $ Ruu_USER=sam ruu run who.ruu --cap=env --allow=io.stdout
    who.ruu:2:13: error[E-C001]: (root program) uses os::env and needs the 'os.env' capability, which it was not granted (--allow)
    who.ruu:4:35: error[E-C001]: (root program) uses os::args and needs the 'os.args' capability, which it was not granted (--allow)

`--fs-root=<dir>` keeps `fs::` inside one directory (`--fs-open` lifts the limit) and
`--net-allow=<host[,host]>` is the allow-list for `net::`:

    $ cat > write.ruu <<'EOF'
    fn main() {
      match fs::write_text("note.txt", "written by ruu\n") {
        Ok(_) => { print("wrote note.txt"); }
        Err(_) => { print("could not write note.txt"); }
      }
    }
    EOF
    $ mkdir -p out
    $ ruu run write.ruu --fs-root=out
    wrote note.txt
    $ cat out/note.txt
    written by ruu

Without a `ruu.caps.json`, a program with no `--allow` is unrestricted, which is why the last
two runs needed no capability flag. With the file present, a package it does not list gets
nothing; docs/CAPABILITIES.md has the file format, the capability names and what a static
check can and cannot see. `--allow=` (empty) grants nothing.

## Where to go next

- `docs/TUTORIAL.md` - one program built up in six steps, run on the interpreter and on the `llvm`
  backend, with `tests/tutorial_llvm.test.js` comparing the two.
- `docs/REFERENCE.md` - the language and the CLI in full.
- `docs/BACKENDS.md` - what each backend accepts and refuses.
- `docs/WEB.md` and `docs/SITE.md` - the browser library and sites.
- `docs/STABILITY.md` - what is stable, what is experimental, and what is missing.
