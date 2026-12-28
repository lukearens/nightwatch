"""Hourly forecast from Open-Meteo, with seeing and transparency from 7Timer."""
from __future__ import annotations
import asyncio, json, logging, math, time
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo
import httpx

log = logging.getLogger("nightwatch.weather")
FIELDS = {"cloud_cover": "cloud", "cloud_cover_low": "low", "cloud_cover_mid": "mid", "cloud_cover_high": "high",
          "temperature_2m": "temp", "dew_point_2m": "dew", "wind_speed_10m": "wind", "wind_gusts_10m": "gust", "wind_direction_10m": "dir",
          "precipitation_probability": "precip", "relative_humidity_2m": "rh", "weather_code": "code"}
# Cloud from each model on its own, to show how far they agree. The main forecast above is Open-Meteo's own pick.
MODELS = {"gfs_hrrr": "HRRR", "gem_regional": "RDPS", "ecmwf_ifs": "ECMWF", "gfs_global": "GFS"}
CLEAR = 35      # percent cloud that still counts as clear
TTL = 3600
_locks: dict[str, asyncio.Lock] = {}

def parse_open_meteo(js):
    h = js["hourly"]
    rows = []
    for i, t in enumerate(h["time"]):
        row = {"t": t} | {short: (h.get(k) or [None] * len(h["time"]))[i] for k, short in FIELDS.items()}
        if row["cloud"] is not None: rows.append(row)
    return rows

def parse_models(js):
    h = js["hourly"]
    found = {m: h[f"cloud_cover_{m}"] for m in MODELS if any(v is not None for v in h.get(f"cloud_cover_{m}") or [])}
    return {"t": h["time"], "cloud": found}

def agreement(wx, ev):
    """Cloud by model through one night, clear hours for each, and how well they match hour by hour."""
    a, b, m = ev.get("dark_start"), ev.get("dark_end"), (wx or {}).get("models") or {}
    if not a or not b or not m.get("cloud") or time.time() - m.get("fetched", 0) > 12 * 3600: return None
    dark = [i for i, t in enumerate(m["t"]) if a - 1800 <= t <= b + 1800]
    if len(dark) < 2: return None
    rows, votes = [], [[] for _ in dark]
    for k, name in MODELS.items():
        c = m["cloud"].get(k)
        # A model that stops partway through the night would look cloudier or clearer than it is
        if not c or any(c[i] is None for i in dark): continue
        for v, i in zip(votes, dark): v.append(c[i] <= CLEAR)
        rows.append({"name": name, "clear": round(sum(c[i] <= CLEAR for i in dark) / len(dark) * (b - a) / 3600, 1),
                     "hours": [[t, x] for t, x in zip(m["t"], c) if ev["sunset"] - 3600 <= t <= ev["sunrise"] + 3600 and x is not None]})
    if len(rows) < 2: return None
    # Take every pair of models, every hour: how often do both say clear or both say cloudy?
    n = len(rows)
    same = sum(math.comb(sum(v), 2) + math.comb(n - sum(v), 2) for v in votes) / math.comb(n, 2) / len(votes)
    return {"level": "agree" if same >= .85 else "mostly" if same >= .5 else "split", "models": rows}

def parse_7timer(js):
    t0 = datetime.strptime(js["init"], "%Y%m%d%H").replace(tzinfo=timezone.utc).timestamp()
    # Both scales run 1 (best) to 8 (worst); anything else marks missing data
    ok = lambda v: v if isinstance(v, (int, float)) and 1 <= v <= 8 else None
    return [{"t": t0 + d["timepoint"] * 3600, "seeing": ok(d.get("seeing")), "transparency": ok(d.get("transparency"))}
            for d in js["dataseries"]]

CLOUD = [3, 12, 25, 38, 50, 63, 75, 88, 97]      # 7Timer cloud classes 1 to 9, percent
POINTS = ("N", "NE", "E", "SE", "S", "SW", "W", "NW")      # where the wind comes from, in steps of 45 degrees
WIND = [1, 7, 20, 34, 50, 75, 103, 125]          # wind classes 1 to 8, km/h

