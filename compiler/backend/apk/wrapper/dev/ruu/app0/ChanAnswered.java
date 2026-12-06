package dev.ruu.app0;

import java.io.File;
import java.io.FileReader;
import java.io.FileWriter;
import java.util.ArrayList;
import java.util.List;

// Which request ids the wrapper has already taken up, so a request that comes back is not run twice.
//
// The id is an identity, not a position. Two callers use two schemes and neither orders them against
// the other: the device harness counts from 101 again on every run of its script, and a Ruu program
// stamps "<epochms>.<seq>", which is monotonic. So "newer than the last one answered" is not a
// question this file can answer, and a guard built on it drops a live request from whichever caller
// it was not written for. Membership is the only question asked here.
//
// What it replaced: one file holding the single most recent id. Run 47649896363 planted request 167
// and the answer that came back was "100 ok replay-me" - a request left in the app's files directory
// by an earlier run, executed because 100 was not equal to the one id the file remembered.
//
// The set is bounded at MAX. A file that grows with every request is a file that eventually fails to
// write on a phone that has run out of space, and the cost of the bound is small: an id that comes
// back after MAX newer answers is treated as new. 64 is a guess, not a measurement - it is several
// times the largest burst any run has produced (the harness answers one request per lane start, a
// program one per call), and it is the size a caller would have to exceed on purpose.
public final class ChanAnswered {
  public static final String FILE = "chan_answered.txt";
  public static final int MAX = 64;

  private ChanAnswered() { }

  // The ids in the file, oldest first, blanks dropped, cut to the newest MAX so a file written by an
  // older build or edited by hand cannot make the set unbounded.
  public static List<String> parse(String text) {
    List<String> ids = new ArrayList<String>();
    if (text == null) return ids;
    int start = 0;
    while (start <= text.length()) {
      int nl = text.indexOf('\n', start);
      if (nl < 0) nl = text.length();
      String line = text.substring(start, nl).trim();
      if (line.length() > 0) ids.add(line);
      start = nl + 1;
    }
    while (ids.size() > MAX) ids.remove(0);
    return ids;
  }

  public static String render(List<String> ids) {
    StringBuilder b = new StringBuilder();
    for (String id : ids) b.append(id).append('\n');
    return b.toString();
  }

  // The set with one more id: an id already present moves to the end, so remembering it again
  // refreshes it, and the oldest entries go once the set is over MAX.
  public static List<String> with(List<String> ids, String id) {
    List<String> out = new ArrayList<String>(ids);
    if (id == null) return out;
    String want = id.trim();
    if (want.length() == 0) return out;
    out.remove(want);
    out.add(want);
    while (out.size() > MAX) out.remove(0);
    return out;
  }

  public static boolean seen(File dir, String id) {
    if (id == null || id.trim().length() == 0) return false;
    return parse(read(dir)).contains(id.trim());
  }

  // True when the id is on disk. False means the write failed, and the request may run again after a
  // restart - the caller says so rather than leaving it to be discovered on a device.
  public static boolean remember(File dir, String id) {
    if (id == null || id.trim().length() == 0) return true;
    return write(dir, render(with(parse(read(dir)), id)));
  }

  private static String read(File dir) {
    try {
      FileReader r = new FileReader(new File(dir, FILE));
      StringBuilder b = new StringBuilder();
      char[] buf = new char[256];
      int n;
      while ((n = r.read(buf)) > 0) b.append(buf, 0, n);
      r.close();
      return b.toString();
    } catch (Throwable ignored) { return ""; }
  }

  private static boolean write(File dir, String s) {
    try {
      File tmp = new File(dir, FILE + ".tmp");
      FileWriter w = new FileWriter(tmp);
      w.write(s);
      w.close();
      if (tmp.renameTo(new File(dir, FILE))) return true;
      tmp.delete();
      return false;
    } catch (Throwable ignored) { return false; }
  }
}
