package dev.ruu.app0;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLConnection;
import java.net.UnknownHostException;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.Charset;
import java.nio.charset.CodingErrorAction;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

// The network primitive: one HTTPS request/response and one WebSocket client, both on Android's own
// TLS stack (javax.net.ssl), with no third-party library and nothing per app. This class is part of
// the fixed wrapper dex, so a program that never calls it pays nothing but the bytes of its own
// class file, and every app built with these tools carries the same wrapper.
//
// WHY HERE AND NOT IN C. The C runtime has no TLS of its own on an Android target (net:: needs a
// vendored BearSSL archive per ABI, which is 4.5 MB in every APK and still no device handshake).
// Android ships a maintained TLS stack, a trust store the user's system updates, and the WebSocket
// client is thirty lines of framing on top of it. Reaching it costs one JNI call, which the direct
// bridge already makes: compiler/backend/android_bridge.c calls Bridge.direct on Ruu's own thread.
//
// THE THREAD. Every method here runs on the Ruu thread, never the UI thread: the direct bridge is
// called from there. That is what makes a blocking receive legal - a WebSocket read that waited on
// the UI thread would be an ANR - and it is why these ops are refused through the file channel
// (which runs on the UI thread and would throw NetworkOnMainThreadException on the first socket).
//
// NO ANDROID IMPORTS. Nothing below imports android.*, so the whole class compiles and runs on a
// plain JVM and the tests exercise it against a real TLS server (tests/net_jvm.test.js). The
// platform differences that matter - the trust store, the TLS provider - are the platform's, and a
// host JVM standing in for ART is the same javax.net.ssl contract.
//
// WHAT IT DOES NOT DO. No HTTP/2 (HttpsURLConnection is HTTP/1.1), no connection reuse across
// calls, no gzip (the wrapper asks for identity), no cookies kept between calls, and no
// certificates pinned. The WebSocket client does not do permessage-deflate; a server that offers
// it is answered without the extension, which RFC 6455 allows.
final class Net {
  // One failure, as the text protocol reports it: a code the Ruu side matches on and one line of
  // detail for a person. Every throw site names which of these it is; nothing is guessed later.
  static final class Fail extends Exception {
    final String code;
    final String detail;
    Fail(String code, String detail) {
      super(code + ": " + detail);
      this.code = code;
      this.detail = detail == null ? "" : detail;
    }
  }

  // How much of a body or a message this will hold. A phone has no business buffering a gigabyte
  // because a server said so: past the cap the call fails by name instead of dying of OOM.
  private static final int BODY_CAP = 8 * 1024 * 1024;
  private static final int MESSAGE_CAP = 8 * 1024 * 1024;
  // The handshake and the first byte of an answer both need a bound that is not "forever".
  private static final int CONNECT_MS = 15000;
  private static final int DEFAULT_READ_MS = 30000;
  // Live WebSocket connections. Small on purpose, like the bridge's handle table: a program that
  // needs more than this many sockets at once is not a phone app.
  private static final int WS_CAP = 16;

  private Net() { }

  // ---- HTTPS ----------------------------------------------------------------------------------

  // One reply. `frame()` is the text the Ruu side parses: the status on the first line, then one
  // "Name: value" per response header, then an empty line, then the body verbatim.
  static final class Reply {
    final int status;
    final List<String[]> headers = new ArrayList<String[]>();
    String body = "";

    Reply(int status) { this.status = status; }

    String frame() {
      StringBuilder sb = new StringBuilder();
      sb.append(status).append('\n');
      for (int i = 0; i < headers.size(); i++) {
        String[] h = headers.get(i);
        sb.append(h[0]).append(": ").append(h[1]).append('\n');
      }
      sb.append('\n').append(body);
      return sb.toString();
    }
  }

