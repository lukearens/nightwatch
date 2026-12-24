"""Hourly forecast from Open-Meteo, with seeing and transparency from 7Timer."""
from __future__ import annotations
import asyncio, json, logging, math, time
from datetime import datetime, timezone
from pathlib import Path
import httpx

log = logging.getLogger("nightwatch.weather")
FIELDS = {"cloud_cover": "cloud", "cloud_cover_low": "low", "cloud_cover_mid": "mid", "cloud_cover_high": "high",
          "temperature_2m": "temp", "dew_point_2m": "dew", "wind_speed_10m": "wind", "wind_gusts_10m": "gust",
          "precipitation_probability": "precip", "relative_humidity_2m": "rh", "weather_code": "code"}
TTL = 3600
_locks: dict[str, asyncio.Lock] = {}

def parse_open_meteo(js):
    h = js["hourly"]
    rows = []
    for i, t in enumerate(h["time"]):
        row = {"t": t} | {short: (h.get(k) or [None] * len(h["time"]))[i] for k, short in FIELDS.items()}
        if row["cloud"] is not None: rows.append(row)
    return rows

def parse_7timer(js):
    t0 = datetime.strptime(js["init"], "%Y%m%d%H").replace(tzinfo=timezone.utc).timestamp()
    # Both scales run 1 (best) to 8 (worst); anything else marks missing data
    ok = lambda v: v if isinstance(v, (int, float)) and 1 <= v <= 8 else None
    return [{"t": t0 + d["timepoint"] * 3600, "seeing": ok(d.get("seeing")), "transparency": ok(d.get("transparency"))}
            for d in js["dataseries"]]

CLOUD = [3, 12, 25, 38, 50, 63, 75, 88, 97]      # 7Timer cloud classes 1 to 9, percent
WIND = [1, 7, 20, 34, 50, 75, 103, 125]          # wind classes 1 to 8, km/h

def backup_hours(js):
    """Hourly rows from 7Timer's three hour steps, for when Open-Meteo is unavailable."""
    t0 = datetime.strptime(js["init"], "%Y%m%d%H").replace(tzinfo=timezone.utc).timestamp()
    pts = []
    for d in js["dataseries"]:
        c, w, temp, rh = d.get("cloudcover"), (d.get("wind10m") or {}).get("speed"), d.get("temp2m"), d.get("rh2m")
        if c not in range(1, 10) or w not in range(1, 9) or temp is None or not -60 < temp < 60 or rh is None or not -4 <= rh <= 16: continue
        hum = max(5, (rh + 4) * 5)
        g = math.log(hum / 100) + 17.62 * temp / (243.12 + temp)
        pts.append((t0 + d["timepoint"] * 3600, CLOUD[c - 1], temp, 243.12 * g / (17.62 - g), WIND[w - 1], hum))
    out = []
    for a, b in zip(pts, pts[1:]):
        for h in range(round((b[0] - a[0]) / 3600)):
            k = h * 3600 / (b[0] - a[0])
            t, cloud, temp, dew, wind, hum = (x + (y - x) * k for x, y in zip(a, b))
            out.append({"t": int(t), "cloud": round(cloud), "low": None, "mid": None, "high": None, "temp": round(temp, 1),
                        "dew": round(dew, 1), "wind": round(wind), "gust": None, "precip": None, "rh": round(hum), "code": None})
    return out

async def get(site, data_dir: Path, client: httpx.AsyncClient, force=False):
    key = f"{site['lat']:.2f}_{site['lon']:.2f}"
    path = data_dir / f"weather_{key}.json"
    async with _locks.setdefault(key, asyncio.Lock()):
        old = None
        try: old = json.loads(path.read_text())
        except (OSError, ValueError): pass
        now = time.time()
        if old and not force and now - max(old["fetched"], old.get("tried", 0)) < (TTL if now - old["fetched"] < TTL else 300):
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
        hours, sky = await asyncio.gather(meteo(), seeing(), return_exceptions=True)
        for name, v in (("Open-Meteo", hours), ("7Timer", sky)):
            if isinstance(v, BaseException): log.warning("%s failed: %s", name, repr(v)[:200])
        out = old or {"fetched": 0, "hours": [], "sky": []}
        if not isinstance(hours, BaseException): out = {**out, "fetched": now, "hours": hours, "source": "Open-Meteo"}
        if not isinstance(sky, BaseException): out = {**out, "sky": sky[0]}
        if isinstance(hours, BaseException) and not isinstance(sky, BaseException) and now - out["fetched"] > 12 * 3600 and sky[1]:
            out = {**out, "hours": sky[1], "source": "7Timer"}
        out["tried"] = now
        path.write_text(json.dumps(out))
        return out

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
    bad = lambda h: h["cloud"] > 35 or (h["precip"] or 0) >= 30
    gusty = lambda h: (h["gust"] or 0) > gust_limit
    good = [not bad(h) and not gusty(h) for h in hrs]
    best = run = start = 0; block = None
    for i, g in enumerate(good + [False]):
        if g:
            if not run: start = i
            run += 1
        else:
            if run > best: best, block = run, (hrs[start]["t"], hrs[start + run - 1]["t"])
            run = 0
    clear = sum(good) / n * span
    longest = best / n * span
    notes = []
    gust = max(h["gust"] or 0 for h in hrs)
    if any(gusty(h) for h in hrs): notes.append({"k": "gust", "v": gust})
    temps = [h["temp"] for h in hrs if h["temp"] is not None]
    spread = [h["temp"] - h["dew"] for h in hrs if h["temp"] is not None and h["dew"] is not None]
    if spread and min(spread) < 2.5: notes.append({"k": "dew", "v": min(spread)})
    if temps and min(temps) < -15: notes.append({"k": "cold", "v": min(temps)})
    if longest >= 4: st, title = "go", "Worth setting up"
    elif longest >= 2: st, title = "maybe", "A short window"
    elif sum(not bad(h) for h in hrs) / n * span >= 3: st, title = "no", "Clear, but too windy"
    else: st, title = "no", "Stay in tonight"
    return {"status": st, "title": title, "clear_hours": round(clear, 1), "longest": round(longest, 1),
            "block": block, "cloud": round(sum(h["cloud"] for h in hrs) / n), "gust": gust,
            "temp_min": min(temps) if temps else None, "notes": notes}
