"""Night geometry, sky brightness and integration estimates.

The core number is an information rate: SNR squared gained per hour for a
target, given the gear, filter, sky, Moon and altitude at each moment. Dividing
the SNR goal by that rate gives hours needed. Treat hours as good to about a
factor of two: target brightness values are the weakest input.
"""
from __future__ import annotations
import itertools, json, math
from datetime import date, datetime, time, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from zoneinfo import ZoneInfo
import numpy as np
import astropy.units as u
from astropy.coordinates import AltAz, EarthLocation, get_body
from astropy.time import Time
from astropy.utils import iers
from . import kit, weather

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
    "kit": kit.DEFAULT_KIT, "rigs": [kit.DEFAULT_RIG], "active_rig": "main",
}
DEFAULTS["gear"] = kit.resolve(kit.DEFAULT_KIT, kit.DEFAULT_RIG)     # the rig in use, always derived from active_rig

def optics(g):
    focal = g["focal"] * g.get("reducer", 1)
    angle = lambda px: 120 * math.degrees(math.atan(px * g["pixel"] / 2000 / focal))      # arcmin, right for wide lenses too
    return {"scale": 206.265 * g["pixel"] / focal, "fov_w": angle(g["px_w"]), "fov_h": angle(g["px_h"]),
            "f_ratio": focal / g["aperture"], "focal": focal}

