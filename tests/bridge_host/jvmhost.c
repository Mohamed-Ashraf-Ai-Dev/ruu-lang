// Host stand-in for the Android loader: this file does on a desktop what System.loadLibrary plus the
// app's zygote does on a phone. It creates a real JVM, points it at the wrapper's compiled classes,
// and calls JNI_OnLoad, which is the only moment FindClass can see the app's classes. Everything
// after that is the real compiler/backend/android_bridge.c and the real Bridge.java.
//
// Linked into a host build of tests/bridge_host/direct.ruu:
//   RUU_JVM_LIB=/path/libjvm.so RUU_JVM_CLASSPATH=/path/to/classes ./program
//
// It is a test fixture, not part of the wrapper: nothing on the device includes this file.
#include <dlfcn.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

typedef int32_t jint;
typedef const struct JNINativeInterface_ **JNIEnvP;
typedef const struct JNIInvokeInterface_ **JavaVMP;

typedef struct { char *optionString; void *extraInfo; } JavaVMOption;
typedef struct { jint version; jint nOptions; JavaVMOption *options; jint ignoreUnrecognized; } JavaVMInitArgs;
typedef jint (*CreateJavaVM_t)(JavaVMP *, void **, void *);

extern jint JNI_OnLoad(JavaVMP vm, void *reserved);

// android.ruu declares this and the Ruu runtime calls it for android::sleep_ms. On the device it is
// in the same .so; here it is a plain sleep so the file-channel fallback can still run if asked.
extern void ruu_gfx_sleep(int64_t ms);
void ruu_gfx_sleep(int64_t ms) {
  struct timespec ts;
  ts.tv_sec = (time_t)(ms / 1000);
  ts.tv_nsec = (long)((ms % 1000) * 1000000L);
  nanosleep(&ts, 0);
}

__attribute__((constructor)) static void start_jvm(void) {
  const char *lib = getenv("RUU_JVM_LIB");
  const char *cp = getenv("RUU_JVM_CLASSPATH");
  if (!lib) {
    fprintf(stderr, "bridge_host: RUU_JVM_LIB is not set, no JVM\n");
    return;
  }
  void *h = dlopen(lib, RTLD_NOW | RTLD_GLOBAL);
  if (!h) {
    fprintf(stderr, "bridge_host: dlopen(%s): %s\n", lib, dlerror());
    return;
  }
  CreateJavaVM_t create = (CreateJavaVM_t)dlsym(h, "JNI_CreateJavaVM");
  if (!create) {
    fprintf(stderr, "bridge_host: no JNI_CreateJavaVM in %s\n", lib);
    return;
  }
  static char opt[4096];
  snprintf(opt, sizeof opt, "-Djava.class.path=%s", cp ? cp : ".");
  // Extra options for the fixture's own JVM, space separated: the network test needs a trust store
  // for the certificate its local server serves, and that is a JVM property, not an app one.
  static char extra[8192];
  extra[0] = 0;
  const char *opts = getenv("RUU_JVM_OPTS");
  if (opts) snprintf(extra, sizeof extra, "%s", opts);
  JavaVMOption options[64];
  int nopt = 0;
  options[nopt].optionString = opt;
  options[nopt].extraInfo = 0;
  nopt++;
  if (extra[0]) {
    char *p = extra;
    while (*p && nopt < 64) {
      while (*p == ' ') p++;
      if (!*p) break;
      options[nopt].optionString = p;
      options[nopt].extraInfo = 0;
      nopt++;
      while (*p && *p != ' ') p++;
      if (*p) { *p = 0; p++; }
    }
  }
  JavaVMInitArgs ia;
  ia.version = 0x00010008; // JNI_VERSION_1_8
  ia.nOptions = nopt;
  ia.options = options;
  ia.ignoreUnrecognized = 1;
  JavaVMP vm = 0;
  JNIEnvP env = 0;
  if (create(&vm, (void **)&env, &ia) != 0) {
    fprintf(stderr, "bridge_host: JNI_CreateJavaVM failed\n");
    return;
  }
  JNI_OnLoad(vm, 0);
}
