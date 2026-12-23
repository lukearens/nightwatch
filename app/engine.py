"""Night geometry, sky brightness and integration estimates.

The core number is an information rate: SNR squared gained per hour for a
target, given the gear, filter, sky, Moon and altitude at each moment. Dividing
the SNR goal by that rate gives hours needed. Treat hours as good to about a
factor of two: target brightness values are the weakest input.
"""
from __future__ import annotations
import json, math
from datetime import date, datetime, time, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from zoneinfo import ZoneInfo
import numpy as np
import astropy.units as u
from astropy.coordinates import AltAz, EarthLocation, get_body
from astropy.time import Time
from astropy.utils import iers

iers.conf.auto_download = False
iers.conf.auto_max_age = None
iers.conf.iers_degraded_accuracy = "ignore"

TARGETS = json.loads((Path(__file__).parent / "data/targets.json").read_text(encoding="utf-8"))
BY_ID = {t["id"]: i for i, t in enumerate(TARGETS)}
RA = np.array([t["ra"] for t in TARGETS])
DEC = np.array([t["dec"] for t in TARGETS])
STEP_MIN = 10
SNR_GOAL = 20.0          # per resolution element
BIN = 16                 # resolution element: 4x4 pixels
RAYLEIGH = 1.87e-6       # photons/s/cm2/arcsec2 for 1 Rayleigh
NATURAL_SQM = 21.9

DEFAULTS = {
    "active_site": "home",
    "sites": [
        {"id": "home", "name": "Sioux Falls backyard", "lat": 43.5446, "lon": -96.7311, "elev": 440,
         "tz": "America/Chicago", "sqm": 18.0, "bortle": 8, "min_alt": 30, "glow_az": None, "glow": 0, "horizon": [],
         "drive_min": 0, "notes": "", "archived": False},
        {"id": "dark", "name": "Dark site (SW of city)", "lat": 43.36, "lon": -97.05, "elev": 440,
         "tz": "America/Chicago", "sqm": 21.2, "bortle": 4, "min_alt": 25, "glow_az": 50, "glow": 3, "horizon": [],
         "drive_min": None, "notes": "Power available", "archived": False},
    ],
    "active_gear": "main",
    "gears": [
        {"id": "main", "name": "Apertura 75Q + ASI2600MC Air", "scope": "Apertura 75Q", "camera": "ZWO ASI2600MC Air",
         "aperture": 75, "focal": 405, "reducer": 1.0, "obstruction": 0, "pixel": 3.76, "px_w": 6248, "px_h": 4176,
         "read_noise": 1.5, "qe": 80, "ha_pass": 100, "mono": False, "sub_broadband": 120, "sub_dual": 300,
         "dual_name": "L-Ultimate", "dual_bw": 3.0, "gust_limit": 35, "notes": "AM3N, TC40 tripod, EAF, AC power"},
    ],
}
DEFAULTS["gear"] = DEFAULTS["gears"][0]     # the rig in use, always derived from active_gear

def optics(g):
    focal = g["focal"] * g.get("reducer", 1)
    scale = 206.265 * g["pixel"] / focal
    return {"scale": scale, "fov_w": g["px_w"] * scale / 60, "fov_h": g["px_h"] * scale / 60,
            "f_ratio": focal / g["aperture"], "focal": focal}

def live_sites(settings):
    return [s for s in settings["sites"] if not s.get("archived")]

def altaz(ra, dec, lst, lat):
    """Degrees in, degrees out. lst has shape (T,), ra/dec shape (N,)."""
    ha = np.radians(lst[None, :] - np.atleast_1d(ra)[:, None])
    d = np.radians(np.atleast_1d(dec))[:, None]
    p = math.radians(lat)
    alt = np.arcsin(np.clip(np.sin(d) * math.sin(p) + np.cos(d) * math.cos(p) * np.cos(ha), -1, 1))
    az = np.arctan2(-np.cos(d) * np.sin(ha), np.sin(d) * math.cos(p) - np.cos(d) * np.cos(ha) * math.sin(p))
    return np.degrees(alt), np.degrees(az) % 360

def _precess(ra, dec, jyear):
    """J2000 to date, first order. Plenty for altitude and framing."""
    t = jyear - 2000
    r, d = np.radians(ra), np.radians(dec)
    return (ra + t * (3.075 + 1.336 * np.sin(r) * np.tan(d)) * 15 / 3600,
            dec + t * 20.04 * np.cos(r) / 3600)