  // The request. `headers` is "" or lines of "Name: value" separated by newlines; `body` is null
  // for none. Everything crosses as text: a request body that is not UTF-8 text has no way to
  // cross this protocol yet, and is refused rather than silently mangled (see the Ruu side, which
  // documents it).
  static Reply fetch(String method, String urlText, String headerBlock, String body, int readMs) throws Fail {
    String m = method == null ? "" : method.toUpperCase();
    if (!(m.equals("GET") || m.equals("POST") || m.equals("PUT") || m.equals("PATCH") || m.equals("DELETE") || m.equals("HEAD"))) {
      throw new Fail("net_method", "method '" + method + "' (GET, POST, PUT, PATCH, DELETE, HEAD)");
    }
    URL u;
    try {
      u = new URL(urlText);
    } catch (Throwable t) {
      throw new Fail("net_url", urlText == null ? "empty" : urlText);
    }
    String scheme = u.getProtocol() == null ? "" : u.getProtocol().toLowerCase();
    if (!scheme.equals("https") && !scheme.equals("http")) throw new Fail("net_url", "scheme '" + scheme + "' (https or http)");

    URLConnection raw;
    try {
      raw = u.openConnection();
    } catch (Throwable t) {
      throw classify(t);
    }
    if (!(raw instanceof HttpsURLConnection) && !scheme.equals("http")) throw new Fail("net_url", "not an http connection: " + urlText);
    java.net.HttpURLConnection c = (java.net.HttpURLConnection) raw;
    try {
      c.setRequestMethod(m);
      c.setConnectTimeout(CONNECT_MS);
      c.setReadTimeout(readMs > 0 ? readMs : DEFAULT_READ_MS);
      c.setInstanceFollowRedirects(true);
      c.setUseCaches(false);
      // The wrapper cannot inflate a gzip body, so it asks for the bytes as they are. A server that
      // compresses anyway is answered with what it sent, which the caller can see is not text.
      c.setRequestProperty("Accept-Encoding", "identity");
      applyHeaders(c, headerBlock);
      if (body != null && body.length() > 0) {
        byte[] bytes = utf8(body);
        c.setDoOutput(true);
        c.setFixedLengthStreamingMode(bytes.length);
        OutputStream out = c.getOutputStream();
        try { out.write(bytes); } finally { out.close(); }
      }
      int status = c.getResponseCode();
      if (status < 0) throw new Fail("net_io", "no status line from " + u.getHost());
      Reply r = new Reply(status);
      Map<String, List<String>> hs = c.getHeaderFields();
      if (hs != null) {
        for (Map.Entry<String, List<String>> e : hs.entrySet()) {
          String name = e.getKey();
          if (name == null) continue; // the status line comes back as a null key
          List<String> vs = e.getValue();
          if (vs == null) continue;
          for (int i = 0; i < vs.size(); i++) r.headers.add(new String[] { name, vs.get(i) });
        }
      }
      InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
      if (in != null) {
        byte[] bytes = readAll(in, BODY_CAP, "body");
        String charset = charsetOf(r.headers);
        r.body = decode(bytes, charset);
      }
      return r;
    } catch (Fail f) {
      throw f;
    } catch (Throwable t) {
      throw classify(t);
    } finally {
      try { c.disconnect(); } catch (Throwable ignored) { }
    }
  }

  private static void applyHeaders(java.net.HttpURLConnection c, String headerBlock) throws Fail {
    if (headerBlock == null || headerBlock.length() == 0) return;
    String[] lines = headerBlock.split("\n");
    for (int i = 0; i < lines.length; i++) {
      String line = lines[i];
      if (line.length() == 0) continue;
      int colon = line.indexOf(':');
      if (colon <= 0) throw new Fail("net_header", "a header line is 'Name: value': " + line);
      String name = line.substring(0, colon).trim();
      String value = line.substring(colon + 1).trim();
      if (name.length() == 0) throw new Fail("net_header", "empty header name");
      // A header HttpURLConnection will not let a caller set throws IllegalArgumentException on some
      // JDKs and is silently dropped on others. Dropping it quietly would send a request the caller
      // did not ask for, so it is named instead.
      try {
        c.setRequestProperty(name, value);
      } catch (Throwable t) {
        throw new Fail("net_header", name + ": " + t.getClass().getSimpleName());
      }
    }
  }

