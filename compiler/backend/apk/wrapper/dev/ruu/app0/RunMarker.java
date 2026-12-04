package dev.ruu.app0;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileWriter;

// The running marker: one small file that says a run started and was never told it ended.
//
// It is the only crash evidence a launch can leave when the process dies with no crash log at
// all (a native fault, or the system killing the process), so it has to be written before
// anything native is loaded and cleared only by a stop the shell itself performed.
//
// Two rules hold it together, and both of them exist because the simple version shipped wrong:
//
//   * Identity, never the clock. A marker from another build cannot describe this build's run,
//     and an emulator snapshot restores its clock hours behind real time, so a stale stamp can
//     sit *after* this install's lastUpdateTime. The marker carries the build code, the build
//     name and the install identity; a marker whose identity differs is discarded, whatever its
//     timestamp says, and the reason is kept so the report can name the rule that discarded it.
//
//   * A clean stop wins over every write, whatever order the lifecycle callbacks arrive in. The
//     clear sets a latch under the same lock the write takes, so a write that arrives after the
//     clear (a second activity instance, a late init, an in-flight atomic write finishing its
//     rename) cannot put the marker back. The clear also removes the write's temp file, because
//     a rename from a temp file re-creates the marker after the delete.
//
// No android.* imports: the same class runs under a plain JVM, which is how the test drives it.
public final class RunMarker {
  private final File dir;
  private final Object lock = new Object();
  private boolean stopped = false;
  private String previous = "";
  private String dropped = "";

  public RunMarker(File dir) { this.dir = dir; }

  private File file() { return new File(dir, "running.txt"); }

  private File tmpFile() { return new File(dir, "running.txt.tmp"); }

  // Reads the marker the previous run left behind and decides whether it can describe this
  // build's run. Call once, before this run writes anything.
  public void readPrevious(int code, String name, long firstInstall) {
    previous = "";
    dropped = "";
    String t = read().trim();
    if (t.length() == 0) return;
    if (!t.startsWith("build ")) {
      dropped = "a marker with no build identity, so it cannot be attributed to any build";
      return;
    }
    int at = t.lastIndexOf(" at ");
    int first = t.lastIndexOf(" first ");
    int headEnd = t.length();
    if (at > 0) headEnd = at;
    if (first > 0 && first < headEnd) headEnd = first;
    String head = t.substring("build ".length(), headEnd).trim();
    int sp = head.indexOf(' ');
    String markCode = sp < 0 ? head : head.substring(0, sp);
    String markName = sp < 0 ? "" : head.substring(sp + 1).trim();
    if (!markCode.equals(String.valueOf(code)) || !markName.equals(name)) {
      dropped = "a different build: the marker says build " + markCode + " " + markName
          + ", this build is " + code + " " + name;
      return;
    }
    if (first > 0 && at > first) {
      try {
        long f = Long.parseLong(t.substring(first + 7, at).trim());
        if (firstInstall > 0 && f > 0 && f != firstInstall) {
          dropped = "a different install of build " + code + " " + name
              + ": the marker's firstInstallTime is not this install's";
          return;
        }
      } catch (Throwable ignored) { }
    }
    previous = t;
  }

  // The previous run's marker, when it belongs to this build. Empty means no run of this build
  // is outstanding.
  public String previous() { return previous; }

  // Why the previous marker was discarded, in words the report can print. Empty when nothing was
  // discarded.
  public String dropped() { return dropped; }

  // Writes this run's marker. Returns false when the run has already been stopped: a late write
  // must never put a marker back, or the next launch reads a clean run as a crash.
  public boolean write(int code, String name, long firstInstall, long nowMs) {
    if (dir == null) return false;
    synchronized (lock) {
      if (stopped) return false;
      try {
        FileWriter w = new FileWriter(tmpFile());
        w.write("build " + code + " " + name + " first " + firstInstall + " at " + nowMs);
        w.close();
        tmpFile().renameTo(file());
      } catch (Throwable ignored) { }
      return file().exists();
    }
  }

  // Clears the marker for a clean stop. Idempotent, and it wins over any later write. Returns
  // true when no marker is left on disk.
  public boolean clear() {
    if (dir == null) return true;
    synchronized (lock) {
      stopped = true;
      try { file().delete(); } catch (Throwable ignored) { }
      try { tmpFile().delete(); } catch (Throwable ignored) { }
      return !file().exists();
    }
  }

  public boolean exists() { return dir != null && file().exists(); }

  public String text() { return read(); }

  private String read() {
    if (dir == null) return "";
    FileInputStream in = null;
    try {
      File f = file();
      if (!f.exists()) return "";
      in = new FileInputStream(f);
      byte[] b = new byte[(int) f.length()];
      int n = in.read(b);
      return n <= 0 ? "" : new String(b, 0, n, "UTF-8");
    } catch (Throwable ignored) {
      return "";
    } finally {
      try { if (in != null) in.close(); } catch (Throwable ignored) { }
    }
  }
}
