from __future__ import annotations
import asyncio, base64, binascii, copy, json, logging, math, os, sqlite3, time
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Literal, Optional
from zoneinfo import ZoneInfo
import httpx
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError, field_validator
from . import access, engine, glow, kit, library, login, public, weather

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("nightwatch")
DATA = Path(os.environ.get("DATA_DIR", "data"))
IMAGES = Path(os.environ.get("IMAGES_DIR", "/images"))
STATIC = Path(__file__).parent / "static"
IMG_GATE = asyncio.Semaphore(3)

def db():
    c = sqlite3.connect(DATA / "nightwatch.db", timeout=10)
    c.row_factory = sqlite3.Row
    return c

def init_db():
    DATA.mkdir(parents=True, exist_ok=True)
    (DATA / "images").mkdir(exist_ok=True)
    (DATA / "photos").mkdir(exist_ok=True)
    old, new = DATA / "nightlist.db", DATA / "nightwatch.db"   # name used by the first release
    if old.exists() and not new.exists(): old.rename(new)
    c = db()
    with c:
        c.executescript("""
        CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS log(id INTEGER PRIMARY KEY, target TEXT NOT NULL, day TEXT NOT NULL,
            filter TEXT NOT NULL, hours REAL NOT NULL, site TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '');
        CREATE TABLE IF NOT EXISTS flags(target TEXT PRIMARY KEY, flag TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS picks(night TEXT NOT NULL, target TEXT NOT NULL, PRIMARY KEY(night, target));""")
        c.executescript(library.SCHEMA)
        c.executescript(login.SCHEMA)
        if "gear" not in [r["name"] for r in c.execute("PRAGMA table_info(log)")]:
            c.execute("ALTER TABLE log ADD COLUMN gear TEXT NOT NULL DEFAULT ''")
        for old_id, new_id in MERGED.items():
            c.execute("UPDATE log SET target=? WHERE target=?", (new_id, old_id))
            c.execute("UPDATE OR IGNORE flags SET target=? WHERE target=?", (new_id, old_id))
            c.execute("DELETE FROM flags WHERE target=?", (old_id,))
    c.close()

# Catalog entries that turned out to be the same object under two names
MERGED = {"sh2-184": "ngc281", "sh2-240": "spaghetti-nebula-simeis-147"}

def query(sql, *a):
    c = db()
    try:
        with c: return [dict(r) for r in c.execute(sql, a).fetchall()]
    finally: c.close()

login.query = query

LEGACY_GEAR = {"id": "main", "name": "Apertura 75Q + ASI2600MC Air", "scope": "Apertura 75Q", "camera": "ZWO ASI2600MC Air", "aperture": 75,
               "focal": 405, "reducer": 1, "obstruction": 0, "pixel": 3.76, "px_w": 6248, "px_h": 4176, "read_noise": 1.5, "qe": 80, "ha_pass": 100,
               "mono": False, "sub_broadband": 120, "sub_dual": 300, "dual_name": "L-Ultimate", "dual_bw": 3.0, "gust_limit": 35, "notes": ""}

def load_settings():
    rows = query("SELECT body FROM settings WHERE id=1")
    s = copy.deepcopy(engine.DEFAULTS)
    if rows:
        saved = json.loads(rows[0]["body"])
        if "kit" not in saved:      # saved before the equipment library existed
            gears = saved.pop("gears", None) or [{**LEGACY_GEAR, **saved.get("gear", {})}]
            saved["kit"], saved["rigs"] = kit.from_gears([{**LEGACY_GEAR, **g} for g in gears])
            saved["active_rig"] = saved.pop("active_gear", "main")
        s = {**s, **saved}
    rig = next((r for r in s["rigs"] if r["id"] == s["active_rig"]), s["rigs"][0])
    s["active_rig"], s["gear"] = rig["id"], kit.resolve(s["kit"], rig)
    return s

WEATHER_EVERY, SCAN_EVERY = 1800, 6 * 3600     # seconds

