#!/bin/bash
# The biokey device row WITH a fingerprint enrolled first.
#
# tools/device-tests-biokey.sh asks for enrollment by name - RUU_BIOMETRIC_ENROLL=1 - and nothing in
# the emulator job can set an environment variable, so the ask needs a file to live in rather than a
# dispatch input. That is all this is: the same script with the one variable set.
#
# WHY IT IS WORTH A SEPARATE FILE RATHER THAN A DEFAULT: the first device run proved the unenrolled
# path and its answer was the platform's own refusal -
#   create=ERR channel::biokey InvalidAlgorithmParameterException: At least one biometric must be
#   enrolled to create keys requiring user authentication for every use
# - so enrollment is required for the keystore half to be exercised at all, not a nicety for the
# prompt half. Flipping the default inside device-tests-biokey.sh would make the unenrolled answer
# (a real, reportable measurement) unreachable by the ordinary path.
set -euo pipefail
export RUU_BIOMETRIC_ENROLL=1
exec bash "$(dirname "$0")/device-tests-biokey.sh" "$@"