  private static String charsetOf(List<String[]> headers) {
    for (int i = 0; i < headers.size(); i++) {
      String[] h = headers.get(i);
      if (!"content-type".equalsIgnoreCase(h[0])) continue;
      String v = h[1].toLowerCase();
      int at = v.indexOf("charset=");
      if (at < 0) continue;
      String cs = v.substring(at + 8).trim();
      int semi = cs.indexOf(';');
      if (semi >= 0) cs = cs.substring(0, semi).trim();
      if (cs.length() > 1 && cs.charAt(0) == '"') cs = cs.substring(1, cs.length() - 1);
      return cs;
    }
    return "utf-8";
  }

  // Bytes to text with the declared charset, and a replacement character rather than an exception
  // when the server declared a charset that does not exist: the bytes arrived, and a program can
  // show them.
  private static String decode(byte[] bytes, String charset) {
    try {
      Charset cs = Charset.forName(charset);
      return new String(bytes, cs);
    } catch (Throwable t) {
      return utf8String(bytes);
    }
  }

  private static byte[] readAll(InputStream in, int cap, String what) throws Fail {
    try {
      ByteArrayOutputStream out = new ByteArrayOutputStream(4096);
      byte[] buf = new byte[8192];
      int n;
      while ((n = in.read(buf)) > 0) {
        if (out.size() + n > cap) throw new Fail("net_big", what + " is larger than " + cap + " bytes");
        out.write(buf, 0, n);
      }
      return out.toByteArray();
    } catch (Fail f) {
      throw f;
    } catch (Throwable t) {
      throw classify(t);
    } finally {
      try { in.close(); } catch (Throwable ignored) { }
    }
  }

  // ---- WebSocket: one live connection ----------------------------------------------------------

  private static final class Ws {
    final Socket socket;
    final InputStream in;
    final OutputStream out;
    final String host;
    boolean closed = false;
    int closeCode = 0;
    String closeReason = "";
    boolean sentClose = false;
    // Bytes of the frame being read right now. A timeout with this at zero is an idle connection and
    // the caller gets "t"; a timeout in the middle of a frame is a connection whose next byte may be
    // anything, and that is reported as a failure instead of pretending the socket is still usable.
    int partial = 0;

    Ws(Socket socket, String host) throws IOException {
      this.socket = socket;
      this.in = socket.getInputStream();
      this.out = socket.getOutputStream();
      this.host = host;
    }
  }

  // The open connections, by id. Ids are the ones the Ruu side holds; releasing one frees its slot.
  private static final Map<Integer, Ws> sockets = new HashMap<Integer, Ws>();
  private static int nextId = 1;
  private static final SecureRandom random = new SecureRandom();

  private static final String GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

  // Opens one connection and completes the RFC 6455 handshake before returning: a caller that gets
  // an id has a connection the server accepted, and a caller that gets an error has a reason.
  static int open(String urlText, String headerBlock) throws Fail {
    Parts p = parse(urlText);
    boolean tls = p.scheme.equals("wss");
    Socket s = null;
    try {
      if (tls) {
        SSLSocketFactory f = (SSLSocketFactory) SSLSocketFactory.getDefault();
        SSLSocket ss = (SSLSocket) f.createSocket();
        ss.connect(new InetSocketAddress(p.host, p.port), CONNECT_MS);
        // Hostname verification, the same rule an HTTPS request gets: without this a certificate
        // for any host would be accepted as this one.
        SSLParameters params = ss.getSSLParameters();
        params.setEndpointIdentificationAlgorithm("HTTPS");
        ss.setSSLParameters(params);
        ss.setSoTimeout(DEFAULT_READ_MS);
        ss.startHandshake();
        s = ss;
      } else {
        s = new Socket();
        s.connect(new InetSocketAddress(p.host, p.port), CONNECT_MS);
        s.setSoTimeout(DEFAULT_READ_MS);
      }
      s.setTcpNoDelay(true);
      Ws w = new Ws(s, p.host);
      handshake(w, p, headerBlock);
      int id;
      synchronized (sockets) {
        if (sockets.size() >= WS_CAP) {
          try { s.close(); } catch (Throwable ignored) { }
          throw new Fail("ws_handles", "already " + WS_CAP + " open connections");
        }
        id = nextId++;
        sockets.put(Integer.valueOf(id), w);
      }
      return id;
    } catch (Fail f) {
      closeQuietly(s);
      throw f;
    } catch (Throwable t) {
      closeQuietly(s);
      throw classify(t);
    }
  }

