#!/bin/sh
# Records the prayer times an INDEPENDENT implementation reports, so the app's own computation can
# be held to them. Source: Aladhan API (api.aladhan.com), method 5 = Egyptian General Authority of
# Survey (Fajr 19.5, Isha 17.5), school 0 = Shafi (Asr shadow factor 1). Fetched 2026-12-25.
set -e
OUT=prayer_times.fixture
: > "$OUT"
printf '# source: https://api.aladhan.com/v1/timings/<DD-MM-YYYY>?latitude=<lat>&longitude=<lon>&method=5&school=0&timezonestring=Africa/Cairo\n' >> "$OUT"
printf '# fetched: 2026-12-25, method 5 (Egyptian General Authority of Survey), school 0 (Shafi)\n' >> "$OUT"
printf '# city|lat|lon|date|fajr|sunrise|dhuhr|asr|maghrib|isha\n' >> "$OUT"
fetch() {
  city=$1; lat=$2; lon=$3; date=$4
  d=$(echo "$date" | awk -F- '{print $3"-"$2"-"$1}')
  body=$(curl -sS --max-time 25 "https://api.aladhan.com/v1/timings/$d?latitude=$lat&longitude=$lon&method=5&school=0&timezonestring=Africa/Cairo")
  line=$(printf '%s' "$body" | tr ',' '\n' | grep -E '"(Fajr|Sunrise|Dhuhr|Asr|Maghrib|Isha)"' | sed 's/.*"\([A-Za-z]*\)":"\([0-9:]*\)".*/\1=\2/' | tr '\n' ' ')
  fajr=$(printf '%s' "$line" | sed -n 's/.*Fajr=\([0-9:]*\).*/\1/p')
  sunrise=$(printf '%s' "$line" | sed -n 's/.*Sunrise=\([0-9:]*\).*/\1/p')
  dhuhr=$(printf '%s' "$line" | sed -n 's/.*Dhuhr=\([0-9:]*\).*/\1/p')
  asr=$(printf '%s' "$line" | sed -n 's/.*Asr=\([0-9:]*\).*/\1/p')
  maghrib=$(printf '%s' "$line" | sed -n 's/.*Maghrib=\([0-9:]*\).*/\1/p')
  isha=$(printf '%s' "$line" | sed -n 's/.*Isha=\([0-9:]*\).*/\1/p')
  if [ -z "$fajr" ] || [ -z "$isha" ]; then echo "MISSING $city $date: $body" >&2; exit 1; fi
  printf '%s|%s|%s|%s|%s|%s|%s|%s|%s|%s\n' "$city" "$lat" "$lon" "$date" "$fajr" "$sunrise" "$dhuhr" "$asr" "$maghrib" "$isha" >> "$OUT"
}
for date in 2026-01-15 2026-03-20 2026-04-24 2026-06-21 2026-08-15 2026-10-29 2026-12-25; do
  fetch cairo 30.0444 31.2357 "$date"
  fetch alexandria 31.2001 29.9187 "$date"
  fetch mansoura 31.0409 31.3785 "$date"
  fetch aswan 24.0889 32.8998 "$date"
  fetch matruh 31.3543 27.2373 "$date"
done
wc -l "$OUT"
