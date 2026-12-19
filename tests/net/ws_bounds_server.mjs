// The plain-ws test server for net::ws_*, and the four ways a peer can stop mid-sentence.
//
// Why this is a file and not an inline string: three of the four cases are about what a client does
// when a peer goes quiet or disappears at a specific byte, and a case that is wrong by one byte is
// indistinguishable from a case that is right. Keeping them in a server whose whole job is to stop at
// a named byte makes the boundary the subject instead of an accident of a test fixture.
//
// Run it directly to talk to it by hand:
//   node tests/net/ws_bounds_server.mjs                 # binds 127.0.0.1, prints {"port":N} when ready
//   node tests/net/ws_bounds_server.mjs --host 0.0.0.0  # reachable from an emulator (see below)
//
// ROUTES, one behaviour each:
//   /echo               handshake, a text frame "hello", then an echo of every text frame
//   /header-eof         half an HTTP reply, then the socket is destroyed - EOF inside the header
//   /payload-eof        a full handshake, a frame header promising 10 bytes, 3 of them, then destroy
//   /boundary-timeout   a full handshake, then silence on a live socket - timeout at a frame boundary
//   /midframe-timeout   a frame header promising 10 bytes, 3 of them, then silence on a live socket
//   /length-stall       the 127 length marker, 3 of its 8 bytes, then silence on a live socket
//   /mask-stall         a frame with the mask bit set, 1 of its 4 key bytes, then silence - a server
//                       MUST NOT mask (RFC 6455 5.1), so this route is a non-conforming peer and the
//                       only way to reach the client's mask-key read at all
//
// ON A DEVICE, two routes and they are not interchangeable:
//   PRIMARY, works on any device or emulator, no bind address to get wrong:
//     adb reverse tcp:PORT tcp:PORT       (PORT is the number this server printed)
//     then the program on the device connects to ws://127.0.0.1:PORT/<route>
//     adb reverse forwards the device's own loopback to this host, so the server stays on 127.0.0.1
//     and nothing is exposed on the network.
//   SECOND, emulator only, and it needs --host 0.0.0.0: the emulator's alias for the host machine is
//     10.0.2.2, so the program connects to ws://10.0.2.2:PORT/<route>. A physical device has no such
//     alias, and a server bound to 127.0.0.1 is not reachable this way at all.
//
// READINESS IS POLLED, NEVER SLEPT: the listening port is chosen by the OS and printed as one JSON
// line on stdout, so a caller waits for that line instead of guessing a port or sleeping.
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';

const args = process.argv.slice(2);
const hostArg = args.indexOf('--host');
const HOST = hostArg >= 0 ? args[hostArg + 1] : '127.0.0.1';
const ACCEPT = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function handshake(key) {
  const acc = createHash('sha1').update(key + ACCEPT).digest('base64');
  return 'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
    + 'Sec-WebSocket-Accept: ' + acc + '\r\n\r\n';
}

const frame = (op, payload) => Buffer.concat([Buffer.from([0x80 | op, payload.length]), payload]);

function onSocket(sock) {
  sock.on('error', () => {});
  let buf = Buffer.alloc(0);
  let shook = false;
  let route = '/echo';
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    if (!shook) {
      const head = buf.toString('latin1');
      const at = head.indexOf('\r\n\r\n');
      if (at < 0) return;
      const key = /sec-websocket-key:\s*(\S+)/i.exec(head)[1];
      route = (/^GET\s+(\S+)/.exec(head)[1] || '/echo').split('?')[0];
      buf = buf.subarray(at + 4);
      if (route === '/header-eof') {
        // Half a reply: the status line and one header, then the peer vanishes. A client that treats
        // "some bytes arrived" as "the handshake is done" reports a protocol error; the correct
        // answer is that the read failed.
        sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n');
        setImmediate(() => sock.destroy());
        return;
      }
      sock.write(handshake(key));
      shook = true;
      if (route === '/payload-eof') {
        // A frame header that promises 10 bytes, three of them, then the socket goes away.
        sock.write(Buffer.concat([Buffer.from([0x81, 10]), Buffer.from('abc')]));
        setImmediate(() => sock.destroy());
        return;
      }
      if (route === '/boundary-timeout') return;   // silence, socket stays open
      if (route === '/length-stall') {
        // 0x81 then 0x7f: the next eight bytes are the length, and only three arrive.
        sock.write(Buffer.from([0x81, 0x7f, 0x00, 0x00, 0x00]));
        return;
      }
      if (route === '/mask-stall') {
        // mask bit set with a short length, then one byte of the four-byte key and silence.
        sock.write(Buffer.from([0x81, 0x80 | 10, 0x11]));
        return;
      }
      if (route === '/midframe-timeout') {
        sock.write(Buffer.concat([Buffer.from([0x81, 10]), Buffer.from('abc')]));
        return;                                     // silence with a frame half-delivered
      }
      sock.write(frame(1, Buffer.from('hello')));
    }
    for (;;) {
      if (buf.length < 2) return;
      const op = buf[0] & 0x0f;
      let ln = buf[1] & 0x7f, off = 2;
      if (ln === 126) { if (buf.length < 4) return; ln = buf.readUInt16BE(2); off = 4; }
      else if (ln === 127) { if (buf.length < 10) return; ln = Number(buf.readBigUInt64BE(2)); off = 10; }
      const masked = buf[1] & 0x80;
      let mask = null;
      if (masked) { if (buf.length < off + 4) return; mask = buf.subarray(off, off + 4); off += 4; }
      if (buf.length < off + ln) return;
      let pay = buf.subarray(off, off + ln);
      if (masked) { const u = Buffer.alloc(ln); for (let i = 0; i < ln; i++) u[i] = pay[i] ^ mask[i % 4]; pay = u; }
      buf = buf.subarray(off + ln);
      if (op === 8) { sock.end(); return; }
      if (op === 9) { sock.write(Buffer.concat([Buffer.from([0x8a, pay.length]), pay])); continue; }
      if (op === 1 || op === 2) sock.write(frame(op, pay));
    }
  });
}

const server = createServer(onSocket);
server.listen(0, HOST, () => {
  // One line, machine-readable, so a caller polls for readiness rather than sleeping.
  process.stdout.write(JSON.stringify({ port: server.address().port, host: HOST }) + '\n');
});