async def refresher():
    """Keeps the forecast fresh, and looks for new image files four times a day."""
    scanned = None
    while True:
        try:
            s = load_settings()
            if scanned is None or time.monotonic() - scanned >= SCAN_EVERY - 60:
                scanned = time.monotonic(); app.state.scan = asyncio.create_task(scan_images())
            for site in engine.live_sites(s):
                await weather.get(site, DATA, app.state.http)
        except Exception: log.exception("background refresh failed")
        await asyncio.sleep(WEATHER_EVERY)

@asynccontextmanager
async def lifespan(app):
    init_db()
    app.state.http = httpx.AsyncClient(timeout=8, headers={"User-Agent": "nightwatch/1.0"})
    task = asyncio.create_task(refresher())
    yield
    task.cancel()
    await app.state.http.aclose()

app = FastAPI(title="Nightwatch", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1000)

@app.middleware("http")
async def headers(request: Request, call_next):
    # Changes must come from this page: another site cannot send this header without permission
    if request.method not in ("GET", "HEAD") and request.headers.get("x-nightwatch") != "1":
        return JSONResponse({"detail": "Missing request header"}, 403)
    r = await call_next(request)
    if not request.url.path.startswith("/api/img"): r.headers["Cache-Control"] = "no-cache"
    r.headers["X-Content-Type-Options"] = "nosniff"
    return r

class Site(BaseModel):
    id: str = Field(pattern=r"^[a-z0-9-]{1,40}$")
    name: str = Field(min_length=1, max_length=60)
    lat: float = Field(ge=-89, le=89)
    lon: float = Field(ge=-180, le=180)
    elev: float = Field(0, ge=-450, le=6000)
    tz: str
    sqm: float = Field(ge=15, le=22.2)
    bortle: int = Field(ge=1, le=9)
    min_alt: float = Field(25, ge=5, le=70)
    glow_az: Optional[float] = Field(None, ge=0, le=360)
    glow: float = Field(0, ge=0, le=10)
    horizon: list[tuple[float, float]] = Field(default_factory=list, max_length=72)
    drive_min: Optional[int] = Field(None, ge=0, le=1440)
    notes: str = Field("", max_length=1000)
    archived: bool = False
    @field_validator("tz")
    @classmethod
    def known_zone(cls, v):
        try: ZoneInfo(v)
        except Exception: raise ValueError("Unknown time zone")
        return v

class Item(BaseModel):
    id: str = Field(pattern=r"^[a-z0-9-]{1,40}$")
    name: str = Field(min_length=1, max_length=60)

class Optic(Item):
    kind: Literal["scope", "lens"] = "scope"
    focal: float = Field(gt=3, le=20000)                        # the short end of a zoom
    focal_max: Optional[float] = Field(None, gt=3, le=20000)
    aperture: Optional[float] = Field(None, gt=1, le=2000)      # scopes, in mm
    fstop: Optional[float] = Field(None, ge=0.7, le=32)         # lenses, wide open
    fstop_max: Optional[float] = Field(None, ge=0.7, le=32)     # wide open at the long end
    obstruction: Optional[float] = Field(0, ge=0, le=70)
    mount: str = Field("", max_length=10)

class Reducer(Item):
    factor: float = Field(ge=0.2, le=5)

class Camera(Item):
    pixel: float = Field(gt=0.5, le=30)
    px_w: int = Field(ge=100, le=30000)
    px_h: int = Field(ge=100, le=30000)
    read_noise: float = Field(ge=0, le=50)
    qe: float = Field(80, ge=5, le=100)
    ha_pass: float = Field(100, ge=1, le=100)
    mono: bool = False
    mount: str = Field("", max_length=10)
    mod: Literal["", "astro", "full"] = ""      # what was done to a DSLR or mirrorless camera. ha_pass holds the effect.

class Filter(Item):
    bw: float = Field(ge=1, le=100)

class Extra(Item):
    role: Literal["", "wheel", "rotator"] = ""       # what the planner should know about it

