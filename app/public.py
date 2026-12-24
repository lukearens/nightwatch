"""What visitors from outside may see. Built up from a short list of rounded facts, never cut down from the full answer."""
from __future__ import annotations
from datetime import datetime
from zoneinfo import ZoneInfo
from . import engine, weather

LIMIT = 12
HALF = 1800
def half(h): return None if h is None else round(h * 2) / 2       # hours, to the half hour
WORDS = lambda v: None if v is None else "good" if v <= 3 else "average" if v <= 5 else "poor"

def tonight(settings, site, day, wx):
    # One site and no history, so notes cannot mention other sites or what has been captured
    s = {**settings, "sites": [site]}
    ng = engine.site_night(site, day); ev = engine.events(ng); tz = ZoneInfo(site["tz"])
    v = weather.verdict(wx, ev, s["gear"]["gust_limit"])
    def at(u, step=HALF):
        if not u: return None
        d = datetime.fromtimestamp(round(u / step) * step, tz)
        return f"{d.hour % 12 or 12}" + (f":{d:%M}" if d.minute else "") + f" {d:%p}"
    F = lambda c: None if c is None else round(c * 9 / 5 + 32)
    mph = lambda k: None if k is None else round(k * .6214)
    a, b = ev["dark_start"], ev["dark_end"]
    dark = lambda t: bool(a and b and a - HALF <= t <= b + HALF)
    say = {"gust": lambda n: f"Gusts reach {mph(n)} mph.", "dew": lambda n: "Dew or frost is likely.", "cold": lambda n: f"It drops to {F(n)}°F."}
    sky = [x for x in wx["sky"] if dark(x["t"])]
    mid = lambda k: WORDS(sorted(q)[len(q) // 2]) if (q := [x[k] for x in sky if x[k]]) else None
    picks = [r for r in engine.evaluate(s, site, day, wx) if r["fits_filter"] and r["score"] > 0 and r["hours"] >= 1][:LIMIT]
    block = v.get("block")
    return {
        "night": f"{day:%A, %B} {day.day}", "status": v["status"], "title": v["title"],
        "clear": half(v.get("clear_hours")), "cloud": v.get("cloud"), "stretch_cloud": v.get("block_cloud"),
        "stretch": [at(t, 3600) for t in block] if block and v["longest"] >= 1 else None,
        "notes": [say[n["k"]](n["v"]) for n in v["notes"] if isinstance(n, dict)],
        "dark": [at(a), at(b)], "moon": {"lit": round(ev["illum"] * 100), "waxing": ev["waxing"]},
        "seeing": mid("seeing"), "transparency": mid("transparency"),
        "hours": [{"at": at(h["t"], 3600), "cloud": round(h["cloud"]), "temp": F(h["temp"]), "wind": mph(h["wind"])} for h in wx["hours"] if dark(h["t"])],
        "targets": [{"id": r["id"], "name": r["name"], "cat": r["cat"], "kind": r["kind"], "dual": r["dual"], "score": round(r["score"]),
                     "clear": half(r["clear_hours"]), "from": at(r["start"]), "to": at(r["end"]), "why": r["why"]} for r in picks]}