def night_of(now: datetime, tz: str) -> date:
    """The observing night containing or following this moment. Mornings from 9 am look ahead."""
    loc = now.astimezone(ZoneInfo(tz))
    return loc.date() if loc.hour >= 9 else loc.date() - timedelta(days=1)

@lru_cache(maxsize=128)
def night(lat, lon, elev, tz, day: date, step=STEP_MIN):
    z = ZoneInfo(tz)
    start = datetime.combine(day, time(12), z).astimezone(timezone.utc)
    end = datetime.combine(day + timedelta(days=1), time(12), z).astimezone(timezone.utc)
    n = int((end - start).total_seconds() / 60 / step) + 1
    unix = start.timestamp() + np.arange(n) * step * 60
    t = Time(unix, format="unix")
    loc = EarthLocation(lat=lat * u.deg, lon=lon * u.deg, height=elev * u.m)
    frame = AltAz(obstime=t, location=loc)
    sun_c, moon_c = get_body("sun", t, loc), get_body("moon", t, loc)
    sun, moon = sun_c.transform_to(frame), moon_c.transform_to(frame)
    elong = sun_c.separation(moon_c).deg
    lst = t.sidereal_time("mean", longitude=lon * u.deg).deg
    ra, dec = _precess(RA, DEC, t[0].jyear)
    alt, az = altaz(ra, dec, lst, lat)
    return {"unix": unix, "lst": lst, "sun": sun.alt.deg, "moon_alt": moon.alt.deg, "moon_az": moon.az.deg,
            "phase": 180 - elong, "illum": (1 - np.cos(np.radians(elong))) / 2,
            "moon_ra": moon_c.ra.deg, "alt": alt, "az": az, "jyear": float(t[0].jyear), "step_h": step / 60}

def site_night(site, day):
    return night(site["lat"], site["lon"], site["elev"], site["tz"], day)

def horizon_alt(site, az):
    pts = sorted((float(a) % 360, float(h)) for a, h in site.get("horizon") or [])
    base = np.full_like(az, float(site["min_alt"]))
    if not pts:
        return base
    return np.maximum(base, np.interp(az, [p[0] for p in pts], [p[1] for p in pts], period=360))

def _nl(mag):
    return 34.08 * np.exp(20.7233 - 0.92104 * np.asarray(mag, float))

def _airmass(alt):
    return 1 / np.sqrt(1 - 0.96 * np.cos(np.radians(np.maximum(alt, 0))) ** 2)

def sky_parts(site, ng, moon=True):
    """Natural glow, light pollution and moonlight, in nanoLamberts, shape (N, T)."""
    alt, az = ng["alt"], ng["az"]
    x = _airmass(alt)
    natural = _nl(NATURAL_SQM)
    lp = max(_nl(site["sqm"]) - natural, 0)
    glow = np.ones_like(alt)
    if site.get("glow_az") is not None and site.get("glow"):
        toward = np.maximum(np.cos(np.radians(az - site["glow_az"])), 0)
        glow += site["glow"] * toward * (1 - np.maximum(alt, 0) / 90)
    lp = lp * x ** 0.9 * glow
    m = np.zeros_like(alt)
    if moon:   # Krisciunas and Schaefer 1991
        k = 0.2
        a = np.abs(ng["phase"])
        up = ng["moon_alt"] > 0
        intensity = 10 ** (-0.4 * (3.84 + 0.026 * a + 4e-9 * a ** 4))
        sep = separation(ng)
        scatter = 10 ** 5.36 * (1.06 + np.cos(np.radians(sep)) ** 2) + 10 ** (6.15 - sep / 40)
        m = scatter * intensity * 10 ** (-0.4 * k * _airmass(ng["moon_alt"])) * (1 - 10 ** (-0.4 * k * x)) * up
    return natural * x ** 0.5, lp, m

def separation(ng):
    a, b = np.radians(ng["alt"]), np.radians(ng["moon_alt"])[None, :]
    c = np.sin(a) * np.sin(b) + np.cos(a) * np.cos(b) * np.cos(np.radians(ng["az"] - ng["moon_az"][None, :]))
    return np.degrees(np.arccos(np.clip(c, -1, 1)))