class Kit(BaseModel):
    optics: list[Optic] = Field(min_length=1, max_length=100)
    reducers: list[Reducer] = Field(max_length=50)
    cameras: list[Camera] = Field(min_length=1, max_length=100)
    filters: list[Filter] = Field(max_length=50)
    extras: list[Extra] = Field(max_length=100)

class RigFilter(BaseModel):
    id: str
    sub: float = Field(ge=1, le=3600)
    on: bool = True

class Rig(BaseModel):
    id: str = Field(pattern=r"^[a-z0-9-]{1,40}$")
    name: str = Field(min_length=1, max_length=80)
    optic: str
    camera: str
    reducer: Optional[str] = None
    extras: list[str] = Field(default_factory=list, max_length=30)
    focal: Optional[float] = Field(None, gt=3, le=20000)
    fstop: Optional[float] = Field(None, ge=0.7, le=32)
    filters: list[RigFilter] = Field(min_length=1, max_length=8)
    gust_limit: float = Field(35, ge=5, le=150)
    notes: str = Field("", max_length=1000)

class Settings(BaseModel):
    active_site: str
    sites: list[Site] = Field(min_length=1, max_length=30)
    kit: Kit
    rigs: list[Rig] = Field(min_length=1, max_length=30)
    active_rig: str

class FiltersOn(BaseModel):
    on: list[str]

class Entry(BaseModel):
    target: str
    day: date
    filter: str = Field(max_length=40)
    hours: float = Field(gt=0, le=24)
    site: str = Field(max_length=60)
    notes: str = Field("", max_length=1000)

MOST_PICKS = 6
class Pick(BaseModel):
    on: bool
    site: Optional[str] = None
    night: Optional[date] = None        # tonight if left out

class Flag(BaseModel):
    flag: Optional[Literal["favorite", "done", "hidden"]]

def pick_site(s, site_id):
    want = site_id or s["active_site"]
    live = engine.live_sites(s)
    found = next((x for x in live if x["id"] == want), None)
    if not found and site_id: raise HTTPException(404, "Unknown site")
    return found or live[0]

def library_totals():
    s = load_settings()
    return library.summary(query("SELECT object, taken, exp, filter, ra, dec FROM frames"), query("SELECT * FROM stacks"),
                           {r["object"]: r["target"] for r in query("SELECT * FROM aliases")},
                           {r["target"]: r["hours"] for r in query("SELECT * FROM applied")}, pick_site(s, None)["tz"])

async def scan_images():
    names = [f["name"] for f in load_settings()["kit"]["filters"]]
    await asyncio.to_thread(library.scan, IMAGES, db, names)

def history():
    """Hours captured per target. Scanned subs replace hand entries for the same target and night."""
    lib, _ = library_totals()
    logged = {k: v["captured"] for k, v in lib.items() if v["captured"]}
    nights = {(k, n["day"]) for k, v in lib.items() for n in v["nights"]}
    for r in query("SELECT target, day, SUM(hours) h FROM log GROUP BY target, day"):
        if (r["target"], r["day"]) not in nights: logged[r["target"]] = logged.get(r["target"], 0) + r["h"]
    return logged, {r["target"]: r["flag"] for r in query("SELECT * FROM flags")}

MOST_DAYS = 5 * 366