  private static void handshake(Ws w, Parts p, String headerBlock) throws Fail {
    byte[] nonce = new byte[16];
    random.nextBytes(nonce);
    String key = b64(nonce);
    StringBuilder req = new StringBuilder();
    req.append("GET ").append(p.path).append(" HTTP/1.1\r\n");
    req.append("Host: ").append(p.hostHeader()).append("\r\n");
    req.append("Upgrade: websocket\r\n");
    req.append("Connection: Upgrade\r\n");
    req.append("Sec-WebSocket-Key: ").append(key).append("\r\n");
    req.append("Sec-WebSocket-Version: 13\r\n");
    req.append("User-Agent: ruu\r\n");
    if (headerBlock != null && headerBlock.length() > 0) {
      String[] lines = headerBlock.split("\n");
      for (int i = 0; i < lines.length; i++) {
        String line = lines[i];
        if (line.length() == 0) continue;
        int colon = line.indexOf(':');
        if (colon <= 0) throw new Fail("ws_header", "a header line is 'Name: value': " + line);
        req.append(line.substring(0, colon).trim()).append(": ").append(line.substring(colon + 1).trim()).append("\r\n");
      }
    }
    req.append("\r\n");
    try {
      w.out.write(utf8(req.toString()));
      w.out.flush();
    } catch (Throwable t) {
      throw classify(t);
    }
    // The answer is read byte by byte up to the blank line: a server that starts sending frames in
    // the same packet would otherwise lose the first bytes of the first frame to the reader below.
    // The terminator is "\r\n\r\n", so the last four characters are checked, not the last two:
    // looking for "\n\n" never matches a well-formed answer and the read simply waits out its
    // timeout. That cost a debugging session, so it is written down here.
    StringBuilder head = new StringBuilder();
    while (true) {
      int b;
      try {
        b = w.in.read();
      } catch (Throwable t) {
        throw classify(t);
      }
      if (b < 0) throw new Fail("ws_protocol", "the server closed during the handshake");
      head.append((char) b);
      int n = head.length();
      if (n >= 4 && head.charAt(n - 1) == '\n' && head.charAt(n - 2) == '\r'
          && head.charAt(n - 3) == '\n' && head.charAt(n - 4) == '\r') break;
      if (n > 16384) throw new Fail("ws_protocol", "handshake answer larger than 16 KB");
    }
    String[] lines = head.toString().split("\r\n");
    if (lines.length == 0) throw new Fail("ws_protocol", "empty handshake answer");
    String status = lines[0];
    int code = 0;
    String[] parts = status.split(" ");
    if (parts.length >= 2) {
      try { code = Integer.parseInt(parts[1].trim()); } catch (Throwable ignored) { }
    }
    if (code != 101) throw new Fail("ws_status", status);
    String accept = null;
    String upgrade = null;
    for (int i = 1; i < lines.length; i++) {
      int colon = lines[i].indexOf(':');
      if (colon <= 0) continue;
      String name = lines[i].substring(0, colon).trim().toLowerCase();
      String value = lines[i].substring(colon + 1).trim();
      if (name.equals("sec-websocket-accept")) accept = value;
      if (name.equals("upgrade")) upgrade = value.toLowerCase();
    }
    if (upgrade != null && upgrade.indexOf("websocket") < 0) throw new Fail("ws_protocol", "the server answered Upgrade: " + upgrade);
    if (accept == null) throw new Fail("ws_protocol", "no Sec-WebSocket-Accept in the handshake answer");
    String want = acceptFor(key);
    if (!want.equals(accept)) throw new Fail("ws_protocol", "Sec-WebSocket-Accept is " + accept + ", expected " + want);
  }

