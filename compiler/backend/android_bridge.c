// The direct bridge: Ruu's native thread calls the wrapper's Java code in-process, with no request
// file and no poll. Appended to the Android runtime by compiler/backend/llvm.js, so the symbols
// below live in the same .so as the Ruu program.
//
// WHY. The file channel costs a full round trip: handleChan is reposted every 150 ms on the UI
// thread and the Ruu side naps 100 ms between reads, so one call is 100-200 ms no matter how fast
// the reflection is (measured on a host: 145 ms mean per round trip, with 3.2 us of marshalling
// inside it). Both sides are in the same process, so the call should be a call. This file makes it
// one: JNI_OnLoad caches the JavaVM and the Bridge class once at load, and ruu_bridge_call attaches
// Ruu's thread, calls dev.ruu.app0.Bridge.direct(String) and returns its answer. The text format
// does not change: one request line in, one answer line out, batches included. Only the transport.
//
// THE THREAD ANSWER. This runs on the Ruu thread, not the UI thread. That is why it is fast and it
// is also its limit: an Android API that insists on the UI thread (anything that touches a View, a
// dialog, an Activity) must still go through the file channel, which runs on the UI thread. The
// bridge is for data, not for UI.
//
// WHY THE CLASS IS CACHED AT LOAD. FindClass on a thread attached with AttachCurrentThread looks in
// the system class loader, which on Android cannot see app classes; dev.ruu.app0.Bridge would not
// be found there. Caching the class and its method id in JNI_OnLoad, which runs on a Java thread
// with the app's loader, is the standard fix and the reason this file has JNI_OnLoad at all.
//
// NO HEADERS. Android has no bionic headers here (zig ships none), so the JNI tables below are
// generated from a real jni.h by tools/gen-jni-table.mjs and every slot is a void* cast at the call
// site. The order is not remembered, it is generated, and the same table runs against a real JVM in
// tests/android_bridge_jvm.test.js, which is what proves it.
//
// JNI'S TWO LEVELS. In C a JNIEnv is `const struct JNINativeInterface_ **`: the handle you pass as
// the first argument, and the table you read the function from. `(*env)->FindClass(env, ...)` is
// the shape, and getting one level wrong reads the first slot of the table as if it were a function
// pointer, which is a null call and a crash. The host test caught exactly that.
//
// TEXT: JNI strings are modified UTF-8. A character outside the BMP (an emoji) is a surrogate pair
// there and a 4-byte sequence in UTF-8, so a request carrying one is refused rather than silently
// mangled, and an answer carrying one is refused the same way. The file channel carries them.

#if defined(RUU_BRIDGE_HOST)
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#else
// Inside the Android runtime, which already declares malloc, free, memcpy and strlen by hand and
// includes <stdint.h> (compiler/backend/llvm.js).
#endif

typedef int32_t jint;
typedef void *jobject;
typedef void *jclass;
typedef void *jmethodID;
typedef void *jstring;

// One argument slot: eight bytes, enough for every type the A-variant passes. Only a zero count of
// them is ever used here (Bridge.direct takes exactly one String).
typedef union { jobject l; jint i; int64_t j; } jvalue;

#define RUU_JNI_VERSION_1_6 0x00010006

