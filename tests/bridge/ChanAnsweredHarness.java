package dev.ruu.app0;

import java.io.File;
import java.io.FileReader;
import java.io.FileWriter;

// The host harness for ChanAnswered.java: the wrapper's answered-id guard, on a JVM.
//
// The class keeps nothing in memory - every question reads the file - which is what a new process
// does too, so "after a restart" here means "after an earlier call wrote the file". The five cases
// are the ones a device run has failed at or could: a request older than the newest answer, a
// request that arrives while the process is starting, one request to a live process, a caller whose
// ids restart at 101 while the file holds a larger id from another scheme, and the bound itself.
public final class ChanAnsweredHarness {
  private static int pass = 0, fail = 0, made = 0;

  private static File fresh() {
    File d = new File(System.getProperty("java.io.tmpdir"),
        "ruu-chan-answered-" + (++made) + "-" + System.nanoTime());
    d.mkdirs();
    return d;
  }

  private static String read(File d) {
    try {
      FileReader r = new FileReader(new File(d, ChanAnswered.FILE));
      StringBuilder b = new StringBuilder();
      char[] buf = new char[256];
      int n;
      while ((n = r.read(buf)) > 0) b.append(buf, 0, n);
      r.close();
      return b.toString();
    } catch (Throwable t) { return ""; }
  }

  private static void ok(String name, boolean cond) {
    if (cond) { pass++; System.out.println("PASS  " + name); }
    else { fail++; System.out.println("FAIL  " + name); }
  }

  private static void t(String name, String got, String want) {
    if (got.equals(want)) { pass++; System.out.println("PASS  " + name + "  ->  " + got); }
    else { fail++; System.out.println("FAIL  " + name + "\n        want: " + want + "\n        got:  " + got); }
  }

  public static void main(String[] args) {
    // Case 1, the one today's single-id guard fails: an id answered BEFORE the last one. The file
    // held only the newest, so anything older compared unequal to it and was executed again.
    File d1 = fresh();
    ChanAnswered.remember(d1, "101");
    ChanAnswered.remember(d1, "102");
    ok("case 1: an id answered before the last one is not executed again after a restart",
        ChanAnswered.seen(d1, "101"));
    ok("case 1: and the last id answered is still remembered", ChanAnswered.seen(d1, "102"));
    ok("case 1: an id that was never answered is executed", !ChanAnswered.seen(d1, "103"));

    // Case 2: a request that arrives while the process is starting is executed, because its id is
    // not in the set. This is the direction that clearing the mailbox at startup would have broken.
    File d2 = fresh();
    ChanAnswered.remember(d2, "167");
    ok("case 2: a request written while the process is starting is executed", !ChanAnswered.seen(d2, "168"));
    ChanAnswered.remember(d2, "168");
    ok("case 2: and it is remembered once it has run", ChanAnswered.seen(d2, "168"));

    // Case 3: one request to a live process runs once. The second read of the same id - the poll
    // firing again, or the file unchanged across a restart - must not run it a second time.
    File d3 = fresh();
    ok("case 3: a fresh request is not in the set", !ChanAnswered.seen(d3, "900"));
    ChanAnswered.remember(d3, "900");
    ok("case 3: a request written to a live process is executed once, then remembered",
        ChanAnswered.seen(d3, "900"));
    ChanAnswered.remember(d3, "900");
    t("case 3: remembering it again leaves one line", read(d3), "900\n");

    // Case 4: the harness restarts its counter at 101 on every run while the file still holds a
    // larger id from an earlier one. Membership, not order, so 101 is executed.
    File d4 = fresh();
    ChanAnswered.remember(d4, "167");
    ok("case 4: a fresh run's 101 is executed even though the set holds 167",
        !ChanAnswered.seen(d4, "101"));
    ok("case 4: and 167 is still remembered", ChanAnswered.seen(d4, "167"));

    // Case 5: the bound. The 65th answer evicts the first, and the first is then treated as new -
    // the cost of the bound, pinned here so it cannot drift from what the docs promise.
    File d5 = fresh();
    for (int i = 1; i <= ChanAnswered.MAX + 1; i++) ChanAnswered.remember(d5, "id" + i);
    ok("case 5: after 65 answers the first id is evicted and treated as new",
        !ChanAnswered.seen(d5, "id1"));
    ok("case 5: the second id is still in the set", ChanAnswered.seen(d5, "id2"));
    ok("case 5: the 65th id is in the set", ChanAnswered.seen(d5, "id" + (ChanAnswered.MAX + 1)));
    t("case 5: the file holds exactly MAX ids",
        String.valueOf(ChanAnswered.parse(read(d5)).size()), String.valueOf(ChanAnswered.MAX));

    // A file edited by hand, or written by an older build, must parse to ids and nothing else.
    t("a file with blank lines parses to its ids", ChanAnswered.parse("\n101\n\n102\n").toString(),
        "[101, 102]");
    t("an empty file parses to nothing", ChanAnswered.parse("").toString(), "[]");

    System.out.println("pass=" + pass + " fail=" + fail);
    if (fail > 0) System.exit(1);
  }
}
