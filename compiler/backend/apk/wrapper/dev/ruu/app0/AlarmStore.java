package dev.ruu.app0;

import android.content.Context;
import java.io.File;
import java.io.FileReader;
import java.io.FileWriter;
import java.util.ArrayList;
import java.util.List;

// The alarms that are set, on disk, so a reboot can re-arm them. Android drops every pending
// alarm when the device restarts, and an alarm that quietly stops is worse than no alarm at all:
// the user is not there to notice it did not ring. One line per alarm, tab separated:
//
//   <id> TAB <at_ms> TAB <title> TAB <body>
//
// Tabs and newlines inside the title or body are folded to spaces when written, so the file stays
// one alarm per line and a body can never forge a second alarm.
public final class AlarmStore {
  public static final class A {
    public final String id;
    public final long at;
    public final String title;
    public final String body;
    public A(String id, long at, String title, String body) {
      this.id = id; this.at = at; this.title = title; this.body = body;
    }
  }

  private static final String FILE = "alarms.txt";

  private AlarmStore() { }

  private static File file(Context c) { return new File(c.getFilesDir(), FILE); }

  private static String flat(String s) {
    if (s == null) return "";
    return s.replace('\t', ' ').replace('\n', ' ').replace('\r', ' ');
  }

  // A READ THAT FAILS AND A STORE THAT IS EMPTY BOTH PRODUCE AN EMPTY LIST, and a caller that cannot
  // tell them apart reports "nothing to re-arm" for a file it never read. load() records why the last
  // read failed, or null when it did not, so rearmAll can say which happened instead of returning
  // "0/0" - a line that reads as "nothing to do" when it means "I could not look". Run 53113176024
  // had a 36-byte store on disk (exactly one alarm line) and a boot line reading rearm=0/0.
  private static String lastError;
  public static String loadError() { return lastError; }

  public static synchronized List<A> load(Context c) {
    lastError = null;
    List<A> out = new ArrayList<A>();
    File f = file(c);
    if (!f.exists()) return out;
    FileReader r = null;
    try {
      r = new FileReader(f);
      StringBuilder sb = new StringBuilder();
      char[] buf = new char[512];
      int n;
      while ((n = r.read(buf)) > 0) sb.append(buf, 0, n);
      String[] lines = sb.toString().split("\n");
      for (int i = 0; i < lines.length; i++) {
        String ln = lines[i];
        if (ln.length() == 0) continue;
        String[] p = ln.split("\t", 4);
        if (p.length < 2) continue;
        long at;
        try { at = Long.parseLong(p[1].trim()); } catch (Throwable t) { continue; }
        out.add(new A(p[0], at, p.length > 2 ? p[2] : "", p.length > 3 ? p[3] : ""));
      }
    } catch (Throwable t) {
      lastError = t.getClass().getSimpleName() + (t.getMessage() == null ? "" : ": " + t.getMessage());
    } finally {
      try { if (r != null) r.close(); } catch (Throwable ignored) { }
    }
    return out;
  }

  public static synchronized void save(Context c, List<A> list) {
    FileWriter w = null;
    try {
      w = new FileWriter(file(c));
      for (int i = 0; i < list.size(); i++) {
        A a = list.get(i);
        w.write(a.id + "\t" + a.at + "\t" + flat(a.title) + "\t" + flat(a.body) + "\n");
      }
    } catch (Throwable ignored) {
    } finally {
      try { if (w != null) w.close(); } catch (Throwable ignored) { }
    }
  }

  // Adds or replaces one alarm, so setting the same id twice leaves one alarm, not two.
  public static synchronized void put(Context c, String id, long at, String title, String body) {
    List<A> list = load(c);
    for (int i = 0; i < list.size(); i++) {
      if (list.get(i).id.equals(id)) { list.remove(i); break; }
    }
    list.add(new A(id, at, title, body));
    save(c, list);
  }

  public static synchronized boolean remove(Context c, String id) {
    List<A> list = load(c);
    boolean had = false;
    for (int i = 0; i < list.size(); i++) {
      if (list.get(i).id.equals(id)) { list.remove(i); had = true; break; }
    }
    if (had) save(c, list);
    return had;
  }

  public static synchronized A get(Context c, String id) {
    List<A> list = load(c);
    for (int i = 0; i < list.size(); i++) {
      if (list.get(i).id.equals(id)) return list.get(i);
    }
    return null;
  }
}