@app.get("/api/tonight")
async def tonight(site: Optional[str] = None, day: Optional[date] = None):
    s = load_settings()
    st = pick_site(s, site)
    now = engine.night_of(datetime.now(timezone.utc), st["tz"])
    d = day or now
    if abs((d - now).days) > MOST_DAYS: raise HTTPException(422, "Pick a night within five years")
    ahead = d != now        # another night is planned as if the sky were clear, whatever the forecast says
    wx = {"hours": [], "sky": [], "fetched": None} if ahead else await weather.get(st, DATA, app.state.http)
    logged, flags = history()
    picks = {r["target"] for r in query("SELECT target FROM picks WHERE night=?", d.isoformat())}
    def work():
        ng = engine.site_night(st, d)
        res = engine.evaluate(s, st, d, wx, logged, flags)
        ev = engine.events(ng)
        ev["polar_align"] = engine.polar_align(ng, s["gear"], st)
        v = weather.verdict(wx, ev, s["gear"]["gust_limit"])
        if ahead and v["status"] == "unknown": v = {"status": "ahead", "title": "Planning ahead", "notes": []}
        seq = engine.sequence(res, ng, v.get("block"), s["gear"]["rotator"], picks)
        return ng, res, ev, v, seq, engine.alternates(res, ng, seq, v.get("block"), picks=picks)
    ng, res, ev, verdict, seq, alt = await asyncio.to_thread(work)
    mine = my_photos()
    for r in res: r["photo"], r["pick"] = mine.get(r["id"]), r["id"] in picks
    a, b = ev["sunset"], ev["sunrise"]
    hours = [h for h in wx["hours"] if a and b and a - 3600 <= h["t"] <= b + 3600]
    sky = [h for h in wx["sky"] if a and b and a - 5400 <= h["t"] <= b + 5400]
    return {"day": d.isoformat(), "tonight": now.isoformat(), "ahead": ahead, "site": st, "sites": [{"id": x["id"], "name": x["name"], "bortle": x["bortle"]} for x in engine.live_sites(s)],
            "optics": engine.optics(s["gear"]), "gear": s["gear"], "events": ev,
            "gears": [{"id": g["id"], "name": g["name"]} for g in s["rigs"]],
            "verdict": verdict,
            "weather": {"hours": hours, "sky": sky, "fetched": wx["fetched"], "source": wx.get("source"),
                        "compare": weather.agreement(wx, ev)},
            "track": {"unix": [int(x) for x in ng["unix"][::3]], "sun": [round(float(x), 1) for x in ng["sun"][::3]],
                      "moon": [round(float(x), 1) for x in ng["moon_alt"][::3]],
                      "moon_az": [round(float(x), 1) for x in ng["moon_az"][::3]]},
            "lst0": float(ng["lst"][0]), "t0": float(ng["unix"][0]), "sequence": seq, "alternates": alt, "targets": res}

@app.get("/api/glow")
async def sunset_color(site: Optional[str] = None):
    """How colorful the coming sunset and sunrise may be."""
    st = pick_site(load_settings(), site)
    return await glow.forecast(st, engine.night_of(datetime.now(timezone.utc), st["tz"]), app.state.http)

@app.get("/api/target/{tid}/months")
async def target_months(tid: str, site: Optional[str] = None):
    if tid not in engine.BY_ID: raise HTTPException(404, "Unknown target")
    st = pick_site(load_settings(), site)
    year = datetime.now(timezone.utc).year
    return {"months": await asyncio.to_thread(engine.months, st, engine.BY_ID[tid], year)}

@app.get("/api/seasons")
async def all_seasons(site: Optional[str] = None):
    st = pick_site(load_settings(), site)
    return await asyncio.to_thread(engine.seasons, st, datetime.now(timezone.utc).year)

@app.get("/api/outlook")
async def outlook(site: Optional[str] = None):
    s = load_settings()
    st = pick_site(s, site)
    wx = await weather.get(st, DATA, app.state.http)
    d0 = engine.night_of(datetime.now(timezone.utc), st["tz"])
    logged, flags = history()
    def work():
        out = []
        for i in range(10):
            d = d0 + timedelta(days=i)
            ev = engine.events(engine.site_night(st, d))
            top = {}
            for r in engine.big_enough([r for r in engine.evaluate(s, st, d, None, logged, flags) if r["flag"] not in ("hidden", "done")]):
                top.setdefault("dual" if r["dual"] else "broad", {k: r[k] for k in ("id", "ref", "name", "cat", "kind", "score", "filter")})
                if len(top) == 2: break
            out.append({"day": d.isoformat(), "events": ev, "verdict": weather.verdict(wx, ev, s["gear"]["gust_limit"]), "top": top})
        return out
    return {"site": st, "gear": s["gear"], "nights": await asyncio.to_thread(work)}