def _photons(nl):
    """Continuum photons/s/cm2/A/arcsec2 from a nanoLambert surface brightness."""
    mag = (20.7233 - np.log(np.maximum(nl, 1e-3) / 34.08)) / 0.92104
    return 1000 * 10 ** (-0.4 * mag)

def rates(gear, parts, alt):
    """Fraction of the SNR goal gained per hour: broadband, Ha and OIII arrays (N, T)."""
    natural, lp, moon = parts
    x = _airmass(alt)
    o = optics(gear)
    collect = math.pi / 4 * (gear["aperture"] / 10) ** 2 * o["scale"] ** 2 * 0.9
    collect *= 1 - (gear.get("obstruction", 0) / 100) ** 2
    collect *= gear.get("qe", 80) / 80          # the QE figures below are for an 80% sensor
    mono, filtered = gear.get("mono", False), bool(gear.get("dual_bw"))
    width = 1700 if mono else 850               # A per pixel: an LRGB average, or one Bayer color
    line_a = gear["dual_bw"] * 10 if filtered else 2800 if mono else 850
    glass = 0.88 if filtered else 1.0
    rn2 = gear["read_noise"] ** 2
    goal = SNR_GOAL ** 2
    sb = np.array([t["sb"] if t["sb"] else 99 for t in TARGETS])[:, None]
    ha = np.array([t["ha"] for t in TARGETS])[:, None]
    o3 = np.array([t["o3"] for t in TARGETS])[:, None]

    sig = 1000 * 10 ** (-0.4 * (sb + 0.2 * (x - 1))) * collect * width * 0.7
    sky = _photons(natural + lp + moon) * collect * width * 0.7
    broad = sig ** 2 * BIN / (sig + sky + rn2 / gear["sub_broadband"]) * 3600 / goal

    # City light is weaker between lamp lines, and moonlight is bluer than sunlight. That only helps behind a filter.
    dim = (0.5, 0.35, 0.6, 0.45, 1.1) if filtered else (1, 1, 1, 1, 1)
    def line(strength, qe, frac, k, lp_f, moon_f, passed=1.0):
        s = strength * RAYLEIGH * collect * glass * qe * passed * 10 ** (-0.4 * k * (x - 1))
        b = _photons(natural * dim[0] + lp * lp_f + moon * moon_f) * collect * glass * qe * line_a * (passed if filtered else 1)
        return s ** 2 * BIN * frac / (s + b + rn2 / gear["sub_dual"]) * 3600 / goal
    # Color sensors see Ha in one pixel of four and OIII in three. Mono sees each in all, but splits its time.
    fh, fo = ((0.5, 0.5) if filtered else (1, 1)) if mono else (0.25, 0.75)
    return (broad, line(ha, 0.6, fh, 0.10, dim[1], dim[2], gear.get("ha_pass", 100) / 100),
            line(o3, 0.6, fo, 0.18, dim[3], dim[4]))

def combine_dual(rha, ro3):
    """The limiting line sets the pace when both lines matter to the picture."""
    out = np.maximum(rha, ro3)
    for i, t in enumerate(TARGETS):
        hi, lo = max(t["ha"], t["o3"]), min(t["ha"], t["o3"])
        if hi and lo >= 0.5 * hi:
            out[i] = np.minimum(rha[i], ro3[i])
        elif hi:
            out[i] = rha[i] if t["ha"] >= t["o3"] else ro3[i]
    return out

def is_dual(t):
    return bool(t["ha"] or t["o3"])

def framing(t, gear):
    o = optics(gear)
    W, H, w, h = o["fov_w"], o["fov_h"], t["w"], t["h"]
    a, b = max(w / W, h / H), max(h / W, w / H)
    fill, turned = (a, False) if a <= b else (b, True)
    score = float(np.interp(math.log10(max(fill, 0.003)),
                            np.log10([0.003, 0.02, 0.05, 0.12, 0.25, 0.4, 1.0, 1.4, 2.2, 4]),
                            [0.05, 0.12, 0.3, 0.55, 0.85, 1, 1, 0.8, 0.55, 0.3]))
    long, short = (h, w) if turned else (w, h)
    pan = lambda s, f: 1 if s <= f * 1.05 else math.ceil((s - f * 0.15) / (f * 0.85))
    px, py = pan(long, W), pan(short, H)
    return {"fill": round(fill, 3), "score": score, "panels": [px, py], "mosaic": px * py > 1}

