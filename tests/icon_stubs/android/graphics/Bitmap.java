package android.graphics;

// A stand-in for android.graphics.Bitmap, backed by a real pixel grid, so AppIcons can be run on a
// plain JVM. It exists to measure one thing the source cannot: the byte layout app_icon_rgba writes.
// Everything a real Bitmap does with the platform (compression, hardware bitmaps, colour spaces) is
// out of scope here and returns the shape AppIcons expects.
public final class Bitmap {
  public enum Config { ARGB_8888 }
  public enum CompressFormat { PNG }

  private final int w;
  private final int h;
  private final int[] px;

  private Bitmap(int w, int h) { this.w = w; this.h = h; this.px = new int[w * h]; }

  public static Bitmap createBitmap(int w, int h, Config c) { return new Bitmap(w, h); }

  public int getWidth() { return w; }
  public int getHeight() { return h; }

  public void getPixels(int[] out, int off, int stride, int x, int y, int ww, int hh) {
    for (int j = 0; j < hh; j++) for (int i = 0; i < ww; i++) out[off + j * stride + i] = px[(y + j) * w + (x + i)];
  }

  public void setPixel(int x, int y, int argb) { px[y * w + x] = argb; }
  public void eraseColor(int argb) { java.util.Arrays.fill(px, argb); }
  public void recycle() { }

  public boolean compress(CompressFormat f, int quality, java.io.OutputStream o) { return true; }
}