@app.get("/api/compare")
async def compare(day: Optional[date] = None):
    """Rank every site for one night. The first site in the list is the yardstick."""
    s = load_settings()
    live = engine.live_sites(s)
    d = day or engine.night_of(datetime.now(timezone.utc), live[0]["tz"])
    wxs = await asyncio.gather(*(weather.get(x, DATA, app.state.http) for x in live))
    logged, flags = history()
    def work():
        rows, base = [], None
        for x, wx in zip(live, wxs):
            res = engine.evaluate(s, x, d, wx, logged, flags)
            base = base or res
            ev = engine.events(engine.site_night(x, d))
            v = weather.verdict(wx, ev, s["gear"]["gust_limit"])
            hours = v.get("clear_hours")
            known = hours is not None
            if not known: hours = ev["dark_hours"]
            gain = engine.speed_gain(res, base)
            best = next(iter(engine.big_enough([r for r in res if r["fits_filter"] and r["flag"] not in ("hidden", "done") and r["score"] > 0])), None)
            rows.append({"id": x["id"], "name": x["name"], "bortle": x["bortle"], "sqm": x["sqm"], "tz": x["tz"],
                         "drive_min": x.get("drive_min"), "notes": x.get("notes", ""), "verdict": v, "events": ev,
                         "hours": hours, "known": known, "gain": gain, "worth": round(hours * (gain["all"] or 0), 1),
                         "best": {k: best[k] for k in ("id", "name", "cat", "kind", "dual", "score")} if best else None})
        return rows
    rows = await asyncio.to_thread(work)
    base = rows[0]["id"]
    return {"day": d.isoformat(), "base": base, "sites": sorted(rows, key=lambda r: (-r["worth"], r["drive_min"] or 0))}

@app.get("/api/locate")
async def locate(lat: float = Query(ge=-89, le=89), lon: float = Query(ge=-180, le=180)):
    """Elevation and time zone for a point, borrowed from the nearest site if the lookup fails."""
    try:
        r = await app.state.http.get("https://api.open-meteo.com/v1/forecast", params={
            "latitude": lat, "longitude": lon, "hourly": "temperature_2m", "forecast_days": 1, "timezone": "auto"})
        r.raise_for_status()
        js = r.json()
        ZoneInfo(js["timezone"])
        return {"elev": round(float(js["elevation"])), "tz": js["timezone"], "source": "lookup"}
    except Exception as e:
        log.warning("location lookup failed: %s", repr(e)[:160])
    def km(x):
        a = math.sin(math.radians(lat - x["lat"]) / 2) ** 2 + math.cos(math.radians(lat)) * math.cos(math.radians(x["lat"])) * math.sin(math.radians(lon - x["lon"]) / 2) ** 2
        return 12742 * math.asin(min(1, math.sqrt(a)))
    near = min(load_settings()["sites"], key=km)
    if km(near) > 400: return {"elev": None, "tz": None, "source": "none"}
    return {"elev": near["elev"], "tz": near["tz"], "source": "nearby", "from": near["name"]}

@app.get("/api/settings")
def get_settings(): return load_settings()

@app.put("/api/settings")
def put_settings(body: Settings):
    ids = [x.id for x in body.sites]
    if len(set(ids)) != len(ids): raise HTTPException(422, "Two sites share an id")
    wrong = kit.problem(body.kit.model_dump(), [r.model_dump() for r in body.rigs])
    if wrong: raise HTTPException(422, wrong)
    rigs = [r.id for r in body.rigs]
    if body.active_rig not in rigs: body.active_rig = rigs[0]
    live = [x.id for x in body.sites if not x.archived]
    if not live: raise HTTPException(422, "Keep at least one site that is not archived")
    if body.active_site not in live: body.active_site = live[0]
    query("INSERT INTO settings(id,body) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body", body.model_dump_json())
    return load_settings()

def find_rig(s, rid):
    rig = next((r for r in s["rigs"] if r["id"] == rid), None)
    if not rig: raise HTTPException(404, "Unknown rig")
    return rig