def backup_hours(js):
    """Hourly rows from 7Timer's three hour steps, for when Open-Meteo is unavailable."""
    t0 = datetime.strptime(js["init"], "%Y%m%d%H").replace(tzinfo=timezone.utc).timestamp()
    pts, turn = [], []
    for d in js["dataseries"]:
        c, w, temp, rh = d.get("cloudcover"), (d.get("wind10m") or {}).get("speed"), d.get("temp2m"), d.get("rh2m")
        if c not in range(1, 10) or w not in range(1, 9) or temp is None or not -60 < temp < 60 or rh is None or not -4 <= rh <= 16: continue
        hum = max(5, (rh + 4) * 5)
        g = math.log(hum / 100) + 17.62 * temp / (243.12 + temp)
        pts.append((t0 + d["timepoint"] * 3600, CLOUD[c - 1], temp, 243.12 * g / (17.62 - g), WIND[w - 1], hum))
        turn.append(POINTS.index(p) * 45 if (p := d["wind10m"].get("direction")) in POINTS else None)
    out = []
    for a, b, way in zip(pts, pts[1:], turn):
        for h in range(round((b[0] - a[0]) / 3600)):
            k = h * 3600 / (b[0] - a[0])
            t, cloud, temp, dew, wind, hum = (x + (y - x) * k for x, y in zip(a, b))
            out.append({"t": int(t), "cloud": round(cloud), "low": None, "mid": None, "high": None, "temp": round(temp, 1),
                        "dew": round(dew, 1), "wind": round(wind), "dir": way, "gust": None, "precip": None, "rh": round(hum), "code": None})
    return out

async def get(site, data_dir: Path, client: httpx.AsyncClient, force=False):
    key = f"{site['lat']:.2f}_{site['lon']:.2f}"
    path = data_dir / f"weather_{key}.json"
    async with _locks.setdefault(key, asyncio.Lock()):
        old = None
        try: old = json.loads(path.read_text())
        except (OSError, ValueError): pass
        now = time.time()
        if old and not force and "models" in old and now - max(old["fetched"], old.get("tried", 0)) < (TTL if now - old["fetched"] < TTL else 300):
            return old
        async def meteo():
            r = await client.get("https://api.open-meteo.com/v1/forecast", params={
                "latitude": site["lat"], "longitude": site["lon"], "hourly": ",".join(FIELDS),
                "timeformat": "unixtime", "timezone": "GMT", "wind_speed_unit": "kmh", "forecast_days": 10, "past_days": 1})
            r.raise_for_status(); return parse_open_meteo(r.json())
        async def seeing():
            r = await client.get("https://www.7timer.info/bin/astro.php", params={
                "lon": round(site["lon"], 3), "lat": round(site["lat"], 3), "ac": 0, "unit": "metric", "output": "json"})
            r.raise_for_status(); js = r.json(); return parse_7timer(js), backup_hours(js)
        async def models():
            r = await client.get("https://api.open-meteo.com/v1/forecast", params={
                "latitude": site["lat"], "longitude": site["lon"], "hourly": "cloud_cover", "models": ",".join(MODELS),
                "timeformat": "unixtime", "timezone": "GMT", "forecast_days": 4, "past_days": 1})
            r.raise_for_status(); return parse_models(r.json())
        hours, sky, each = await asyncio.gather(meteo(), seeing(), models(), return_exceptions=True)
        for name, v in (("Open-Meteo", hours), ("7Timer", sky), ("Model comparison", each)):
            if isinstance(v, BaseException): log.warning("%s failed: %s", name, repr(v)[:200])
        out = old or {"fetched": 0, "hours": [], "sky": []}
        if not isinstance(hours, BaseException): out = {**out, "fetched": now, "hours": hours, "source": "Open-Meteo"}
        if not isinstance(sky, BaseException): out = {**out, "sky": sky[0]}
        if isinstance(hours, BaseException) and not isinstance(sky, BaseException) and now - out["fetched"] > 12 * 3600 and sky[1]:
            out = {**out, "hours": sky[1], "source": "7Timer"}
        out = {**out, "models": out.get("models") or {} if isinstance(each, BaseException) else {**each, "fetched": now}}
        out["tried"] = now
        path.write_text(json.dumps(out))
        return out

