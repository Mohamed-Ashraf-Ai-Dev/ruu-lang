package dev.ruu.app0;

import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;

import java.io.File;
import java.io.FileOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.FileInputStream;

// Scheduled work, on JobScheduler: the platform's own scheduler, which needs no dependency in the
// build and is what WorkManager uses underneath from API 23 up. The limits are the platform's, and
// they are the ones the docs repeat: 15 minutes is the minimum period and a smaller value is
// refused rather than rounded, one run gets about 10 minutes before the system stops it, and Doze
// and app standby defer both kinds. A time here is "not before", never "at".
//
// A job that fires writes one line into files/work.txt, "<seq> <name> <when_ms>", which the program
// reads on its own loop. It does not start the program and it does not touch a running one: a job
// that fired while the app is open must not put a second copy of the program on the same files.
final class Work {

  private Work() { }

  static final String FILE = "work.txt";
  private static final int BASE = 7100;
  private static final long MIN_PERIOD_MS = 15L * 60L * 1000L;

  static int idOf(String name) {
    int h = name.hashCode() % 2000;
    if (h < 0) h = -h;
    return BASE + h;
  }

  private static JobScheduler js(Context c) {
    return (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
  }

  // "enqueue|<name>|<delay_ms>": one run, not before delay_ms from now.
  static String enqueue(Context c, String name, long delayMs) {
    JobScheduler s = js(c);
    if (s == null) return "error no_job_scheduler";
    JobInfo.Builder b = new JobInfo.Builder(idOf(name),
        new ComponentName(c.getPackageName(), RuuJobService.class.getName()));
    b.setMinimumLatency(delayMs < 0 ? 0 : delayMs);
    b.setExtras(bundle(name));
    String r = schedule(c, s, b, name);
    if (!r.equals("ok")) return r;
    // "ok" HAS TO MEAN SCHEDULED, NOT ACCEPTED. JobScheduler.schedule() answers RESULT_SUCCESS and
    // the job can still be absent from getAllPendingJobs() a second later and never run: run
    // 52943580088 scheduled a 5 s one-shot at 10:06:25, the first work_list at 10:06:26 held only
    // the periodic created a second later, twenty more samples over 26 s never listed it, and it
    // never fired. Nothing in that run could say whether the platform dropped it or it dispatched
    // and died, because neither the enqueue nor the job's handler left a trace.
    //
    // So the enqueue now looks for its own job before it says ok: pending in the scheduler, or a
    // line already in work.txt because it dispatched faster than this check. If neither within
    // 1.5 s, the answer is an error that names the name, and the failure lands at the call that
    // lied instead of 26 seconds later in a check about something else.
    for (int i = 0; i < 15; i++) {
      if (pending(s, name) || inWorkFile(c, name)) return "ok";
      try { Thread.sleep(100); } catch (InterruptedException ignored) { }
    }
    return "error not_listed " + name;
  }

  // Is this name in the scheduler right now? A job that is RUNNING is not pending, which is why the
  // enqueue also accepts a line in work.txt as proof it exists.
  private static boolean pending(JobScheduler s, String name) {
    int id = idOf(name);
    try {
      for (JobInfo j : s.getAllPendingJobs()) if (j.getId() == id) return true;
    } catch (Throwable ignored) { }
    return false;
  }

  private static boolean inWorkFile(Context c, String name) {
    try {
      String t = read(new File(c.getFilesDir(), FILE));
      String[] lines = t.split("\n");
      for (int i = 0; i < lines.length; i++) {
        String[] f = lines[i].trim().split(" ", 3);
        if (f.length >= 2 && f[1].equals(name)) return true;
      }
    } catch (Throwable ignored) { }
    return false;
  }

  // "periodic|<name>|<minutes>": every N minutes, minimum 15. A smaller N is refused by name
  // instead of being rounded up, because a program that asks for 5 and gets 15 has a bug nobody
  // will find.
  static String periodic(Context c, String name, long minutes) {
    JobScheduler s = js(c);
    if (s == null) return "error no_job_scheduler";
    if (minutes * 60000L < MIN_PERIOD_MS) return "error period_too_short 15";
    JobInfo.Builder b = new JobInfo.Builder(idOf(name),
        new ComponentName(c.getPackageName(), RuuJobService.class.getName()));
    b.setPeriodic(minutes * 60000L);
    b.setExtras(bundle(name));
    String r = schedule(c, s, b, name);
    // The reply carries the minutes it actually read, so a device that answers ok for 5 says so
    // instead of leaving the next person to guess whether the guard ran.
    if (r.equals("ok")) return "ok " + name + " " + minutes + "m";
    return r;
  }

  // setPersisted(true) without RECEIVE_BOOT_COMPLETED makes schedule() throw IllegalArgumentException,
  // which used to escape the handler and leave the app answering nothing at all. Persist only when
  // the permission is held, and turn any remaining throw into a named error rather than an escape.
  private static boolean canPersist(Context c) {
    try {
      return c.checkSelfPermission(android.Manifest.permission.RECEIVE_BOOT_COMPLETED)
          == android.content.pm.PackageManager.PERMISSION_GRANTED;
    } catch (Throwable t) { return false; }
  }

  private static String schedule(Context c, JobScheduler s, JobInfo.Builder b, String name) {
    try {
      b.setPersisted(canPersist(c));
    } catch (Throwable ignored) { }
    try {
      return s.schedule(b.build()) == JobScheduler.RESULT_SUCCESS ? "ok" : "error refused " + name;
    } catch (Throwable t) {
      return "error " + t.getClass().getSimpleName() + " " + t.getMessage();
    }
  }

  static String cancel(Context c, String name) {
    JobScheduler s = js(c);
    if (s == null) return "error no_job_scheduler";
    s.cancel(idOf(name));
    return "ok";
  }

  // Every job the system still holds for this app: "<id> <name>" lines, or "none".
  static String list(Context c) {
    JobScheduler s = js(c);
    if (s == null) return "error no_job_scheduler";
    StringBuilder out = new StringBuilder();
    // ONE READ, because the count and the list have to describe the same moment. This used to call
    // getAllPendingJobs() twice - once to build the list, once for the count it prints first - so a
    // job that fired between the two calls gave a count that disagreed with its own list in the same
    // sentence. Small, and the same class as everything this file exists to stop: an instrument
    // reporting two facts from two different moments as if they were one.
    java.util.List<JobInfo> jobs;
    try {
      jobs = s.getAllPendingJobs();
    } catch (Throwable t) {
      return "error " + t.getClass().getSimpleName() + " " + t.getMessage();
    }
    for (JobInfo j : jobs) {
      if (out.length() > 0) out.append(' ');
      String n = j.getExtras() == null ? "" : j.getExtras().getString("name", "");
      out.append(j.getId()).append(' ').append(n.length() == 0 ? "?" : n);
    }
    // Always a count first: "0 none" and "2 7101 devtest ..." cannot be confused, and a list call
    // that answers nothing at all is the one answer a program cannot act on.
    int n = jobs.size();
    return n + " " + (out.length() == 0 ? "none" : out.toString());
  }

  private static android.os.PersistableBundle bundle(String name) {
    android.os.PersistableBundle p = new android.os.PersistableBundle();
    p.putString("name", name);
    return p;
  }

  // True while an Activity exists in this process. The job runs in the app's own process, so this
  // one boolean is enough to tell "the program is already running" from "nothing is running": no
  // shared state, no second process, no service discovery.
  static volatile boolean appLive = false;

  // Called from RuuJobService when a job fires and the app is open: one line, sequence number
  // first, so the program can tell a new wake from the same one it already handled.
  static synchronized void note(Context c, String name) {
    append(c, name, "" + System.currentTimeMillis());
  }

  // The headless run is over. rc is the program's own return value: 0 is a clean exit.
  static synchronized void noteDone(Context c, String name, int rc) {
    append(c, name, "done rc=" + rc);
  }

  // A job fired while a headless run was still going. Recorded, not started: one copy of a program
  // at a time, always.
  static synchronized void noteSkipped(Context c, String name) {
    append(c, name, "skipped still-running");
  }

  private static void append(Context c, String name, String tail) {
    try {
      File f = new File(c.getFilesDir(), FILE);
      String prev = read(f);
      int seq = 1;
      for (int i = 0; i < prev.length(); i++) if (prev.charAt(i) == '\n') seq++;
      String line = seq + " " + (name == null || name.length() == 0 ? "unnamed" : name) + " " + tail + "\n";
      FileOutputStream os = new FileOutputStream(f, true);
      try { os.write(line.getBytes("UTF-8")); } finally { os.close(); }
    } catch (Throwable t) { }
  }

  private static String read(File f) {
    try {
      if (!f.exists()) return "";
      FileInputStream in = new FileInputStream(f);
      try {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        return new String(out.toByteArray(), "UTF-8");
      } finally { in.close(); }
    } catch (Throwable t) { return ""; }
  }
}
