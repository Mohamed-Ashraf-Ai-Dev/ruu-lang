#!/usr/bin/env bash
# The native-library check the emulator workflow runs on a built APK, in one place and with a
# self-test.
#
# It used to be a hex table inside android-emulator.yml whose arm64-v8a entry was c701. That is not
# an ELF machine: AArch64 is 183, 0xB7, so the two little-endian bytes at offset 18 read b7 00, and
# the arm64-v8a arm of the check could not pass on any APK the toolchain produces. The numbers live
# here as the decimal values from <elf.h> (EM_AARCH64 183, EM_X86_64 62) and are compared as numbers,
# so a value read out of a header cannot be compared against the wrong shape again.
#
#   tools/apk-abi-check.sh --self-test        the numbers accept the right machine and refuse wrong ones
#   tools/apk-abi-check.sh <apk> [<apk>...]   every APK carries arm64-v8a and x86_64 for the right machine
set -euo pipefail

# e_machine: two little-endian bytes at offset 18 of the ELF header.
want_machine() { # <abi>
  case "$1" in
    arm64-v8a) printf '183\n' ;;   # EM_AARCH64
    x86_64)    printf '62\n'  ;;   # EM_X86_64
    *) return 1 ;;
  esac
}

machine_ok() { # <abi> <machine>
  local want
  want=$(want_machine "$1") || return 1
  [ "$2" = "$want" ]
}

elf_machine() { # <apk> <abi> -> the decimal e_machine on stdout
  local apk=$1 abi=$2 hex
  hex=$(unzip -p "$apk" "lib/$abi/libprogram.so" 2>/dev/null | od -An -tx1 -j18 -N2 | tr -d ' \n')
  [ "${#hex}" -eq 4 ] || return 1
  printf '%d\n' "$(( 0x${hex:2:2}${hex:0:2} ))"
}

self_test() {
  local bad=0 abi want pair
  for abi in arm64-v8a x86_64; do
    want=$(want_machine "$abi")
    machine_ok "$abi" "$want" || { echo "self-test: $abi must accept $want" >&2; bad=1; }
  done
  # The two machines are not interchangeable, and a value that names no machine is refused.
  for pair in arm64-v8a:62 x86_64:183 arm64-v8a:199 x86_64:0; do
    if machine_ok "${pair%%:*}" "${pair##*:}"; then
      echo "self-test: ${pair%%:*} accepted ${pair##*:}" >&2
      bad=1
    fi
  done
  if [ "$bad" -eq 0 ]; then echo "self-test: 2 accepted, 4 refused"; fi
  return "$bad"
}

check_apk() {
  local apk=$1 abi machine
  for abi in arm64-v8a x86_64; do
    if ! machine=$(elf_machine "$apk" "$abi"); then
      echo "::error::$apk has no lib/$abi/libprogram.so: an x86_64 image without ARM translation cannot install it" >&2
      return 1
    fi
    if ! machine_ok "$abi" "$machine"; then
      echo "::error::$apk lib/$abi/libprogram.so is machine $machine, not the ELF machine for $abi (want $(want_machine "$abi"))" >&2
      return 1
    fi
    echo "$apk: lib/$abi/libprogram.so is machine $machine (ok)"
  done
}

case "${1:-}" in
  --self-test) self_test ;;
  '') echo "usage: $0 --self-test | <apk> [<apk>...]" >&2; exit 2 ;;
  *) for apk in "$@"; do check_apk "$apk"; done ;;
esac
