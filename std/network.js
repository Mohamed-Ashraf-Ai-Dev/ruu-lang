// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// net: a small HTTP client, plus native TLS, DNS and interactive sockets on the llvm backend.
// This file is the interpreter and js half of it: one-shot http:// only, no server, no redirects.
// The llvm backend lowers the same names to native calls (net::https_get over BearSSL, dns_resolve,
// tcp_connect/send/recv/close, ws_connect/send/send_text/recv/recv_text/close), so a program built
// for llvm does have https and sockets; a host still has to be named with --net-allow at build time.
//
//   net::http_get(url)             Result<string>
//   net::http_post(url, body)      Result<string>   body is sent as text/plain; charset=utf-8
//   net::http_get_ms(url, ms)      Result<string>   the same, waiting ms milliseconds at most
//   net::http_post_ms(url, body, ms) Result<string>
//   net::http_get_timeouts(url, connect_ms, read_ms) Result<string>   two budgets, and the code
//   net::https_get_timeouts(url, connect_ms, read_ms) Result<string>  says which one ran out
//   net::http_post_timeouts(url, body, connect_ms, read_ms) Result<string>
//   net::https_get_ms(url, ms)     Result<string>   llvm only; refused here (no TLS)
//
// The plain three wait 10 seconds, which is the documented default. The _ms three take their own
// wait, a whole number of milliseconds from 1 to 600000, and the wait covers the whole call: the
// connect, the send and the reply. A call that runs out of it fails with std::timeout, and the
// message says how long it waited.
//
// The llvm backend (Linux, macOS; Android links but is not device-tested) also has
// net::dns_resolve, net::tcp_connect/send/recv/close and net::ws_connect/send/send_text/recv/
// recv_text/close (docs/STDLIB.md, "network"). Here in the interpreter, and in the js backend,
// those return Err(net::unsupported_backend): a one-shot http call fits a child process, an
// interactive socket does not.
//
// A program can reach no host unless the run names it: `--net-allow=host[,host]`. The default
// is deny, and a denied call opens no socket. A host matches by its exact lower-case name; there
// is no wildcard, and an allowed name is not widened to its subdomains.
//
// This path speaks `http://` and, on the interpreter and the js backend, `https://` through Node's
// own TLS client with verification on: Node's bundled roots, plus the PEM files in RUU_TLS_CA_DIR
// when it is set (the same variable the native backend reads). A request is never downgraded from
// https to http, and a handshake that fails or a certificate that is rejected is net::tls. The
// wasm and browser builds have no sockets and refuse by name. The request is HTTP/1.0 with `Connection: close`,
// and the body is whatever follows the header until the server closes, so no chunked decoding
// is needed. Every outcome has a stable code:
//
//   net::bad_url              the url is not http://host[:port][/path]
//   net::unsupported_scheme   a scheme other than http or https (https works here: see below)
//   net::denied               the host is not in --net-allow
//   net::connect              no connection, or the connection failed
//   std::timeout              the call ran out of its wait; the message names the wait in ms
//   net::connect_timeout      the two-budget calls: no connection within connect_ms
//   net::read_timeout         the two-budget calls: connected, but the reply did not finish
//   net::protocol             the reply is not an HTTP response
//   net::status               the status is not 2xx; the message is "HTTP <code>"
//   net::not_utf8             a 2xx body that is not valid UTF-8 text without NUL
//   net::too_large            a reply over 16 MiB
//
// The call is synchronous: the socket work runs in a short-lived child process of this same
// Node, and the reply comes back as bytes.

import { spawnSync } from 'node:child_process';
import { BadArg, safe, ok } from './values.js';

export const NET_TIMEOUT_MS = 10000; // the documented default for the plain three
export const NET_TIMEOUT_MAX_MS = 600000;
export const NET_MAX_REPLY = 16 * 1024 * 1024;

// A wait is a whole number of milliseconds in 1..600000. Anything else is a bad argument, never a
// silent fall back to the default: a program that asked for a second and got ten would look fine.
export function checkTimeout(ms) {
  // Ruu's int64 arrives here as a BigInt; anything else has to be a whole number already.
  const v = typeof ms === 'bigint' ? Number(ms) : ms;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > NET_TIMEOUT_MAX_MS) {
    throw new BadArg('std::bad_arg', `the timeout must be a whole number of milliseconds from 1 to ${NET_TIMEOUT_MAX_MS}`);
  }
  return v;
}