@app.put("/api/rig/{rid}/use")
def use_rig(rid: str):
    s = load_settings()
    s["active_rig"] = find_rig(s, rid)["id"]
    return put_settings(Settings(**s))

@app.put("/api/rig/{rid}/filters")
def set_filters(rid: str, body: FiltersOn):
    """Turn a rig's filters on or off. Stays that way until changed."""
    s = load_settings()
    for f in find_rig(s, rid)["filters"]: f["on"] = f["id"] in body.on
    return put_settings(Settings(**s))

@app.get("/api/log")
def get_log():
    rows = query("SELECT * FROM log ORDER BY day DESC, id DESC")
    for r in rows:
        i = engine.BY_ID.get(r["target"])
        r["name"] = engine.TARGETS[i]["name"] if i is not None else r["target"]
        r["ref"], r["cat"], r["kind"] = (engine.TARGETS[i][k] for k in ("ref", "cat", "kind")) if i is not None else ("", "", "")
    return rows

@app.post("/api/log", status_code=201)
def add_log(e: Entry):
    if e.target not in engine.BY_ID: raise HTTPException(404, "Unknown target")
    query("INSERT INTO log(target,day,filter,hours,site,notes,gear) VALUES(?,?,?,?,?,?,?)",
          e.target, e.day.isoformat(), e.filter, e.hours, e.site, e.notes, load_settings()["gear"]["name"])
    return {"ok": True}

@app.delete("/api/log/{eid}")
def del_log(eid: int):
    query("DELETE FROM log WHERE id=?", eid)
    return {"ok": True}

@app.put("/api/target/{tid}/flag")
def set_flag(tid: str, body: Flag):
    if tid not in engine.BY_ID: raise HTTPException(404, "Unknown target")
    if body.flag: query("INSERT INTO flags VALUES(?,?) ON CONFLICT(target) DO UPDATE SET flag=excluded.flag", tid, body.flag)
    else: query("DELETE FROM flags WHERE target=?", tid)
    return {"ok": True}

@app.put("/api/target/{tid}/tonight")
def set_pick(tid: str, body: Pick):
    """Choose a target for tonight or a later night. Choices belong to one night, so they are gone when the next one starts at 6 am."""
    if tid not in engine.BY_ID: raise HTTPException(404, "Unknown target")
    now = engine.night_of(datetime.now(timezone.utc), pick_site(load_settings(), body.site)["tz"])
    if not 0 <= ((body.night or now) - now).days <= MOST_DAYS: raise HTTPException(422, "Pick tonight or a later night")
    night = (body.night or now).isoformat()
    query("DELETE FROM picks WHERE night<?", (now - timedelta(days=2)).isoformat())
    if not body.on: query("DELETE FROM picks WHERE night=? AND target=?", night, tid)
    else:
        have = {r["target"] for r in query("SELECT target FROM picks WHERE night=?", night)}
        if tid not in have and len(have) >= MOST_PICKS: raise HTTPException(422, f"You already have {MOST_PICKS} targets for that night. Take one off first")
        query("INSERT OR IGNORE INTO picks VALUES(?,?)", night, tid)
    return {"ok": True, "night": night}

