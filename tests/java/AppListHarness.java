// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// Drives AppList - the same source the wrapper ships - on a plain JVM. Every check prints
// "ok <name>", a failure prints "FAIL <name>: <why>", and the last line is "done".
//
// What this cannot check: that PackageManager returns 719 packages, that a label loads, or that a
// 120 KB file crosses the bridge in one piece on a phone. Those need a device; svcAppsList is where
// they live.
public final class AppListHarness {
  private static int failed = 0;

  public static void main(String[] args) {
    format();
    escaping();
    caps();
    System.out.println(failed == 0 ? "done" : "FAIL " + failed);
    if (failed != 0) System.exit(1);
  }

  private static void ok(String what) { System.out.println("ok " + what); }

  private static void check(String what, boolean cond, String why) {
    if (cond) ok(what);
    else { failed++; System.out.println("FAIL " + what + ": " + why); }
  }

  private static String[] row(String pkg, String label, String src, String bytes, String vn, String vc,
                              String target, String first, String sys) {
    return new String[] { pkg, label, src, bytes, vn, vc, target, first, sys };
  }

  private static void format() {
    java.util.List<String[]> rows = new java.util.ArrayList<String[]>();
    rows.add(row("com.a.b", "A B", "/data/app/com.a.b/base.apk", "1234", "1.0", "7", "35", "1700000000000", "0"));
    String f = AppList.file(rows, 1);
    String[] lines = f.split("\n");
    check("header", lines.length == 2 && lines[0].equals("1 1"), "the header is " + (lines.length > 0 ? lines[0] : "missing"));
    check("row-fields", lines[1].split("\\|", -1).length == 9, "the row does not have 9 fields: " + lines[1]);
    check("row-order", lines[1].startsWith("com.a.b|A%20B|/data/app/com.a.b/base.apk|1234|1.0|7|35|1700000000000|0"),
        "the field order changed: " + lines[1]);
    check("count", AppList.count(f) == 1, "count is " + AppList.count(f));
    check("total", AppList.total(f) == 1, "total is " + AppList.total(f));
    check("rows", AppList.rows(f) == 1, "rows is " + AppList.rows(f));
    check("reply", AppList.reply(719, 719).equals("ok n=719 total=719"), "the reply line changed: " + AppList.reply(719, 719));
    check("empty", AppList.file(null, 0).equals("0 0\n"), "an empty list is " + AppList.file(null, 0));
    check("empty-counts", AppList.count(AppList.file(null, 0)) == 0 && AppList.total(AppList.file(null, 0)) == 0, "an empty header does not parse");
  }

  private static void escaping() {
    java.util.List<String[]> rows = new java.util.ArrayList<String[]>();
    // A label is free text from another app's resources: pipes, newlines and percent signs are all
    // legal in one, and every one of them would break a row the program splits.
    rows.add(row("com.x", "a|b", "/s/base.apk", "1", "1.0", "1", "35", "1", "1"));
    rows.add(row("com.y", "line\none", "/s/base.apk", "1", "1.0", "1", "35", "1", "0"));
    rows.add(row("com.z", "100%", "/s/base.apk", "1", "1.0", "1", "35", "1", "0"));
    String f = AppList.file(rows, 3);
    String[] lines = f.split("\n", -1);
    // Escaped, so a newline inside a label does not add a line: header + 3 rows + trailing empty.
    check("escape-no-extra-lines", lines.length == 5, "a label with a newline added lines: " + lines.length);
    check("escape-pipe", lines[1].split("\\|", -1).length == 9, "a pipe in a label added a field: " + lines[1]);
    check("escape-pipe-text", lines[1].contains("a%7Cb"), "a pipe was not escaped: " + lines[1]);
    check("escape-newline-text", lines[2].contains("line%0Aone"), "a newline was not escaped: " + lines[2]);
    check("escape-percent-text", lines[3].contains("100%25"), "a percent was not escaped: " + lines[3]);
    // And the wrapper's escaping is the one channel::unesc undoes: %7C, %0A, %25 are exactly what
    // unesc_code maps back.
    check("escape-agrees-with-unesc", lines[1].contains("%7C") && lines[2].contains("%0A") && lines[3].contains("%25"),
        "the escapes are not the ones channel::unesc reads");
  }

  private static void caps() {
    // Over the row cap: the file holds MAX_ROWS rows and the total still says how many there are, so a
    // program can tell it holds a partial list.
    java.util.List<String[]> many = new java.util.ArrayList<String[]>();
    int want = AppList.MAX_ROWS + 10;
    for (int i = 0; i < want; i++) {
      many.add(row("com.p" + i, "app " + i, "/s/base.apk", "1", "1.0", "1", "35", "1", "0"));
    }
    String f = AppList.file(many, want);
    check("cap-rows", AppList.count(f) == AppList.MAX_ROWS, "the row cap wrote " + AppList.count(f));
    check("cap-rows-rows", AppList.rows(f) == AppList.MAX_ROWS, "the file holds " + AppList.rows(f) + " rows");
    check("cap-rows-total", AppList.total(f) == want, "the total was cut too: " + AppList.total(f));

    // Over the byte cap: the file stops at the budget rather than at the row count.
    java.util.List<String[]> fat = new java.util.ArrayList<String[]>();
    StringBuilder big = new StringBuilder();
    for (int i = 0; i < 2000; i++) big.append('x');
    String label = big.toString();
    for (int i = 0; i < 4000; i++) fat.add(row("com.f" + i, label, "/s/base.apk", "1", "1.0", "1", "35", "1", "0"));
    String ff = AppList.file(fat, 4000);
    check("cap-bytes", ff.length() <= AppList.MAX_BYTES, "the file is " + ff.length() + " bytes, past the cap");
    check("cap-bytes-partial", AppList.count(ff) > 0 && AppList.count(ff) < 4000, "the byte cap wrote " + AppList.count(ff) + " rows");
    check("cap-bytes-total", AppList.total(ff) == 4000, "the total was cut too");

    // A row that is not nine fields is skipped, not written as a line a program cannot parse.
    java.util.List<String[]> ragged = new java.util.ArrayList<String[]>();
    ragged.add(new String[] { "com.only", "two" });
    ragged.add(row("com.ok", "fine", "/s/base.apk", "1", "1.0", "1", "35", "1", "0"));
    String fr = AppList.file(ragged, 2);
    check("ragged-skipped", AppList.count(fr) == 1 && fr.contains("com.ok"), "a short row was written: " + fr);
  }
}
