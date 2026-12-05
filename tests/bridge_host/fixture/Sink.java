package fixture;

import java.util.function.Consumer;

// A host stand-in for anything Android calls back into: it holds one listener and calls it. The
// real thing is an OnClickListener or a SensorEventListener; the mechanism under test is the same
// and this needs no phone.
public class Sink {
  private Consumer<String> listener;

  public void set(Consumer<String> listener) { this.listener = listener; }

  public void fire(String value) {
    Consumer<String> l = listener;
    if (l != null) l.accept(value);
  }

  // One burst, synchronously, on the calling thread: what a sensor delivery looks like when a
  // hundred samples arrive before the program gets its turn.
  public void burst(int n) {
    Consumer<String> l = listener;
    if (l == null) return;
    for (int i = 0; i < n; i++) l.accept("b" + i);
  }
}
