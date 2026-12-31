"""A guess at how colorful a sunset or sunrise will be, from cloud at three heights here and out toward the Sun.

Color needs high or middle cloud to light up, little low cloud in the way, and a gap for the light. The Sun lights cloud
overhead by skimming past ground up to about 320 km away, so cloud out there matters as much as cloud here."""
from __future__ import annotations
import asyncio, logging, math, time
import numpy as np
from . import engine

log = logging.getLogger("nightwatch.glow")
STEPS = (100, 200, 320)         # km toward the Sun
TTL, RETRY = 3600, 300
LAYERS = ("cloud_cover_low", "cloud_cover_mid", "cloud_cover_high")
COMPASS = ("north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest")
_kept, _lock = {}, asyncio.Lock()

def toward(lat, lon, az, km):
    """The point this far away in this direction."""
    a, b, d = math.radians(lat), math.radians(az), km / 6371
    y = math.asin(math.sin(a) * math.cos(d) + math.cos(a) * math.sin(d) * math.cos(b))
    x = math.radians(lon) + math.atan2(math.sin(b) * math.sin(d) * math.cos(a), math.cos(d) - math.sin(a) * math.sin(y))
    return round(math.degrees(y), 2), round((math.degrees(x) + 540) % 360 - 180, 2)

def rate(here, out, way):
    """here is (low, mid, high) cloud in percent, and out is the same at each of STEPS."""
    (low, mid, high), out = (x / 100 for x in here), [[x / 100 for x in p] for p in out]
    sheet = lambda m, h: 1 - (1 - h) * (1 - 0.9 * m)
    canvas = (sheet(mid, high) + sheet(*out[0][1:])) / 2       # what you see is overhead and partway to the horizon
    lit = float(np.interp(canvas, [0, .08, .2, .35, .55, .8, 1], [.05, .15, .6, .95, 1, .8, .5]))
    view = float(np.interp(low, [.2, .8], [1, 0.05]))
    far = [(1 - l) * (1 - .7 * m) * (1 - .2 * h) for l, m, h in out[1:]]
    path = (.6 * min(far) + .4 * sum(far) / len(far)) * (1 - .3 * out[0][0]) * (1 - .4 * out[0][1])
    score = lit * view * path
    rating = "good" if score >= .5 else "fair" if score >= .25 else "poor"
    kind = "high" if high >= mid else "middle"
    if rating == "good": why = f"{kind.capitalize()} cloud to light up, and a gap to the {way}"
    elif min(view, path, lit) == view: why = "Low cloud here gets in the way"
    elif lit < path: why = "Not much cloud to catch the light" if canvas < .5 else "Nearly solid cloud overhead"
    else: why = f"Cloud to the {way} may block the light"
    return {"rating": rating, "score": round(score, 2), "why": why}

def moments(site, day):
    """Sunset and sunrise of this night, each with the Sun's direction."""
    ng = engine.site_night(site, day); ev = engine.events(ng)
    return {k: (ev[k], float(np.interp(ev[k], ng["unix"], ng["sun_az"]))) for k in ("sunset", "sunrise") if ev[k]}

async def _fetch(site, when, client):
    spots = [(round(site["lat"], 2), round(site["lon"], 2))] + [toward(site["lat"], site["lon"], az, km) for _, az in when.values() for km in STEPS]
    r = await client.get("https://api.open-meteo.com/v1/forecast", params={
        "latitude": ",".join(str(a) for a, _ in spots), "longitude": ",".join(str(b) for _, b in spots), "hourly": ",".join(LAYERS),
        "timeformat": "unixtime", "timezone": "GMT", "forecast_days": 3, "past_days": 1})
    r.raise_for_status(); got = r.json()
    if len(got) != len(spots): raise ValueError("wrong number of places")
    def cloud(place, t):
        h = place["hourly"]
        if not h["time"][0] <= t <= h["time"][-1]: raise ValueError("outside the forecast")
        return [float(np.interp(t, h["time"], np.array(h[k], float))) for k in LAYERS]
    out = {}
    for n, (name, (t, az)) in enumerate(when.items()):
        rows = [cloud(p, t) for p in (got[0], *got[1 + n * len(STEPS):1 + (n + 1) * len(STEPS)])]
        if not np.isfinite(rows).all(): raise ValueError("cloud heights are missing")
        out[name] = {"t": t, **rate(rows[0], rows[1:], COMPASS[round(az / 45) % 8])}
    return out

async def forecast(site, day, client):
    """Ratings for the night's sunset and sunrise. A rating that could not be worked out is None, with the time still given."""
    now = time.time(); when = await asyncio.to_thread(moments, site, day)
    key = (site["lat"], site["lon"], *(int(t) for t, _ in when.values()))
    async with _lock:
        old = _kept.get(key)
        if when and (not old or now > old[0]):
            try: found, wait = await _fetch(site, when, client), TTL
            except Exception as e: log.warning("no sunset forecast: %s", repr(e)[:200]); found, wait = old and old[1], RETRY
            for k in [k for k, v in _kept.items() if now > v[0] + 86400]: del _kept[k]
            old = _kept[key] = (now + wait, found)
    found = (old and old[1]) or {}
    return {k: found.get(k) or ({"t": when[k][0], "rating": None} if k in when else None) for k in ("sunset", "sunrise")}
