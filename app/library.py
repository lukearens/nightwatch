"""Reads image headers from the photo folder to total exposure time. Never writes to that folder.

Captured time comes from raw light frames. Applied time, what ended up in a stack, comes from
stacked masters that record it, or from a number the user enters.
"""
from __future__ import annotations
import logging, math, os, re, struct, time
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo
from . import engine

log = logging.getLogger("nightwatch.library")
FITS = {".fit", ".fits", ".fts"}
SKIP_DIRS = re.compile(r"^(\.|@|#|nightwatch$)")     # hidden folders, Synology's @eaDir and #recycle, and the app's own pictures
CALIB = re.compile(r"(^|[/_\-\s])(dark|flat|bias|darkflat|offset)s?(?=$|[/_\-\s.\d])", re.I)
MASTER = re.compile(r"^(master|result|integration|stack_|autosave|drizzle)", re.I)
state = {"scanning": False, "seen": 0, "last": None, "error": None}

SCHEMA = """
CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime REAL NOT NULL);
CREATE TABLE IF NOT EXISTS frames(key TEXT PRIMARY KEY, object TEXT NOT NULL, taken REAL, exp REAL NOT NULL,
    filter TEXT NOT NULL, camera TEXT NOT NULL, ra REAL, dec REAL, path TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS stacks(path TEXT PRIMARY KEY, object TEXT NOT NULL, seconds REAL NOT NULL, subs INTEGER NOT NULL,
    filter TEXT NOT NULL, ra REAL, dec REAL, mtime REAL NOT NULL);
CREATE TABLE IF NOT EXISTS aliases(object TEXT PRIMARY KEY, target TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS applied(target TEXT PRIMARY KEY, hours REAL NOT NULL);
"""

def _value(raw):
    raw = raw.strip()
    if raw.startswith("'"):
        m = re.match(r"'((?:[^']|'')*)'", raw)
        return m[1].replace("''", "'").rstrip() if m else raw.strip("'")
    raw = raw.split("/")[0].strip()
    if raw in ("T", "F"): return raw == "T"
    try: return float(raw.replace("D", "E"))
    except ValueError: return raw

def read_fits(path):
    head, history = {}, []
    with open(path, "rb") as f:
        for n in range(200):
            block = f.read(2880)
            if len(block) < 2880 or (n == 0 and not block.startswith(b"SIMPLE")): raise ValueError("not a complete FITS header")
            for i in range(0, 2880, 80):
                card = block[i:i + 80].decode("ascii", "replace")
                key = card[:8].strip()
                if key == "END": return head, history
                if key in ("HISTORY", "COMMENT"): history.append(card[8:].strip())
                elif card[8:10] == "= ": head.setdefault(key, _value(card[10:]))
    raise ValueError("header has no end")

def read_xisf(path):
    head, history = {}, []
    with open(path, "rb") as f:
        if f.read(8) != b"XISF0100": raise ValueError("not an XISF file")
        size = struct.unpack("<I", f.read(4))[0]
        if not 0 < size < 32_000_000: raise ValueError("odd XISF header size")
        f.read(4)
        root = ET.fromstring(f.read(size).rstrip(b"\0"))
    for e in root.iter():
        if e.tag.rsplit("}", 1)[-1] != "FITSKeyword": continue
        k = e.get("name", "").strip().upper()
        if k in ("HISTORY", "COMMENT"): history.append((e.get("value") or "") + " " + (e.get("comment") or ""))
        else: head.setdefault(k, _value(e.get("value", "")))
    return head, history

def _num(h, *keys):
    for k in keys:
        v = h.get(k)
        if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v): return float(v)
    return None

def _angle(v, hours=False):
    if isinstance(v, float): return v
    m = re.match(r"\s*([+-]?)(\d+)[\s:hd°]+(\d+)[\s:m']+([\d.]+)", str(v or ""))
    if not m: return None
    x = int(m[2]) + int(m[3]) / 60 + float(m[4]) / 3600
    return (-x if m[1] == "-" else x) * (15 if hours else 1)

def _when(v):
    m = re.match(r"(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(\.\d+)?", str(v or ""))
    if not m: return None
    try: return datetime(*map(int, m.groups()[:6]), tzinfo=timezone.utc).timestamp() + float(m[7] or 0)
    except ValueError: return None

def _filter(h, path, names):
    v = str(h.get("FILTER") or "").strip()
    if v: return v
    flat = lambda s: re.sub(r"[^a-z0-9]", "", s.lower())
    where = [flat(p) for p in Path(path).parts]
    for n in names:
        if len(flat(n)) > 3 and any(flat(n) in p for p in where): return n
    return "No filter" if any(p in ("nofilter", "broadband") for p in where) else ""

