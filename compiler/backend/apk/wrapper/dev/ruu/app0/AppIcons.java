// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import java.io.File;
import java.io.FileOutputStream;

// Rasterises one app's launcher icon into a PNG the program can point at.
//
// On API 26+ PackageManager hands back an AdaptiveIconDrawable for an app with an adaptive icon, and
// drawing that drawable composites its background and foreground layers with the platform's own
// inset (the layer artwork is 108dp, the visible safe zone 72dp, and the drawable draws the layers
// larger than its bounds so the safe zone fills them). So one plain draw() gives the icon a launcher
// shows inside its mask, and no API-26-only class is named here: a device below 26 loads and runs
// this file unchanged, and draws the plain bitmap icon the same way.
//
// What is deliberately not done: the launcher's mask (circle, squircle, teardrop). Which shape an
// icon is cut to is the launcher's decision, not the icon's, so the PNG is a full square and a
// program that wants a shape draws it over the top.
final class AppIcons {
  private AppIcons() { }

  // Writes out as a PNG. Returns null on success, or the error word the channel answers with:
  // "no_package" when the platform does not know the package, "no_icon" when it knows it but hands
  // back nothing to draw or the drawable paints nothing, "no_file" when the write itself failed.
  static String write(PackageManager pm, String pkg, File out) {
    String[] err = new String[1];
    Bitmap bmp = render(pm, pkg, err);
    if (bmp == null) return err[0];
    FileOutputStream fos = null;
    try {
      File dir = out.getParentFile();
      if (dir != null && !dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory()) return "no_file";
      File tmp = new File(dir, out.getName() + ".tmp");
      fos = new FileOutputStream(tmp);
      if (!bmp.compress(Bitmap.CompressFormat.PNG, 100, fos)) return "no_icon";
      fos.flush();
      fos.close();
      fos = null;
      // Rename rather than write in place, so a reader never sees a half-written PNG: the cache file
      // is either the old icon or the complete new one.
      if (!tmp.renameTo(out)) {
        out.delete();
        if (!tmp.renameTo(out)) {
          tmp.delete();
          return "no_file";
        }
      }
      return null;
    } catch (Throwable t) {
      return "no_file";
    } finally {
      if (fos != null) {
        try { fos.close(); } catch (Throwable ignored) { }
      }
      if (bmp != null) bmp.recycle();
    }
  }

  // The same icon as raw pixels: RGBA8, one byte per channel, row-major, top-down, no padding, so the
  // file is exactly w*h*4 bytes. This is the shape a program that can plot a pixel can use, and the
  // reason it exists next to the PNG: the Android drawing surface has plot, fill_rect, circles, lines
  // and a glyph blit, and no PNG decode, so a PNG an app cannot decode is a file it cannot show.
  // w and h come back through wh, because the caller has to allocate or read the right number of bytes.
  static String writeRgba(PackageManager pm, String pkg, File out, int[] wh) {
    String[] err = new String[1];
    Bitmap bmp = render(pm, pkg, err);
    if (bmp == null) return err[0];
    FileOutputStream fos = null;
    try {
      int w = bmp.getWidth();
      int h = bmp.getHeight();
      int[] row = new int[w];
      byte[] buf = new byte[w * h * 4];
      int o = 0;
      for (int y = 0; y < h; y++) {
        bmp.getPixels(row, 0, w, 0, y, w, 1);
        for (int x = 0; x < w; x++) {
          int p = row[x];
          buf[o++] = (byte) ((p >> 16) & 0xff);   // R
          buf[o++] = (byte) ((p >> 8) & 0xff);    // G
          buf[o++] = (byte) (p & 0xff);           // B
          buf[o++] = (byte) ((p >>> 24) & 0xff);  // A
        }
      }
      File dir = out.getParentFile();
      if (dir != null && !dir.isDirectory() && !dir.mkdirs() && !dir.isDirectory()) return "no_file";
      File tmp = new File(dir, out.getName() + ".tmp");
      fos = new FileOutputStream(tmp);
      fos.write(buf);
      fos.flush();
      fos.close();
      fos = null;
      if (!tmp.renameTo(out)) {
        out.delete();
        if (!tmp.renameTo(out)) {
          tmp.delete();
          return "no_file";
        }
      }
      wh[0] = w;
      wh[1] = h;
      return null;
    } catch (Throwable t) {
      return "no_file";
    } finally {
      if (fos != null) {
        try { fos.close(); } catch (Throwable ignored) { }
      }
      if (bmp != null) bmp.recycle();
    }
  }

  // The one place an icon becomes pixels, for both writers above: PackageManager's own Drawable for
  // the package, drawn into an ARGB bitmap. Null and a named error when there is nothing to draw.
  private static Bitmap render(PackageManager pm, String pkg, String[] err) {
    Drawable d;
    try {
      ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
      d = pm.getApplicationIcon(ai);
    } catch (PackageManager.NameNotFoundException e) {
      err[0] = "no_package";
      return null;
    } catch (Throwable t) {
      // A package this app cannot see answers NameNotFoundException too; anything else here is the
      // platform refusing the lookup, and the program hears the same thing either way.
      err[0] = "no_package";
      return null;
    }
    if (d == null) { err[0] = "no_icon"; return null; }

    final int size = AppIcon.SIZE;
    Bitmap bmp = null;
    try {
      bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
      Canvas c = new Canvas(bmp);
      int iw = d.getIntrinsicWidth();
      int ih = d.getIntrinsicHeight();
      if (iw <= 0 || ih <= 0) {
        // A drawable with no intrinsic size (a colour or a shape) has nothing to scale to, so it
        // gets the whole square.
        iw = size;
        ih = size;
      }
      // Fit inside the square and centre: a legacy icon that is not square keeps its shape instead
      // of being stretched, and a square one fills the bitmap exactly.
      double scale = Math.min((double) size / (double) iw, (double) size / (double) ih);
      int dw = (int) Math.round(iw * scale);
      int dh = (int) Math.round(ih * scale);
      if (dw < 1) dw = 1;
      if (dh < 1) dh = 1;
      int left = (size - dw) / 2;
      int top = (size - dh) / 2;
      d.setBounds(left, top, left + dw, top + dh);
      d.draw(c);

      // A drawable that painted nothing is not an icon. The platform hands back an empty drawable
      // for a package whose icon resource is gone, and a fully transparent PNG would read to the
      // program as a successful extraction of a blank icon.
      if (blank(bmp)) { bmp.recycle(); err[0] = "no_icon"; return null; }
      return bmp;
    } catch (Throwable t) {
      if (bmp != null) bmp.recycle();
      err[0] = "no_icon";
      return null;
    }
  }

  // Whether every pixel came out fully transparent. 16384 reads of a 128x128 icon, so a drawable
  // that painted nothing is caught instead of being written out as a blank PNG.
  private static boolean blank(Bitmap bmp) {
    int w = bmp.getWidth();
    int h = bmp.getHeight();
    int[] row = new int[w];
    for (int y = 0; y < h; y++) {
      bmp.getPixels(row, 0, w, 0, y, w, 1);
      for (int x = 0; x < w; x++) {
        if ((row[x] >>> 24) != 0) return false;
      }
    }
    return true;
  }
}
