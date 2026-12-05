// Generates the two JNI function tables that compiler/backend/android_bridge.c declares by hand.
//
// The Android runtime cannot include <jni.h>: zig ships no bionic headers, and the whole point of
// that file's hand-declared block is that the device's own libc resolves every symbol at load. A
// hand-written table of function pointers is exactly the kind of thing that is silently wrong, so
// the order comes from a real jni.h and the table is generated from it:
//
//   node tools/gen-jni-table.mjs /path/to/jdk/include/jni.h
//
// The output is pasted into android_bridge.c. Every member is a void* here; the two functions the
// bridge calls are cast at the call site with the signature from the same jni.h.
import { readFileSync } from 'node:fs';

const path = process.argv[2];
if (!path) {
  console.error('usage: node tools/gen-jni-table.mjs <path to jni.h>');
  process.exit(2);
}
const text = readFileSync(path, 'utf8');

function body(structName) {
  const start = text.indexOf(`struct ${structName} {`);
  if (start < 0) throw new Error(`no struct ${structName} in ${path}`);
  const open = text.indexOf('{', start);
  const close = text.indexOf('};', open);
  return text.slice(open + 1, close);
}

// Members in declaration order: `void *reservedN;` and `ret (JNICALL *name)(args);`.
function members(structName) {
  const out = [];
  for (const line of body(structName).split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('//') || t.startsWith('/*') || t.startsWith('*')) continue;
    let m = /^void\s*\*\s*(reserved\d+)\s*;/.exec(t);
    if (m) { out.push(m[1]); continue; }
    m = /\(JNICALL\s*\*\s*(\w+)\)/.exec(t);
    if (m) { out.push(m[1]); continue; }
    m = /^\s*\*\s*(\w+)\s*;/.exec(t); // `... *GetEnv;` style continuation lines
    if (m) { out.push(m[1]); continue; }
  }
  return out;
}

const env = members('JNINativeInterface_');
const vm = members('JNIInvokeInterface_');
if (env.length < 200) throw new Error(`JNINativeInterface_ parsed ${env.length} members, expected about 232`);
if (vm.length < 8) throw new Error(`JNIInvokeInterface_ parsed ${vm.length} members, expected about 8`);

console.log(`// Generated from ${path} by tools/gen-jni-table.mjs. Do not edit by hand.`);
console.log(`// JNINativeInterface_: ${env.length} slots; JNIInvokeInterface_: ${vm.length} slots.`);
console.log('typedef const struct JNINativeInterface_ *JNIEnvP;');
console.log('typedef const struct JNIInvokeInterface_ *JavaVMP;');
console.log('struct JNINativeInterface_ {');
env.forEach((n, i) => console.log(`  void *m_${n}; /* ${i} */`));
console.log('};');
console.log('struct JNIInvokeInterface_ {');
vm.forEach((n, i) => console.log(`  void *m_${n}; /* ${i} */`));
console.log('};');