  private static String acceptFor(String key) {
    try {
      MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
      return b64(sha1.digest(utf8(key + GUID)));
    } catch (Throwable t) {
      return "";
    }
  }

  private static Ws get(String idText) throws Fail {
    int id;
    try {
      id = Integer.parseInt(idText);
    } catch (Throwable t) {
      throw new Fail("bad_handle", idText);
    }
    synchronized (sockets) {
      Ws w = sockets.get(Integer.valueOf(id));
      if (w == null) throw new Fail("bad_handle", idText);
      return w;
    }
  }

  static void sendText(String idText, String text) throws Fail {
    Ws w = get(idText);
    if (w.sentClose) throw new Fail("ws_state", "the connection is closing");
    writeFrame(w, 0x1, utf8(text == null ? "" : text));
  }

  static void sendBinary(String idText, String base64Text) throws Fail {
    Ws w = get(idText);
    if (w.sentClose) throw new Fail("ws_state", "the connection is closing");
    writeFrame(w, 0x2, b64d(base64Text));
  }

  // One message. kind is "m" (text), "d" (binary, base64), "c" (close, payload is the code) or "t"
  // (nothing arrived within the timeout). Control frames are handled here and never surface: a ping
  // is answered, a pong is dropped, which is what RFC 6455 asks of a client.
  static String recv(String idText, int timeoutMs) throws Fail {
    Ws w = get(idText);
    if (w.closed) return "c" + w.closeCode;
    int so = timeoutMs <= 0 ? 0 : timeoutMs;
    try {
      w.socket.setSoTimeout(so);
    } catch (Throwable t) {
      throw classify(t);
    }
    ByteArrayOutputStream message = null;
    int messageOp = 0;
    try {
      while (true) {
        w.partial = 0;
        Frame f = readFrame(w);
        w.partial = 0;
        if (f.opcode == 0x9) { // ping
          writeFrame(w, 0xA, f.payload);
          continue;
        }
        if (f.opcode == 0xA) continue; // pong
        if (f.opcode == 0x8) {
          int code = 1005;
          if (f.payload.length >= 2) code = ((f.payload[0] & 0xFF) << 8) | (f.payload[1] & 0xFF);
          if (!w.sentClose) {
            byte[] echo = new byte[f.payload.length >= 2 ? 2 : 0];
            if (echo.length == 2) { echo[0] = f.payload[0]; echo[1] = f.payload[1]; }
            try { writeFrame(w, 0x8, echo); } catch (Throwable ignored) { }
          }
          w.closed = true;
          w.closeCode = code;
          try { w.socket.close(); } catch (Throwable ignored) { }
          return "c" + code;
        }
        if (f.opcode == 0x1 || f.opcode == 0x2) {
          if (message != null) throw new Fail("ws_protocol", "a new message started before the last one finished");
          messageOp = f.opcode;
          message = new ByteArrayOutputStream(f.payload.length + 64);
          message.write(f.payload);
        } else if (f.opcode == 0x0) {
          if (message == null) throw new Fail("ws_protocol", "a continuation frame with no message open");
          if (message.size() + f.payload.length > MESSAGE_CAP) throw new Fail("ws_big", "a message larger than " + MESSAGE_CAP + " bytes");
          message.write(f.payload);
        } else {
          throw new Fail("ws_protocol", "opcode " + f.opcode);
        }
        if (!f.fin) continue;
        byte[] bytes = message.toByteArray();
        message = null;
        if (messageOp == 0x1) {
          String text;
          try {
            text = strictUtf8(bytes);
          } catch (Throwable t) {
            throw new Fail("ws_utf8", "a text message that is not UTF-8");
          }
          return "m" + text;
        }
        return "d" + b64(bytes);
      }
    } catch (SocketTimeoutException e) {
      return "t";
    } catch (Fail f) {
      // A read that timed out before the first byte of a frame is the ordinary "nothing arrived";
      // one that timed out inside a frame leaves the stream at an unknown offset and is reported.
      if (f.code.equals("ws_timeout") && w.partial == 0) return "t";
      throw f;
    } catch (Throwable t) {
      if (w.closed) return "c" + w.closeCode;
      throw classify(t);
    }
  }

