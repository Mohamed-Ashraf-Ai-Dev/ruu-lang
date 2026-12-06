package dev.ruu.app0;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

// Turns a picked content:// uri into a real file the program can read.
//
// A content:// uri is not a path: it is a grant to ask the content provider for bytes, and it is
// good for as long as this Activity's grant lasts. Ruu reads files by path, so the picker copies
// the bytes into the app's own storage and hands back the path. From then on an ordinary Ruu file
// read works on it, with no uri, no resolver and no permission.
//
// Where the copy goes: getFilesDir()/picked/, never the cache directory. The system deletes cache
// whenever it wants space, and a picked file that disappears between the pick and the read is worse
// than a picker that does not exist. Files in filesDir go when the app is uninstalled or its data is
// cleared, and not before: nothing here deletes them, so a program that is done with a picked file
// deletes it itself.
//
// The copy is streamed in 64 KiB pieces, so a gigabyte of video costs 64 KiB of memory, not a
// gigabyte. A copy that fails half way is deleted rather than left as a truncated file that looks
// like a complete one.
final class Picked {

  private Picked() { }

  static final String DIR = "picked";

  static File dir(Context c) throws IOException {
    File d = new File(c.getFilesDir(), DIR);
    if (!d.exists() && !d.mkdirs()) throw new IOException("cannot create " + d.getAbsolutePath());
    if (!d.isDirectory()) throw new IOException("not a directory: " + d.getAbsolutePath());
    return d;
  }

  // The name the provider says the file has. A provider that does not answer gets its last path
  // segment, and a uri with neither gets "picked".
  static String nameOf(Context c, Uri u) {
    Cursor cur = null;
    try {
      cur = c.getContentResolver().query(u, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null);
      if (cur != null && cur.moveToFirst()) {
        int i = cur.getColumnIndex(OpenableColumns.DISPLAY_NAME);
        if (i >= 0 && !cur.isNull(i)) {
          String s = cur.getString(i);
          if (s != null && s.length() > 0) return s;
        }
      }
    } catch (Throwable ignored) {
      // A provider that refuses the query still has bytes; the name falls back to the uri.
    } finally {
      if (cur != null) try { cur.close(); } catch (Throwable ignored) { }
    }
    String last = u.getLastPathSegment();
    return last == null || last.length() == 0 ? "picked" : last;
  }

  // Copies u into filesDir/picked/ and returns "<absolute path> <bytes>". The path never contains a
  // space, so a program can split the answer on its first space.
  static String copy(Context c, Uri u) throws IOException {
    ContentResolver r = c.getContentResolver();
    File d = dir(c);
    String name = PickedNames.unique(d, PickedNames.clean(nameOf(c, u)));
    File dest = new File(d, name);
    InputStream in = r.openInputStream(u);
    if (in == null) throw new IOException("no stream for " + u);
    long total = 0;
    boolean ok = false;
    try {
      OutputStream os = new FileOutputStream(dest);
      try {
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) > 0) {
          os.write(buf, 0, n);
          total += n;
        }
        os.flush();
      } finally {
        os.close();
      }
      ok = true;
    } finally {
      try { in.close(); } catch (Throwable ignored) { }
      if (!ok) {
        // A half-written file that looks whole is worse than no file: delete it and let the error
        // be the answer.
        try { dest.delete(); } catch (Throwable ignored) { }
      }
    }
    return dest.getAbsolutePath() + " " + total;
  }
}
