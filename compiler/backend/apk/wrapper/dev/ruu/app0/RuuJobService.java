package dev.ruu.app0;

import android.app.job.JobParameters;
import android.app.job.JobService;

// The class a scheduled job runs in.
//
// Two cases, told apart by one boolean, because a JobService runs in the app's own process:
//   the Activity is alive  -> write the marker line and return. The running program picks it up on
//                             its next poll. No second copy of the program, no risk to its state.
//   nothing is running     -> load libprogram.so and call Program.run() on a background thread, then
//                             finish the job. This is real background execution: the app can be
//                             closed and the work still happens.
// A job that fires while a headless run is still going is recorded as skipped, never started: one
// copy of a program at a time.
//
// The manifest must declare this class with android:permission="android.permission.BIND_JOB_SERVICE",
// or JobScheduler refuses the schedule; that entry belongs to the manifest lane.
public final class RuuJobService extends JobService {

  // One headless run at a time, across however many jobs the system hands us.
  private static volatile boolean headless = false;

  @Override public boolean onStartJob(final JobParameters p) {
    final String name = p.getExtras() == null ? "" : p.getExtras().getString("name", "");
    // THE HANDLER SAYS IT ARRIVED, BEFORE IT DOES ANYTHING ELSE. Run 52943580088 could not answer
    // whether its one-shot was ever dispatched or dispatched and died: the job was absent from every
    // pending list and work.txt had no line for it, and the harness captured no app logcat for that
    // stage, so "never listed" and "listed and died" were indistinguishable. One line at entry, one
    // on the way out with the throwable, and the next occurrence says which of the two it was.
    android.util.Log.i("ruu", "job-start " + name + " appLive=" + Work.appLive + " headless=" + headless);
    if (Work.appLive) {
      Work.note(this, name);
      jobFinished(p, false);
      return false;
    }
    if (headless) {
      Work.noteSkipped(this, name);
      android.util.Log.i("ruu", "job-skipped " + name + " a headless run is already going");
      jobFinished(p, false);
      return false;
    }
    headless = true;
    new Thread(new Runnable() {
      public void run() {
        int rc = -1;
        try {
          System.loadLibrary("program");
          rc = Program.run();
          Work.noteDone(RuuJobService.this, name, rc);
        } catch (Throwable t) {
          android.util.Log.e("ruu", "job-failed " + name + " " + t.getClass().getName() + ": " + t.getMessage());
          Work.noteDone(RuuJobService.this, name, -1);
        } finally {
          headless = false;
          // Told to the system from this thread when the program is done, so the window closes as
          // soon as the work does instead of being held for the full ten minutes.
          jobFinished(p, false);
        }
      }
    }, "ruu-work").start();
    // true: a thread is still working, so the system must keep the job alive.
    return true;
  }

  @Override public boolean onStopJob(JobParameters p) {
    // false: do not reschedule. A stopped job is one the system decided to end (the ten minute
    // window, or Doze), and files/work.txt is the record of what did happen.
    return false;
  }
}