  static void close(String idText) throws Fail {
    Ws w = get(idText);
    synchronized (sockets) { sockets.remove(Integer.valueOf(Integer.parseInt(idText))); }
    if (!w.closed) {
      if (!w.sentClose) {
        byte[] payload = new byte[] { 0x03, (byte) 0xE8 }; // 1000, normal closure
        try { writeFrame(w, 0x8, payload); } catch (Throwable ignored) { }
      }
      // Give the peer a moment to answer the close, then close the socket whatever it did.
      try { w.socket.setSoTimeout(500); } catch (Throwable ignored) { }
      try {
        for (int i = 0; i < 8; i++) {
          Frame f = readFrame(w);
          if (f.opcode == 0x8) break;
        }
      } catch (Throwable ignored) { }
    }
    w.closed = true;
    closeQuietly(w.socket);
  }

  private static void closeQuietly(Socket s) {
    if (s == null) return;
    try { s.close(); } catch (Throwable ignored) { }
  }

  // ---- frames ---------------------------------------------------------------------------------

  private static final class Frame {
    boolean fin;
    int opcode;
    byte[] payload;
  }

  private static void writeFrame(Ws w, int opcode, byte[] payload) throws Fail {
    if (w.closed) throw new Fail("ws_state", "the connection is closed");
    int len = payload.length;
    ByteArrayOutputStream b = new ByteArrayOutputStream(len + 14);
    b.write(0x80 | opcode);
    // A client frame is always masked (RFC 6455 5.3), and the mask is fresh for every frame.
    byte[] mask = new byte[4];
    random.nextBytes(mask);
    if (len < 126) {
      b.write(0x80 | len);
    } else if (len < 65536) {
      b.write(0x80 | 126);
      b.write((len >>> 8) & 0xFF);
      b.write(len & 0xFF);
    } else {
      b.write(0x80 | 127);
      long l = len;
      for (int i = 7; i >= 0; i--) b.write((int) ((l >>> (i * 8)) & 0xFF));
    }
    b.write(mask, 0, 4);
    for (int i = 0; i < len; i++) b.write(payload[i] ^ mask[i & 3]);
    try {
      w.out.write(b.toByteArray());
      w.out.flush();
    } catch (Throwable t) {
      throw classify(t);
    }
    if (opcode == 0x8) w.sentClose = true;
  }

  private static Frame readFrame(Ws w) throws Fail {
    Frame f = new Frame();
    int b0 = readByte(w);
    int b1 = readByte(w);
    f.fin = (b0 & 0x80) != 0;
    if ((b0 & 0x70) != 0) throw new Fail("ws_protocol", "reserved bits set: no extension was negotiated");
    f.opcode = b0 & 0x0F;
    boolean masked = (b1 & 0x80) != 0;
    long len = b1 & 0x7F;
    if (len == 126) {
      len = ((long) readByte(w) << 8) | readByte(w);
    } else if (len == 127) {
      len = 0;
      for (int i = 0; i < 8; i++) len = (len << 8) | readByte(w);
      if (len < 0) throw new Fail("ws_protocol", "a frame length above 2^63");
    }
    if (len > MESSAGE_CAP) throw new Fail("ws_big", "a frame of " + len + " bytes");
    if (masked) throw new Fail("ws_protocol", "a masked frame from the server");
    byte[] payload = new byte[(int) len];
    int got = 0;
    while (got < payload.length) {
      int n;
      try {
        n = w.in.read(payload, got, payload.length - got);
      } catch (SocketTimeoutException e) {
        throw new Fail("ws_timeout", "no data within the timeout");
      } catch (Throwable t) {
        throw classify(t);
      }
      if (n < 0) throw new Fail("ws_protocol", "the connection closed mid-frame");
      got += n;
      w.partial += n;
    }
    f.payload = payload;
    if ((f.opcode & 0x8) != 0 && payload.length > 125) throw new Fail("ws_protocol", "a control frame of " + payload.length + " bytes");
    return f;
  }

