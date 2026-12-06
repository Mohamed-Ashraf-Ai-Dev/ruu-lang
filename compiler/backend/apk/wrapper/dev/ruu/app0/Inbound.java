// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// What another app sent us: an ACTION_SEND share or a PROCESS_TEXT selection.
//
// No android import on purpose. Which action counts as an inbound share, how a field is escaped and
// what the file the program reads looks like are decisions, and a decision belongs where it can be
// put in front of a JVM instead of being discovered one case at a time on a phone.
//
// The file is files/share_in.txt, rewritten per inbound intent, newest wins:
//
//   <seq> <word> <mime> <uri> <subject>
//   <text, verbatim: may be empty and may contain newlines>
//
// word is send | send_multiple | process. mime and uri are "-" when the intent carried none.
// seq starts at 1 for the intent that started the app and goes up, exactly like link.txt: a program
// that remembers the seq it last handled sees a new share by the number changing, and a program
// that polls the file never has to care which of the two paths delivered it.
//
// ACTION_VIEW is deliberately not an inbound share here. A Ruu app claims no http or https VIEW
// filter (that would take links from the browser), so the only VIEW it can receive is its own deep
// link scheme, and link.txt already carries that.
final class Inbound {
  static final String NONE = "-";
  static final String SEND = "android.intent.action.SEND";
  static final String SEND_MULTIPLE = "android.intent.action.SEND_MULTIPLE";
  static final String PROCESS_TEXT = "android.intent.action.PROCESS_TEXT";

  private Inbound() { }

  // One token, whatever the field holds: a subject with a space in it is still one field, and a
  // text body with a newline is still the body. % is escaped first so an escaped field round-trips.
  static String esc(String s) {
    if (s == null) return "";
    StringBuilder b = new StringBuilder(s.length() + 8);
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      if (c == '%') b.append("%25");
      else if (c == ' ') b.append("%20");
      else if (c == '\n') b.append("%0A");
      else if (c == '\r') b.append("%0D");
      else if (c == '\t') b.append("%09");
      else if (c == '|') b.append("%7C");
      else b.append(c);
    }
    return b.toString();
  }

  static String unesc(String s) {
    if (s == null) return "";
    StringBuilder b = new StringBuilder(s.length());
    for (int i = 0; i < s.length(); i++) {
      char c = s.charAt(i);
      if (c == '%' && i + 2 < s.length()) {
        int v = hex(s.charAt(i + 1)) * 16 + hex(s.charAt(i + 2));
        if (v >= 0) { b.append((char) v); i += 2; continue; }
      }
      b.append(c);
    }
    return b.toString();
  }

  private static int hex(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return -1;
  }

  static boolean isInbound(String action) {
    return SEND.equals(action) || SEND_MULTIPLE.equals(action) || PROCESS_TEXT.equals(action);
  }

  static String word(String action) {
    if (SEND.equals(action)) return "send";
    if (SEND_MULTIPLE.equals(action)) return "send_multiple";
    if (PROCESS_TEXT.equals(action)) return "process";
    return "other";
  }

  static String file(int seq, String action, String mime, String uri, String subject, String text) {
    String m = (mime == null || mime.length() == 0) ? NONE : esc(mime);
    String u = (uri == null || uri.length() == 0) ? NONE : esc(uri);
    return seq + " " + word(action) + " " + m + " " + u + " " + esc(subject) + "\n"
        + (text == null ? "" : text);
  }

  // The seq in a share_in.txt, or 0 when the file is empty or is not one. A program asks this to
  // tell "nothing was ever shared with me" from "seq 1 arrived".
  static int seq(String fileText) {
    if (fileText == null) return 0;
    int nl = fileText.indexOf('\n');
    String head = nl < 0 ? fileText : fileText.substring(0, nl);
    String[] f = head.trim().split(" ");
    if (f.length < 5) return 0;
    try { return Integer.parseInt(f[0]); } catch (Throwable t) { return 0; }
  }

  // One field of the header line: 1 word, 2 mime, 3 uri, 4 subject. "" when absent.
  static String field(String fileText, int index) {
    if (fileText == null) return "";
    int nl = fileText.indexOf('\n');
    String head = nl < 0 ? fileText : fileText.substring(0, nl);
    String[] f = head.trim().split(" ");
    if (index < 0 || index >= f.length) return "";
    String v = f[index];
    return NONE.equals(v) ? "" : unesc(v);
  }

  // The text body: everything after the header line, verbatim.
  static String body(String fileText) {
    if (fileText == null) return "";
    int nl = fileText.indexOf('\n');
    if (nl < 0) return "";
    return fileText.substring(nl + 1);
  }
}
