// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

// Drives AppIcon - the same source the wrapper ships - on a plain JVM, with no Android on the
// classpath. Every check prints "ok <name>" so a failure names the rule that broke, and the last
// line is "done" (tests/app_icon_host.test.js looks for both).
//
// What this cannot check: that a real Drawable rasterises, that PackageManager answers, or that the
// PNG on a phone is the app's icon. Those need a device; AppIcons.java is where they live.
public final class IconHarness {
  private static int failed = 0;

  public static void main(String[] args) {
    packages();
    dests();
    freshness();
    sizes();
    replies();
    eviction();
    System.out.println(failed == 0 ? "done" : "FAIL " + failed);
    if (failed != 0) System.exit(1);
  }

  private static void ok(String what) { System.out.println("ok " + what); }

  private static void bad(String what, String why) {
    failed++;
    System.out.println("FAIL " + what + ": " + why);
  }

  private static void check(String what, boolean cond, String why) {
    if (cond) ok(what); else bad(what, why);
  }

  private static void packages() {
    String[] good = { "com.example", "a.b", "com.example.app2", "com.example.a_b", "io.ruu.x1.y2" };
    for (int i = 0; i < good.length; i++) {
      check("package-ok " + good[i], AppIcon.packageOk(good[i]), "refused a legal package name");
    }
    String[] bad = { "", "com", "com.", ".com", "com..a", "com.exa mple", "com/example", "com.example/..",
                     "1com.example", "com.1example", "com.example.a-b", "..", "com.example.", "com.example\n",
                     "com.example|x" };
    for (int i = 0; i < bad.length; i++) {
      String label = bad[i].replace("\n", "\\n");
      check("package-refused [" + label + "]", !AppIcon.packageOk(bad[i]), "accepted a name the cache path cannot hold");
    }
    check("package-refused null", !AppIcon.packageOk(null), "accepted null");
  }

  private static void dests() {
    check("dest-files-prefix", "icons/a.png".equals(AppIcon.destPath("files/icons/a.png")), "files/ was not stripped");
    check("dest-plain", "icons/a.png".equals(AppIcon.destPath("icons/a.png")), "a relative path changed");
    check("dest-space", "my icons/a b.png".equals(AppIcon.destPath("my icons/a b.png")), "a space in a path was refused");
    check("dest-nested", "a/b/c.png".equals(AppIcon.destPath("a/b/c.png")), "a nested path changed");
    String[] bad = { "", "   ", "/etc/x", "/", "../x", "a/../b", "a/./b", "a//b", "./a", "files/", "files/../x" };
    for (int i = 0; i < bad.length; i++) {
      check("dest-refused [" + bad[i] + "]", AppIcon.destPath(bad[i]) == null, "accepted a path that is not inside the app dir");
    }
    check("dest-refused null", AppIcon.destPath(null) == null, "accepted null");
    check("cache-path", "icons/com.example.png".equals(AppIcon.cachePath("com.example")), "the cache path changed shape");
  }

  private static void freshness() {
    check("fresh-empty-file", !AppIcon.cacheFresh(0, 1000, 1000), "an empty file was called fresh");
    check("fresh-older-than-app", !AppIcon.cacheFresh(500, 999, 1000), "a PNG older than the app update was called fresh");
    check("fresh-same-instant", AppIcon.cacheFresh(500, 1000, 1000), "a PNG written at the update instant was refused");
    check("fresh-newer-than-app", AppIcon.cacheFresh(500, 1001, 1000), "a PNG newer than the app was refused");
  }

  private static byte[] png(int w, int h) {
    byte[] b = new byte[32];
    int[] sig = { 137, 80, 78, 71, 13, 10, 26, 10 };
    for (int i = 0; i < 8; i++) b[i] = (byte) sig[i];
    b[8] = 0; b[9] = 0; b[10] = 0; b[11] = 13;   // IHDR length
    b[12] = 'I'; b[13] = 'H'; b[14] = 'D'; b[15] = 'R';
    b[16] = (byte) (w >>> 24); b[17] = (byte) (w >>> 16); b[18] = (byte) (w >>> 8); b[19] = (byte) w;
    b[20] = (byte) (h >>> 24); b[21] = (byte) (h >>> 16); b[22] = (byte) (h >>> 8); b[23] = (byte) h;
    b[24] = 8; b[25] = 6; b[26] = 0; b[27] = 0; b[28] = 0;
    return b;
  }