  private static int readByte(Ws w) throws Fail {
    int b;
    try {
      b = w.in.read();
    } catch (SocketTimeoutException e) {
      throw new Fail("ws_timeout", "no data within the timeout");
    } catch (Throwable t) {
      throw classify(t);
    }
    if (b < 0) throw new Fail("ws_protocol", "the connection closed mid-frame");
    w.partial++;
    return b;
  }

  // ---- url ------------------------------------------------------------------------------------

  static final class Parts {
    String scheme;
    String host;
    int port;
    String path;

    String hostHeader() {
      boolean def = (scheme.equals("wss") && port == 443) || (scheme.equals("ws") && port == 80);
      return def ? host : host + ":" + port;
    }
  }

  static Parts parse(String text) throws Fail {
    if (text == null || text.length() == 0) throw new Fail("net_url", "empty");
    int i = text.indexOf("://");
    if (i <= 0) throw new Fail("net_url", "no scheme in '" + text + "'");
    Parts p = new Parts();
    p.scheme = text.substring(0, i).toLowerCase();
    if (!p.scheme.equals("ws") && !p.scheme.equals("wss")) throw new Fail("net_url", "scheme '" + p.scheme + "' (ws or wss)");
    String rest = text.substring(i + 3);
    int slash = rest.indexOf('/');
    String auth = slash < 0 ? rest : rest.substring(0, slash);
    p.path = slash < 0 ? "/" : rest.substring(slash);
    if (p.path.length() == 0) p.path = "/";
    int at = auth.lastIndexOf('@');
    if (at >= 0) auth = auth.substring(at + 1);
    p.port = -1;
    if (auth.startsWith("[")) {
      int close = auth.indexOf(']');
      if (close < 0) throw new Fail("net_url", "unclosed '[' in '" + text + "'");
      p.host = auth.substring(1, close);
      String after = auth.substring(close + 1);
      if (after.length() > 0) {
        if (after.charAt(0) != ':') throw new Fail("net_url", "junk after the address in '" + text + "'");
        p.port = portOf(after.substring(1), text);
      }
    } else {
      int colon = auth.lastIndexOf(':');
      if (colon >= 0) {
        p.host = auth.substring(0, colon);
        p.port = portOf(auth.substring(colon + 1), text);
      } else {
        p.host = auth;
      }
    }
    if (p.host == null || p.host.length() == 0) throw new Fail("net_url", "no host in '" + text + "'");
    if (p.port < 0) p.port = p.scheme.equals("wss") ? 443 : 80;
    return p;
  }

  private static int portOf(String s, String text) throws Fail {
    try {
      int v = Integer.parseInt(s.trim());
      if (v < 1 || v > 65535) throw new Fail("net_url", "port " + v + " in '" + text + "'");
      return v;
    } catch (NumberFormatException e) {
      throw new Fail("net_url", "port '" + s + "' in '" + text + "'");
    }
  }

  // ---- bytes ----------------------------------------------------------------------------------

  private static byte[] utf8(String s) {
    try {
      return s.getBytes("UTF-8");
    } catch (Throwable t) {
      return s.getBytes();
    }
  }

  private static String utf8String(byte[] b) {
    try {
      return new String(b, "UTF-8");
    } catch (Throwable t) {
      return new String(b);
    }
  }

  // A text frame that is not valid UTF-8 is a protocol error (RFC 6455 8.1), and a decoder that
  // replaces bad bytes with U+FFFD would hide it. This one reports it.
  private static String strictUtf8(byte[] b) throws CharacterCodingException {
    return Charset.forName("UTF-8").newDecoder()
        .onMalformedInput(CodingErrorAction.REPORT)
        .onUnmappableCharacter(CodingErrorAction.REPORT)
        .decode(ByteBuffer.wrap(b)).toString();
  }

