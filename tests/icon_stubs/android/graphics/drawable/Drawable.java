package android.graphics.drawable;

import android.graphics.Canvas;

// A stand-in for android.graphics.drawable.Drawable. AppIcons fits a drawable into a square with
// setBounds and then draws it; the stub records the bounds so a test can check the fit, and leaves the
// painting to the subclass.
public abstract class Drawable {
  private int iw;
  private int ih;
  private int left;
  private int top;
  private int right;
  private int bottom;

  public abstract void draw(Canvas c);

  public int getIntrinsicWidth() { return iw; }
  public int getIntrinsicHeight() { return ih; }
  public void setIntrinsicSize(int w, int h) { iw = w; ih = h; }
  public void setBounds(int l, int t, int r, int b) { left = l; top = t; right = r; bottom = b; }
  public int boundsLeft() { return left; }
  public int boundsTop() { return top; }
  public int boundsRight() { return right; }
  public int boundsBottom() { return bottom; }
}