def describe(path, rel, names=()):
    """('frame' | 'stack' | None, record) for one file."""
    xisf = path.suffix.lower() == ".xisf"
    h, history = (read_xisf if xisf else read_fits)(path)
    kind = str(h.get("IMAGETYP") or h.get("FRAME") or "").lower()
    if re.search(r"dark|flat|bias|offset", kind) or (not kind and CALIB.search(rel)) or (MASTER.match(path.name) and CALIB.search(re.sub(r"^master", "master_", path.name, flags=re.I))):
        return None, None
    exp = _num(h, "EXPTIME", "EXPOSURE") or 0
    ra, dec = _num(h, "RA"), _num(h, "DEC")
    if ra is None: ra = _angle(h.get("OBJCTRA") or h.get("RA"), hours=True)
    if dec is None: dec = _angle(h.get("OBJCTDEC") or h.get("DEC"))
    obj = str(h.get("OBJECT") or "").strip()
    if not obj:      # ASIAIR style: Light_M 31_180.0s_Bin1_...
        m = re.match(r"(?:Light|Stacked\d*)_(.+?)_\d+(?:\.\d+)?m?s_", path.name, re.I)
        obj = m[1] if m else ""
    base = dict(object=obj, filter=_filter(h, rel, names), ra=ra, dec=dec, path=rel)
    if path.name.lower().startswith("stacked"): return None, None     # ASIAIR live stacks repeat the raw subs
    subs = _num(h, "STACKCNT", "NCOMBINE", "NUMFRAME") or 0
    for line in history:
        m = re.search(r"numberOfImages:\s*(\d+)", line)
        if m: subs = max(subs, int(m[1]))
    live = _num(h, "LIVETIME") or 0
    if subs > 1 or live > exp * 1.5 > 0 or MASTER.match(path.name):
        seconds = live or subs * exp
        return ("stack", {**base, "seconds": seconds, "subs": int(subs)}) if seconds > 0 else (None, None)
    if xisf or exp < 1: return None, None
    taken = _when(h.get("DATE-OBS"))
    camera = str(h.get("INSTRUME") or "").strip()
    # Copies, moves and calibrated versions of a sub keep its start time, so each one counts once
    key = f"{taken:.3f}|{exp:.2f}" if taken else f"{path.name}|{exp:.2f}"
    return "frame", {**base, "key": key, "taken": taken or path.stat().st_mtime, "exp": exp, "camera": camera}

def mounted(root):
    """A folder that is missing or empty counts as not connected."""
    try: return any(not SKIP_DIRS.match(e.name) for e in os.scandir(root))
    except OSError: return False

def _store(c, found):
    """Write a batch in one quick step. Files are read beforehand, so a slow disk never blocks other saves."""
    with c:
        for rel, size, mtime, kind, r in found:
            c.execute("DELETE FROM stacks WHERE path=?", (rel,))
            if kind == "frame":
                c.execute("""INSERT INTO frames VALUES(:key,:object,:taken,:exp,:filter,:camera,:ra,:dec,:path) ON CONFLICT(key) DO UPDATE SET
                    object=CASE WHEN object='' THEN excluded.object ELSE object END, filter=CASE WHEN filter='' THEN excluded.filter ELSE filter END,
                    ra=COALESCE(ra,excluded.ra), dec=COALESCE(dec,excluded.dec)""", r)
            elif kind == "stack":
                c.execute("INSERT INTO stacks VALUES(:path,:object,:seconds,:subs,:filter,:ra,:dec,:mtime)", {**r, "mtime": mtime})
            c.execute("INSERT OR REPLACE INTO files VALUES(?,?,?)", (rel, size, mtime))

def scan(root, connect, names=()):
    if state["scanning"]: return
    state.update(scanning=True, seen=0, error=None)
    try:
        if not mounted(root): return
        c = connect()
        try:
            known = {r[0]: (r[1], r[2]) for r in c.execute("SELECT path,size,mtime FROM files")}
            now, found = time.time(), []
            for folder, dirs, files in os.walk(root):
                dirs[:] = sorted(d for d in dirs if not SKIP_DIRS.match(d))
                for name in files:
                    path = Path(folder) / name
                    ext = path.suffix.lower()
                    if name.startswith(".") or not (ext in FITS or (ext == ".xisf" and MASTER.match(name))): continue
                    try: st = path.stat()
                    except OSError: continue
                    rel = path.relative_to(root).as_posix()
                    state["seen"] += 1
                    if known.get(rel) == (st.st_size, st.st_mtime) or now - st.st_mtime < 20: continue
                    try: kind, r = describe(path, rel, names)
                    except PermissionError: state["error"] = "Some files could not be opened. Check folder permissions."; continue
                    except (OSError, ValueError, ET.ParseError, struct.error) as e: log.info("skipped %s: %s", rel, e); kind = None
                    found.append((rel, st.st_size, st.st_mtime, kind, r if kind else None))
                    if len(found) >= 100: _store(c, found); found = []
            _store(c, found)
            # A replaced master should not linger. Raw subs stay counted even after they are deleted.
            gone = [p for (p,) in c.execute("SELECT path FROM stacks").fetchall() if not (Path(root) / p).exists()]
            with c:
                for p in gone:
                    c.execute("DELETE FROM stacks WHERE path=?", (p,)); c.execute("DELETE FROM files WHERE path=?", (p,))
            state["last"] = time.time()
        finally: c.close()
    except Exception as e:
        log.exception("scan failed"); state["error"] = f"Scan failed: {type(e).__name__}"
    finally: state["scanning"] = False

