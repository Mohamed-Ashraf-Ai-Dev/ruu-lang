package dev.ruu.app0;

// Exercises the wrapper's network primitive on a real JVM: the same Bridge.direct() entry the C
// bridge calls on a phone, the same text protocol, the same escapes. It talks to a local HTTPS and
// WebSocket server written in JavaScript (tests/net/server.mjs), so the client is checked against an
// independent implementation of RFC 6455 and against Node's OpenSSL rather than against itself.
//
// What this proves: the request/response shape, the header block, the status and body of an error
// reply, redirect following, a 100 KB body, Arabic and a character outside the BMP, an untrusted
// certificate failing, a host that does not exist, the WebSocket handshake and its Sec-WebSocket-Accept
// check, text and binary echo, fragment reassembly, a 200 KB message in both directions, a ping
// answered with a pong, a close code from the server, the handle table and its cap, and that the
// network ops refuse the file-channel transport.
//
// What it cannot prove: Android's own TLS provider and trust store, the ART runtime, and the JNI
// path from the .so. Those are the device's, and tests/net_bridge.test.js covers the JNI half on a
// host JVM through the real android_bridge.c.
//
// Usage: NetHarness <https-base> <untrusted-base> <wss-base> <ws-base> <trusted-cert-pem>
public final class NetHarness {
  private static int pass = 0;
  private static int fail = 0;

  public static void main(String[] args) throws Exception {
    if (args.length < 5) {
      System.out.println("usage: NetHarness <https-base> <untrusted-base> <wss-base> <ws-base> <cert-pem>");
      System.exit(2);
    }
    String https = args[0];
    String untrusted = args[1];
    String wss = args[2];
    String ws = args[3];

    http(https, untrusted);
    websocket(wss, ws);

    System.out.println("pass=" + pass + " fail=" + fail);
    System.exit(fail == 0 ? 0 : 1);
  }

  // ---- the text protocol ------------------------------------------------------------------------

  // One op through the real entry point, answered as the C bridge would see it.
  private static String direct(String op) {
    return Bridge.direct(op);
  }

  // "ok s<escaped>" -> the unescaped value, or null with the error text in `lastError`.
  private static String lastError = "";

  private static String okString(String answer) {
    if (answer == null) { lastError = "null answer"; return null; }
    if (answer.startsWith("ok s")) return unesc(answer.substring(4));
    lastError = answer;
    return null;
  }

  // The five escapes of the bridge protocol, decoded here rather than borrowed from Bridge, so this
  // harness compiles and runs against a wrapper that has no such helper - which is how the same file
  // is used to show the test failing before the ops exist.
  private static String unesc(String s) {
    if (s.indexOf('%') < 0) return s;
    StringBuilder sb = new StringBuilder(s.length());
    int i = 0;
    while (i < s.length()) {
      char c = s.charAt(i);
      if (c == '%' && i + 2 < s.length()) {
        int hi = Character.digit(s.charAt(i + 1), 16);
        int lo = Character.digit(s.charAt(i + 2), 16);
        if (hi >= 0 && lo >= 0) {
          sb.append((char) (hi * 16 + lo));
          i += 3;
          continue;
        }
      }
      sb.append(c);
      i++;
    }
    return sb.toString();
  }

  private static String errorCode(String answer) {
    if (answer == null) return "null";
    String[] p = answer.split(" ");
    if (p.length >= 2 && p[0].equals("error")) return p[1];
    return "";
  }

  private static void check(String name, boolean good, String detail) {
    if (good) {
      pass++;
      System.out.println("PASS  " + name);
    } else {
      fail++;
      System.out.println("FAIL  " + name + " -- " + detail);
    }
  }

  // The reply frame: status, then "Name: value" lines, then an empty line, then the body.
  private static String[] frame(String text) {
    if (text == null) return null;
    int split = text.indexOf("\n\n");
    if (split < 0) { lastError = "no blank line in the frame"; return null; }
    String head = text.substring(0, split);
    String body = text.substring(split + 2);
    String[] lines = head.split("\n");
    String[] out = new String[lines.length + 1];
    System.arraycopy(lines, 0, out, 0, lines.length);
    out[lines.length] = body;
    return out;
  }

