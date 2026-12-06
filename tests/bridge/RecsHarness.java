package dev.ruu.app0;

import java.io.File;

// The host harness for Recs.java: the path a recording is given, checked on a JVM - including the
// thing that failed on a device, that the directory the file lives in exists before the recorder is
// handed the path.
public final class RecsHarness {
  private static int pass = 0, fail = 0;

  private static void t(String name, String got, String want) {
    if (got.equals(want)) { pass++; System.out.println("PASS  " + name + "  ->  " + got); }
    else { fail++; System.out.println("FAIL  " + name + "\n        want: " + want + "\n        got:  " + got); }
  }

  private static void ok(String name, boolean cond) {
    if (cond) { pass++; System.out.println("PASS  " + name); }
    else { fail++; System.out.println("FAIL  " + name); }
  }

  public static void main(String[] args) throws Exception {
    File dir = new File(System.getProperty("java.io.tmpdir"), "ruu-recs-harness-" + System.nanoTime());
    if (!dir.mkdirs()) throw new IllegalStateException("cannot make " + dir);
    String filesDir = dir.getAbsolutePath();
    try {
      // The names a program writes, and what each one means.
      t("a bare name", Recs.resolve(filesDir, "rec.m4a"), filesDir + "/rec.m4a");
      t("the language's files/ prefix", Recs.resolve(filesDir, "files/rec.m4a"), filesDir + "/rec.m4a");
      t("a dot-slash prefix", Recs.resolve(filesDir, "./rec.m4a"), filesDir + "/rec.m4a");
      t("an absolute path is used as given", Recs.resolve(filesDir, "/data/local/tmp/x.m4a"), "/data/local/tmp/x.m4a");
      t("an empty name", Recs.resolve(filesDir, ""), "");
      t("a trailing slash on the directory", Recs.resolve(filesDir + "/", "rec.m4a"), filesDir + "/rec.m4a");

      // The device's failure, as a check: MediaRecorder resolves a relative path against the
      // process working directory, which is "/" on Android, so the name it was given named a
      // directory that does not exist. Assert the path exists before the call.
      ok("the name the old code passed was relative",
         !new File("files/rec.m4a").isAbsolute());
      String p = Recs.resolve(filesDir, "files/rec.m4a");
      ok("the resolved path is absolute", new File(p).isAbsolute());
      File parent = new File(p).getParentFile();
      ok("the resolved path's directory exists before the call", parent != null && parent.isDirectory());
      t("parentOf", Recs.parentOf(p), filesDir);
      t("parentOf of a bare name", Recs.parentOf("rec.m4a"), "");

      // The directory a recording needs is created by the caller from this, so a name with a
      // subdirectory in it has to report the subdirectory, not the files directory.
      File sub = new File(filesDir, "recs");
      ok("a subdirectory's parent is reported", Recs.parentOf(Recs.resolve(filesDir, "recs/a.m4a")).equals(sub.getAbsolutePath()));
    } finally {
      File[] kids = dir.listFiles();
      if (kids != null) for (File k : kids) k.delete();
      dir.delete();
    }

    System.out.println("pass=" + pass + " fail=" + fail);
    if (fail != 0) System.exit(1);
  }
}
