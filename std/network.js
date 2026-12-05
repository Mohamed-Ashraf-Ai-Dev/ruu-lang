// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// net: a small HTTP client, plus native TLS, DNS and interactive sockets on the llvm backend.
// This file is the interpreter and js half of it: one-shot http:// only, no server, no redirects.
// The llvm backend lowers the same names to native calls (net::https_get over BearSSL, dns_resolve,
// tcp_connect/send/recv/close, ws_connect/send/send_text/recv/recv_text/close), so a program built
// for llvm does have https and sockets; a host still has to be named with --net-allow at build time.
//
//   net::http_get(url)        Result<string>
//   net::http_post(url, body) Result<string>   body is sent as text/plain; charset=utf-8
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
// On this path only `http://` is spoken: `https://` is refused (net::unsupported_scheme) because
// there is no TLS in the interpreter or the js backend, and a request is never downgraded to http.
// The llvm backend answers https itself (see the header). The request is HTTP/1.0 with `Connection: close`,
// and the body is whatever follows the header until the server closes, so no chunked decoding
// is needed. Every outcome has a stable code:
//
//   net::bad_url              the url is not http://host[:port][/path]
//   net::unsupported_scheme   https (or any scheme but http)
//   net::denied               the host is not in --net-allow
//   net::connect              no connection, or the connection failed
//   net::timeout              no complete response within 10 seconds
//   net::protocol             the reply is not an HTTP response
//   net::status               the status is not 2xx; the message is "HTTP <code>"
//   net::not_utf8             a 2xx body that is not valid UTF-8 text without NUL
//   net::too_large            a reply over 16 MiB
//
// The call is synchronous: the socket work runs in a short-lived child process of this same
// Node, and the reply comes back as bytes.

import { spawnSync } from 'node:child_process';
import { BadArg, safe, ok } from './values.js';

export const NET_TIMEOUT_MS = 10000;
export const NET_MAX_REPLY = 16 * 1024 * 1024;

// Run in the child: connect, send the request bytes from stdin, write everything received.
export const NET_HELPER = `
const net = require('node:net');
const [host, port] = process.argv.slice(1);
const chunks = [];
let size = 0;
const done = (code) => { process.stdout.write(Buffer.concat(chunks), () => process.exit(code)); };
const fin = (code) => { process.exitCode = code; };
const req = require('node:fs').readFileSync(0);
const s = net.connect({ host, port: Number(port) });
s.setTimeout(${NET_TIMEOUT_MS});
setTimeout(() => { s.destroy(); process.exit(3); }, ${NET_TIMEOUT_MS});
s.on('connect', () => s.write(req));
s.on('data', (d) => { size += d.length; if (size > ${NET_MAX_REPLY}) { s.destroy(); process.exit(4); } chunks.push(d); });
s.on('end', () => done(0));
s.on('timeout', () => { s.destroy(); process.exit(3); });
s.on('error', () => process.exit(2));
`;

export function parseUrl(url) {
  if (typeof url !== 'string') throw new BadArg('std::bad_arg', 'url must be a string');
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]*)([^#]*)/.exec(url);
  if (!m) throw new BadArg('net::bad_url', 'the url must look like http://host[:port]/path');
  const scheme = m[1].toLowerCase();
  if (scheme === 'https') throw new BadArg('net::unsupported_scheme', 'https is not supported: there is no TLS here, and a request is never downgraded to http');
  if (scheme !== 'http') throw new BadArg('net::unsupported_scheme', `the scheme '${scheme}' is not supported, only http`);
  const hp = /^([A-Za-z0-9.-]+)(?::([0-9]{1,5}))?$/.exec(m[2]);
  if (!hp) throw new BadArg('net::bad_url', 'the host must be a name or an IPv4 address with an optional port');
  const port = hp[2] === undefined ? 80 : Number(hp[2]);
  if (port < 1 || port > 65535) throw new BadArg('net::bad_url', 'the port must be 1..65535');
  let path = m[3] === '' ? '/' : m[3];
  if (path[0] === '?') path = '/' + path;
  if (/[\u0000-\u0020\u007f-\uffff]/.test(path)) throw new BadArg('net::bad_url', 'the path contains a space, control or non-ASCII character');
  return { host: hp[1].toLowerCase(), port, path };
}

export function buildRequest(method, u, body) {
  const hostHeader = u.port === 80 ? u.host : `${u.host}:${u.port}`;
  let head = `${method} ${u.path} HTTP/1.0\r\nHost: ${hostHeader}\r\nUser-Agent: ruu\r\nConnection: close\r\n`;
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
export function httpCall(method, url, body, allow) {
  const u = parseUrl(url);
  if (!allow.includes(u.host)) throw new BadArg('net::denied', `host not allowed: ${u.host} (allow it with --net-allow=${u.host})`);
  const r = spawnSync(process.execPath, ['-e', NET_HELPER, u.host, String(u.port)], {
    input: buildRequest(method, u, body),
    maxBuffer: NET_MAX_REPLY + 4096,
    timeout: NET_TIMEOUT_MS + 5000,
  });
  if (r.error || r.status === 2 || r.status === null) throw new BadArg('net::connect', `could not connect to ${u.host}:${u.port}`);
  if (r.status === 3) throw new BadArg('net::timeout', 'no complete response within 10 seconds');
  if (r.status === 4) throw new BadArg('net::too_large', 'the reply is over 16 MiB');
  if (r.status !== 0) throw new BadArg('net::connect', `could not connect to ${u.host}:${u.port}`);
  return parseReply(r.stdout);
}

export function register(reg) {
  reg.define('net::http_get', 1, safe((url) => ok(httpCall('GET', url, null, reg.netAllow))));
  reg.define('net::https_get', 1, safe((url) => { throw new BadArg('net::unsupported_scheme', 'net::https_get needs the llvm backend (TLS is native BearSSL there)'); }));
  reg.define('net::http_post', 2, safe((url, body) => {
    if (typeof body !== 'string') throw new BadArg('std::bad_arg', 'body must be a string');
    return ok(httpCall('POST', url, body, reg.netAllow));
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
