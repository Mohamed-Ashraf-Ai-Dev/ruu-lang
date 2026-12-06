// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// SMS: whether a number can be dialled at all, how many messages a body costs, and the file the
// inbox query writes.
//
// The parts count is the platform's own split (SmsManager.divideMessage) and is only a pre-check:
// the wrapper asks the platform for the real split and reports its size. This one exists so a
// program that hands over a number with a letter in it is told before a radio call is made.
//
// No android import: the rules are decisions about strings, so they are tested on a JVM.
final class SmsText {
  static final int MAX_PARTS = 10;
  static final int MAX_ROWS = 500;
  static final int SINGLE = 160;
  static final int MULTI = 153;

  private SmsText() { }

  // null when the number is usable, otherwise the word the reply carries.
  static String numberProblem(String n) {
    if (n == null || n.trim().length() == 0) return "empty_number";
    String t = n.trim();
    int digits = 0;
    for (int i = 0; i < t.length(); i++) {
      char c = t.charAt(i);
      if (c >= '0' && c <= '9') { digits++; continue; }
      if (c == '+' || c == '-' || c == ' ' || c == '(' || c == ')') continue;
      return "bad_number";
    }
    if (digits < 3) return "bad_number";
    if (digits > 20) return "bad_number";
    return null;
  }

  static int parts(String text) {
    int n = text == null ? 0 : text.length();
    if (n <= SINGLE) return 1;
    return (n + MULTI - 1) / MULTI;
  }

  static String file(java.util.List<String[]> rows) {
    StringBuilder b = new StringBuilder();
    b.append(rows == null ? 0 : rows.size()).append('\n');
    if (rows != null) {
      for (int i = 0; i < rows.size(); i++) {
        String[] r = rows.get(i);
        String addr = r != null && r.length > 0 && r[0] != null ? r[0] : "";
        String date = r != null && r.length > 1 && r[1] != null ? r[1] : "0";
        String body = r != null && r.length > 2 && r[2] != null ? r[2] : "";
        b.append(Inbound.esc(addr)).append('|').append(date).append('|').append(Inbound.esc(body)).append('\n');
      }
    }
    return b.toString();
  }
}