  private static String header(String[] lines, String name) {
    for (int i = 1; i < lines.length - 1; i++) {
      int colon = lines[i].indexOf(':');
      if (colon <= 0) continue;
      if (lines[i].substring(0, colon).trim().equalsIgnoreCase(name)) return lines[i].substring(colon + 1).trim();
    }
    return null;
  }

  private static String body(String[] lines) { return lines[lines.length - 1]; }

  // ---- HTTPS ------------------------------------------------------------------------------------

  private static void http(String https, String untrusted) {
    // A 200 with a body and a header.
    String a = direct("N GET " + Bridge.esc(https + "/get") + " - -");
    String[] f = frame(okString(a));
    check("http get 200", f != null && f[0].equals("200"), a);
    if (f != null) {
      check("http get header", "get".equals(header(f, "x-ruu-test")), String.valueOf(header(f, "x-ruu-test")));
      check("http get body", body(f).indexOf("\"method\":\"GET\"") >= 0, body(f));
    }

    // A POST body and a content type, answered with the body echoed and a 201.
    String post = direct("N POST " + Bridge.esc(https + "/post") + " " + Bridge.esc("Content-Type: text/plain") + " " + Bridge.esc("hello post"));
    String[] pf = frame(okString(post));
    check("http post 201", pf != null && pf[0].equals("201"), post);
    if (pf != null) {
      check("http post body echoed", body(pf).equals("hello post"), body(pf));
      check("http post content type", "text/plain".equals(header(pf, "content-type")), String.valueOf(header(pf, "content-type")));
    }

    // A request header the server can see: this is how a token gets to an API.
    String auth = direct("N GET " + Bridge.esc(https + "/get") + " " + Bridge.esc("Authorization: Bearer tok123") + " -");
    String[] af = frame(okString(auth));
    check("http request header", af != null && body(af).indexOf("tok123") >= 0, auth);

    // A 404 is a reply, not an exception: the program decides.
    String miss = direct("N GET " + Bridge.esc(https + "/status/404") + " - -");
    String[] mf = frame(okString(miss));
    check("http 404 status", mf != null && mf[0].equals("404"), miss);
    check("http 404 body", mf != null && body(mf).equals("status 404"), mf == null ? "no frame" : body(mf));

    // 100 KB in one reply, every byte in order.
    String big = direct("N GET " + Bridge.esc(https + "/big") + " - -");
    String[] bf = frame(okString(big));
    boolean bigOk = bf != null && body(bf).length() == 100000 && body(bf).startsWith("abcdefghij") && body(bf).endsWith("abcdefghij");
    check("http 100 KB body", bigOk, bf == null ? String.valueOf(lastError) : ("length " + body(bf).length()));

    // A 302 to /get, followed.
    String red = direct("N GET " + Bridge.esc(https + "/redirect") + " - -");
    String[] rf = frame(okString(red));
    check("http redirect followed", rf != null && rf[0].equals("200") && body(rf).indexOf("\"path\":\"/get\"") >= 0, red);

    // Arabic and a character outside the BMP, both directions of the UTF-8 conversion.
    String utf = direct("N GET " + Bridge.esc(https + "/arabic") + " - -");
    String[] uf = frame(okString(utf));
    boolean utfOk = uf != null && body(uf).indexOf("مرحبا") >= 0 && body(uf).indexOf("\uD83D\uDE00") >= 0;
    check("http utf8 body", utfOk, uf == null ? String.valueOf(lastError) : body(uf));

    // A 200 KB request body: the escape table, the socket write and the server's echo.
    StringBuilder sb = new StringBuilder();
    for (int i = 0; i < 20000; i++) sb.append("0123456789");
    String bigBody = sb.toString();
    String bigPost = direct("N POST " + Bridge.esc(https + "/post") + " " + Bridge.esc("Content-Type: text/plain") + " " + Bridge.esc(bigBody));
    String[] bpf = frame(okString(bigPost));
    check("http 200 KB request body", bpf != null && body(bpf).equals(bigBody), bpf == null ? String.valueOf(lastError) : ("length " + body(bpf).length()));

    // TLS: a certificate this JVM does not trust must fail, not pass. This is the one check that
    // proves verification is on rather than skipped.
    String bad = direct("N GET " + Bridge.esc(untrusted + "/get") + " - -");
    check("http untrusted certificate refused", "net_tls".equals(errorCode(bad)), bad);

    // A host that does not exist.
    String nohost = direct("N GET " + Bridge.esc("https://no-such-host.invalid/get") + " - -");
    check("http unknown host", "net_host".equals(errorCode(nohost)), nohost);

    // A URL that is not http(s), a method that is not one, and a header line that is not one.
    check("http bad scheme", "net_url".equals(errorCode(direct("N GET " + Bridge.esc("ftp://example.com/x") + " - -"))), "ftp");
    check("http bad method", "net_method".equals(errorCode(direct("N FROB " + Bridge.esc(https + "/get") + " - -"))), "FROB");
    check("http bad header", "net_header".equals(errorCode(direct("N GET " + Bridge.esc(https + "/get") + " " + Bridge.esc("nocolon") + " -"))), "nocolon");

    // A read timeout, with the timeout asked for in the request.
    String slow = direct("N GET " + Bridge.esc(https + "/slow") + " - - 400");
    check("http read timeout", "net_timeout".equals(errorCode(slow)), slow);

    // A network op through the file channel is refused: it would run on the UI thread.
    // handle() is the file-channel entry point; direct() is the Ruu-thread one.
    String viaFile = Bridge.handle("N GET " + Bridge.esc(https + "/get") + " - -");
    check("http refuses the file channel", "no_direct".equals(errorCode(viaFile)), viaFile);

    // The foreground service needs an Activity. The harness has none, and says so.
    String hold = direct("F on " + Bridge.esc("Connected") + " " + Bridge.esc("live"));
    check("hold without an Activity", "no_host".equals(errorCode(hold)), hold);
  }

