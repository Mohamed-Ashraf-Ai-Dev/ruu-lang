package dev.ruu.app0;

// The host harness for Sensors.java's kind table: which name a program writes, which platform
// sensor that becomes, and which name comes back. It runs on a JVM because it reads constants only
// - no SensorManager, no listener, no phone - so a wrong mapping fails here, in a second, instead
// of on a device where the reading would look plausible and be wrong.
//
// The android.jar is on the classpath for the compile only: TYPE_* are compile-time ints, so the
// comparisons below are inlined and this class needs nothing from the platform at run time.
public final class SensorsHarness {
  private static int pass = 0, fail = 0;

  private static void check(String what, boolean ok, String detail) {
    if (ok) { pass++; System.out.println("PASS  " + what + "  " + detail); }
    else { fail++; System.out.println("FAIL  " + what + "  " + detail); }
  }

  public static void main(String[] a) {
    // The five the mandate names, each mapped to the platform sensor of that name. A kind that
    // points at the wrong constant is the one failure a device run cannot tell from a still phone.
    check("accel is TYPE_ACCELEROMETER", Sensors.typeOf("accel") == android.hardware.Sensor.TYPE_ACCELEROMETER, "" + Sensors.typeOf("accel"));
    check("gyro is TYPE_GYROSCOPE", Sensors.typeOf("gyro") == android.hardware.Sensor.TYPE_GYROSCOPE, "" + Sensors.typeOf("gyro"));
    check("mag is TYPE_MAGNETIC_FIELD", Sensors.typeOf("mag") == android.hardware.Sensor.TYPE_MAGNETIC_FIELD, "" + Sensors.typeOf("mag"));
    check("light is TYPE_LIGHT", Sensors.typeOf("light") == android.hardware.Sensor.TYPE_LIGHT, "" + Sensors.typeOf("light"));
    check("proximity is TYPE_PROXIMITY", Sensors.typeOf("proximity") == android.hardware.Sensor.TYPE_PROXIMITY, "" + Sensors.typeOf("proximity"));

    // compass stays what it has always been: the platform's fused orientation, not a second
    // heading implementation that would disagree with every other compass on the phone.
    check("compass is TYPE_ORIENTATION", Sensors.typeOf("compass") == android.hardware.Sensor.TYPE_ORIENTATION, "" + Sensors.typeOf("compass"));

    // mag and compass are two answers, so they must not be the same sensor.
    check("mag and compass are different sensors", Sensors.typeOf("mag") != Sensors.typeOf("compass"),
        Sensors.typeOf("mag") + " vs " + Sensors.typeOf("compass"));

    // Every kind a program can write round-trips: the name it asks with is the name it reads with,
    // and the sensor file is named sensor_<kind>.txt after it.
    for (String k : Sensors.KINDS.split(" ")) {
      int t = Sensors.typeOf(k);
      check("round trip " + k, t >= 0 && k.equals(Sensors.kindName(t)), "type " + t + " -> " + Sensors.kindName(t));
    }

    // The list the refusal quotes is the list that works, so a kind cannot be documented and unmapped.
    int n = Sensors.KINDS.split(" ").length;
    check("KINDS lists six", n == 6, "" + n);

    // An unknown kind is refused, not defaulted: -1 is what watch() turns into unknown_kind.
    check("an unknown kind is -1", Sensors.typeOf("nosuchsensor") == -1, "" + Sensors.typeOf("nosuchsensor"));
    check("an empty kind is -1", Sensors.typeOf("") == -1, "" + Sensors.typeOf(""));
    check("a near miss is -1", Sensors.typeOf("accelerometer") == -1, "" + Sensors.typeOf("accelerometer"));

    // Two kinds never collide, or a program watching both would get one of them twice.
    java.util.Set<Integer> seen = new java.util.HashSet<Integer>();
    boolean distinct = true;
    for (String k : Sensors.KINDS.split(" ")) distinct &= seen.add(Sensors.typeOf(k));
    check("every kind is a distinct sensor", distinct, seen.toString());

    System.out.println("pass=" + pass + " fail=" + fail);
    if (fail != 0) System.exit(1);
  }
}
