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
  // 1 when the render thread has applied the last surface change and 0 while one is still pending.
  // surfaceDestroyed waits on this: Android frees the window as soon as it returns, so a frame
  // still in flight would swap into a freed window.
  public static native long surfaceAck();
  // Test hook, inert unless the launch intent asks for it: hold the first swap for this many
  // milliseconds so the launch cover's beat can be photographed with no frame presented.
  public static native void holdFirstSwap(long ms);
}
