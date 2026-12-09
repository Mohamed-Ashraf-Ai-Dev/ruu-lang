package android.graphics;

// A stand-in for android.graphics.Canvas: it carries the bitmap it draws into, which is all a stub
// Drawable needs to paint a known pattern.
public class Canvas {
  private final Bitmap b;
  public Canvas(Bitmap b) { this.b = b; }
  public Bitmap bitmap() { return b; }
}