def _reference_hours(gear, site):
    return _reference(json.dumps(gear, sort_keys=True), site["lat"], site["sqm"])

@lru_cache(maxsize=128)
def _reference(gear_json, lat, sqm):
    """Hours to goal at 60 degrees altitude with no Moon, for comparing sites."""
    gear, site = json.loads(gear_json), {"lat": lat, "sqm": sqm}
    n = len(TARGETS)
    peak = np.minimum(90 - np.abs(site["lat"] - DEC), 60)
    alt = np.maximum(peak, 10)[:, None]
    ng = {"alt": alt, "az": np.full((n, 1), 180.0)}
    broad, rha, ro3 = rates(gear, sky_parts({**site, "glow": 0}, ng, moon=False), alt)
    d = combine_dual(rha, ro3)[:, 0]
    return [float(max(floor_hours(t), 1 / max(d[i] if is_dual(t) else broad[i, 0], 1e-6))) for i, t in enumerate(TARGETS)]

def floor_hours(t):
    return 1.0 if t["kind"] in ("globular", "open cluster") else 2.0

def dark_mask(ng, dual):
    return ng["sun"] < (-14 if dual else -18)

def _runs(mask):
    idx = np.flatnonzero(mask)
    if not len(idx):
        return []
    return [(int(r[0]), int(r[-1])) for r in np.split(idx, np.flatnonzero(np.diff(idx) > 1) + 1)]

def weather_weight(ng, wx):
    if not wx or not wx.get("hours"):
        return None
    h = wx["hours"]
    ts = np.array([x["t"] for x in h], float)
    inside = (ng["unix"] >= ts[0] - 3600) & (ng["unix"] <= ts[-1] + 3600)
    if inside.sum() < len(inside) * 0.5:
        return None
    cloud = np.interp(ng["unix"], ts, [x["cloud"] for x in h])
    return np.clip(1 - cloud / 100, 0, 1)