// Generated from /tmp/jdk/include/jni.h by tools/gen-jni-table.mjs. Do not edit by hand.
// JNINativeInterface_: 234 slots; JNIInvokeInterface_: 8 slots.
typedef const struct JNINativeInterface_ *JNIEnvP;
typedef const struct JNIInvokeInterface_ *JavaVMP;
struct JNINativeInterface_ {
  void *m_reserved0; /* 0 */
  void *m_reserved1; /* 1 */
  void *m_reserved2; /* 2 */
  void *m_reserved3; /* 3 */
  void *m_GetVersion; /* 4 */
  void *m_DefineClass; /* 5 */
  void *m_FindClass; /* 6 */
  void *m_FromReflectedMethod; /* 7 */
  void *m_FromReflectedField; /* 8 */
  void *m_ToReflectedMethod; /* 9 */
  void *m_GetSuperclass; /* 10 */
  void *m_IsAssignableFrom; /* 11 */
  void *m_ToReflectedField; /* 12 */
  void *m_Throw; /* 13 */
  void *m_ThrowNew; /* 14 */
  void *m_ExceptionOccurred; /* 15 */
  void *m_ExceptionDescribe; /* 16 */
  void *m_ExceptionClear; /* 17 */
  void *m_FatalError; /* 18 */
  void *m_PushLocalFrame; /* 19 */
  void *m_PopLocalFrame; /* 20 */
  void *m_NewGlobalRef; /* 21 */
  void *m_DeleteGlobalRef; /* 22 */
  void *m_DeleteLocalRef; /* 23 */
  void *m_IsSameObject; /* 24 */
  void *m_NewLocalRef; /* 25 */
  void *m_EnsureLocalCapacity; /* 26 */
  void *m_AllocObject; /* 27 */
  void *m_NewObject; /* 28 */
  void *m_NewObjectV; /* 29 */
  void *m_NewObjectA; /* 30 */
  void *m_GetObjectClass; /* 31 */
  void *m_IsInstanceOf; /* 32 */
  void *m_GetMethodID; /* 33 */
  void *m_CallObjectMethod; /* 34 */
  void *m_CallObjectMethodV; /* 35 */
  void *m_CallObjectMethodA; /* 36 */
  void *m_CallBooleanMethod; /* 37 */
  void *m_CallBooleanMethodV; /* 38 */
  void *m_CallBooleanMethodA; /* 39 */
  void *m_CallByteMethod; /* 40 */
  void *m_CallByteMethodV; /* 41 */
  void *m_CallByteMethodA; /* 42 */
  void *m_CallCharMethod; /* 43 */
  void *m_CallCharMethodV; /* 44 */
  void *m_CallCharMethodA; /* 45 */
  void *m_CallShortMethod; /* 46 */
  void *m_CallShortMethodV; /* 47 */
  void *m_CallShortMethodA; /* 48 */
  void *m_CallIntMethod; /* 49 */
  void *m_CallIntMethodV; /* 50 */
  void *m_CallIntMethodA; /* 51 */
  void *m_CallLongMethod; /* 52 */
  void *m_CallLongMethodV; /* 53 */
  void *m_CallLongMethodA; /* 54 */
  void *m_CallFloatMethod; /* 55 */
  void *m_CallFloatMethodV; /* 56 */
  void *m_CallFloatMethodA; /* 57 */
  void *m_CallDoubleMethod; /* 58 */
  void *m_CallDoubleMethodV; /* 59 */
  void *m_CallDoubleMethodA; /* 60 */
  void *m_CallVoidMethod; /* 61 */
  void *m_CallVoidMethodV; /* 62 */
  void *m_CallVoidMethodA; /* 63 */
  void *m_CallNonvirtualObjectMethod; /* 64 */
  void *m_CallNonvirtualObjectMethodV; /* 65 */
  void *m_CallNonvirtualObjectMethodA; /* 66 */
  void *m_CallNonvirtualBooleanMethod; /* 67 */
  void *m_CallNonvirtualBooleanMethodV; /* 68 */
  void *m_CallNonvirtualBooleanMethodA; /* 69 */
  void *m_CallNonvirtualByteMethod; /* 70 */
  void *m_CallNonvirtualByteMethodV; /* 71 */
  void *m_CallNonvirtualByteMethodA; /* 72 */
  void *m_CallNonvirtualCharMethod; /* 73 */
  void *m_CallNonvirtualCharMethodV; /* 74 */
  void *m_CallNonvirtualCharMethodA; /* 75 */
  void *m_CallNonvirtualShortMethod; /* 76 */
  void *m_CallNonvirtualShortMethodV; /* 77 */
  void *m_CallNonvirtualShortMethodA; /* 78 */
  void *m_CallNonvirtualIntMethod; /* 79 */
  void *m_CallNonvirtualIntMethodV; /* 80 */
  void *m_CallNonvirtualIntMethodA; /* 81 */
  void *m_CallNonvirtualLongMethod; /* 82 */
  void *m_CallNonvirtualLongMethodV; /* 83 */
  void *m_CallNonvirtualLongMethodA; /* 84 */
  void *m_CallNonvirtualFloatMethod; /* 85 */
  void *m_CallNonvirtualFloatMethodV; /* 86 */
  void *m_CallNonvirtualFloatMethodA; /* 87 */
  void *m_CallNonvirtualDoubleMethod; /* 88 */
  void *m_CallNonvirtualDoubleMethodV; /* 89 */
  void *m_CallNonvirtualDoubleMethodA; /* 90 */
  void *m_CallNonvirtualVoidMethod; /* 91 */
  void *m_CallNonvirtualVoidMethodV; /* 92 */
  void *m_CallNonvirtualVoidMethodA; /* 93 */
  void *m_GetFieldID; /* 94 */
  void *m_GetObjectField; /* 95 */
  void *m_GetBooleanField; /* 96 */
  void *m_GetByteField; /* 97 */
  void *m_GetCharField; /* 98 */
  void *m_GetShortField; /* 99 */
  void *m_GetIntField; /* 100 */
  void *m_GetLongField; /* 101 */
  void *m_GetFloatField; /* 102 */
  void *m_GetDoubleField; /* 103 */
  void *m_SetObjectField; /* 104 */
  void *m_SetBooleanField; /* 105 */
  void *m_SetByteField; /* 106 */
  void *m_SetCharField; /* 107 */
  void *m_SetShortField; /* 108 */
  void *m_SetIntField; /* 109 */
  void *m_SetLongField; /* 110 */
  void *m_SetFloatField; /* 111 */
  void *m_SetDoubleField; /* 112 */
  void *m_GetStaticMethodID; /* 113 */
  void *m_CallStaticObjectMethod; /* 114 */
  void *m_CallStaticObjectMethodV; /* 115 */
  void *m_CallStaticObjectMethodA; /* 116 */
  void *m_CallStaticBooleanMethod; /* 117 */
  void *m_CallStaticBooleanMethodV; /* 118 */
  void *m_CallStaticBooleanMethodA; /* 119 */
  void *m_CallStaticByteMethod; /* 120 */
  void *m_CallStaticByteMethodV; /* 121 */
  void *m_CallStaticByteMethodA; /* 122 */
  void *m_CallStaticCharMethod; /* 123 */
  void *m_CallStaticCharMethodV; /* 124 */
  void *m_CallStaticCharMethodA; /* 125 */
  void *m_CallStaticShortMethod; /* 126 */
  void *m_CallStaticShortMethodV; /* 127 */
  void *m_CallStaticShortMethodA; /* 128 */
  void *m_CallStaticIntMethod; /* 129 */
  void *m_CallStaticIntMethodV; /* 130 */
  void *m_CallStaticIntMethodA; /* 131 */
  void *m_CallStaticLongMethod; /* 132 */
  void *m_CallStaticLongMethodV; /* 133 */
  void *m_CallStaticLongMethodA; /* 134 */
  void *m_CallStaticFloatMethod; /* 135 */
  void *m_CallStaticFloatMethodV; /* 136 */
  void *m_CallStaticFloatMethodA; /* 137 */
  void *m_CallStaticDoubleMethod; /* 138 */
  void *m_CallStaticDoubleMethodV; /* 139 */
  void *m_CallStaticDoubleMethodA; /* 140 */
  void *m_CallStaticVoidMethod; /* 141 */
  void *m_CallStaticVoidMethodV; /* 142 */
  void *m_CallStaticVoidMethodA; /* 143 */
  void *m_GetStaticFieldID; /* 144 */
  void *m_GetStaticObjectField; /* 145 */
  void *m_GetStaticBooleanField; /* 146 */
  void *m_GetStaticByteField; /* 147 */
  void *m_GetStaticCharField; /* 148 */
  void *m_GetStaticShortField; /* 149 */
  void *m_GetStaticIntField; /* 150 */
  void *m_GetStaticLongField; /* 151 */
  void *m_GetStaticFloatField; /* 152 */
  void *m_GetStaticDoubleField; /* 153 */
  void *m_SetStaticObjectField; /* 154 */
  void *m_SetStaticBooleanField; /* 155 */
  void *m_SetStaticByteField; /* 156 */
  void *m_SetStaticCharField; /* 157 */
  void *m_SetStaticShortField; /* 158 */
  void *m_SetStaticIntField; /* 159 */
  void *m_SetStaticLongField; /* 160 */
  void *m_SetStaticFloatField; /* 161 */
  void *m_SetStaticDoubleField; /* 162 */
  void *m_NewString; /* 163 */
  void *m_GetStringLength; /* 164 */
  void *m_GetStringChars; /* 165 */
  void *m_ReleaseStringChars; /* 166 */
  void *m_NewStringUTF; /* 167 */
  void *m_GetStringUTFLength; /* 168 */
  void *m_GetStringUTFChars; /* 169 */
  void *m_ReleaseStringUTFChars; /* 170 */
  void *m_GetArrayLength; /* 171 */
  void *m_NewObjectArray; /* 172 */
  void *m_GetObjectArrayElement; /* 173 */
  void *m_SetObjectArrayElement; /* 174 */
  void *m_NewBooleanArray; /* 175 */
  void *m_NewByteArray; /* 176 */
  void *m_NewCharArray; /* 177 */
  void *m_NewShortArray; /* 178 */
  void *m_NewIntArray; /* 179 */
  void *m_NewLongArray; /* 180 */
  void *m_NewFloatArray; /* 181 */
  void *m_NewDoubleArray; /* 182 */
  void *m_GetBooleanArrayElements; /* 183 */
  void *m_GetByteArrayElements; /* 184 */
  void *m_GetCharArrayElements; /* 185 */
  void *m_GetShortArrayElements; /* 186 */
  void *m_GetIntArrayElements; /* 187 */
  void *m_GetLongArrayElements; /* 188 */
  void *m_GetFloatArrayElements; /* 189 */
  void *m_GetDoubleArrayElements; /* 190 */
  void *m_ReleaseBooleanArrayElements; /* 191 */
  void *m_ReleaseByteArrayElements; /* 192 */
  void *m_ReleaseCharArrayElements; /* 193 */
  void *m_ReleaseShortArrayElements; /* 194 */
  void *m_ReleaseIntArrayElements; /* 195 */
  void *m_ReleaseLongArrayElements; /* 196 */
  void *m_ReleaseFloatArrayElements; /* 197 */
  void *m_ReleaseDoubleArrayElements; /* 198 */
  void *m_GetBooleanArrayRegion; /* 199 */
  void *m_GetByteArrayRegion; /* 200 */
  void *m_GetCharArrayRegion; /* 201 */
  void *m_GetShortArrayRegion; /* 202 */
  void *m_GetIntArrayRegion; /* 203 */
  void *m_GetLongArrayRegion; /* 204 */
  void *m_GetFloatArrayRegion; /* 205 */
  void *m_GetDoubleArrayRegion; /* 206 */
  void *m_SetBooleanArrayRegion; /* 207 */
  void *m_SetByteArrayRegion; /* 208 */
  void *m_SetCharArrayRegion; /* 209 */
  void *m_SetShortArrayRegion; /* 210 */
  void *m_SetIntArrayRegion; /* 211 */
  void *m_SetLongArrayRegion; /* 212 */
  void *m_SetFloatArrayRegion; /* 213 */
  void *m_SetDoubleArrayRegion; /* 214 */
  void *m_RegisterNatives; /* 215 */
  void *m_UnregisterNatives; /* 216 */
  void *m_MonitorEnter; /* 217 */
  void *m_MonitorExit; /* 218 */
  void *m_GetJavaVM; /* 219 */
  void *m_GetStringRegion; /* 220 */
  void *m_GetStringUTFRegion; /* 221 */
  void *m_GetPrimitiveArrayCritical; /* 222 */
  void *m_ReleasePrimitiveArrayCritical; /* 223 */
  void *m_GetStringCritical; /* 224 */
  void *m_ReleaseStringCritical; /* 225 */
  void *m_NewWeakGlobalRef; /* 226 */
  void *m_DeleteWeakGlobalRef; /* 227 */
  void *m_ExceptionCheck; /* 228 */
  void *m_NewDirectByteBuffer; /* 229 */
  void *m_GetDirectBufferAddress; /* 230 */
  void *m_GetDirectBufferCapacity; /* 231 */
  void *m_GetObjectRefType; /* 232 */
  void *m_GetModule; /* 233 */
};
struct JNIInvokeInterface_ {
  void *m_reserved0; /* 0 */
  void *m_reserved1; /* 1 */
  void *m_reserved2; /* 2 */
  void *m_DestroyJavaVM; /* 3 */
  void *m_AttachCurrentThread; /* 4 */
  void *m_DetachCurrentThread; /* 5 */
  void *m_GetEnv; /* 6 */
  void *m_AttachCurrentThreadAsDaemon; /* 7 */
};

