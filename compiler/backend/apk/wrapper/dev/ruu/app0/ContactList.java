// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// The contacts a query found, in the file the program reads.
//
//   <count>
//   <name>|<number>
//   ...
//
// One line per row, name and number escaped by Inbound.esc, because a display name can hold a
// newline and a '|' and a contacts provider is happy to return both. The count on the first line is
// what the reply says too, so a program can check it read the same list the wrapper wrote.
//
// No android import: the format is a decision, so it is tested on a JVM.
final class ContactList {
  // A cap on one query. A phone with 20,000 contacts is a phone where a program asking for "all of
  // them" gets a megabyte through a file bridge and then draws a list nobody scrolls.
  static final int MAX_ROWS = 500;

  private ContactList() { }

  static String file(java.util.List<String[]> rows) {
    StringBuilder b = new StringBuilder();
    b.append(rows == null ? 0 : rows.size()).append('\n');
    if (rows != null) {
      for (int i = 0; i < rows.size(); i++) {
        String[] r = rows.get(i);
        String name = r != null && r.length > 0 && r[0] != null ? r[0] : "";
        String number = r != null && r.length > 1 && r[1] != null ? r[1] : "";
        b.append(Inbound.esc(name)).append('|').append(Inbound.esc(number)).append('\n');
      }
    }
    return b.toString();
  }

  static int count(String t) {
    if (t == null) return 0;
    int nl = t.indexOf('\n');
    String head = nl < 0 ? t : t.substring(0, nl);
    try { return Integer.parseInt(head.trim()); } catch (Throwable x) { return 0; }
  }

  static int rows(String t) {
    if (t == null) return 0;
    int nl = t.indexOf('\n');
    if (nl < 0) return 0;
    String rest = t.substring(nl + 1);
    int n = 0;
    for (String one : rest.split("\n")) if (one.trim().length() > 0) n++;
    return n;
  }
}