def evaluate(settings, site, day, wx=None, logged=None, flags=None):
    logged, flags = logged or {}, flags or {}
    gear = settings["gear"]
    ng = site_night(site, day)
    alt, az, dt = ng["alt"], ng["az"], ng["step_h"]
    broad, rha, ro3 = rates(gear, sky_parts(site, ng), alt)
    dual = combine_dual(rha, ro3)
    # Same night without the Moon, to see how much moonlight costs each target
    b0, h0, o0 = rates(gear, sky_parts(site, ng, moon=False), alt)
    dual0 = combine_dual(h0, o0)
    visible = alt >= horizon_alt(site, az)
    sep = separation(ng)
    clear = weather_weight(ng, wx)
    # Let the forecast steer the ranking unless the whole night is a washout
    steer = clear is not None and float((clear * (ng["sun"] < -14)).sum() * dt) >= 1.5
    later = altaz(*_precess(RA, DEC, ng["jyear"]), ng["lst"] + 29.6, site["lat"])[0] >= site["min_alt"]
    refs = {s["id"]: _reference_hours(gear, s) for s in live_sites(settings) + ([site] if site.get("archived") else [])}
    results = []
    for i, t in enumerate(TARGETS):
        d = is_dual(t)
        dark = dark_mask(ng, d and bool(gear["dual_bw"]))
        use = visible[i] & dark
        hours = float(use.sum() * dt)
        rate = dual[i] if d else broad[i]
        ideal = float(((dual0 if d else b0)[i] * use).sum())
        moon_eff = float((rate * use).sum()) / ideal if ideal > 0 else 1.0
        speed = float(rate[use].mean()) if use.any() else 0.0   # before the floor, for comparing sites
        rate = np.minimum(rate, 1 / floor_hours(t))
        frac = float((rate * use).sum() * dt)
        need = hours / frac if frac > 0 else None
        fr = framing(t, gear)
        next_h = float((later[i] & dark).sum() * dt)
        now_h = float(((alt[i] >= site["min_alt"]) & dark).sum() * dt)
        season = "closing" if next_h < now_h * 0.65 else "rising" if next_h > now_h * 1.5 + 0.5 else "steady"
        done_h, flag = logged.get(t["id"], 0), flags.get(t["id"])
        site_eff = min(v[i] for v in refs.values()) / refs[site["id"]][i]
        s_hours = float((use * clear).sum() * dt) if steer else hours
        s_frac = float((rate * use * clear).sum() * dt) if steer else frac
        score = 92 * fr["score"] ** 0.6 * min(1, s_frac) ** 0.35 * (1 if t["show"] else 0.86) * (0.85 if "cluster" in t["kind"] else 1)
        score *= min(1, s_hours / 4) ** 0.4 * moon_eff ** 0.32 * site_eff ** 0.12
        score *= {"closing": 1.08, "rising": 0.93, "steady": 1}[season]
        if flag == "favorite": score *= 1.1
        if flag == "done": score *= 0.35
        elif done_h: score *= 1.12
        runs = _runs(use)
        best = max(runs, key=lambda r: r[1] - r[0]) if runs else None
        peak = int(np.argmax(np.where(dark, alt[i], -99)))
        transit = int(np.argmax(alt[i]))
        moon_up = use & (ng["moon_alt"] > 0)
        results.append({
            **t, "score": round(float(min(score, 100)), 1), "hours": round(hours, 1),
            "clear_hours": round(float((use * clear).sum() * dt), 1) if clear is not None else None,
            "need": round(need, 1) if need else None, "progress": round(frac, 3),
            "filter": gear["dual_name"] if d and gear["dual_bw"] else "No filter", "dual": d,
            "need_ha": _need(rha[i], use), "need_o3": _need(ro3[i], use) if t["o3"] >= 0.12 * t["ha"] else None,
            "moon_eff": round(moon_eff, 2), "speed": round(speed, 5),
            "start": float(ng["unix"][best[0]]) if best else None,
            "end": float(ng["unix"][best[1]] + STEP_MIN * 60) if best else None,
            "peak_alt": round(float(alt[i][peak])), "peak_t": float(ng["unix"][peak]),
            "transit": float(ng["unix"][transit]) if use[transit] else None,
            "moon_sep": round(float(sep[i][use].mean())) if use.any() else None,
            "moon_share": round(float(moon_up.sum() / max(use.sum(), 1)), 2),
            "frame": fr, "season": season, "logged": round(done_h, 1), "flag": flag,
            "ref_hours": {k: round(v[i], 1) for k, v in refs.items()},
            "curve": [round(float(a)) for a in alt[i][::3]],
        })
        results[-1]["why"] = reasons(results[-1], site, settings, float(ng["illum"].mean()))
    results.sort(key=lambda r: -r["score"])
    return results

def _need(rate, use):
    r = float(rate[use].mean()) if use.any() else 0
    return round(1 / r, 1) if r > 1e-4 else None

def reasons(r, site, settings, illum):
    out = []
    f = r["frame"]
    if f["mosaic"]: out.append(f"needs a {f['panels'][0]}x{f['panels'][1]} mosaic")
    elif f["fill"] < 0.08: out.append("tiny in this frame")
    elif f["fill"] >= 0.4: out.append("fills the frame well")
    if r["logged"]: out.append(f"{r['logged']:g} h already logged")
    if r["season"] == "closing": out.append("season is closing")
    if illum > 0.3 and r["moon_share"] > 0.3 and (r["moon_eff"] < 0.75 or r["dual"]):
        ha_led = r["dual"] and r["o3"] < 0.5 * r["ha"]
        out.append("Ha holds up in moonlight" if ha_led and r["moon_eff"] > 0.35 else
                   "moonlight slows the OIII" if r["dual"] and not ha_led else "moonlight slows this one")
    others = [s for s in live_sites(settings) if s["id"] != site["id"]]
    if others:
        s = min(others, key=lambda x: r["ref_hours"][x["id"]])
        gain = r["ref_hours"][site["id"]] / r["ref_hours"][s["id"]]
        if gain >= 3: out.append(f"{gain:.0f}x faster at {s['name'].split(' (')[0]}")
    if r["season"] == "rising": out.append("better next month")
    return out[:3]

