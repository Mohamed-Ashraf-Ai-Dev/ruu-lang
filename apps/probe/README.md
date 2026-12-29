# probe

Checks a list of HTTP endpoints and reports what came back: status, wall time, body size, the
body's sha256, and whether the status and the body were what the target asked for. It exits nonzero
when any target failed, so a scheduler or a CI job can use the exit code instead of reading the
report.

```sh
node bin/ruu.js build apps/probe/probe.ruu --backend=llvm --cap=args \
  --net-allow=127.0.0.1,example.com --out=build
build/program targets.json -o reports/
```

`targets.json` is an array; `status` defaults to 200 and `contains` is optional:

```json
[{"name":"health","url":"http://127.0.0.1:8123/health","status":200,"contains":"ok"},
 {"name":"example","url":"https://example.com/","status":200,"contains":"Example Domain"}]
```

The reply is read with `http::`, so a 404 is a 404 with its status, reason, headers and body, not a
"not 2xx" failure: a target that expects a 404 passes when it gets one.

## What is proved, per backend

`sh apps/probe/proof.sh` runs all of it. Both legs are real: a node HTTP server on 127.0.0.1:8123
serving `/health` (200), `/missing` (404) and `/version` (200 JSON), and a real TLS request to
`https://example.com/` with BearSSL validating the certificate and the name.

| backend | plain HTTP | HTTPS (TLS) | how it is checked |
|---|---|---|---|
| llvm (host) | run | run | 4/4 targets, and the body digests equal the js backend's |
| js (node) | run | run | 4/4 targets, same digests |
| interpreter | run | run | same program, not part of the four-target run in the script |
| wasm | **untested** | **untested** | refused at build: `net:: needs sockets (the native llvm targets, including Windows and Android, have them; wasm does not)` |
| Android | built only | built only | no KVM, no SDK, no adb and no arm64 phone on this machine |

The https leg is checked outside Ruu: `curl -s https://example.com/ | sha256sum` gives
`25ddf2c883e0d1958ea971d279a7e4f0fd446724ee3db7db19dadabd4a62e484`, and so does probe's own report,
on both backends. The proof fails if they differ, so "the TLS client works" is not a claim about a
handshake, it is the body two different clients got.

Also proved: a target that expects 200 and gets 404 fails the run with exit 1 and
`probe::failed: 1 of 2 targets failed`; the 5 s wait is `--wait <ms>`, and a target whose request
cannot be made is reported with the network error's own code rather than a blank status.

## Limits, stated

- One request per target, sequentially, no retries and no concurrency. A list of 200 endpoints
  takes as long as 200 requests.
- No redirect following: a 301 is a 301, and the target has to say so.
- No header or cookie control, no authentication, no POST bodies. `http::post_ms` exists; this
  program does not use it yet.
- Timing is `time::now_millis()` around the whole request, so it includes the connection, the TLS
  handshake and the body. It is a wall clock, not a breakdown.
