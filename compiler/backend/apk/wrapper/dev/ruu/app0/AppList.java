// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// The installed packages, in the file the program reads.
//
//   <rows> <total>
//   <pkg>|<label>|<sourceDir>|<bytes>|<versionName>|<versionCode>|<targetSdk>|<firstInstall>|<system>
//   ...
//
// One line per row, every text field escaped by Inbound.esc: an app label is free text from another
// app's resources and can hold a newline and a '|' - both of which would break a row that a program
// splits. The header carries two numbers, the rows this file holds and the packages the platform
// reported; they differ only when the list was cut at MAX_ROWS or MAX_BYTES, and that difference is
// how a program learns it holds a partial list instead of believing the device has 4096 apps.
//
// A file rather than the reply line: this is the same shape contacts and the SMS inbox already use,
// and it is what keeps a 719-package answer out of one reply string. The reply is the count.
//
// No android import: the format is a decision, so it is tested on a JVM.
final class AppList {
  // 4096 rows and 4 MB. 719 packages is about 120 KB, so neither cap is in the way of a real device;
  // they exist so a program on a phone with a damaged package database gets a bounded file and an
  // honest "there are more" rather than a megabyte through a file bridge.
  static final int MAX_ROWS = 4096;
  static final long MAX_BYTES = 4L * 1024L * 1024L;

  private AppList() { }

  // One row. Field order is the header comment above and both sides read it by index, so the order
  // is a contract: tests/app_icon_host.test.js pins it.
  static String row(String pkg, String label, String sourceDir, long bytes, String versionName,
                    long versionCode, int targetSdk, long firstInstall, boolean system) {
    StringBuilder b = new StringBuilder(160);
    b.append(Inbound.esc(pkg)).append('|')
     .append(Inbound.esc(label)).append('|')
     .append(Inbound.esc(sourceDir)).append('|')
     .append(bytes).append('|')
     .append(Inbound.esc(versionName)).append('|')
     .append(versionCode).append('|')
     .append(targetSdk).append('|')
     .append(firstInstall).append('|')
     .append(system ? '1' : '0');
    return b.toString();
  }

  // The whole file, cut at the caps. rows holds 9-field arrays in row() order; a short or null row is
  // skipped rather than written as a line a program cannot parse.
  static String file(java.util.List<String[]> rows, int total) {
    StringBuilder body = new StringBuilder(160 * (rows == null ? 0 : rows.size()));
    int written = 0;
    long bytes = 0;
    if (rows != null) {
      for (int i = 0; i < rows.size(); i++) {
        String[] r = rows.get(i);
        if (r == null || r.length < 9) continue;
        long bytesRow = num(r[3]);
        long versionCode = num(r[5]);
        int targetSdk = (int) num(r[6]);
        long firstInstall = num(r[7]);
        String line = row(r[0], r[1], r[2], bytesRow, r[4], versionCode, targetSdk, firstInstall,
            r[8] != null && r[8].equals("1"));
        if (written >= MAX_ROWS) break;
        if (bytes + line.length() + 1 > MAX_BYTES) break;
        body.append(line).append('\n');
        bytes += line.length() + 1;
        written++;
      }
    }
    return written + " " + total + "\n" + body;
  }

  // What the reply says: the rows this page holds, the platform's total, where the page started and
  // the index the next page starts at. The header carries the first two so a program can check the
  // file it read against the answer it was given; start and next live here because they describe the
  // call, not the file.
  //
  // next < total is the signal that there is more, and apps_list_from(next) fetches it. A cap with no
  // way to continue is a list a program can see is incomplete and cannot finish, which is worse than
  // a slow read: the page is the whole reason the cap is safe.
  static String reply(int rows, int total, int start, int next) {
    return "ok n=" + rows + " total=" + total + " start=" + start + " next=" + next;
  }

  // The first number of the header: rows written.
  static int count(String text) {
    return header(text, 0);
  }

  // The second number of the header: packages the platform reported.
  static int total(String text) {
    return header(text, 1);
  }

  static int rows(String text) {
    if (text == null) return 0;
    int nl = text.indexOf('\n');
    if (nl < 0) return 0;
    int n = 0;
    String rest = text.substring(nl + 1);
    for (String one : rest.split("\n")) if (one.trim().length() > 0) n++;
    return n;
  }

  private static int header(String text, int which) {
    if (text == null) return 0;
    int nl = text.indexOf('\n');
    String head = nl < 0 ? text : text.substring(0, nl);
    String[] f = head.trim().split(" ");
    if (which >= f.length) return 0;
    long v = num(f[which]);
    return v < 0 || v > Integer.MAX_VALUE ? 0 : (int) v;
  }

  private static long num(String s) {
    if (s == null) return 0;
    try { return Long.parseLong(s.trim()); } catch (Throwable t) { return 0; }
  }
}