def sequence(results, ng, block=None):
    """Lead target plus the best partner for any dark time it leaves open."""
    ok = [r for r in results if r["hours"] >= 1.5 and r["flag"] not in ("hidden", "done")]
    if not ok: return []
    dark = _runs(ng["sun"] < -14)
    if not dark: return []
    a, b = float(ng["unix"][dark[0][0]]), float(ng["unix"][dark[0][1]])
    if block and block[1] - block[0] >= 5400:   # stay inside the clear stretch
        a, b = max(a, block[0] - 1800), min(b, block[1] + 1800)
    ok = [r for r in ok if min(b, r["end"]) - max(a, r["start"]) >= 5400]
    if not ok: return []
    lead = ok[0]
    ls, le = max(a, lead["start"]), min(b, lead["end"])
    out = [(lead["id"], ls, le)]
    for lo, hi in ((a, ls), (le, b)):
        if hi - lo < 1.5 * 3600: continue
        best, val = None, 0
        for r in ok[1:]:
            s, e = max(lo, r["start"]), min(hi, r["end"])
            v = r["score"] * min(1, max(0, e - s) / (hi - lo))
            if e - s >= 5400 and v > val: best, val = (r["id"], s, e), v
        if best: out.append(best)
    return [{"id": i, "start": s, "end": e} for i, s, e in sorted(out, key=lambda q: q[1])]

def events(ng):
    """Sunset, darkness, dawn and Moon crossings, interpolated between samples."""
    x, out = ng["unix"], {}
    def cross(y, level, rising):
        s = y - level
        for i in range(len(s) - 1):
            if (s[i] < 0 <= s[i + 1]) if rising else (s[i] >= 0 > s[i + 1]):
                return float(x[i] + (x[i + 1] - x[i]) * -s[i] / (s[i + 1] - s[i]))
        return None
    for name, lvl, up in (("sunset", -0.83, False), ("sunrise", -0.83, True), ("dark_start", -18, False), ("dark_end", -18, True)):
        out[name] = cross(ng["sun"], lvl, up)
    out["moonrise"] = cross(ng["moon_alt"], -0.83, True)
    out["moonset"] = cross(ng["moon_alt"], -0.83, False)
    dark = ng["sun"] < -18
    mid = len(ng["sun"]) // 2
    out["illum"] = round(float(ng["illum"][mid]), 3)
    out["waxing"] = bool(ng["illum"][-1] > ng["illum"][0])
    out["dark_hours"] = round(float(dark.sum() * ng["step_h"]), 1)
    out["moonless_hours"] = round(float((dark & (ng["moon_alt"] < 0)).sum() * ng["step_h"]), 1)
    return out

@lru_cache(maxsize=8)
def _year(lat, lon, elev, tz, year):
    return [night(lat, lon, elev, tz, date(year, m, 15), 30) for m in range(1, 13)]

def months(site, idx, year):
    """Usable hours per night in the middle of each month, ignoring the Moon."""
    dual = is_dual(TARGETS[idx])
    out = []
    for ng in _year(site["lat"], site["lon"], site["elev"], site["tz"], year):
        ok = (ng["alt"][idx] >= horizon_alt(site, ng["az"][idx])) & dark_mask(ng, dual)
        out.append(round(float(ok.sum() * ng["step_h"]), 1))
    return out

def speed_gain(results, base):
    """How much faster this site gathers signal than the base site tonight, as medians over good targets."""
    ref = {r["id"]: r["speed"] for r in base if r["hours"] >= 1}
    pairs = [(r["dual"], r["speed"] / ref[r["id"]]) for r in results if r["hours"] >= 1 and ref.get(r["id"])]
    med = lambda v: round(float(np.median(v[:12])), 2) if v else None
    return {"all": med([g for _, g in pairs]), "dual": med([g for d, g in pairs if d]), "broad": med([g for d, g in pairs if not d])}

def seasons(site, year):
    """Usable dark hours per night for every target in each month, ignoring the Moon."""
    dual = np.array([is_dual(t) for t in TARGETS])[:, None]
    cols = []
    for ng in _year(site["lat"], site["lon"], site["elev"], site["tz"], year):
        dark = np.where(dual, dark_mask(ng, True)[None, :], dark_mask(ng, False)[None, :])
        cols.append(((ng["alt"] >= horizon_alt(site, ng["az"])) & dark).sum(axis=1) * ng["step_h"])
    grid = np.stack(cols, axis=1)
    return {t["id"]: [round(float(v), 1) for v in grid[i]] for i, t in enumerate(TARGETS)}
