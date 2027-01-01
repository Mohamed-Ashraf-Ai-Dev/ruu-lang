#!/bin/bash
# A FIELD THE DEVICE DID NOT PRINT IS NOT A NEGATIVE ANSWER.
#
# Every dumpsys assertion in this battery had the same failure mode: `grep -c 'FIELD=value'` returns 0
# both when the value is absent and when the FIELD ITSELF is gone, and the script reports the second as
# the first. That is how a renamed field becomes "the IME was never shown", "the app does not hold the
# permission", or "the picker is not the AOSP one on this device" - three believable sentences about the
# product, derived from a field the image stopped printing.
#
# The helper reads the dump once, and when the field is not in it, FAILS the row with the dump and the
# field named, and prints nothing to stdout. A caller's `x=$(dumpsys_field ...)` therefore gets an empty
# value its own guard already treats as unmeasured, and the row is red for the right reason.
#
# Contract: the calling script must have defined fail() before the first call (every
# tools/device-tests-*.sh does), and $ADB must point at adb. The field argument is a grep -E pattern, so
# an assertion that accepts two spellings of the same field (mResumedActivity|topResumedActivity) passes
# them as one argument.
#
# Usage: dumpsys_field <what this is for> <field pattern> <dumpsys arguments...>
dumpsys_field() {
  _df_what=$1; _df_field=$2; shift 2
  _df_txt=$("$ADB" shell "$@" 2>/dev/null | tr -d '\r')
  if ! printf '%s\n' "$_df_txt" | grep -qE "$_df_field"; then
    fail "$_df_what: the device's 'dumpsys $*' does not carry '$_df_field' at all, so a zero here would be a missing field read as a negative answer, and nothing about $_df_what was measured. The field name belongs to the platform image: check it before changing the assertion"
    return 1
  fi
  printf '%s\n' "$_df_txt" | grep -E "$_df_field" | tail -1
}
