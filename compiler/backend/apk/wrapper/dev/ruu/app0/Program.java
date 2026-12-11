package dev.ruu.app0;
// Ruu wrapper program: the .so exports Java_dev_ruu_app0_Program_run and
// _nativeSurface (patched per-app to the app's package, same length).
// The library is loaded by MainActivity, not in a static block here: a throw
// from <clinit> hides the real reason behind "NoClassDefFoundError: <clinit>
// failed for class Program", which says nothing about why the load failed.
public class Program {
  public static native int run();
  public static native void nativeSurface(android.view.Surface s);
  // How many frames the program has presented. The launch screen is the splash colour until this
  // goes above zero, and that is a fact the wrapper can ask for rather than infer from a surface
  // existing: a surface exists long before anything is drawn on it.
  public static native long framesPresented();
  // Called by the native side, from the render thread, the moment a frame it drew has reached the
  // display. The launch cover over the surface comes down on this instead of on a poll. int, not
  // void, only because the bridge's JNI table already carries the int call; the value means nothing.
  public static int onFirstFrame() { MainActivity.framePresented(); return 0; }
}