  private static final char[] B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();

  // Base64 by hand: java.util.Base64 is API 26 and this wrapper runs from API 24, and
  // android.util.Base64 would make the class untestable on a plain JVM.
  static String b64(byte[] in) {
    StringBuilder sb = new StringBuilder(((in.length + 2) / 3) * 4);
    int i = 0;
    while (i + 2 < in.length) {
      int n = ((in[i] & 0xFF) << 16) | ((in[i + 1] & 0xFF) << 8) | (in[i + 2] & 0xFF);
      sb.append(B64[(n >>> 18) & 63]).append(B64[(n >>> 12) & 63]).append(B64[(n >>> 6) & 63]).append(B64[n & 63]);
      i += 3;
    }
    int left = in.length - i;
    if (left == 1) {
      int n = (in[i] & 0xFF) << 16;
      sb.append(B64[(n >>> 18) & 63]).append(B64[(n >>> 12) & 63]).append("==");
    } else if (left == 2) {
      int n = ((in[i] & 0xFF) << 16) | ((in[i + 1] & 0xFF) << 8);
      sb.append(B64[(n >>> 18) & 63]).append(B64[(n >>> 12) & 63]).append(B64[(n >>> 6) & 63]).append('=');
    }
    return sb.toString();
  }

  static byte[] b64d(String s) throws Fail {
    if (s == null) return new byte[0];
    StringBuilder clean = new StringBuilder(s.length());
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      if (c == '\n' || c == '\r' || c == ' ' || c == '\t') continue;
      clean.append(c);
    }
    String t = clean.toString();
    if (t.length() % 4 != 0) throw new Fail("bad_b64", "length " + t.length());
    int pad = 0;
    if (t.endsWith("==")) pad = 2; else if (t.endsWith("=")) pad = 1;
    ByteArrayOutputStream out = new ByteArrayOutputStream((t.length() / 4) * 3);
    for (int i = 0; i < t.length(); i += 4) {
      int n = 0;
      for (int k = 0; k < 4; k++) {
        char c = t.charAt(i + k);
        int v;
        if (c == '=') v = 0;
        else if (c >= 'A' && c <= 'Z') v = c - 'A';
        else if (c >= 'a' && c <= 'z') v = c - 'a' + 26;
        else if (c >= '0' && c <= '9') v = c - '0' + 52;
        else if (c == '+') v = 62;
        else if (c == '/') v = 63;
        else throw new Fail("bad_b64", "character '" + c + "'");
        n = (n << 6) | v;
      }
      out.write((n >>> 16) & 0xFF);
      if (i + 4 < t.length() || pad < 2) out.write((n >>> 8) & 0xFF);
      if (i + 4 < t.length() || pad < 1) out.write(n & 0xFF);
    }
    return out.toByteArray();
  }

  // ---- failures -------------------------------------------------------------------------------

  // Every throw path ends here: one code per kind of failure, so a program can tell "the host does
  // not exist" from "the certificate is not trusted" without reading English.
  static Fail classify(Throwable t) {
    Throwable c = t;
    for (int depth = 0; c != null && depth < 8; depth++) {
      if (c instanceof Fail) return (Fail) c;
      if (c instanceof UnknownHostException) return new Fail("net_host", msg(c));
      if (c instanceof SocketTimeoutException) return new Fail("net_timeout", msg(c));
      if (c instanceof SSLException) return new Fail("net_tls", msg(c));
      String name = c.getClass().getName();
      if (name.indexOf("CertPathValidatorException") >= 0 || name.indexOf("CertificateException") >= 0 || name.indexOf("CertException") >= 0) {
        return new Fail("net_tls", msg(c));
      }
      c = c.getCause();
    }
    return new Fail("net_io", msg(t));
  }

  private static String msg(Throwable t) {
    if (t == null) return "";
    String m = t.getMessage();
    String n = t.getClass().getSimpleName();
    if (m == null || m.length() == 0) return n;
    return n + ": " + m;
  }
}