// Run in the child: connect (TLS for https), send the request bytes from stdin, write everything
// received. Verification is on: Node's bundled roots, plus the PEM files in RUU_TLS_CA_DIR when it
// is set, which is the same variable the native backend reads, so one fixture CA serves both.
export const netHelper = (ms, connectMs) => `
const net = require('node:net');
const tls = require('node:tls');
const fs = require('node:fs');
const [host, port, scheme] = process.argv.slice(1);
const chunks = [];
let size = 0;
const done = (code) => { process.stdout.write(Buffer.concat(chunks), () => process.exit(code)); };
const req = fs.readFileSync(0);
const https = scheme === 'https';
const opts = { host, port: Number(port) };
if (https) {
  opts.servername = host;
  const caDir = process.env.RUU_TLS_CA_DIR;
  if (caDir) {
    let ca = [];
    try { ca = fs.readdirSync(caDir).filter((f) => /\\.pem$/i.test(f)).map((f) => fs.readFileSync(caDir + '/' + f)); } catch { ca = []; }
    if (ca.length) opts.ca = ca;
  }
  opts.rejectUnauthorized = true;
}
const s = https ? tls.connect(opts) : net.connect(opts);
// One budget for the whole call (exit 3, std::timeout), or two: CONNECT_MS for the connect and the
// TLS handshake (exit 7, net::connect_timeout) and then the read budget (exit 3, which the caller
// reads as net::read_timeout on these calls). Same child, so both shapes behave the same on the
// interpreter and the js backend.
const CONNECT_MS = ${connectMs === null || connectMs === undefined ? 'null' : connectMs};
let readTimer = null;
const armRead = () => {
  s.setTimeout(${ms});
  readTimer = setTimeout(() => { s.destroy(); process.exit(3); }, ${ms});
};
let connectTimer = null;
if (CONNECT_MS === null) {
  armRead();
} else {
  connectTimer = setTimeout(() => { s.destroy(); process.exit(7); }, CONNECT_MS);
}
const ready = () => { if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; } armRead(); s.write(req); };
const go = ready;
// A certificate problem and a failed handshake are told apart here, because the native backend
// can tell them apart and one failure should read the same on every backend.
const certErr = (e) => {
  const c = (e && e.code) || '';
  return c === 'ERR_TLS_CERT_ALTNAME_INVALID' || c === 'HOSTNAME_MISMATCH'
    || c === 'DEPTH_ZERO_SELF_SIGNED_CERT' || c === 'SELF_SIGNED_CERT_IN_CHAIN'
    || c === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || c === 'UNABLE_TO_GET_ISSUER_CERT'
    || c === 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' || c.startsWith('CERT_')
    || c.startsWith('ERR_TLS_CERT');
};
if (https) { s.on('secureConnect', go); s.on('error', (e) => process.exit(certErr(e) ? 5 : 6)); }
else { s.on('connect', go); s.on('error', () => process.exit(2)); }
s.on('data', (d) => { size += d.length; if (size > ${NET_MAX_REPLY}) { s.destroy(); process.exit(4); } chunks.push(d); });
s.on('end', () => done(0));
s.on('timeout', () => { s.destroy(); process.exit(3); });
`;

