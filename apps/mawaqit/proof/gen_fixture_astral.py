#!/usr/bin/env python3
"""A SECOND independent source for the same rows.

api.aladhan.com (the first source) is a prayer-times service; if its implementation shares a mistake
with ours, two sources that share it agree and prove nothing. This one computes the times from
astral's solar position - a different algorithm family (NOAA's) - and finds Asr by bisecting the
sun's own elevation rather than by the hour-angle formula the app uses. So the two sources disagree
with the app in different ways when the app is wrong.

  pip install astral
  python3 gen_fixture_astral.py > prayer_times_astral.fixture

Method: Egyptian General Authority of Survey - Fajr at 19.5 degrees of depression, Isha at 17.5,
Asr at shadow factor 1 (Shafi). Zone Africa/Cairo, so the DST rows are the same two dates.
"""
import datetime
import math
from astral import LocationInfo
from astral.sun import dawn, sunrise, noon, sunset, dusk, elevation

PLACES = [
    ("cairo", 30.0444, 31.2357),
    ("alexandria", 31.2001, 29.9187),
    ("mansoura", 31.0409, 31.3785),
    ("aswan", 24.0889, 32.8998),
    ("matruh", 31.3543, 27.2373),
]
DATES = ["2026-01-15", "2026-03-20", "2026-04-24", "2026-06-21", "2026-08-15", "2026-10-29", "2026-12-25"]
TZ = "Africa/Cairo"


def hm(dt):
    return dt.strftime("%H:%M")


def asr_time(obs, date):
    # The sun's altitude at Asr, from astral's own noon elevation: at solar noon the elevation is
    # 90 - |lat - decl|, so the declination falls out of it and the Asr altitude is
    # atan(1 / (1 + tan(90 - elev_noon))) for shadow factor 1.
    noon_dt = noon(obs, date, tzinfo=TZ)
    elev_noon = elevation(obs, noon_dt)
    shadow_arg = 90.0 - elev_noon
    asr_alt = math.degrees(math.atan(1.0 / (1.0 + math.tan(math.radians(shadow_arg)))))
    lo, hi = noon_dt, sunset(obs, date, tzinfo=TZ)
    for _ in range(60):
        mid = lo + (hi - lo) / 2
        if elevation(obs, mid) > asr_alt:
            lo = mid
        else:
            hi = mid
    return lo


print("# source: astral (NOAA solar position), computed by gen_fixture_astral.py - a second independent")
print("# implementation beside api.aladhan.com. Fajr 19.5 deg, Isha 17.5 deg, Asr shadow factor 1.")
print("# city|lat|lon|date|fajr|sunrise|dhuhr|asr|maghrib|isha")
for name, lat, lon in PLACES:
    for ds in DATES:
        y, m, d = (int(x) for x in ds.split("-"))
        date = datetime.date(y, m, d)
        loc = LocationInfo(name, "EG", TZ, lat, lon)
        obs = loc.observer
        print("|".join([
            name, f"{lat}", f"{lon}", ds,
            hm(dawn(obs, date, depression=19.5, tzinfo=TZ)),
            hm(sunrise(obs, date, tzinfo=TZ)),
            hm(noon(obs, date, tzinfo=TZ)),
            hm(asr_time(obs, date)),
            hm(sunset(obs, date, tzinfo=TZ)),
            hm(dusk(obs, date, depression=17.5, tzinfo=TZ)),
        ]))
