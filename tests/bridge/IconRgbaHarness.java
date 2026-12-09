package dev.ruu.app0;

import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import java.io.File;
import java.io.FileInputStream;
import java.nio.file.Files;

// The byte layout of app_icon_rgba, measured instead of read off the source: a known picture rendered
// through AppIcons.writeRgba, and the sixteen bytes at its four corners asserted.
//
// The stub Drawable ignores its bounds and paints four quadrants, because what is under test here is
// the buffer AppIcons writes - RGBA order, row order, stride, no padding - not the fit inside the
// square (which AppIcons shares with the PNG path). tests/icon_rgba_host.test.js compiles and runs it
// against tests/icon_stubs.
public final class IconRgbaHarness {
  private static int pass = 0;
  private static int fail = 0;

  private static void eq(String name, String want, String got) {
    if (want.equals(got)) { pass++; System.out.println("PASS  " + name + "  ->  " + got); }
    else { fail++; System.out.println("FAIL  " + name + "  ->  " + got + "  (want " + want + ")"); }
  }

  // Red top-left, green top-right, blue bottom-left, white bottom-right - four colours whose channel
  // order a wrong layout cannot fake.
  static final class Quad extends Drawable {
    public void draw(Canvas c) {
      Bitmap b = c.bitmap();
      int w = b.getWidth();
      int h = b.getHeight();
      for (int y = 0; y < h; y++) {
        for (int x = 0; x < w; x++) {
          int argb;
          if (y < h / 2) argb = x < w / 2 ? 0xffff0000 : 0xff00ff00;
          else argb = x < w / 2 ? 0xff0000ff : 0xffffffff;
          b.setPixel(x, y, argb);
        }
      }
    }
  }

  static final class Empty extends Drawable {
    public void draw(Canvas c) { }
  }

  private static String hex(int b) {
    String s = Integer.toHexString(b & 0xff);
    return s.length() == 1 ? "0" + s : s;
  }

  public static void main(String[] args) throws Exception {
    File dir = Files.createTempDirectory("ruu-rgba").toFile();
    PackageManager pm = new PackageManager();
    Drawable quad = new Quad();
    quad.setIntrinsicSize(128, 128);
    pm.put("com.example.quad", quad);
    Drawable empty = new Empty();
    empty.setIntrinsicSize(128, 128);
    pm.put("com.example.empty", empty);

    File out = new File(dir, "quad.rgba");
    int[] wh = new int[2];
    String err = AppIcons.writeRgba(pm, "com.example.quad", out, wh);
    eq("the write succeeds", "ok", err == null ? "ok" : err);
    eq("the size comes back", "128x128", wh[0] + "x" + wh[1]);
    long len = out.length();
    eq("the file is exactly w*h*4 bytes", Long.toString(128L * 128L * 4L), Long.toString(len));

    byte[] b = new byte[(int) len];
    FileInputStream in = new FileInputStream(out);
    int got = 0;
    while (got < b.length) { int n = in.read(b, got, b.length - got); if (n < 0) break; got += n; }
    in.close();

    // Pixel (x, y) starts at (y * 128 + x) * 4: row-major, top-down, four bytes a pixel, no padding.
    eq("top-left pixel is RGBA red", "ff0000ff", hex(b[0]) + hex(b[1]) + hex(b[2]) + hex(b[3]));
    int tr = (0 * 128 + 127) * 4;
    eq("top-right pixel is RGBA green", "00ff00ff", hex(b[tr]) + hex(b[tr + 1]) + hex(b[tr + 2]) + hex(b[tr + 3]));
    int bl = (127 * 128 + 0) * 4;
    eq("bottom-left pixel is RGBA blue", "0000ffff", hex(b[bl]) + hex(b[bl + 1]) + hex(b[bl + 2]) + hex(b[bl + 3]));
    int br = (127 * 128 + 127) * 4;
    eq("bottom-right pixel is RGBA white", "ffffffff", hex(b[br]) + hex(b[br + 1]) + hex(b[br + 2]) + hex(b[br + 3]));

    // The two refusals: a package the platform does not know, and an icon that paints nothing.
    eq("an unknown package is no_package", "no_package", AppIcons.writeRgba(pm, "com.example.none", new File(dir, "x.rgba"), new int[2]));
    eq("a blank icon is no_icon", "no_icon", AppIcons.writeRgba(pm, "com.example.empty", new File(dir, "e.rgba"), new int[2]));

    System.out.println("pass=" + pass + " fail=" + fail);
    if (fail != 0) System.exit(1);
  }
}