export function parseUrl(url) {
  if (typeof url !== 'string') throw new BadArg('std::bad_arg', 'url must be a string');
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([^#]*)/.exec(url);
  if (!m) throw new BadArg('net::bad_url', 'the url must look like http://host[:port]/path');
  const scheme = m[1].toLowerCase();
  if (scheme !== 'http' && scheme !== 'https') throw new BadArg('net::unsupported_scheme', `the scheme '${scheme}' is not supported, only http and https`);
  const hp = /^([A-Za-z0-9.-]+)(?::([0-9]{1,5}))?$/.exec(m[2]);
  if (!hp) throw new BadArg('net::bad_url', 'the host must be a name or an IPv4 address with an optional port');
  const port = hp[2] === undefined ? (scheme === 'https' ? 443 : 80) : Number(hp[2]);
  if (port < 1 || port > 65535) throw new BadArg('net::bad_url', 'the port must be 1..65535');
  let path = m[3] === '' ? '/' : m[3];
  if (path[0] === '?') path = '/' + path;
  if (/[\u0000-\u0020\u007f-\uffff]/.test(path)) throw new BadArg('net::bad_url', 'the path contains a space, control or non-ASCII character');
  return { host: hp[1].toLowerCase(), port, path, scheme };
}

export function buildRequest(method, u, body, acceptGzip) {
  const defaultPort = u.scheme === 'https' ? 443 : 80;
  const hostHeader = u.port === defaultPort ? u.host : `${u.host}:${u.port}`;
  let head = `${method} ${u.path} HTTP/1.0\r\nHost: ${hostHeader}\r\nUser-Agent: ruu\r\nConnection: close\r\n`;
  // Only the http module's raw transport asks for gzip, because only it decodes the reply; the
  // string api below returns the body as text and must not invite what it cannot undo.
  if (acceptGzip) head += 'Accept-Encoding: gzip\r\n';
  const b = body === null ? Buffer.alloc(0) : Buffer.from(body, 'utf8');
  if (body !== null) head += `Content-Type: text/plain; charset=utf-8\r\nContent-Length: ${b.length}\r\n`;
  return Buffer.concat([Buffer.from(head + '\r\n', 'latin1'), b]);
}

export function parseReply(buf) {
  const at = buf.indexOf('\r\n\r\n');
  if (at < 0) throw new BadArg('net::protocol', 'the reply is not an HTTP response');
  const line = buf.subarray(0, buf.indexOf('\r\n')).toString('latin1');
  const m = /^HTTP\/1\.[01] ([0-9]{3})(?: |$)/.exec(line);
  if (!m) throw new BadArg('net::protocol', 'the reply is not an HTTP response');
  const code = Number(m[1]);
  if (code < 200 || code > 299) throw new BadArg('net::status', `HTTP ${code}`);
  // The body is read to connection close, so a chunked reply would leak its framing into
  // the body. Refuse it instead of returning wrong bytes.
  const headers = buf.subarray(0, at).toString('latin1').toLowerCase();
  if (/^transfer-encoding:[^\r\n]*chunked/m.test(headers)) throw new BadArg('net::protocol', 'the reply uses chunked transfer-encoding, which this client does not support');
  const body = buf.subarray(at + 4);
  if (body.includes(0)) throw new BadArg('net::not_utf8', 'the body is not valid UTF-8 text without NUL bytes');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    throw new BadArg('net::not_utf8', 'the body is not valid UTF-8 text without NUL bytes');
  }
}

// allow: an array of lower-case host names. Throws BadArg for every failure.
// The transport, and nothing more: the reply bytes exactly as they arrived, status line and
// headers included, with no judgement about the status, the framing or the encoding. httpCall
// below adds the checks the string api promises; net::_fetch_raw hands the same bytes to
// compiler/stdruu/http.ruu, so the reply is read in one place instead of once per backend.
export function httpFetchRaw(method, url, body, allow, ms, acceptGzip, connectMs) {
  const wait = checkTimeout(ms === undefined ? NET_TIMEOUT_MS : ms);
  const u = parseUrl(url);
  if (!allow.includes(u.host)) throw new BadArg('net::denied', `host not allowed: ${u.host} (allow it with --net-allow=${u.host})`);
  const r = spawnSync(process.execPath, ['-e', netHelper(wait, connectMs === undefined ? null : connectMs), u.host, String(u.port), u.scheme], {
    input: buildRequest(method, u, body, acceptGzip),
    maxBuffer: NET_MAX_REPLY + 4096,
    // The child enforces the wait on the socket. This is the outer guard for a child that never
    // gets that far, so it sits above the wait rather than at it.
    timeout: wait + 5000,
  });
  if (r.error || r.status === 2 || r.status === null) throw new BadArg('net::connect', `could not connect to ${u.host}:${u.port}`);
  if (r.status === 7) throw new BadArg('net::connect_timeout', `no connection within ${connectMs} ms`);
  if (r.status === 3) throw new BadArg(connectMs === undefined ? 'std::timeout' : 'net::read_timeout',
    connectMs === undefined ? `no complete response within ${wait} ms` : `no complete reply within ${wait} ms`);
  if (r.status === 5) throw new BadArg('net::tls', `the certificate for ${u.host}:${u.port} was rejected`);
  if (r.status === 6) throw new BadArg('net::tls', `the TLS handshake with ${u.host}:${u.port} failed`);
  if (r.status === 4) throw new BadArg('net::too_large', 'the reply is over 16 MiB');
  if (r.status !== 0) throw new BadArg('net::connect', `could not connect to ${u.host}:${u.port}`);
  return r.stdout;
}

export function httpCall(method, url, body, allow, ms) {
  return parseReply(httpFetchRaw(method, url, body, allow, ms));
}

// The same, with a connect budget of its own: the reply is parsed the same way, so the only
// difference a program sees is which code a slow phase produces.
export function httpCallSplit(method, url, body, allow, readMs, connectMs) {
  return parseReply(httpFetchRaw(method, url, body, allow, readMs, false, connectMs));
}

export function register(reg) {
  reg.define('net::http_get', 1, safe((url) => ok(httpCall('GET', url, null, reg.netAllow, NET_TIMEOUT_MS))));
  reg.define('net::http_get_ms', 2, safe((url, ms) => ok(httpCall('GET', url, null, reg.netAllow, checkTimeout(ms)))));
  reg.define('net::https_get', 1, safe((url) => ok(httpCall('GET', url, null, reg.netAllow, NET_TIMEOUT_MS))));
  reg.define('net::https_get_ms', 2, safe((url, ms) => ok(httpCall('GET', url, null, reg.netAllow, checkTimeout(ms)))));
  reg.define('net::http_post', 2, safe((url, body) => {
    if (typeof body !== 'string') throw new BadArg('std::bad_arg', 'body must be a string');
    return ok(httpCall('POST', url, body, reg.netAllow, NET_TIMEOUT_MS));
  }));
  // The two-budget calls. The connect budget covers the connect and any TLS handshake, the read
  // budget the reply, and the code says which ran out, so a program can tell "this server is slow to
  // accept" from "this server stopped talking".
  const waits = (c, r) => { const a = checkTimeout(c); const b = checkTimeout(r); return [a, b]; };
  reg.define('net::http_get_timeouts', 3, safe((url, c, r) => { const [cm, rm] = waits(c, r); return ok(httpCallSplit('GET', url, null, reg.netAllow, rm, cm)); }));
  reg.define('net::https_get_timeouts', 3, safe((url, c, r) => { const [cm, rm] = waits(c, r); return ok(httpCallSplit('GET', url, null, reg.netAllow, rm, cm)); }));
  reg.define('net::http_post_timeouts', 4, safe((url, body, c, r) => {
    if (typeof body !== 'string') throw new BadArg('std::bad_arg', 'body must be a string');
    const [cm, rm] = waits(c, r);
    return ok(httpCallSplit('POST', url, body, reg.netAllow, rm, cm));
  }));
  reg.define('net::http_post_ms', 3, safe((url, body, ms) => {
    if (typeof body !== 'string') throw new BadArg('std::bad_arg', 'body must be a string');
    return ok(httpCall('POST', url, body, reg.netAllow, checkTimeout(ms)));
  }));
  // Internal to compiler/stdruu/http.ruu, not part of the public surface: the raw reply, read by
  // the module instead of here.
  reg.define('net::_fetch_raw', 4, safe((method, url, body, ms) => {
    if (typeof method !== 'string' || typeof body !== 'string') throw new BadArg('std::bad_arg', 'the method and the body must be strings');
    if (method !== 'GET' && method !== 'POST') throw new BadArg('std::bad_arg', 'the method must be GET or POST');
    const raw = httpFetchRaw(method, url, method === 'GET' ? null : body, reg.netAllow, checkTimeout(ms), true);
    return ok(new Uint8Array(raw));
  }));
  // Interactive sockets and DNS are native-only (llvm, including android): the interpreter
  // and the js backend have only the one-shot http above.
  const native = (name) => () => { throw new BadArg('net::unsupported_backend', `${name} needs the llvm backend (interactive sockets are native there; the interpreter and the js backend have only one-shot http)`); };
  reg.define('net::dns_resolve', 1, safe(native('net::dns_resolve')));
  reg.define('net::tcp_connect', 2, safe(native('net::tcp_connect')));
  reg.define('net::tcp_send', 2, safe(native('net::tcp_send')));
  reg.define('net::tcp_recv', 2, safe(native('net::tcp_recv')));
  reg.define('net::tcp_close', 1, () => 0);
  reg.define('net::ws_connect', 1, safe(native('net::ws_connect')));
  reg.define('net::ws_send_text', 2, safe(native('net::ws_send_text')));
  reg.define('net::ws_send', 2, safe(native('net::ws_send')));
  reg.define('net::ws_recv', 1, safe(native('net::ws_recv')));
  reg.define('net::ws_recv_text', 1, safe(native('net::ws_recv_text')));
  reg.define('net::ws_close', 1, () => 0);
}