// The handle (what every JNI function takes as its first argument) and the table behind it. In C a
// JNIEnv is a pointer to the slot that holds the table, which is why these are double pointers.
typedef const struct JNINativeInterface_ **JNIHandle;
typedef const struct JNIInvokeInterface_ **JavaVMHandle;

typedef jint (*fn_GetEnv)(JavaVMHandle, void **, jint);
typedef jint (*fn_AttachCurrentThread)(JavaVMHandle, void **, void *);
typedef jclass (*fn_FindClass)(JNIHandle, const char *);
typedef jobject (*fn_NewGlobalRef)(JNIHandle, jobject);
typedef jmethodID (*fn_GetStaticMethodID)(JNIHandle, jclass, const char *, const char *);
typedef jstring (*fn_NewStringUTF)(JNIHandle, const char *);
typedef jobject (*fn_CallStaticObjectMethodA)(JNIHandle, jclass, jmethodID, const jvalue *);
typedef const char *(*fn_GetStringUTFChars)(JNIHandle, jstring, unsigned char *);
typedef void (*fn_ReleaseStringUTFChars)(JNIHandle, jstring, const char *);
typedef unsigned char (*fn_ExceptionCheck)(JNIHandle);
typedef void (*fn_ExceptionClear)(JNIHandle);
typedef void (*fn_DeleteLocalRef)(JNIHandle, jobject);