async def passing(lat, lon, client: httpx.AsyncClient):
    """Forecast for a visitor's rounded position, with its height and time zone. Nothing is written to disk, and errors
    are logged by kind only, since their text would hold the position."""
    async def meteo():
        r = await client.get("https://api.open-meteo.com/v1/forecast", params={
            "latitude": lat, "longitude": lon, "hourly": ",".join(FIELDS),
            "timeformat": "unixtime", "timezone": "auto", "wind_speed_unit": "kmh", "forecast_days": 3, "past_days": 1})
        r.raise_for_status(); js = r.json(); ZoneInfo(js["timezone"])
        return {"hours": parse_open_meteo(js), "tz": js["timezone"], "elev": min(max(float(js.get("elevation") or 0), -450), 6000)}
    async def seeing():
        r = await client.get("https://www.7timer.info/bin/astro.php", params={"lon": lon, "lat": lat, "ac": 0, "unit": "metric", "output": "json"})
        r.raise_for_status(); return parse_7timer(r.json())
    got, sky = await asyncio.gather(meteo(), seeing(), return_exceptions=True)
    for name, v in (("Open-Meteo", got), ("7Timer", sky)):
        if isinstance(v, BaseException): log.warning("%s failed for a visitor: %s", name, type(v).__name__)
    if isinstance(got, BaseException): return None
    return {**got, "sky": [] if isinstance(sky, BaseException) else sky}

def cloudy(h): return h["cloud"] > CLEAR or (h["precip"] or 0) >= 30
def gusty(h, limit): return (h["gust"] or 0) > limit

def overlap(spans, others):
    """Hours that two lists of time spans share."""
    return sum(max(0, min(b, d) - max(a, c)) for a, b in spans for c, d in others) / 3600

def clear_spans(wx, ev, gust_limit):
    """Clear, calm time in full darkness, as spans. Every count of clear hours in the app comes from this."""
    a, b = ev.get("dark_start"), ev.get("dark_end")
    if not a or not b: return []
    return [(max(a, h["t"] - 1800), min(b, h["t"] + 1800)) for h in (wx or {}).get("hours", [])
            if a - 1800 < h["t"] < b + 1800 and not cloudy(h) and not gusty(h, gust_limit)]

def verdict(wx, ev, gust_limit):
    """Judge the dark window. Returns status, headline and the facts behind it."""
    a, b = ev.get("dark_start"), ev.get("dark_end")
    if not a or not b:
        return {"status": "none", "title": "No astronomical darkness", "notes": []}
    hrs = [h for h in (wx or {}).get("hours", []) if a - 1800 <= h["t"] <= b + 1800]
    if len(hrs) < 2:
        return {"status": "unknown", "title": "No forecast available", "notes": ["Rankings assume clear sky"]}
    n = len(hrs)
    span = (b - a) / 3600
    good = [not cloudy(h) and not gusty(h, gust_limit) for h in hrs]
    best = run = start = 0; block = None
    for i, g in enumerate(good + [False]):
        if g:
            if not run: start = i
            run += 1
        else:
            if run > best: best, block = run, (hrs[start]["t"], hrs[start + run - 1]["t"])
            run = 0
    spans = clear_spans(wx, ev, gust_limit)
    clear = overlap(spans, [(a, b)])
    longest = overlap(spans, [(block[0] - 1800, block[1] + 1800)]) if block else 0
    inside = [h["cloud"] for h in hrs if block and block[0] <= h["t"] <= block[1]]
    notes = []
    gust = max(h["gust"] or 0 for h in hrs)
    if any(gusty(h, gust_limit) for h in hrs): notes.append({"k": "gust", "v": gust})
    temps = [h["temp"] for h in hrs if h["temp"] is not None]
    spread = [h["temp"] - h["dew"] for h in hrs if h["temp"] is not None and h["dew"] is not None]
    if spread and min(spread) < 2.5: notes.append({"k": "dew", "v": min(spread)})
    if temps and min(temps) < -15: notes.append({"k": "cold", "v": min(temps)})
    if longest >= 4: st, title = "go", "Worth setting up"
    elif longest >= 2: st, title = "maybe", "A short window"
    elif sum(not cloudy(h) for h in hrs) / n * span >= 3: st, title = "no", "Clear, but too windy"
    else: st, title = "no", "Stay in tonight"
    return {"status": st, "title": title, "clear_hours": round(clear, 1), "longest": round(longest, 1),
            "block": block, "block_cloud": round(sum(inside) / len(inside)) if inside else None, "cloud": round(sum(h["cloud"] for h in hrs) / n), "gust": gust,
            "temp_min": min(temps) if temps else None, "notes": notes}
