"""Equipment library and rigs.

The kit holds each item once. A rig points at an optic, a camera, an optional reducer and the
filters that fit it. resolve() flattens a rig into the numbers the engine works with.
"""
from __future__ import annotations
import math, re

NONE = "none"        # the id of shooting without a filter
NONE_NAME = "No filter"

DEFAULT_KIT = {
    "optics": [{"id": "apertura-75q", "name": "Apertura 75Q", "kind": "scope", "focal": 405, "aperture": 75, "obstruction": 0,
                "focal_max": None, "fstop": None, "fstop_max": None, "mount": ""}],
    "reducers": [],
    "cameras": [{"id": "zwo-asi2600mc-air", "name": "ZWO ASI2600MC Air", "pixel": 3.76, "px_w": 6248, "px_h": 4176,
                 "read_noise": 1.5, "qe": 80, "ha_pass": 100, "mono": False, "mount": "astro"}],
    "filters": [{"id": "l-ultimate", "name": "L-Ultimate", "bw": 3.0}],
    "extras": [{"id": "zwo-am3n", "name": "ZWO AM3N mount"}, {"id": "zwo-tc40", "name": "ZWO TC40 tripod"}, {"id": "zwo-eaf", "name": "ZWO EAF"}],
}
DEFAULT_RIG = {"id": "main", "name": "Apertura 75Q + ASI2600MC Air", "optic": "apertura-75q", "reducer": None,
               "camera": "zwo-asi2600mc-air", "extras": ["zwo-am3n", "zwo-tc40", "zwo-eaf"], "focal": None, "fstop": None,
               "filters": [{"id": "none", "sub": 120, "on": True}, {"id": "l-ultimate", "sub": 300, "on": True}],
               "gust_limit": 35, "notes": "AC power"}
SPEC = ("pixel", "px_w", "px_h", "read_noise", "qe", "ha_pass", "mono")

def slug(name, taken):
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:34].strip("-") or "item"
    if base == NONE: base = "item"
    out, n = base, 2
    while out in taken: out, n = f"{base}-{n}", n + 1
    return out

def widest(optic, focal):
    """The largest opening a zoom offers at this focal length."""
    a, b = optic["fstop"], optic.get("fstop_max") or optic["fstop"]
    lo, hi = optic["focal"], optic.get("focal_max") or optic["focal"]
    if a == b or lo == hi: return a
    return a * (b / a) ** (math.log(focal / lo) / math.log(hi / lo))

def resolve(kit, rig):
    find = lambda k, i: next(x for x in kit[k] if x["id"] == i)
    o, cam = find("optics", rig["optic"]), find("cameras", rig["camera"])
    red = find("reducers", rig["reducer"]) if rig.get("reducer") else None
    focal, aperture = o["focal"], o.get("aperture")
    if o["kind"] == "lens":
        focal = min(max(rig.get("focal") or focal, focal), o.get("focal_max") or focal)
        aperture = focal / max(rig.get("fstop") or 0, widest(o, focal))
    filters = []
    for f in rig["filters"]:
        x = {"name": NONE_NAME, "bw": None} if f["id"] == NONE else find("filters", f["id"])
        filters.append({"id": f["id"], "name": x["name"], "bw": x["bw"], "sub": f["sub"], "on": f["on"]})
    if not any(f["on"] for f in filters): filters[0]["on"] = True
    roles = {find("extras", i).get("role") for i in rig.get("extras") or []}
    if "wheel" not in roles:        # one filter on the camera all night. If several are marked, the narrowest wins.
        keep = min((f for f in filters if f["on"]), key=lambda f: f["bw"] or math.inf)
        for f in filters: f["on"] = f is keep
    return {"id": rig["id"], "name": rig["name"], "optic": o["name"], "camera": cam["name"], "aperture": aperture, "focal": focal,
            "obstruction": o.get("obstruction") or 0, "reducer": red["factor"] if red else 1, **{k: cam[k] for k in SPEC},
            "filters": filters, "gust_limit": rig["gust_limit"], "wheel": "wheel" in roles, "rotator": "rotator" in roles}

def problem(kit, rigs):
    """Why this library cannot be saved, or None."""
    for k, items in kit.items():
        ids = [x["id"] for x in items]
        if len(set(ids)) != len(ids): return "Two items share an id"
        if NONE in ids: return "That id is reserved"
    for k, items in (("optics", kit["optics"]), ("cameras", kit["cameras"])):
        for x in items:
            if k == "optics" and not (x["aperture"] if x["kind"] == "scope" else x["fstop"]):
                return f"{x['name']} needs {'an aperture' if x['kind'] == 'scope' else 'an f-stop'}"
    ids = [r["id"] for r in rigs]
    if len(set(ids)) != len(ids): return "Two rigs share an id"
    for r in rigs:
        for k, want in (("optics", [r["optic"]]), ("cameras", [r["camera"]]), ("reducers", [r["reducer"]] if r["reducer"] else []),
                        ("extras", r["extras"]), ("filters", [f["id"] for f in r["filters"] if f["id"] != NONE])):
            have = {x["id"] for x in kit[k]}
            if any(w not in have for w in want): return f"{r['name']} uses equipment that is not in your library"
        fids = [f["id"] for f in r["filters"]]
        if len(set(fids)) != len(fids): return f"{r['name']} lists a filter twice"
        if not any(f["on"] for f in r["filters"]): return f"{r['name']} needs one filter choice turned on"
    return None

def from_gears(gears):
    """Turn rigs saved before the library existed into items plus rigs."""
    kit, rigs = {k: [] for k in DEFAULT_KIT}, []
    def add(k, name, **spec):
        for x in kit[k]:
            if x["name"] == name and all(x[a] == b for a, b in spec.items()): return x["id"]
        i = slug(name, {x["id"] for x in kit[k]})
        kit[k].append({"id": i, "name": name, **spec}); return i
    for g in gears:
        optic = add("optics", g.get("scope") or g["name"][:60], kind="scope", focal=g["focal"], aperture=g["aperture"],
                    obstruction=g.get("obstruction") or 0, focal_max=None, fstop=None, fstop_max=None, mount="")
        cam = g.get("camera") or f"{g['name'][:53]} camera"
        camera = add("cameras", cam, **{k: g[k] for k in SPEC}, mount="astro" if re.search(r"ASI|QHY|Player One", cam) else "")
        red = g.get("reducer") or 1
        reducer = add("reducers", f"{red:g}x {'reducer' if red < 1 else 'extender'}", factor=red) if red != 1 else None
        filters = [{"id": NONE, "sub": g["sub_broadband"], "on": True}]
        if g.get("dual_bw"):
            filters.append({"id": add("filters", g.get("dual_name") or f"{g['dual_bw']:g}nm filter", bw=g["dual_bw"]), "sub": g["sub_dual"], "on": True})
        extras, notes = [], g.get("notes") or ""
        if notes == "AM3N, TC40 tripod, EAF, AC power":
            extras, notes = [add("extras", x["name"]) for x in DEFAULT_KIT["extras"]], "AC power"
        rigs.append({"id": g["id"], "name": g["name"], "optic": optic, "reducer": reducer, "camera": camera, "extras": extras,
                     "focal": None, "fstop": None, "filters": filters, "gust_limit": g["gust_limit"], "notes": notes})
    return kit, rigs