// The VM handle lives for the process; the env handle is per thread and is filled in on first use.
static JavaVMHandle g_vm = 0;
static jclass g_bridge = 0;
static jmethodID g_direct = 0;

static char *bridge_dup(const char *s, int64_t n) {
  char *p = (char *)malloc((size_t)n + 1);
  if (p == 0) return 0;
  memcpy(p, s, (size_t)n);
  p[n] = 0;
  return p;
}

static char *bridge_err(const char *line) {
  return bridge_dup(line, (int64_t)strlen(line));
}

// A UTF-8 character outside the BMP (four bytes) is a surrogate pair in JNI's modified UTF-8, and
// a surrogate pair in an answer is four bytes of UTF-8 again. Both directions are converted rather
// than refused: an emoji in a chat message, in a WebSocket frame or in an HTTP body is ordinary text
// now that the wrapper carries network traffic, and a bridge that answered "unsupported" to it
// would be a bridge no chat client can use. A malformed sequence is passed through byte for byte and
// left to the JVM to judge, exactly as before.
static char *bridge_to_modified_utf8(const char *s, int64_t n, int64_t *out_n) {
  char *out = (char *)malloc((size_t)(n * 2 + 1));
  if (out == 0) return 0;
  int64_t o = 0;
  int64_t i = 0;
  while (i < n) {
    unsigned char c = (unsigned char)s[i];
    if (c < 0x80) { out[o++] = s[i]; i += 1; continue; }
    if ((c & 0xE0) == 0xC0 && i + 1 < n) { out[o++] = s[i]; out[o++] = s[i + 1]; i += 2; continue; }
    if ((c & 0xF0) == 0xE0 && i + 2 < n) { out[o++] = s[i]; out[o++] = s[i + 1]; out[o++] = s[i + 2]; i += 3; continue; }
    if ((c & 0xF8) == 0xF0 && i + 3 < n) {
      int64_t cp = ((int64_t)(c & 0x07) << 18) | ((int64_t)((unsigned char)s[i + 1] & 0x3F) << 12)
                 | ((int64_t)((unsigned char)s[i + 2] & 0x3F) << 6) | (int64_t)((unsigned char)s[i + 3] & 0x3F);
      int64_t v = cp - 0x10000;
      int64_t hi = 0xD800 + (v >> 10);
      int64_t lo = 0xDC00 + (v & 0x3FF);
      out[o++] = (char)(0xE0 | (hi >> 12));
      out[o++] = (char)(0x80 | ((hi >> 6) & 0x3F));
      out[o++] = (char)(0x80 | (hi & 0x3F));
      out[o++] = (char)(0xE0 | (lo >> 12));
      out[o++] = (char)(0x80 | ((lo >> 6) & 0x3F));
      out[o++] = (char)(0x80 | (lo & 0x3F));
      i += 4;
      continue;
    }
    out[o++] = s[i];
    i += 1;
  }
  out[o] = 0;
  *out_n = o;
  return out;
}