  private static void sizes() {
    int[] s = AppIcon.pngSize(png(128, 128));
    check("png-128", s != null && s[0] == 128 && s[1] == 128, "a 128x128 header was not read");
    int[] odd = AppIcon.pngSize(png(96, 64));
    check("png-96x64", odd != null && odd[0] == 96 && odd[1] == 64, "a non-square header was not read");
    check("png-zero-width", AppIcon.pngSize(png(0, 128)) == null, "a zero width was accepted");
    byte[] notPng = png(128, 128);
    notPng[1] = 'X';
    check("png-bad-signature", AppIcon.pngSize(notPng) == null, "a non-PNG was accepted");
    byte[] noIhdr = png(128, 128);
    noIhdr[13] = 'X';
    check("png-bad-chunk", AppIcon.pngSize(noIhdr) == null, "a chunk that is not IHDR was accepted");
    check("png-short", AppIcon.pngSize(new byte[10]) == null, "a 10-byte file was accepted");
    check("png-null", AppIcon.pngSize(null) == null, "null was accepted");
  }

  private static void replies() {
    check("reply-line", "ok icons/com.example.png 128 128 4321".equals(AppIcon.reply("icons/com.example.png", 128, 128, 4321L)),
        "the reply line changed shape: " + AppIcon.reply("icons/com.example.png", 128, 128, 4321L));
    // A path with spaces keeps the three numbers last, which is what the program parses from the
    // right. Asserted here because the reply is the contract both sides share.
    String spaced = AppIcon.reply("my icons/a b.png", 128, 128, 999L);
    check("reply-spaced-path", "ok my icons/a b.png 128 128 999".equals(spaced), "a spaced path broke the line: " + spaced);
    int sz = AppIcon.SIZE;
    check("size-constant", sz == 128, "the rasterised size is not 128 px");
    check("bounds-sane", AppIcon.MAX_FILES > 0 && AppIcon.MAX_BYTES > 0, "the cache bound is not positive");
  }

  private static void eviction() {
    // Nothing over the bound: nothing to do.
    String[] few = { "a.png", "b.png" };
    long[] fewSizes = { 10, 20 };
    long[] fewTimes = { 1, 2 };
    check("evict-none", AppIcon.evict(few, fewSizes, fewTimes, "b.png").length == 0, "a cache inside its bound was pruned");

    // One file over the count bound: the oldest goes, and the file just written is never the one.
    int n = AppIcon.MAX_FILES + 1;
    String[] names = new String[n];
    long[] sizes = new long[n];
    long[] times = new long[n];
    for (int i = 0; i < n; i++) {
      names[i] = "p" + (100 + i) + ".png";
      sizes[i] = 100;
      times[i] = 1000 + i;
    }
    String[] drop = AppIcon.evict(names, sizes, times, names[n - 1]);
    check("evict-count-one", drop.length == 1 && drop[0].equals(names[0]), "over the file bound it dropped " + java.util.Arrays.toString(drop));

    // Over the byte bound: drop oldest until the total fits.
    String[] big = { "old.png", "mid.png", "new.png" };
    long[] bigSizes = { 2L * 1024 * 1024, 2L * 1024 * 1024, 2L * 1024 * 1024 };
    long[] bigTimes = { 1, 2, 3 };
    String[] bigDrop = AppIcon.evict(big, bigSizes, bigTimes, "new.png");
    check("evict-bytes-one", bigDrop.length == 1 && bigDrop[0].equals("old.png"), "over the byte bound it dropped " + java.util.Arrays.toString(bigDrop));

    // The file just written is the oldest and over the bound: it is kept, the next oldest goes.
    String[] keepOld = { "keep.png", "b.png", "c.png" };
    long[] keepSizes = { 2L * 1024 * 1024, 2L * 1024 * 1024, 2L * 1024 * 1024 };
    long[] keepTimes = { 1, 2, 3 };
    String[] keepDrop = AppIcon.evict(keepOld, keepSizes, keepTimes, "keep.png");
    check("evict-keeps-just-written", keepDrop.length == 1 && keepDrop[0].equals("b.png"), "it dropped " + java.util.Arrays.toString(keepDrop));

    // Equal timestamps break the tie by name, so the same directory always answers the same way.
    String[] tie = { "b.png", "a.png" };
    long[] tieSizes = { 1, 1 };
    long[] tieTimes = { 5, 5 };
    int over = AppIcon.MAX_FILES;
    String[] tieNames = new String[over + 1];
    long[] tieS = new long[over + 1];
    long[] tieT = new long[over + 1];
    for (int i = 0; i < over; i++) { tieNames[i] = "z" + i + ".png"; tieS[i] = 1; tieT[i] = 7; }
    tieNames[over] = "zz.png"; tieS[over] = 1; tieT[over] = 7;
    String[] tieDrop = AppIcon.evict(tieNames, tieS, tieT, "zz.png");
    check("evict-tie-by-name", tieDrop.length == 1 && tieDrop[0].equals("z0.png"), "a tie dropped " + java.util.Arrays.toString(tieDrop));
    check("evict-empty", AppIcon.evict(new String[0], new long[0], new long[0], null).length == 0, "an empty directory produced a delete");
    check("evict-short-arrays", AppIcon.evict(tie, tieSizes, tieTimes, null).length == 0, "two files were pruned");
  }
}