def my_photos():
    """Targets with the user's own picture, and a version number that changes with each upload."""
    return {p.name[:-10]: p.stat().st_mtime_ns // 1_000_000 for p in (DATA / "photos").glob("*_frame.jpg")}

class Photo(BaseModel):
    frame: str = Field(max_length=16_000_000)      # base64 JPEGs, already sized by the page
    thumb: str = Field(max_length=2_000_000)

@app.put("/api/target/{tid}/photo")
def set_photo(tid: str, body: Photo):
    if tid not in engine.BY_ID: raise HTTPException(404, "Unknown target")
    try: files = {k: base64.b64decode(getattr(body, k), validate=True) for k in ("thumb", "frame")}
    except (binascii.Error, ValueError): raise HTTPException(422, "That picture did not arrive in one piece")
    if not all(v.startswith(b"\xff\xd8\xff") for v in files.values()): raise HTTPException(422, "That is not a JPEG picture")
    for k, v in files.items():      # the frame goes last, since it marks the photo as ready
        path = DATA / "photos" / f"{tid}_{k}.jpg"
        tmp = path.with_suffix(f".{time.monotonic_ns()}.tmp")
        tmp.write_bytes(v); tmp.replace(path)
    return {"photo": my_photos()[tid]}

@app.delete("/api/target/{tid}/photo")
def del_photo(tid: str):
    if tid not in engine.BY_ID: raise HTTPException(404, "Unknown target")
    for k in ("frame", "thumb"): (DATA / "photos" / f"{tid}_{k}.jpg").unlink(missing_ok=True)
    return {"ok": True}

@app.get("/api/img/{tid}/mine")
def own_photo(tid: str, view: Literal["thumb", "frame"] = "thumb"):
    path = DATA / "photos" / f"{tid}_{view}.jpg"
    if tid not in engine.BY_ID or not path.exists(): raise HTTPException(404, "No photo yet")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=2592000"})

@app.get("/api/img/{tid}")
async def image(tid: str, view: Literal["thumb", "frame"] = "thumb"):
    """Sky survey cutout from CDS, fetched once and kept on disk."""
    if tid not in engine.BY_ID: raise HTTPException(404, "Unknown target")
    t = engine.TARGETS[engine.BY_ID[tid]]
    if view == "frame":
        o = engine.optics(load_settings()["gear"])
        fr = engine.framing(t, load_settings()["gear"]); up = fr["up"]
        w, h = (o["fov_h"], o["fov_w"]) if fr["tall"] else (o["fov_w"], o["fov_h"])
        px = (1200, round(1200 * h / w)) if w >= h else (round(1200 * w / h), 1200)
        fov = max(w, h) / 60
    else:
        up, px, fov = 0, (320, 320), min(max(t["w"], t["h"], 6) * 1.35 / 60, 40)
    path = DATA / "images" / f"{tid}_{view}_{fov:.2f}_{px[0]}_{t['ra']:g}_{t['dec']:g}_{up}.jpg"
    if not path.exists():
        async with IMG_GATE:
            if not path.exists():
                try:
                    r = await app.state.http.get("https://alasky.cds.unistra.fr/hips-image-services/hips2fits", params={
                        "hips": "CDS/P/Mellinger/color" if fov > 12 else "CDS/P/DSS2/color", "ra": t["ra"], "dec": t["dec"], "fov": round(fov, 4),
                        "width": px[0], "height": px[1], "projection": "TAN" if fov < 50 else "STG", "rotation_angle": -up, "format": "jpg"}, timeout=40)
                    r.raise_for_status()
                    if not r.content.startswith(b"\xff\xd8"): raise ValueError("not a JPEG")
                except (httpx.HTTPError, ValueError) as e:
                    log.warning("image %s failed: %s", tid, repr(e)[:160])
                    raise HTTPException(502, "Survey image unavailable")
                tmp = path.with_suffix(f".{time.monotonic_ns()}.tmp")
                tmp.write_bytes(r.content); tmp.replace(path)
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=2592000"})

@app.get("/api/library")
def get_library():
    lib, lost = library_totals()
    for k, v in lib.items():
        t = engine.TARGETS[engine.BY_ID[k]]; v["name"], v["ref"] = t["name"], t["ref"]
    return {"status": {**library.state, "mounted": library.mounted(IMAGES)}, "unmatched": lost,
            "targets": sorted(lib.values(), key=lambda v: v["nights"][0]["day"] if v["nights"] else "", reverse=True)}

@app.post("/api/library/scan")
async def start_scan():
    if not library.mounted(IMAGES): raise HTTPException(409, "No image folder is connected")
    if not library.state["scanning"]: app.state.scan = asyncio.create_task(scan_images())
    return {"ok": True}

class Alias(BaseModel):
    object: str = Field(max_length=200)
    target: Optional[str]

@app.put("/api/library/alias")
def set_alias(a: Alias):
    if a.target is None: query("DELETE FROM aliases WHERE object=?", a.object)
    elif a.target != "ignore" and a.target not in engine.BY_ID: raise HTTPException(404, "Unknown target")
    else: query("INSERT INTO aliases VALUES(?,?) ON CONFLICT(object) DO UPDATE SET target=excluded.target", a.object, a.target)
    return {"ok": True}

class Applied(BaseModel):
    hours: Optional[float] = Field(ge=0, le=5000)

@app.put("/api/library/applied/{tid}")
def set_applied(tid: str, body: Applied):
    if tid not in engine.BY_ID: raise HTTPException(404, "Unknown target")
    if body.hours is None: query("DELETE FROM applied WHERE target=?", tid)
    else: query("INSERT INTO applied VALUES(?,?) ON CONFLICT(target) DO UPDATE SET hours=excluded.hours", tid, body.hours)
    return {"ok": True}

@app.get("/api/health")
def health(): return {"ok": True}

PUBLIC = {"key": None, "at": 0.0, "body": None}
PUBLIC_LOCK = asyncio.Lock()

@app.get("/api/public/tonight")
async def public_tonight():
    """The limited view. Kept for a few minutes so visitors cannot keep the NAS busy."""
    async with PUBLIC_LOCK:
        s = load_settings(); st = pick_site(s, None); d = engine.night_of(datetime.now(timezone.utc), st["tz"])
        key = (d, json.dumps(s, sort_keys=True, default=str))
        if PUBLIC["key"] != key or time.monotonic() - PUBLIC["at"] > 600:
            wx = await weather.get(st, DATA, app.state.http)
            PUBLIC.update(body=await asyncio.to_thread(public.tonight, s, st, d, wx), key=key, at=time.monotonic())
    return PUBLIC["body"]

class Here(BaseModel):
    lat: float = Field(ge=-89, le=89, allow_inf_nan=False)
    lon: float = Field(ge=-180, le=180, allow_inf_nan=False)
    sky: Literal["city", "suburb", "dark"] = "suburb"

HERE_KEEP = 600         # seconds a visitor's answer stays in memory. It is never written to disk.
HERE = {"wx": {}, "body": {}}
HERE_LOCK = asyncio.Lock()
HERE_LIMIT = public.Limit()

@app.post(access.HERE)
async def public_here(request: Request):
    """The limited view for where a visitor is. The position is rounded again here, in case the page did not."""
    try: body = Here.model_validate_json(await request.body())
    except ValidationError: raise HTTPException(422, "That position could not be read.")
    lat, lon = round(body.lat, 1), round(body.lon, 1)
    def fresh():
        for kept in HERE.values():
            for k in [k for k, (at, _) in kept.items() if time.monotonic() - at > HERE_KEEP]: del kept[k]
        return HERE["body"].get((lat, lon, body.sky))
    if hit := fresh(): return hit[1]
    if not HERE_LIMIT.take(access.visitor(request.scope)): raise HTTPException(429, "Too many lookups in the last hour. Try again later.")
    async with HERE_LOCK:       # one at a time, so visitors cannot keep the NAS busy
        if hit := fresh(): return hit[1]
        if (lat, lon) not in HERE["wx"]:
            wx = await weather.passing(lat, lon, app.state.http)
            if not wx: raise HTTPException(503, "The weather service did not answer. Try again in a minute.")
            HERE["wx"][lat, lon] = (time.monotonic(), wx)
        wx = HERE["wx"][lat, lon][1]
        st = public.place(lat, lon, body.sky, wx); d = engine.night_of(datetime.now(timezone.utc), st["tz"])
        out = await asyncio.to_thread(public.tonight, load_settings(), st, d, wx)
        HERE["body"][lat, lon, body.sky] = (time.monotonic(), out)
    return out

app.include_router(login.router)
app.mount("/", StaticFiles(directory=STATIC, html=True), name="static")
app.add_middleware(access.Gate, static=STATIC)      # added last, so it runs before everything else
