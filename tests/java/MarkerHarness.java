package dev.ruu.app0;

import java.io.File;
import java.io.FileWriter;

// Drives the real RunMarker the shell uses (same source file, compiled by the same compiler) on a
// plain JVM, so the marker's rules are tested where a run can be started and stopped on purpose:
//
//   * a clean stop leaves no marker behind for the next launch to find;
//   * a write that arrives after the stop cannot put the marker back;
//   * the clear is idempotent and also removes the temp file a write renames from;
//   * a marker is discarded by identity (build code, build name, install identity) and never by
//     its timestamp, and the reason says which rule discarded it.
//
// Usage: java dev.ruu.app0.MarkerHarness <scratch dir>. Prints "ok <what>" per check, "FAIL
// <what>: <detail>" for a failure, and "done" last.
public final class MarkerHarness {
  private static int fails = 0;
  private static int oks = 0;

  private static void check(boolean cond, String what, String detail) {
    if (cond) {
      oks += 1;
      System.out.println("ok " + what);
    } else {
      fails += 1;
      System.out.println("FAIL " + what + ": " + detail);
    }
  }

  private static File fresh(File root, String name) {
    File d = new File(root, name);
    d.mkdirs();
    File[] old = d.listFiles();
    if (old != null) for (File f : old) f.delete();
    return d;
  }

  private static void put(File dir, String name, String body) throws Exception {
    FileWriter w = new FileWriter(new File(dir, name));
    w.write(body);
    w.close();
  }

  private static boolean has(File dir, String name) {
    return new File(dir, name).exists();
  }

  public static void main(String[] args) throws Exception {
    File root = new File(args.length > 0 ? args[0] : "marker-scratch");
    root.mkdirs();

    // 1. A run that starts and stops cleanly leaves nothing behind for the next launch.
    File d = fresh(root, "clean");
    RunMarker run = new RunMarker(d);
    run.readPrevious(24, "1.0", 777L);
    check(run.previous().length() == 0 && run.dropped().length() == 0, "clean-first-launch", "a fresh dir must have nothing to report");
    check(run.write(24, "1.0", 777L, 1000L), "marker-written", "write must report success");
    check(run.exists(), "marker-on-disk", "a started run must leave a marker");
    check(run.text().startsWith("build 24 1.0 first 777"), "marker-identity", "marker must carry build code, name and install identity: " + run.text());
    check(run.clear(), "marker-cleared", "clear must report the file gone");
    check(!run.exists(), "no-marker-after-stop", "a clean stop must leave no marker");
    RunMarker next = new RunMarker(d);
    next.readPrevious(24, "1.0", 777L);
    check(next.previous().length() == 0 && next.dropped().length() == 0, "next-launch-sees-clean", "the next launch must read the clean run as clean: prev='" + next.previous() + "' dropped='" + next.dropped() + "'");

    // 2. A late write after the stop is dropped, whatever order the callbacks arrive in.
    check(!run.write(24, "1.0", 777L, 2000L), "late-write-refused", "a write after the stop must be refused");
    check(!run.exists(), "late-write-no-marker", "a late write must not put the marker back");
    run.clear();
    check(!run.exists(), "clear-idempotent", "clearing twice must leave no marker");

    // 3. The temp file a write renames from must not resurrect the marker after the clear.
    put(d, "running.txt.tmp", "build 24 1.0 first 777 at 3000");
    check(run.clear(), "clear-removes-tmp", "clear must remove the write's temp file too");
    check(!has(d, "running.txt.tmp"), "tmp-gone", "the temp file must be gone");

    // 4. A marker from another build is discarded by identity, and the reason names the rule.
    File d2 = fresh(root, "other-build");
    put(d2, "running.txt", "build 22 1.0 first 777 at 5000");
    RunMarker m2 = new RunMarker(d2);
    m2.readPrevious(24, "1.0", 777L);
    check(m2.previous().length() == 0, "other-build-dropped", "build 22's marker must not describe build 24");
    check(m2.dropped().indexOf("different build") >= 0, "other-build-reason", "the reason must name the rule: " + m2.dropped());
    check(m2.dropped().indexOf("22") >= 0 && m2.dropped().indexOf("24") >= 0, "other-build-reason-names-both", "the reason must name both builds: " + m2.dropped());

    // 5. Same build, different install (a reinstall or a restored snapshot).
    File d3 = fresh(root, "other-install");
    put(d3, "running.txt", "build 24 1.0 first 111 at 6000");
    RunMarker m3 = new RunMarker(d3);
    m3.readPrevious(24, "1.0", 777L);
    check(m3.previous().length() == 0, "other-install-dropped", "a marker from another install must be dropped");
    check(m3.dropped().indexOf("different install") >= 0, "other-install-reason", "the reason must name the rule: " + m3.dropped());

    // 6. A marker with no identity cannot be attributed, so it is never shown as this run's.
    File d4 = fresh(root, "no-identity");
    put(d4, "running.txt", "1712345678");
    RunMarker m4 = new RunMarker(d4);
    m4.readPrevious(24, "1.0", 777L);
    check(m4.previous().length() == 0, "no-identity-dropped", "an unattributable marker must be dropped");
    check(m4.dropped().indexOf("no build identity") >= 0, "no-identity-reason", "the reason must say it had no identity: " + m4.dropped());

    // 7. The timestamp never decides: a marker of this build whose stamp is far from the install
    //    time still describes this build's run (the emulator clock is hours behind real time).
    File d5 = fresh(root, "clock-ignored");
    put(d5, "running.txt", "build 24 1.0 first 777 at 1");
    RunMarker m5 = new RunMarker(d5);
    m5.readPrevious(24, "1.0", 777L);
    check(m5.previous().length() > 0, "clock-ignored", "identity alone must decide, not the stamp");
    check(m5.dropped().length() == 0, "clock-no-reason", "nothing was discarded: " + m5.dropped());

    // 8. A marker of this build and this install with no stamp at all is still this run's.
    File d6 = fresh(root, "no-stamp");
    put(d6, "running.txt", "build 24 1.0 first 777");
    RunMarker m6 = new RunMarker(d6);
    m6.readPrevious(24, "1.0", 777L);
    check(m6.previous().length() > 0, "no-stamp-kept", "a marker without a stamp is still this build's run");

    System.out.println("checks=" + (oks + fails) + " ok=" + oks + " fail=" + fails);
    System.out.println("done");
    if (fails > 0) System.exit(1);
  }
}
