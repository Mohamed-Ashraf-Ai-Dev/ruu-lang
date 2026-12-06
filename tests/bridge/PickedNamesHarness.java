package dev.ruu.app0;

// The naming rules for a picked file, on a plain JVM: no android.jar, no device. What a name has to
// survive is the filesystem and a provider's idea of a filename, and both are testable here. The
// copy itself needs the platform and is not tested here.
import java.io.File;
import java.io.FileOutputStream;

public final class PickedNamesHarness {
  private static int pass = 0, fail = 0;

  private static void t(String what, String got, String want) {
    if (got.equals(want)) { pass++; System.out.println("PASS  " + what + "  ->  " + got); }
    else { fail++; System.out.println("FAIL  " + what + "\n        want: " + want + "\n        got:  " + got); }
  }

  private static void ok(String what, boolean cond, String detail) {
    if (cond) { pass++; System.out.println("PASS  " + what + "  ->  " + detail); }
    else { fail++; System.out.println("FAIL  " + what + "  ->  " + detail); }
  }

  public static void main(String[] a) throws Exception {
    // nothing to go on
    t("clean(null)", PickedNames.clean(null), "picked");
    t("clean(empty)", PickedNames.clean(""), "picked");
    t("clean(spaces)", PickedNames.clean("   "), "picked");
    t("clean(dot)", PickedNames.clean("."), "picked");
    t("clean(dotdot)", PickedNames.clean(".."), "picked");

    // a path is one segment by the time it lands
    t("clean(relative path)", PickedNames.clean("../../etc/passwd"), "passwd");
    t("clean(posix path)", PickedNames.clean("a/b/c.txt"), "c.txt");
    t("clean(windows path)", PickedNames.clean("C:\\Users\\me\\photo.jpg"), "photo.jpg");
    t("clean(trailing slash)", PickedNames.clean("dir/"), "picked");

    // characters that are structure somewhere
    t("clean(colons and stars)", PickedNames.clean("my:file*?.txt"), "myfile.txt");
    t("clean(quotes and pipes)", PickedNames.clean("a\"b<c>d|e.txt"), "abcde.txt");
    t("clean(control chars)", PickedNames.clean("a\u0001b\u007fc.txt"), "abc.txt");
    t("clean(leading dots)", PickedNames.clean("...hidden"), "hidden");
    // escaped, not literal: the file must compile under a US-ASCII default encoding too
    t("clean(unicode kept)", PickedNames.clean("\u0635\u0648\u0631\u0629.jpg"), "\u0635\u0648\u0631\u0629.jpg");

    // long names keep their extension and fit the cap
    StringBuilder longName = new StringBuilder();
    for (int i = 0; i < 200; i++) longName.append('x');
    longName.append(".mp4");
    String cut = PickedNames.clean(longName.toString());
    ok("clean(long name) fits", cut.length() <= PickedNames.MAX_NAME, cut.length() + " chars");
    ok("clean(long name) keeps the extension", cut.endsWith(".mp4"), cut.substring(Math.max(0, cut.length() - 8)));

    // extensions
    t("extension(photo.jpg)", PickedNames.extensionOf("photo.jpg"), ".jpg");
    t("extension(notes)", PickedNames.extensionOf("notes"), "");
    t("extension(.bashrc)", PickedNames.extensionOf(".bashrc"), "");
    t("extension(a.)", PickedNames.extensionOf("a."), "");

    // the same name twice
    t("withSuffix(photo.jpg, 3)", PickedNames.withSuffix("photo.jpg", 3), "photo-3.jpg");
    t("withSuffix(video, 2)", PickedNames.withSuffix("video", 2), "video-2");

    File dir = new File(System.getProperty("java.io.tmpdir"), "ruu-picked-" + System.nanoTime());
    dir.mkdirs();
    t("unique(free name)", PickedNames.unique(dir, "photo.jpg"), "photo.jpg");
    new FileOutputStream(new File(dir, "photo.jpg")).close();
    t("unique(taken once)", PickedNames.unique(dir, "photo.jpg"), "photo-1.jpg");
    new FileOutputStream(new File(dir, "photo-1.jpg")).close();
    t("unique(taken twice)", PickedNames.unique(dir, "photo.jpg"), "photo-2.jpg");

    // a name that comes back must never be a file that is already there
    boolean clash = false;
    for (int i = 0; i < 200; i++) {
      new FileOutputStream(new File(dir, "burst.bin")).close();
      String n = PickedNames.unique(dir, "burst.bin");
      if (new File(dir, n).exists()) { clash = true; break; }
      new FileOutputStream(new File(dir, n)).close();
    }
    ok("unique never returns an existing name", !clash, clash ? "collided" : "200 names, no collision");

    // the copy itself is the platform's half: this harness says so rather than pretending
    System.out.println("note  the streaming copy needs a device or an emulator: Picked.copy is not run here");

    System.out.println("pass=" + pass + " fail=" + fail);
    if (fail > 0) System.exit(1);
  }
}
