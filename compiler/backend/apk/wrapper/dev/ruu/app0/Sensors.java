// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
package dev.ruu.app0;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import java.io.File;
import java.io.FileWriter;
import java.util.HashMap;
import java.util.Map;

// The phone's own sensors, watched on request and read when the program asks.
//
// One watch per kind, at a rate the program chooses, and the newest sample kept both in memory (so
// a read is immediate) and in files/sensor_<kind>.txt (so a program can see that samples are
// arriving without asking, and so a reader that misses one read is not blind to the trend).
//
// Values are integers in thousandths, for the same reason the wrapper's accel file has always been:
// a program that has to parse floats out of a text protocol gets rounding for free, and m/s2 or
// rad/s in thousandths is more precision than the sensors themselves have.
//
//   accel     m/s2 x 1000, x y z, gravity included
//   gyro      rad/s x 1000, x y z
//   mag       microtesla x 1000, x y z, the raw field, not a heading
//   compass   degrees x 1000, azimuth pitch roll
//   light     lux, one value in x, y and z are 0
//   proximity cm, one value in x, y and z are 0
//
// mag and compass are different answers to different questions. mag is the magnetometer as it
// reads, so a program can compute its own heading, detect a magnet, or watch the field change as
// the phone turns; it is also the reading that shifts near metal and speakers. compass is the
// platform's fused azimuth, which is what a program that just wants north should use.
//
// The compass is TYPE_ORIENTATION, not a hand-rolled rotation-vector integration: it is the one the
// platform already compensates with the magnetometer, and a second implementation here would
// disagree with every other compass on the phone.
final class Sensors {
  private static final SensorManager sm(Context c) { return (SensorManager) c.getSystemService(Context.SENSOR_SERVICE); }

  private static final Map<String, Watch> watches = new HashMap<String, Watch>();

  // The kinds a program may ask for. The refusal above quotes it, so a typo answers with the list.
  static final String KINDS = "accel gyro mag compass light proximity";

  private static final class Watch {
    Sensor sensor;
    SensorEventListener listener;
    volatile int x, y, z;
    volatile long seq;
    volatile long lastAt;
    File file;
  }

  private Sensors() { }

  static String kindName(int type) {
    if (type == Sensor.TYPE_ACCELEROMETER) return "accel";
    if (type == Sensor.TYPE_GYROSCOPE) return "gyro";
    if (type == Sensor.TYPE_MAGNETIC_FIELD) return "mag";
    if (type == Sensor.TYPE_ORIENTATION) return "compass";
    if (type == Sensor.TYPE_LIGHT) return "light";
    if (type == Sensor.TYPE_PROXIMITY) return "proximity";
    return "type" + type;
  }

  // Package-visible so tests/bridge/SensorsHarness.java can check the mapping on a JVM: it reads
  // constants only, so it needs no sensor and no phone.
  static int typeOf(String kind) {
    if (kind.equals("accel")) return Sensor.TYPE_ACCELEROMETER;
    if (kind.equals("gyro")) return Sensor.TYPE_GYROSCOPE;
    if (kind.equals("mag")) return Sensor.TYPE_MAGNETIC_FIELD;
    if (kind.equals("compass")) return Sensor.TYPE_ORIENTATION;
    if (kind.equals("light")) return Sensor.TYPE_LIGHT;
    if (kind.equals("proximity")) return Sensor.TYPE_PROXIMITY;
    return -1;
  }

  // "kind" in, "<sensor name>" out. Refuses an unknown kind and a sensor the phone does not have,
  // naming which, because "it did not work" is the answer that costs an hour on a device.
  static synchronized String watch(Context ctx, File dir, String kind, int hz) throws Exception {
    int type = typeOf(kind);
    if (type < 0) throw new IllegalStateException("unknown_kind " + kind + " " + KINDS);
    SensorManager m = sm(ctx);
    if (m == null) throw new IllegalStateException("no_sensor_service");
    Sensor s = m.getDefaultSensor(type);
    if (s == null) throw new IllegalStateException("no_" + kind);
    stop(ctx, kind);
    final Watch w = new Watch();
    w.sensor = s;
    w.file = new File(dir, "sensor_" + kind + ".txt");
    w.listener = new SensorEventListener() {
      @Override public void onSensorChanged(SensorEvent e) {
        int x = 0, y = 0, z = 0;
        try {
          x = (int) (e.values[0] * 1000);
          if (e.values.length > 1) y = (int) (e.values[1] * 1000);
          if (e.values.length > 2) z = (int) (e.values[2] * 1000);
        } catch (Throwable ignored) { }
        w.x = x; w.y = y; w.z = z;
        w.seq++;
        w.lastAt = System.currentTimeMillis();
        writeLine(w.file, w.seq + " " + x + " " + y + " " + z + " " + kind + " " + w.lastAt);
      }
      @Override public void onAccuracyChanged(Sensor sensor, int accuracy) { }
    };
    int periodUs = hz > 0 ? 1000000 / hz : SensorManager.SENSOR_DELAY_NORMAL;
    if (periodUs < 1000) periodUs = 1000; // 1 kHz is the ceiling the platform documents
    // On the main looper, not the calling thread: the channel loop serves this call from its own
    // daemon thread, which has no Looper, and registering there either throws or wedges the thread
    // that every other channel call shares - run 47625734735, "sensor: watch accel (timeout)" and
    // the screen_keep_on timeout behind it.
    if (!m.registerListener(w.listener, s, periodUs,
        new android.os.Handler(android.os.Looper.getMainLooper())))
      throw new IllegalStateException("register_failed " + kind);
    watches.put(kind, w);
    return s.getName();
  }

  // "<x> <y> <z>": the newest sample, or an error naming that nothing has arrived yet. A read before
  // the first sample is refused rather than answered with zeros, because zeros look like a phone
  // lying perfectly still.
  static synchronized String read(String kind) throws Exception {
    Watch w = watches.get(kind);
    if (w == null) throw new IllegalStateException("not_watching " + kind);
    if (w.seq == 0) throw new IllegalStateException("no_sample_yet " + kind);
    return w.x + " " + w.y + " " + w.z;
  }

  static synchronized String stop(Context ctx, String kind) {
    Watch w = watches.remove(kind);
    if (w == null) return "not_watching " + kind;
    try {
      SensorManager m = sm(ctx);
      if (m != null) m.unregisterListener(w.listener);
    } catch (Throwable ignored) { }
    return "stopped " + kind + " " + w.seq;
  }

  static synchronized void stopAll(Context ctx) {
    for (String k : new java.util.ArrayList<String>(watches.keySet())) stop(ctx, k);
  }

  private static void writeLine(File f, String line) {
    try {
      File tmp = new File(f.getParentFile(), f.getName() + ".tmp");
      FileWriter w = new FileWriter(tmp);
      w.write(line);
      w.close();
      if (f.exists()) f.delete();
      tmp.renameTo(f);
    } catch (Throwable ignored) { }
  }
}