def _norm(s):
    s = re.sub(r"[^a-z0-9]", "", s.lower())
    s = re.sub(r"^messier", "m", s); s = re.sub(r"^(sharpless2?|sh)(?=\d)", "sh2", s) if not s.startswith("sh2") else s
    return re.sub(r"^(ngc|ic|m|b|ldn|vdb)0+(?=\d)", r"\1", s)

NAMES = {}
for _t in engine.TARGETS:
    for _n in (_t["ref"], _t["name"], re.sub(r" \(.*", "", _t["name"])):
        if _n: NAMES.setdefault(_norm(_n), _t["id"])
for _t in engine.TARGETS:       # then everything else in the frame, and names without their last word, like Lobster Claw
    _short = re.sub(r" (Nebula|Galaxy|Cluster)$", "", _t["name"])
    for _n in (*_t["cat"].split(", "), _short if " " in _short else "", *(_t["name"].split(" and ") if " and " in _t["name"] else ())):
        if _n: NAMES.setdefault(_norm(_n), _t["id"])

def match(obj, ra, dec, aliases):
    """Target id, 'ignore', or None. Names win, then the position in the header."""
    if obj in aliases: return aliases[obj]
    n = _norm(obj)
    if n in NAMES: return NAMES[n]
    short = re.sub(r"(panel|pane|mosaic|p)?\d{1,2}(of\d+)?$", "", n) if re.search(r"panel|mosaic|_\d+-\d+$", obj, re.I) else n
    if short in NAMES: return NAMES[short]
    if ra is None or dec is None: return None
    best, val = None, 1.0
    for t in engine.TARGETS:
        if max(t["w"], t["h"]) > 500: continue      # wide fields would claim nearly anything
        x = math.radians(ra - t["ra"]) * math.cos(math.radians(dec))
        sep = math.degrees(math.hypot(math.atan2(math.sin(x), math.cos(x)), math.radians(dec - t["dec"])))
        r = sep / (max(t["w"], t["h"]) / 120 + 0.25)
        if r < val: best, val = t["id"], r
    return best

def summary(rows, stacks, aliases, manual, tz):
    """Totals by target, plus names that need the user's help."""
    zone, cache = ZoneInfo(tz), {}
    def find(o, ra, dec):
        k = (o, None if ra is None else round(ra, 1), None if dec is None else round(dec, 1))
        if k not in cache: cache[k] = match(o, ra, dec, aliases)
        return cache[k]
    blank = lambda: {"seconds": 0.0, "subs": 0, "filters": defaultdict(float), "nights": defaultdict(float), "names": set(), "stack": {}}
    out, lost = defaultdict(blank), defaultdict(lambda: {"seconds": 0.0, "subs": 0})
    for r in rows:
        tid = find(r["object"], r["ra"], r["dec"])
        if tid == "ignore": continue
        if tid is None or tid not in engine.BY_ID:
            lost[r["object"]]["seconds"] += r["exp"]; lost[r["object"]]["subs"] += 1; continue
        t = out[tid]
        t["seconds"] += r["exp"]; t["subs"] += 1; t["names"].add(r["object"])
        t["filters"][r["filter"]] += r["exp"]
        t["nights"][(datetime.fromtimestamp(r["taken"], zone) - timedelta(hours=12)).date().isoformat()] += r["exp"]
    for s in sorted(stacks, key=lambda s: s["mtime"]):       # the newest stack per filter wins
        tid = find(s["object"], s["ra"], s["dec"])
        if tid in engine.BY_ID: out[tid]["stack"][s["filter"]] = s
    for tid in manual:
        if tid in engine.BY_ID: out[tid]
    res = {}
    for tid, t in out.items():
        st = t["stack"].values()
        applied = manual.get(tid, sum(s["seconds"] for s in st) / 3600 if st else None)
        res[tid] = {"id": tid, "captured": round(t["seconds"] / 3600, 2), "subs": t["subs"],
                    "applied": round(applied, 2) if applied is not None else None,
                    "source": "manual" if tid in manual else "stack" if st else None,
                    "stack_files": [s["path"].rsplit("/", 1)[-1] for s in st],
                    "names": sorted(x for x in t["names"] if x),
                    "filters": [{"name": k, "hours": round(v / 3600, 2)} for k, v in sorted(t["filters"].items(), key=lambda q: -q[1])],
                    "nights": [{"day": k, "hours": round(v / 3600, 2)} for k, v in sorted(t["nights"].items(), reverse=True)]}
    return res, [{"object": k, "hours": round(v["seconds"] / 3600, 2), "subs": v["subs"]} for k, v in sorted(lost.items(), key=lambda q: -q[1]["seconds"])]