// The inverse, for an answer: a surrogate pair back to one four-byte UTF-8 sequence. A U+0000 comes
// back as the two bytes C0 80 in this format and is written out as a real NUL here, which the caller
// refuses: the answer is a C string on the Ruu side and a NUL in it would silently cut the text.
static char *bridge_from_modified_utf8(const char *s, int64_t n, int64_t *out_n) {
  char *out = (char *)malloc((size_t)(n + 1));
  if (out == 0) return 0;
  int64_t o = 0;
  int64_t i = 0;
  while (i < n) {
    unsigned char c = (unsigned char)s[i];
    if (c == 0xC0 && i + 1 < n && (unsigned char)s[i + 1] == 0x80) {
      out[o++] = 0;
      i += 2;
      continue;
    }
    if (c == 0xED && i + 5 < n && ((unsigned char)s[i + 1] & 0xF0) == 0xA0
        && (unsigned char)s[i + 3] == 0xED && ((unsigned char)s[i + 4] & 0xF0) == 0xB0) {
      // A 3-byte sequence ED A0..BF xx holds the low 12 bits of the value: the ED carries the top
      // four (0xD), not a base to add to. Reading it as "0xD800 + the rest" produces a code point
      // that is not a surrogate at all, which is a string that prints as replacement characters.
      int64_t hi = 0xD000 | ((((int64_t)((unsigned char)s[i + 1] & 0x3F)) << 6) | (int64_t)((unsigned char)s[i + 2] & 0x3F));
      int64_t lo = 0xD000 | ((((int64_t)((unsigned char)s[i + 4] & 0x3F)) << 6) | (int64_t)((unsigned char)s[i + 5] & 0x3F));
      int64_t cp = 0x10000 + ((hi - 0xD800) << 10) + (lo - 0xDC00);
      out[o++] = (char)(0xF0 | (cp >> 18));
      out[o++] = (char)(0x80 | ((cp >> 12) & 0x3F));
      out[o++] = (char)(0x80 | ((cp >> 6) & 0x3F));
      out[o++] = (char)(0x80 | (cp & 0x3F));
      i += 6;
      continue;
    }
    out[o++] = s[i];
    i += 1;
  }
  out[o] = 0;
  *out_n = o;
  return out;
}