def filter_pass(f_ratio, bw, wave=656.3):
    """Share of a line that still gets through. Steep rays in a fast beam shift the band toward blue."""
    if not bw: return 1.0
    edge = wave * (1 - math.sqrt(1 - (math.sin(math.atan(0.5 / f_ratio)) / 2) ** 2))     # nm at the rim of the beam, index 2
    return min(1.0, bw / 2 / edge)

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
    """The observing night containing or following this moment. Mornings from 6 am look ahead."""
    loc = now.astimezone(ZoneInfo(tz))
    return loc.date() if loc.hour >= 6 else loc.date() - timedelta(days=1)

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
    return {"unix": unix, "lst": lst, "sun": sun.alt.deg, "sun_az": sun.az.deg, "moon_alt": moon.alt.deg, "moon_az": moon.az.deg,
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

def rates(gear, filt, parts, alt):
    """Fraction of the SNR goal gained per hour through one filter: broadband, Ha and OIII arrays (N, T)."""
    natural, lp, moon = parts
    x = _airmass(alt)
    o = optics(gear)
    collect = math.pi / 4 * (gear["aperture"] / 10) ** 2 * o["scale"] ** 2 * 0.9
    collect *= 1 - (gear.get("obstruction", 0) / 100) ** 2
    collect *= gear.get("qe", 80) / 80          # the QE figures below are for an 80% sensor
    mono, bw = gear.get("mono", False), filt["bw"]
    line_a = bw * 10 if bw else 2800 if mono else 850
    width = line_a if bw else 1700 if mono else 850      # A per pixel: an LRGB average, one Bayer color, or the filter's band
    glass = 0.88 if bw else 1.0
    rn2 = gear["read_noise"] ** 2 / filt["sub"]
    goal = SNR_GOAL ** 2
    sb = np.array([t["sb"] if t["sb"] else 99 for t in TARGETS])[:, None]
    ha = np.array([t["ha"] for t in TARGETS])[:, None]
    o3 = np.array([t["o3"] for t in TARGETS])[:, None]

    # City light is weaker between lamp lines, and moonlight is bluer than sunlight. That only helps behind a filter.
    dim = (0.5, 0.35, 0.6, 0.45, 1.1) if bw else (1, 1, 1, 1, 1)
    sig = 1000 * 10 ** (-0.4 * (sb + 0.2 * (x - 1))) * collect * width * 0.7 * glass
    sky = _photons(natural * dim[0] + lp * (dim[1] + dim[3]) / 2 + moon * (dim[2] + dim[4]) / 2) * collect * width * 0.7 * glass
    broad = sig ** 2 * BIN / (sig + sky + rn2) * 3600 / goal

    def line(strength, qe, frac, k, lp_f, moon_f, wave, passed=1.0):
        s = strength * RAYLEIGH * collect * glass * qe * passed * filter_pass(o["f_ratio"], bw, wave) * 10 ** (-0.4 * k * (x - 1))
        b = _photons(natural * dim[0] + lp * lp_f + moon * moon_f) * collect * glass * qe * line_a * (passed if bw else 1)
        return s ** 2 * BIN * frac / (s + b + rn2) * 3600 / goal
    # Color sensors see Ha in one pixel of four and OIII in three. Mono sees each in all, but splits its time.
    fh, fo = ((0.5, 0.5) if bw else (1, 1)) if mono else (0.25, 0.75)
    return (broad, line(ha, 0.6, fh, 0.10, dim[1], dim[2], 656.3, gear.get("ha_pass", 100) / 100),
            line(o3, 0.6, fo, 0.18, dim[3], dim[4], 500.7))

DUAL = np.array([bool(t["ha"] or t["o3"]) for t in TARGETS])[:, None]

def target_rates(gear, filt, parts, alt):
    """The rate that matters for each target, with the Ha and OIII rates behind it."""
    broad, rha, ro3 = rates(gear, filt, parts, alt)
    return np.where(DUAL, combine_dual(rha, ro3), broad), rha, ro3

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

TINY = 0.08              # smaller than this share of the frame is not worth a night with this rig

def framing(t, gear):
    o = optics(gear)
    W, H, w, h = o["fov_w"], o["fov_h"], t["w"], t["h"]
    def cover(angle):
        """How much of the frame the target's oval spans, with the long side of the sensor at this position angle."""
        d = math.radians(angle - t["pa"]); c, s = math.cos(d), math.sin(d)
        return math.hypot(w * c, h * s), math.hypot(w * s, h * c)
    tight = lambda angle: max(cover(angle)[0] / W, cover(angle)[1] / H)
    pan = lambda s, f: 1 if s <= f * 1.05 else math.ceil((s - f * 0.15) / (f * 0.85))
    panels = lambda angle: (pan(cover(angle)[0], W), pan(cover(angle)[1], H))
    along, turns = round(t["pa"] / 5) * 5 % 180, range(0, 180, 5)
    best = min(turns, key=tight)
    # An odd angle is a chore to set by hand, so try level, then upright, then square with the target
    if tight(best) <= 1.05:
        # With a rotator any angle is easy, so level and upright only win when the target is small in the frame.
        easy = 0.5 if gear.get("rotator") else 0.8
        limits = ((90, easy), (0, easy), (along, min(0.95, tight(90))))
        angle = next((a for a, most in limits if tight(a) <= max(most, tight(best) * 1.08)), best)
    else:       # too big for one frame, so save panels
        best = min(turns, key=lambda a: (math.prod(panels(a)), tight(a)))
        angle = next((a for a in (90, 0, along) if math.prod(panels(a)) == math.prod(panels(best))), best)
        if math.prod(panels(angle)) > 6: angle = 90     # a job for a shorter lens, whatever the angle
    fill, (px, py) = tight(angle), panels(angle)
    tall = angle < 45 or angle > 135
    up = (angle - 180 if angle > 135 else angle) if tall else angle - 90      # position angle of the top of the picture
    score = float(np.interp(math.log10(max(fill, 0.003)),
                            np.log10([0.003, 0.02, 0.05, TINY, 0.12, 0.25, 0.4, 1.0, 1.4, 2.2, 4, 7]),
                            [0.005, 0.03, 0.12, 0.35, 0.55, 0.85, 1, 1, 0.8, 0.55, 0.3, 0]))
    return {"fill": round(fill, 3), "score": score, "panels": [px, py], "mosaic": px * py > 1,
            "angle": angle, "tall": tall, "up": up, "level_fill": round(tight(90), 3)}

NEARBY_DEG = 8           # how close a similar target has to be to count as nearby
FRAME_BONUS, NEARBY_BONUS = 0.10, 0.05      # the most that neighbors can add to a score

def _offset(a, b):
    """How far b is from a, in arcmin east and north."""
    east = ((b["ra"] - a["ra"] + 180) % 360 - 180) * math.cos(math.radians((a["dec"] + b["dec"]) / 2))
    return east * 60, (b["dec"] - a["dec"]) * 60

def _turned(dx, dy, angle):
    """The same offset, along and across a line at this position angle."""
    s, c = math.sin(math.radians(angle)), math.cos(math.radians(angle))
    return dx * s + dy * c, dx * c - dy * s

def _part_of(a, b):
    """Is a just a piece of the bigger b, like the Fish Head in the Heart? A different kind of light is its own target."""
    if is_dual(a) != is_dual(b) or a["w"] * a["h"] > b["w"] * b["h"]: return False
    u, v = _turned(*_offset(b, a), b["pa"])
    small = a["w"] * a["h"] < 0.1 * b["w"] * b["h"]
    edge = math.sqrt(a["w"] * a["h"]) if small else 0       # something small that touches the edge is a piece too
    return (2 * u / (b["w"] + edge)) ** 2 + (2 * v / (b["h"] + edge)) ** 2 <= 1

def _family(t):
    return "nebula" if t["kind"] in ("emission", "reflection", "dark", "snr", "planetary") else "cluster" if t["kind"] in ("open cluster", "globular") else t["kind"]

def _pairs():
    """Every two targets close enough to be neighbors, worked out once."""
    ra, dec = np.radians(RA), np.radians(DEC)
    cos = np.sin(dec)[:, None] * np.sin(dec) + np.cos(dec)[:, None] * np.cos(dec) * np.cos(ra[:, None] - ra)
    sep = np.degrees(np.arccos(np.clip(cos, -1, 1)))
    return {t["id"]: [(TARGETS[j]["id"], float(sep[i, j])) for j in np.argsort(sep[i]) if j != i and sep[i, j] <= 20
                      and not _part_of(t, TARGETS[j]) and not _part_of(TARGETS[j], t)] for i, t in enumerate(TARGETS)}
PAIRS = _pairs()
WHOLES = {t["id"]: [b["id"] for b in TARGETS if b is not t and _part_of(t, b)] for t in TARGETS}

def share_frame(t, others, gear, angle):
    """The ones, taken in order, that all fit in one picture with t, with the camera at this angle."""
    o, kept = optics(gear), []
    def box(x):
        d = math.radians(angle - x["pa"]); mid = _turned(*_offset(t, x), angle)
        half = math.hypot(x["w"] * math.cos(d), x["h"] * math.sin(d)) / 2, math.hypot(x["w"] * math.sin(d), x["h"] * math.cos(d)) / 2
        return [(m - q, m + q) for m, q in zip(mid, half)]
    room = box(t)
    for x in others:
        grown = [(min(a, c), max(b, d)) for (a, b), (c, d) in zip(room, box(x))]
        if all(b - a <= side for (a, b), side in zip(grown, (o["fov_w"], o["fov_h"]))): room = grown; kept.append(x["id"])
    return kept

def add_neighbors(results, gear):
    """A nudge for targets with good company: others in the same picture, then similar ones close by.
    Only neighbors that suit the filters in use and are up tonight count, by how well they score on their own."""
    rows = {r["id"]: r for r in results}
    base = {r["id"]: r["score"] for r in results if r["fits_filter"] and r["hours"] >= 1 and r["score"] >= 15 and r["flag"] not in ("done", "hidden") and not r["frame"]["mosaic"]}
    for r in results:
        r["neighbors"] = []
        if not r["fits_filter"] or not r["score"]: continue
        near = {i: sep for i, sep in PAIRS[r["id"]] if i in base}
        near = {i: sep for i, sep in near.items() if not any(w in near for w in WHOLES[i])}     # count the Heart, not the Heart and its Fish Head
        order = sorted(near, key=lambda i: -base[i])
        frames = [] if r["frame"]["mosaic"] else [share_frame(r, [rows[i] for i in order], gear, a) for a in dict.fromkeys((r["frame"]["angle"], 90, 0))]
        inside = max(frames, key=lambda ids: sum(base[i] for i in ids), default=[])
        close = [i for i in order if i not in inside and near[i] <= NEARBY_DEG and _family(r) == _family(rows[i])]
        extra = FRAME_BONUS * min(1, sum(base[i] for i in inside) / 60) + NEARBY_BONUS * min(1, sum(base[i] for i in close) / 100)
        r["score"] = round(min(100, r["score"] * (1 + extra)), 1)
        r["neighbors"] = [{"id": i, "same_frame": True} for i in inside[:3]] + [{"id": i, "same_frame": False} for i in close[:3]]

PHYSICS = ("aperture", "focal", "reducer", "obstruction", *kit.SPEC)

def _reference_hours(gear, filt, site):
    return _reference(tuple(gear.get(k) for k in PHYSICS), filt["bw"], filt["sub"], site["lat"], site["sqm"])

@lru_cache(maxsize=512)
def _reference(physics, bw, sub, lat, sqm):
    """Hours to goal at 60 degrees altitude with no Moon, for comparing sites and filters."""
    gear, site = dict(zip(PHYSICS, physics)), {"lat": lat, "sqm": sqm, "glow": 0}
    n = len(TARGETS)
    alt = np.maximum(np.minimum(90 - np.abs(lat - DEC), 60), 10)[:, None]
    ng = {"alt": alt, "az": np.full((n, 1), 180.0)}
    r = target_rates(gear, {"bw": bw, "sub": sub}, sky_parts(site, ng, moon=False), alt)[0][:, 0]
    return np.array([max(floor_hours(t), 1 / max(r[i], 1e-6)) for i, t in enumerate(TARGETS)])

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

def moon_glare(ng):
    """How much the Moon spoils broadband at each moment, 0 to 1. Nothing below 35% lit, full strength from 90%."""
    lit, high = np.clip((ng["illum"] - .35) / .55, 0, 1), np.clip(ng["moon_alt"] / 20, 0, 1)
    return lit * high

# Share of the score lost under a full Moon without a narrow filter. Signal math alone misses gradients and washed
# out color, above all in a city where the sky is bright anyway. Star clusters cope better.
MOON_COST, MOON_COST_CLUSTER = .45, .25

# A target suits a filter if it takes at most this many times longer than with the best filter the rig has
FILTER_SLACK = 2.5

def rise_set(above, unix, at):
    """When a target clears this site's horizon and drops behind it again, around step `at`. None at either end means it was
    already up at noon, or still is at the next noon."""
    p, q = next(r for r in _runs(above >= 0) if r[0] <= at <= r[1])
    cross = lambda i: float(unix[i] + (unix[i + 1] - unix[i]) * above[i] / (above[i] - above[i + 1]))
    return cross(p - 1) if p else None, cross(q) if q < len(above) - 1 else None

def evaluate(settings, site, day, wx=None, logged=None, flags=None):
    logged, flags = logged or {}, flags or {}
    gear = settings["gear"]
    ng = site_night(site, day)
    alt, az, dt = ng["alt"], ng["az"], ng["step_h"]
    # Every filter on the rig, each with the same night without the Moon to see what moonlight costs
    lit, unlit = sky_parts(site, ng), sky_parts(site, ng, moon=False)
    passes = [(f, *target_rates(gear, f, lit, alt), target_rates(gear, f, unlit, alt)[0]) for f in gear["filters"]]
    above = alt - horizon_alt(site, az)
    visible = above >= 0
    sep, glare = separation(ng), moon_glare(ng)
    clear = weather_weight(ng, wx)
    spans = weather.clear_spans(wx, events(ng), gear["gust_limit"])      # the same clear hours the summary counts
    ts = ng["unix"]
    # Let the forecast steer the ranking unless the whole night is a washout
    steer = clear is not None and float((clear * (ng["sun"] < -14)).sum() * dt) >= 1.5
    later = altaz(*_precess(RA, DEC, ng["jyear"]), ng["lst"] + 29.6, site["lat"])[0] >= site["min_alt"]
    everywhere = live_sites(settings) + ([site] if site.get("archived") else [])
    by_filter = {f["id"]: {s["id"]: _reference_hours(gear, f, s) for s in everywhere} for f in gear["filters"]}
    on = [f["id"] for f in gear["filters"] if f["on"]]
    # Which filters to plan each target with. If the ones in use do not suit it, plan it with whatever would.
    fits, pool = [], []
    for i, t in enumerate(TARGETS):
        works = [f["id"] for f in gear["filters"] if is_dual(t) or not f["bw"]]
        ref = lambda f: by_filter[f][site["id"]][i]
        ready = [f for f in on if f in works]
        fits.append(bool(ready and min(map(ref, ready)) <= FILTER_SLACK * min(map(ref, works))))
        pool.append(ready if fits[-1] else works or [f["id"] for f in gear["filters"]])
    refs = {s["id"]: np.array([min(by_filter[f][s["id"]][i] for f in p) for i, p in enumerate(pool)]) for s in everywhere}
    order = {f["id"]: n for n, f in enumerate(gear["filters"])}
    results = []
    for i, t in enumerate(TARGETS):
        d = is_dual(t)
        # Pick the filter that gets furthest tonight. Ties go to the one that is quicker in good conditions.
        options = []
        for f, total, r_ha, r_o3, clean in passes:
            f_dark = dark_mask(ng, d and bool(f["bw"]))
            f_use = visible[i] & f_dark
            got = float((np.minimum(total[i], 1 / floor_hours(t)) * f_use).sum() * dt)
            options.append((got, -float(by_filter[f["id"]][site["id"]][i]), f, total, r_ha, r_o3, clean, f_dark, f_use))
        _, _, filt, total, rha, ro3, clean, dark, use = max((o for o in options if o[2]["id"] in pool[i]), key=lambda o: (round(o[0], 4), o[1], -order[o[2]["id"]]))
        hours = float(use.sum() * dt)
        rate = total[i]
        ideal = float((clean[i] * use).sum())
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
        site_eff = float(min(v[i] for v in refs.values()) / refs[site["id"]][i])
        s_hours = float((use * clear).sum() * dt) if steer else hours
        s_frac = float((rate * use * clear).sum() * dt) if steer else frac
        score = 92 * fr["score"] ** 0.6 * min(1, s_frac) ** 0.35 * (1 if t["show"] else 0.86) * (0.85 if "cluster" in t["kind"] else 1)
        score *= min(1, s_hours / 4) ** 0.4 * moon_eff ** 0.32 * site_eff ** 0.12
        weight = use * clear if steer else use
        glow = float((weight * glare).sum() / weight.sum()) if weight.sum() > 0 and not filt["bw"] else 0.0
        score *= 1 - (MOON_COST_CLUSTER if "cluster" in t["kind"] or t["kind"] == "globular" else MOON_COST) * glow
        score *= {"closing": 1.08, "rising": 0.93, "steady": 1}[season]
        if flag == "favorite": score *= 1.1
        if flag == "done": score *= 0.35
        elif done_h: score *= 1.12
        runs = _runs(use)
        best = max(runs, key=lambda r: r[1] - r[0]) if runs else None
        rise, sets = rise_set(above[i], ts, best[0]) if best else (None, None)
        peak = int(np.argmax(np.where(dark, alt[i], -99)))
        transit = int(np.argmax(alt[i]))
        moon_up = use & (ng["moon_alt"] > 0)
        results.append({
            **t, "score": round(float(min(score, 100)), 1), "hours": round(hours, 1),
            "clear_hours": round(weather.overlap([(ts[p], ts[q] + STEP_MIN * 60) for p, q in _runs(visible[i])], spans), 1) if clear is not None else None,
            "need": round(need, 1) if need else None, "progress": round(frac, 3),
            "filter": filt["name"], "filter_id": filt["id"], "fits_filter": fits[i], "dual": d,
            "filters": [{"id": o[2]["id"], "need": round(float(o[8].sum() * dt) / o[0], 1) if o[0] > 1e-4 else None, "ref": round(-o[1], 1)} for o in options],
            "need_ha": _need(rha[i], use), "need_o3": _need(ro3[i], use) if t["o3"] >= 0.12 * t["ha"] else None,
            "moon_eff": round(moon_eff, 2), "moon_glow": round(glow, 2), "speed": round(speed, 5),
            "start": float(ng["unix"][best[0]]) if best else None,
            "end": float(ng["unix"][best[1]] + STEP_MIN * 60) if best else None,
            "rise": rise, "set": sets,
            "peak_alt": round(float(alt[i][peak])), "peak_t": float(ng["unix"][peak]),
            "transit": float(ng["unix"][transit]) if use[transit] else None,
            "moon_sep": round(float(sep[i][use].mean())) if use.any() else None,
            "moon_share": round(float(moon_up.sum() / max(use.sum(), 1)), 2),
            "frame": fr, "season": season, "logged": round(done_h, 1), "flag": flag,
            "ref_hours": {k: round(float(v[i]), 1) for k, v in refs.items()},
            "curve": [round(float(a)) for a in alt[i][::3]],
        })
        results[-1]["why"] = reasons(results[-1], site, settings, float(ng["illum"].mean()))
    add_neighbors(results, gear)
    results.sort(key=lambda r: -r["score"])
    return results

def _need(rate, use):
    r = float(rate[use].mean()) if use.any() else 0
    return round(1 / r, 1) if r > 1e-4 else None

def reasons(r, site, settings, illum):
    out = []
    f = r["frame"]
    if not r["fits_filter"]: out.append("better without a filter" if not r["dual"] or r["filter_id"] == "none" else f"needs the {r['filter']}")
    if f["score"] == 0: out.append("far bigger than this frame")
    elif f["mosaic"]: out.append(f"needs a {f['panels'][0]}x{f['panels'][1]} mosaic")
    elif f["fill"] < TINY: out.append("tiny in this frame")
    elif f["fill"] >= 0.4: out.append("fills the frame well")
    if r["logged"]: out.append(f"{r['logged']:g} h already logged")
    if r["season"] == "closing": out.append("season is closing")
    if r["moon_glow"] >= 0.4: out.append("bright Moon hurts broadband")
    elif illum > 0.3 and r["moon_share"] > 0.3 and (r["moon_eff"] < 0.75 or r["dual"]):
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

def big_enough(rows):
    """Leave out what is tiny in this frame, unless that is all there is, as with a very wide lens. The owner can still pick those."""
    return [r for r in rows if r["frame"].get("fill", 1) >= TINY] or rows

def _openings(results, ng, block):
    """The stretch of night worth planning, and the targets with at least 90 minutes in it, best first."""
    dark = _runs(ng["sun"] < -14)
    if not dark: return 0, 0, []
    a, b = float(ng["unix"][dark[0][0]]), float(ng["unix"][dark[0][1]])
    if block and block[1] - block[0] >= 5400:   # stay inside the clear stretch
        a, b = max(a, block[0] - 1800), min(b, block[1] + 1800)
    return a, b, big_enough([r for r in results if r["fits_filter"] and r["hours"] >= 1.5 and r["flag"] not in ("hidden", "done")
                  and min(b, r["end"]) - max(a, r["start"]) >= 5400])

NEAR_PICK = 1.25         # how much a neighbor of one of the owner's picks gains when filling the rest of the night

def _near(results, picks):
    """Neighbors of the picked targets."""
    return {n["id"] for r in results if r["id"] in picks for n in r.get("neighbors", [])} - set(picks)

def share_night(rows, ng, a, b):
    """Split the night between the picked targets. Each gets one stretch while it is well placed, highest hours first,
    and no one is starved. Returns (id, start, end), leaving out any that cannot get half an hour."""
    dark = ng["unix"][ng["sun"] < -14]
    if not len(dark): return []
    step, least = STEP_MIN * 60, 3
    spans = {}
    for r in rows:
        if not r["start"]: continue
        for lo, hi in ((a, b), (float(dark[0]), float(dark[-1]))):      # outside the clear stretch only if there is no other time for it
            s, e = max(lo, r["start"]), min(hi, r["end"])
            if e - s >= least * step: spans[r["id"]] = (s, e); break
    rows = [r for r in rows if r["id"] in spans]
    if not rows: return []
    t0 = min(s for s, _ in spans.values()); n = int(round((max(e for _, e in spans.values()) - t0) / step))
    at = t0 + (np.arange(n) + 0.5) * step
    total, window = {}, {}
    for r in rows:
        alt = np.interp(at, ng["unix"][::3][:len(r["curve"])], r["curve"])
        total[r["id"]] = np.concatenate([[0], np.cumsum(np.sin(np.radians(np.maximum(alt, 1))) ** 2)])
        window[r["id"]] = tuple(int(round((x - t0) / step)) for x in spans[r["id"]])
    def best(order):
        """The best split for targets shot in this order. Logs make a fair split beat a greedy one."""
        value, back = np.zeros(n + 1), []
        for r in order:
            q, (s, e) = total[r["id"]], window[r["id"]]
            new, how = value - 20.0, [None] * (n + 1)        # leaving one out costs more than any split
            for t in range(1, n + 1):
                if s + least <= t <= e:
                    v = value[s:t - least + 1] + np.log(q[t] - q[s:t - least + 1]); k = int(np.argmax(v))
                    if v[k] > new[t]: new[t], how[t] = v[k], (s + k, t)
                if new[t - 1] > new[t]: new[t], how[t] = new[t - 1], "wait"
            value = new; back.append(how)
        out, t = [], n
        for r, how in zip(reversed(order), reversed(back)):
            while how[t] == "wait": t -= 1
            if how[t]: out.append((r["id"], t0 + how[t][0] * step, t0 + how[t][1] * step)); t = how[t][0]
        return float(value[n]), out[::-1]
    by_time = sorted(rows, key=lambda r: (sum(spans[r["id"]]), r["peak_t"]))
    return max((best(list(o)) for o in (itertools.permutations(by_time) if len(rows) <= 4 else [by_time])), key=lambda x: x[0])[1]

def alternates(results, ng, seq, block=None, limit=3, picks=()):
    """The next best targets for the same hours, each with the time it is well placed. Neighbors of the owner's picks come first."""
    a, b, ok = _openings(results, ng, block)
    taken, near = {s["id"] for s in seq} | set(picks), _near(results, picks)
    floor = max((r["score"] for r in ok), default=0) * 0.5
    good = [r for r in ok if r["id"] not in taken and (r["score"] >= floor or r["id"] in near)]
    return [{"id": r["id"], "near": r["id"] in near, "start": max(a, r["start"]), "end": min(b, r["end"])} for r in sorted(good, key=lambda r: r["id"] not in near)][:limit]

def sequence(results, ng, block=None, rotator=False, picks=()):
    """The run for the night: the owner's picks, or else the best target, plus the best partner for any dark time left open.
    Suggestions always suit the filters in use. Without a rotator, partners at the lead's camera angle are preferred."""
    a, b, ok = _openings(results, ng, block)
    rows = {r["id"]: r for r in results}
    out = share_night([r for r in results if r["id"] in picks], ng, a, b) if picks else []
    if not out:
        if not ok: return []
        out = [(ok[0]["id"], max(a, ok[0]["start"]), min(b, ok[0]["end"]))]
    lead, near = max((rows[i] for i, _, _ in out), key=lambda r: r["score"]), _near(results, picks)
    def turned(r, other=lead):      # would the camera need turning by hand between these two?
        gap = abs(r["frame"]["angle"] - other["frame"]["angle"]) % 180
        return min(gap, 180 - gap) > 10
    edges = [a] + [x for _, s, e in out for x in (s, e)] + [b]
    for lo, hi in list(zip(edges[::2], edges[1::2])):
        if hi - lo < 1.5 * 3600: continue
        best, val, used = None, 0, {i for i, _, _ in out} | set(picks)
        for r in ok:
            if r["id"] in used: continue
            s, e = max(lo, r["start"]), min(hi, r["end"])
            v = r["score"] * min(1, max(0, e - s) / (hi - lo)) * (1 if rotator or not turned(r) else 0.5) * (NEAR_PICK if r["id"] in near else 1)
            if e - s >= 5400 and v > val: best, val = (r["id"], s, e), v
        if best: out.append(best)
    top = ok[0]["id"] if ok else None
    out.sort(key=lambda q: q[1])
    # "from" and "to" are the whole time it is well placed, which the timeline draws behind its slot
    return [{"id": i, "prime": i == top, "pick": i in picks, "near": i in near, "start": s, "end": e, "from": min(s, max(a, rows[i]["start"])),
             "to": max(e, min(b, rows[i]["end"])), "turn": not rotator and k > 0 and turned(rows[i], rows[out[k - 1][0]])} for k, (i, s, e) in enumerate(out)]

# Polar alignment by plate solving: a short exposure has to show enough stars against the twilight
POLAR_SUBS, POLAR_STARS, POLAR_SNR = (2, 10), 20, 10     # seconds (the longer one only if it is needed), stars in the frame, and how far each stands above the noise
POLAR_FULL = 10000                                  # electrons of sky per pixel that start to wash the frame out
STARS = ((6, 7, 8, 9, 10, 11, 12, 13, 14, 15), (4800, 14000, 42000, 121000, 340000, 927000, 2.46e6, 6.29e6, 1.55e7, 3.69e7))    # whole sky, brighter than each magnitude

def twilight_sky(sun):
    """Twilight brightness overhead in V magnitudes per square arcsecond, for a Sun 5 to 15 degrees down (Patat et al. 2006)."""
    z = -sun - 5
    return 11.84 + 1.518 * z - 0.057 * z * z

def polar_sun(gear, sqm):
    """How far down the Sun must be before this rig can see enough stars to polar align, or None if it never can."""
    o = optics(gear)
    field = o["fov_w"] * o["fov_h"] / 3600
    faint = float(np.interp(math.log10(POLAR_STARS * 41253 / field), np.log10(STARS[1]), STARS[0])) + 0.25      # air dims them a little
    on = [f["bw"] for f in gear["filters"] if f["on"]] or [None]
    bw = None if None in on else max(on)
    width = bw * 10 * 0.88 if bw else 2800 if gear.get("mono") else 850         # as in rates()
    gather = 1000 * width * math.pi / 4 * (gear["aperture"] / 10) ** 2 * (1 - (gear.get("obstruction", 0) / 100) ** 2) * 0.9 * 0.7 * gear.get("qe", 80) / 80
    pixels = max(4, (6 / o["scale"]) ** 2)
    for sub, sun in ((s, x) for s in POLAR_SUBS for x in np.arange(-5, -15.01, -0.1)):
        star, sky = sub * gather * 10 ** (-0.4 * faint), sub * gather * o["scale"] ** 2 * (10 ** (-0.4 * twilight_sky(sun)) + 10 ** (-0.4 * sqm))
        if sky < POLAR_FULL and star / math.sqrt(star + pixels * (sky + gear["read_noise"] ** 2)) >= POLAR_SNR: return round(float(sun), 1)
    return None

def polar_align(ng, gear, site):
    sun = polar_sun(gear, site["sqm"])
    return None if sun is None else _cross(ng["unix"], ng["sun"], sun, False)

def _cross(x, y, level, rising):
    """When a curve passes a level, interpolated between samples."""
    s = y - level
    for i in range(len(s) - 1):
        if (s[i] < 0 <= s[i + 1]) if rising else (s[i] >= 0 > s[i + 1]):
            return float(x[i] + (x[i + 1] - x[i]) * -s[i] / (s[i + 1] - s[i]))
    return None

def events(ng):
    """Sunset, darkness, dawn and Moon crossings, interpolated between samples."""
    out, cross = {}, lambda y, level, rising: _cross(ng["unix"], y, level, rising)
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