  // ---- WebSocket --------------------------------------------------------------------------------

  private static void websocket(String wss, String ws) {
    // Text echo.
    String opened = direct("S " + Bridge.esc(wss + "/echo") + " -");
    int id = handle(opened);
    check("ws open", id > 0, opened);
    if (id > 0) {
      String sent = direct("T " + id + " " + Bridge.esc("hello world"));
      check("ws send text", "ok v".equals(sent), sent);
      String got = okString(direct("R " + id + " 3000"));
      check("ws echo text", got != null && got.equals("mhello world"), String.valueOf(got));

      // The escape table, both ways: spaces, %, newline, tab, Arabic.
      String tricky = "a b%c\nd\te محمد";
      direct("T " + id + " " + Bridge.esc(tricky));
      String got2 = okString(direct("R " + id + " 3000"));
      check("ws echo escapes", got2 != null && got2.equals("m" + tricky), String.valueOf(got2));

      // Binary: bytes that are not text at all.
      byte[] raw = new byte[] { 0, 1, 2, (byte) 250, (byte) 251, (byte) 252 };
      String b64 = Net.b64(raw);
      check("ws send binary", "ok v".equals(direct("B " + id + " " + b64)), b64);
      String bin = okString(direct("R " + id + " 3000"));
      check("ws echo binary", bin != null && bin.equals("d" + b64), String.valueOf(bin));

      // 200 KB out and back: the 64-bit length path in both directions.
      StringBuilder sb = new StringBuilder();
      for (int i = 0; i < 20000; i++) sb.append("0123456789");
      String big = sb.toString();
      direct("T " + id + " " + Bridge.esc(big));
      String bigBack = okString(direct("R " + id + " 10000"));
      check("ws 200 KB both ways", bigBack != null && bigBack.equals("m" + big), bigBack == null ? "null" : ("length " + bigBack.length()));

      // Closing is the program's choice and it is final: the id is gone afterwards.
      check("ws close", "ok v".equals(direct("X " + id)), "X");
      check("ws send after close", "bad_handle".equals(errorCode(direct("T " + id + " " + Bridge.esc("x")))), "T after X");
    }

    // Three fragments reassembled into one message.
    int frag = handle(direct("S " + Bridge.esc(wss + "/frag") + " -"));
    String fragMsg = okString(direct("R " + frag + " 3000"));
    check("ws fragment reassembly", fragMsg != null && fragMsg.equals("monetwothree"), String.valueOf(fragMsg));
    direct("X " + frag);

    // 200 KB from the server in one frame.
    int bigId = handle(direct("S " + Bridge.esc(wss + "/big") + " -"));
    String bigMsg = okString(direct("R " + bigId + " 10000"));
    check("ws 200 KB from server", bigMsg != null && bigMsg.length() == 200001 && bigMsg.charAt(0) == 'm', bigMsg == null ? "null" : ("length " + bigMsg.length()));
    direct("X " + bigId);

    // Arabic and an emoji in a text frame.
    int utfId = handle(direct("S " + Bridge.esc(wss + "/utf8") + " -"));
    String utfMsg = okString(direct("R " + utfId + " 3000"));
    check("ws utf8 message", utfMsg != null && utfMsg.indexOf("مرحبا") == 1 && utfMsg.indexOf("\uD83D\uDE00") > 0, String.valueOf(utfMsg));
    direct("X " + utfId);

    // The server's own close code, then the same answer again without a second read.
    int closeId = handle(direct("S " + Bridge.esc(wss + "/close") + " -"));
    String closed = okString(direct("R " + closeId + " 3000"));
    check("ws close code from server", closed != null && closed.equals("c4001"), String.valueOf(closed));
    String again = okString(direct("R " + closeId + " 3000"));
    check("ws closed stays closed", again != null && again.equals("c4001"), String.valueOf(again));
    direct("X " + closeId);

    // A ping is answered by the client, not shown to the program: the receive times out, and the
    // Node side asserts the server saw the pong.
    int pingId = handle(direct("S " + Bridge.esc(wss + "/ping") + " -"));
    String timedOut = okString(direct("R " + pingId + " 400"));
    check("ws ping answered silently", timedOut != null && timedOut.equals("t"), String.valueOf(timedOut));
    direct("X " + pingId);

    // A handshake the server refuses.
    String rejected = direct("S " + Bridge.esc(wss + "/reject") + " -");
    check("ws handshake refused", "ws_status".equals(errorCode(rejected)), rejected);

    // Cleartext ws:// works where the platform allows cleartext at all; on Android that is a
    // manifest decision, and here it proves the client is not TLS-only.
    int clear = handle(direct("S " + Bridge.esc(ws + "/echo") + " -"));
    check("ws cleartext open", clear > 0, "ws://");
    if (clear > 0) {
      direct("T " + clear + " " + Bridge.esc("plain"));
      String plain = okString(direct("R " + clear + " 3000"));
      check("ws cleartext echo", plain != null && plain.equals("mplain"), String.valueOf(plain));
      direct("X " + clear);
    }

    // A bad handle, and a URL with the wrong scheme.
    check("ws bad handle", "bad_handle".equals(errorCode(direct("T 999 " + Bridge.esc("x")))), "T 999");
    check("ws bad scheme", "net_url".equals(errorCode(direct("S " + Bridge.esc("https://127.0.0.1/x") + " -"))), "https");

    // The cap: sixteen live connections, and the seventeenth is refused by name rather than by
    // running out of file descriptors somewhere later.
    int[] ids = new int[16];
    int live = 0;
    for (int i = 0; i < 16; i++) {
      int h = handle(direct("S " + Bridge.esc(wss + "/echo") + " -"));
      if (h > 0) { ids[live++] = h; }
    }
    String over = direct("S " + Bridge.esc(wss + "/echo") + " -");
    check("ws handle cap", live == 16 && "ws_handles".equals(errorCode(over)), "opened " + live + ", over=" + over);
    for (int i = 0; i < live; i++) direct("X " + ids[i]);
  }

  // "ok i<id>" -> the id, or 0.
  private static int handle(String answer) {
    if (answer == null || !answer.startsWith("ok i")) { lastError = String.valueOf(answer); return 0; }
    try {
      return Integer.parseInt(answer.substring(4).trim());
    } catch (Throwable t) {
      lastError = answer;
      return 0;
    }
  }
}