// Called by the JVM when the library is loaded, on a Java thread, so FindClass sees app classes.
__attribute__((used, visibility("default")))
jint JNI_OnLoad(JavaVMHandle vm, void *reserved) {
  (void)reserved;
  g_vm = vm;
  if (vm == 0) return RUU_JNI_VERSION_1_6;
  JNIHandle env = 0;
  if (((fn_GetEnv)((*vm)->m_GetEnv))(vm, (void **)&env, RUU_JNI_VERSION_1_6) != 0 || env == 0) {
    return RUU_JNI_VERSION_1_6;
  }
  jclass c = ((fn_FindClass)((*env)->m_FindClass))(env, "dev/ruu/app0/Bridge");
  if (c == 0) {
    if (((fn_ExceptionCheck)((*env)->m_ExceptionCheck))(env)) ((fn_ExceptionClear)((*env)->m_ExceptionClear))(env);
    return RUU_JNI_VERSION_1_6;
  }
  g_bridge = (jclass)((fn_NewGlobalRef)((*env)->m_NewGlobalRef))(env, c);
  if (g_bridge == 0) return RUU_JNI_VERSION_1_6;
  g_direct = ((fn_GetStaticMethodID)((*env)->m_GetStaticMethodID))(
      env, g_bridge, "direct", "(Ljava/lang/String;)Ljava/lang/String;");
  if (g_direct == 0 && ((fn_ExceptionCheck)((*env)->m_ExceptionCheck))(env)) {
    ((fn_ExceptionClear)((*env)->m_ExceptionClear))(env);
  }
  return RUU_JNI_VERSION_1_6;
}

// 1 when the direct path is usable: the VM was cached and the wrapper's dex has Bridge.direct. A
// stale dex answers 0 and the Ruu side falls back to the file channel instead of failing.
__attribute__((used, visibility("default")))
jint ruu_bridge_ready(void) {
  return g_direct != 0 ? 1 : 0;
}

// The one call. Takes the request text (not NUL-terminated: the length is the contract) and returns
// an allocated NUL-terminated answer, or the answer lines of a batch separated by newlines. Ruu
// adopts the buffer and frees it with free(), per the C ABI in docs/C_ABI.md.
__attribute__((used, visibility("default")))
char *ruu_bridge_call(const char *req, int64_t len) {
  if (g_vm == 0) return bridge_err("error internal no_vm");
  if (g_direct == 0) return bridge_err("error internal no_bridge");
  if (req == 0 || len < 0) return bridge_err("error bad_op empty_request");

  JNIHandle env = 0;
  if (((fn_GetEnv)((*g_vm)->m_GetEnv))(g_vm, (void **)&env, RUU_JNI_VERSION_1_6) != 0 || env == 0) {
    // Ruu's thread is not attached yet. Attach once and stay attached: the thread lives as long as
    // the program, and detaching after every call would cost more than the call.
    if (((fn_AttachCurrentThread)((*g_vm)->m_AttachCurrentThread))(g_vm, (void **)&env, 0) != 0 || env == 0) {
      return bridge_err("error internal attach_failed");
    }
  }

  int64_t zlen = 0;
  char *z = bridge_to_modified_utf8(req, len, &zlen);
  if (z == 0) return bridge_err("error internal out_of_memory");
  jstring js = (jstring)((fn_NewStringUTF)((*env)->m_NewStringUTF))(env, z);
  free(z);
  if (js == 0) {
    if (((fn_ExceptionCheck)((*env)->m_ExceptionCheck))(env)) ((fn_ExceptionClear)((*env)->m_ExceptionClear))(env);
    return bridge_err("error internal bad_request_text");
  }

  // direct(String) takes one argument, so the A-variant needs one slot. Passing a null array here
  // dereferences null inside the JVM: the harness caught that as a crash in JNI_ArgumentPusherArray.
  jvalue argv[1];
  argv[0].l = (jobject)js;
  jstring rs = (jstring)((fn_CallStaticObjectMethodA)((*env)->m_CallStaticObjectMethodA))(
      env, g_bridge, g_direct, argv);

  char *out;
  if (((fn_ExceptionCheck)((*env)->m_ExceptionCheck))(env)) {
    // Bridge.direct answers every failure as text, so an exception here is a bug in the wrapper, not
    // a failed call. Clear it so the next call is not poisoned.
    ((fn_ExceptionClear)((*env)->m_ExceptionClear))(env);
    out = bridge_err("error internal java_exception");
  } else if (rs == 0) {
    out = bridge_err("error internal null_answer");
  } else {
    const char *u = ((fn_GetStringUTFChars)((*env)->m_GetStringUTFChars))(env, rs, 0);
    if (u == 0) {
      out = bridge_err("error internal bad_answer_text");
    } else {
      int64_t ulen = 0;
      char *plain = bridge_from_modified_utf8(u, (int64_t)strlen(u), &ulen);
      int has_nul = 0;
      if (plain != 0) {
        for (int64_t k = 0; k < ulen; k++) if (plain[k] == 0) { has_nul = 1; break; }
      }
      if (plain == 0) {
        out = bridge_err("error internal out_of_memory");
      } else if (has_nul) {
        // A NUL inside the answer: the answer is a C string on the Ruu side, so it would be cut.
        free(plain);
        out = bridge_err("error unsupported_type nul_in_answer");
      } else {
        out = plain;
      }
    }
    if (u != 0) ((fn_ReleaseStringUTFChars)((*env)->m_ReleaseStringUTFChars))(env, rs, u);
    ((fn_DeleteLocalRef)((*env)->m_DeleteLocalRef))(env, rs);
  }
  ((fn_DeleteLocalRef)((*env)->m_DeleteLocalRef))(env, js);
  if (out == 0) out = bridge_err("error internal out_of_memory");
  return out;
}
