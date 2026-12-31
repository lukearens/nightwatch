import copy, json, os, tempfile
from datetime import date, datetime, timezone
import httpx, numpy as np, pytest
from fastapi.testclient import TestClient
from app import engine as e, main, weather
HOME, DARK = e.DEFAULTS["sites"]
WHEEL = {"id": "efw", "name": "Wheel", "role": "wheel"}
def with_extras(*extra, on=(True, True)):
    """The default rig plus a filter wheel, a rotator, or neither."""
    k, r = copy.deepcopy(e.DEFAULTS["kit"]), copy.deepcopy(e.DEFAULTS["rigs"][0])
    k["extras"] += extra; r["extras"] += [x["id"] for x in extra]
    for f, v in zip(r["filters"], on): f["on"] = v
    return {**e.DEFAULTS, "gear": main.kit.resolve(k, r)}
BOTH = with_extras(WHEEL)
W = {"x-nightwatch": "1"}

def by(res): return {r["id"]: r for r in res}

def test_geometry_against_known_values():
    ng = e.site_night(HOME, date(2026, 12, 23)); ev = e.events(ng)
    assert ev["illum"] > .98                                   # full Moon 24 Dec 2026 UTC
    sunset = datetime.fromtimestamp(ev["sunset"], timezone.utc)
    assert (sunset.hour, sunset.minute // 10) == (22, 5)       # about 4:54 pm CST
    i = e.BY_ID["m42"]
    assert ng["alt"][i].max() == pytest.approx(90 - 43.5446 - 5.38, abs=.3)

def test_altaz_matches_astropy():
    import astropy.units as u
    from astropy.coordinates import AltAz, EarthLocation, SkyCoord
    from astropy.time import Time
    ng = e.site_night(HOME, date(2027, 3, 10)); k = 60
    fr = AltAz(obstime=Time(ng["unix"][k], format="unix"), location=EarthLocation(lat=HOME["lat"]*u.deg, lon=HOME["lon"]*u.deg))
    c = SkyCoord(e.RA*u.deg, e.DEC*u.deg).transform_to(fr)
    assert np.abs(c.alt.deg - ng["alt"][:, k]).max() < .05

def test_moon_and_site_effects():
    full, new = (by(e.evaluate(BOTH, HOME, d)) for d in (date(2026, 12, 23), date(2027, 1, 7)))
    dark = by(e.evaluate(BOTH, DARK, date(2027, 1, 7)))
    assert full["ngc7023"]["moon_eff"] < .8 and new["ngc7023"]["moon_eff"] > .99
    r = new["ldn1235"]["ref_hours"]
    assert r["home"] > 8 * r["dark"]
    assert dark["m33"]["need"] < new["m33"]["need"]

def test_bright_moon_lowers_broadband():
    near = lambda day, site=HOME: by(e.evaluate(BOTH, site, day))
    full, new = near(date(2026, 12, 23)), near(date(2027, 1, 7))
    drop = lambda k: full[k]["score"] / new[k]["score"]
    assert drop("m81") < .55 and drop("m42") > .8 and drop("m81") < drop("ngc869") < 1
    assert full["m81"]["moon_glow"] > .8 and "bright Moon hurts broadband" in full["m81"]["why"]
    assert full["m42"]["moon_glow"] == 0 == new["m81"]["moon_glow"]
    # A half Moon that sets or rises partway through only counts for the time it is up
    assert near(date(2026, 12, 30))["m81"]["score"] > .9 * new["m81"]["score"]

def test_night_rollover():
    f = lambda h, d=23: e.night_of(datetime(2026, 12, d, h, tzinfo=timezone.utc), "America/Chicago")
    assert f(12) == date(2026, 12, 23) and f(11) == date(2026, 12, 22)      # 6 am looks ahead to tonight, 5 am does not
    assert f(8, 24) == date(2026, 12, 23)   # 2 am is still the same night

def test_optics_and_mosaic():
    o = e.optics(e.DEFAULTS["gear"])
    assert o["scale"] == pytest.approx(1.915, abs=.01) and o["fov_w"] / 60 == pytest.approx(3.32, abs=.02)
    assert not e.framing({"w": 60, "h": 190, "pa": 90}, e.DEFAULTS["gear"])["mosaic"]
    assert e.framing({"w": 200, "h": 180, "pa": 90}, e.DEFAULTS["gear"])["panels"] == [1, 2]

def test_horizon_blocks():
    s = copy.deepcopy(HOME); s["horizon"] = [[0, 0], [90, 0], [135, 70], [225, 70], [270, 0]]
    d = date(2027, 1, 7)
    assert by(e.evaluate(BOTH, s, d))["m42"]["hours"] < by(e.evaluate(BOTH, HOME, d))["m42"]["hours"]

@pytest.mark.parametrize("day", [date(2026, 6, 21), date(2027, 3, 14), date(2026, 11, 1)])
def test_every_night_evaluates(day):
    for s in (HOME, {**HOME, "lat": 69.6, "lon": 18.9, "tz": "Europe/Oslo"}):
        ng = e.site_night(s, day); res = e.evaluate({**BOTH, "sites": [s]}, s, day)
        json.dumps([res, e.events(ng), e.sequence(res, ng)], allow_nan=False)

def hours(a, b, cloud, **k):
    return [{"t": t, "cloud": cloud(t), "temp": 0, "dew": -8, "wind": 5, "gust": 10, "precip": 0} | k for t in range(int(a) // 3600 * 3600, int(b) + 3600, 3600)]

def test_polar_align_time_follows_the_sky_and_the_gear():
    assert [round(e.twilight_sky(x), 1) for x in (-5, -10, -15)] == [11.8, 18.0, 21.3]
    ng = e.site_night(HOME, date(2027, 1, 7)); ev = e.events(ng); g = BOTH["gear"]
    at = e.polar_align(ng, g, HOME); assert ev["sunset"] + 20 * 60 < at < ev["dark_start"] and "polar_align" not in ev      # kept out of the outside view
    only = lambda i: {**g, "filters": [{**f, "on": f["id"] == i} for f in g["filters"]]}
    clear, narrow = e.polar_sun(only("none"), 18), e.polar_sun(only("l-ultimate"), 18); assert -15 < narrow < clear <= -5      # a narrow filter has to wait longer
    assert e.polar_sun({**only("l-ultimate"), "aperture": 50}, 18) < narrow and e.polar_sun({**only("l-ultimate"), "aperture": 30}, 18) is not None and e.polar_sun(only("l-ultimate"), 16) <= narrow <= e.polar_sun(only("l-ultimate"), 21.9)
    assert e.polar_sun({**only("l-ultimate"), "aperture": 5}, 18) is None

def test_verdicts():
    ev = e.events(e.site_night(HOME, date(2027, 1, 7))); a, b = ev["dark_start"], ev["dark_end"]
    v = lambda *x, **k: weather.verdict({"hours": hours(a, b, *x, **k)}, ev, 35)["status"]
    assert v(lambda t: 0) == "go" and v(lambda t: 100) == "no" and v(lambda t: 0, gust=60) == "no"
    assert v(lambda t: 0 if t < a + 3 * 3600 else 100) == "maybe"
    assert weather.verdict({"hours": []}, ev, 35)["status"] == "unknown"

def test_forecast_steers_the_plan():
    d = date(2026, 12, 23); ng = e.site_night(HOME, d); ev = e.events(ng)
    wx = {"hours": hours(ev["sunset"] - 9e3, ev["sunrise"] + 9e3, lambda t: 0 if t > ev["dark_end"] - 4 * 3600 else 100)}
    res = e.evaluate(BOTH, HOME, d, wx); block = weather.verdict(wx, ev, 35)["block"]
    assert by(res)["m42"]["score"] < by(res)["m81"]["score"]
    seq = e.sequence(res, ng, block)
    alt = e.alternates(res, ng, seq, block); assert 1 <= len(alt) <= 3 and not {x["id"] for x in alt} & {x["id"] for x in seq}
    assert all(x["end"] - x["start"] >= 5400 and x["start"] >= block[0] - 1800 for x in alt)
    assert seq and all(s["start"] >= block[0] - 1800 for s in seq)
    assert all(block[0] - 1800 <= s["from"] <= s["start"] < s["end"] <= s["to"] for s in seq)

METEO = {"hourly": {"time": [1798070400 + 3600 * i for i in range(48)], **{k: [10] * 48 for k in weather.FIELDS}}}
SEVEN = {"init": "2026122312", "dataseries": [{"timepoint": 3, "seeing": 4, "transparency": -9999}]}

def test_weather_parsing():
    assert len(weather.parse_open_meteo(METEO)) == 48
    r = weather.parse_7timer(SEVEN)[0]
    assert r["seeing"] == 4 and r["transparency"] is None and r["t"] == datetime(2026, 12, 23, 15, tzinfo=timezone.utc).timestamp()

def test_model_agreement():
    import time
    ev = e.events(e.site_night(HOME, date(2027, 1, 7))); ts = list(range(int(ev["sunset"]) // 3600 * 3600, int(ev["sunrise"]) + 7200, 3600)); n = len(ts)
    def run(**c):
        js = {"hourly": {"time": ts, **{f"cloud_cover_{k}": v for k, v in c.items()}}}
        return weather.agreement({"models": {**weather.parse_models(js), "fetched": time.time()}}, ev)
    clear, gray = [0] * n, [100] * n
    r = run(gfs_hrrr=clear, gem_regional=clear, ecmwf_ifs=clear, gfs_global=[None] * n)
    assert r["level"] == "agree" and [m["name"] for m in r["models"]] == ["HRRR", "RDPS", "ECMWF"]
    assert r["models"][0]["clear"] == pytest.approx(ev["dark_hours"], abs=.1)
    assert run(gfs_hrrr=clear, gem_regional=clear, ecmwf_ifs=clear, gfs_global=gray)["level"] == "mostly"
    assert run(gfs_hrrr=clear, gem_regional=gray)["level"] == "split"
    late = [0 if t < ev["dark_end"] - 3 * 3600 else 100 for t in ts]      # two see cloud before dawn, two do not
    assert run(gfs_hrrr=late, gem_regional=clear, ecmwf_ifs=clear, gfs_global=late)["level"] == "mostly"
    assert run(gfs_hrrr=clear[:5] + [None] * (n - 5), gfs_global=clear) is None      # one stops partway, so nothing to compare
    assert weather.agreement({"hours": []}, ev) is None

def test_models_reach_the_page_and_may_fail(tmp_path):
    import asyncio, time
    ts = [int(time.time()) // 3600 * 3600 + 3600 * i for i in range(48)]; down = []
    def handler(req):
        if "models" not in req.url.params: return httpx.Response(200, json={"hourly": {"time": ts, **{k: [10] * 48 for k in weather.FIELDS}}}) if "open-meteo" in req.url.host else httpx.Response(500)
        if down: return httpx.Response(400, json={"error": True})
        return httpx.Response(200, json={"hourly": {"time": ts, **{f"cloud_cover_{m}": [20] * 48 for m in req.url.params["models"].split(",")}}})
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
            first = await weather.get(HOME, tmp_path, c); down.append(1)
            return first, await weather.get(HOME, tmp_path, c, force=True)
    first, second = asyncio.run(run())
    ev = {"dark_start": ts[2], "dark_end": ts[12], "sunset": ts[1], "sunrise": ts[13]}
    assert [m["name"] for m in weather.agreement(first, ev)["models"]] == ["HRRR", "RDPS", "ECMWF", "GFS"]
    assert second["hours"] and second["models"] == first["models"]      # a failed comparison keeps the last one

def test_backup_forecast():
    step = lambda p, c: {"timepoint": p, "cloudcover": c, "temp2m": -5, "rh2m": 12, "wind10m": {"speed": 2, "direction": "NW"}}
    r = weather.backup_hours({"init": "2026122312", "dataseries": [step(3, 1), step(6, 9), step(9, 9), {"timepoint": 12, "cloudcover": -9999}]})
    assert len(r) == 6 and r[0]["cloud"] == 3 and r[3]["cloud"] == 97 and -8.5 < r[0]["dew"] < -7

@pytest.fixture
def client(monkeypatch):
    calls, start = [], int(datetime.now(timezone.utc).timestamp()) // 3600 * 3600 - 86400        # a forecast around today, so tonight always has one
    def handler(req):
        calls.append(req.url.host)
        if "open-meteo" in req.url.host: return httpx.Response(200, json={**METEO, "hourly": {"time": [start + 3600 * i for i in range(96)], **{k: [10] * 96 for k in weather.FIELDS}}})
        if "7timer" in req.url.host: return httpx.Response(500)
        return httpx.Response(200, content=b"\xff\xd8jpeg")
    real = httpx.AsyncClient
    monkeypatch.setattr(main.httpx, "AsyncClient", lambda **k: real(transport=httpx.MockTransport(handler)))
    with TestClient(main.app, client=("192.168.1.50", 1)) as c: c.calls = calls; yield c

def test_api(client):
    d = client.get("/api/tonight").json()
    assert d["targets"] and d["weather"]["hours"] and not d["weather"]["sky"]      # one service down is fine
    assert client.get("/api/tonight?site=nope").status_code == 404
    assert len(client.get("/api/outlook").json()["nights"]) == 10
    assert len(client.get("/api/target/m31/months").json()["months"]) == 12
    entry = {"target": "m31", "day": "2026-12-23", "filter": "No filter", "hours": 2.5, "site": "x"}
    assert client.post("/api/log", json=entry).status_code == 403
    assert client.post("/api/log", json=entry, headers=W).status_code == 201
    assert client.post("/api/log", json={**entry, "hours": -1}, headers=W).status_code == 422
    assert by(client.get("/api/tonight").json()["targets"])["m31"]["logged"] == 2.5
    client.delete(f"/api/log/{client.get('/api/log').json()[0]['id']}", headers=W)
    assert client.get("/api/log").json() == []
    client.put("/api/target/m31/flag", json={"flag": "done"}, headers=W)
    assert by(client.get("/api/tonight").json()["targets"])["m31"]["flag"] == "done"
    s = client.get("/api/settings").json(); s["sites"][0]["horizon"] = [[0, 10], [180, 30]]
    assert client.put("/api/settings", json=s, headers=W).json()["sites"][0]["horizon"] == [[0, 10], [180, 30]]
    s["sites"][0]["tz"] = "Mars/Base"; assert client.put("/api/settings", json=s, headers=W).status_code == 422

def test_compare_and_archive(client):
    s = client.get("/api/settings").json()
    s["sites"].append({**s["sites"][1], "id": "far", "name": "Far", "sqm": 21.9, "drive_min": 90})
    assert client.put("/api/settings", json=s, headers=W).status_code == 200
    r = client.get("/api/compare?day=2027-01-07").json(); rows = {x["id"]: x for x in r["sites"]}
    assert r["base"] == "home" and rows["home"]["gain"]["all"] == 1
    assert rows["far"]["gain"]["broad"] > rows["dark"]["gain"]["broad"] > 3
    assert [x["worth"] for x in r["sites"]] == sorted((x["worth"] for x in r["sites"]), reverse=True)
    s["sites"][2]["archived"] = True; s["active_site"] = "far"
    assert client.put("/api/settings", json=s, headers=W).json()["active_site"] == "home"
    assert client.get("/api/tonight?site=far").status_code == 404
    assert len(client.get("/api/compare").json()["sites"]) == 2
    for x in s["sites"]: x["archived"] = True
    assert client.put("/api/settings", json=s, headers=W).status_code == 422

def test_locate(client):
    near = client.get("/api/locate?lat=43.2&lon=-97.2").json()       # mock has no zone, so it borrows
    assert near["source"] == "nearby" and near["tz"] == "America/Chicago"
    assert client.get("/api/locate?lat=-30&lon=-70").json()["tz"] is None
    METEO.update(timezone="America/Denver", elevation=1604.4)
    try: assert client.get("/api/locate?lat=43.9&lon=-103.4").json() == {"elev": 1604, "tz": "America/Denver", "source": "lookup"}
    finally: del METEO["timezone"], METEO["elevation"]
    assert client.get("/api/locate?lat=95&lon=0").status_code == 422

def test_seasons(client):
    r = client.get("/api/seasons?site=home").json()
    assert len(r) == len(e.TARGETS)
    for t in ("m42", "m31", "ngc7000"):      # must agree with the single target view
        assert r[t] == client.get(f"/api/target/{t}/months?site=home").json()["months"]
    assert max(range(12), key=lambda i: r["m42"][i]) in (0, 11) and r["m42"][6] == 0

def rig(filters=(("none", None, 120, True), ("l-ultimate", 3.0, 300, True)), **k):
    names = {"none": "No filter", "l-ultimate": "L-Ultimate"}
    return {**e.DEFAULTS, "gear": {**e.DEFAULTS["gear"], **k, "filters": [{"id": i, "name": names.get(i, i), "bw": b, "sub": s, "on": on} for i, b, s, on in filters]}}
NONE, ULT = ("none", None, 120, True), ("l-ultimate", 3.0, 300, True)
LENS = dict(kind="lens", aperture=None, obstruction=0, mount="EF")

def test_rig_physics():
    d = date(2027, 1, 7); ref = lambda *f, **k: by(e.evaluate(rig(f or (NONE, ULT), **k), HOME, d))
    a = ref()
    assert a["m101"]["ref_hours"]["home"] == pytest.approx(31.3, abs=.2)       # the standard rig keeps its calibration
    assert a["ic1805"]["ref_hours"]["home"] == pytest.approx(6.0, abs=.1)
    none, wide, dslr, mono = ref(NONE), ref(NONE, ("x", 7, 300, True)), ref(ha_pass=25), ref(mono=True, qe=91)
    t = "ic1805"
    assert a[t]["need"] < wide[t]["need"] < none[t]["need"] and none[t]["filter"] == "No filter"
    assert dslr[t]["need"] > 2 * a[t]["need"] and dslr["m101"]["need"] == a["m101"]["need"]
    assert mono[t]["need"] < a[t]["need"]
    assert e.optics(rig(reducer=.7)["gear"])["f_ratio"] == pytest.approx(3.78)
    big = ref(aperture=203, focal=2032, obstruction=34)
    assert big["m57"]["frame"]["score"] > a["m57"]["frame"]["score"] and big["m31"]["frame"]["mosaic"]

def test_best_filter_and_toggles():
    d = date(2027, 1, 7); run = lambda *f: e.evaluate(rig(f), HOME, d)
    both = by(run(NONE, ULT)); assert both["ic1805"]["filter"] == "L-Ultimate" and both["m101"]["filter"] == "No filter"
    off = by(run(NONE, (*ULT[:3], False))); assert off["ic1805"]["filter"] == "L-Ultimate"
    assert {f["id"]: f["need"] for f in off["ic1805"]["filters"]} == {f["id"]: f["need"] for f in both["ic1805"]["filters"]}   # still shown for comparison
    only = by(run((*NONE[:3], False), ULT))
    assert only["ic1805"]["fits_filter"] and only["m42"]["fits_filter"] and not only["m101"]["fits_filter"]
    assert only["m101"]["need"] == both["m101"]["need"] and "better without a filter" in only["m101"]["why"]      # planned with what would suit it
    assert not off["ic1805"]["fits_filter"] and off["m42"]["fits_filter"] and off["m101"]["fits_filter"]
    assert all(r["fits_filter"] for r in both.values()) and all(r["fits_filter"] for r in run(NONE))
    three = by(run(NONE, ULT, ("x", 7, 300, True)))["ic1805"]; assert three["filter"] == "L-Ultimate" and len(three["filters"]) == 3

def test_neighbors_look_alike_on_the_timeline():
    """Heart and Soul are side by side, so their whole windows match even when one only gets a short slot."""
    d = date(2026, 12, 24); ng = e.site_night(HOME, d); res = by(e.evaluate(BOTH, HOME, d))
    pick = lambda i, score: {**res[i], "score": score, "fits_filter": True, "flag": None}
    rows = [pick("m42", 90), pick("ic1848", 80), pick("ic1805", 70)]; seq = e.sequence(rows, ng)
    soul = next(x for x in seq if x["id"] == "ic1848"); heart = next({"start": x["from"], "end": x["to"]} if "from" in x else x for x in seq + e.alternates(rows, ng, seq) if x["id"] == "ic1805")
    assert len({x["id"] for x in seq}) == len(seq) and soul["end"] - soul["start"] < soul["to"] - soul["from"]
    assert abs(soul["from"] - heart["start"]) <= 3600 and abs(soul["to"] - heart["end"]) <= 3600

def test_astro_mods():
    """Cameras saved before mods existed still load, and a modified camera needs less time on red nebulas."""
    cam = {"id": "dslr", "name": "DSLR", "pixel": 6.54, "px_w": 5472, "px_h": 3648, "read_noise": 2.5, "qe": 50, "ha_pass": 25, "mount": "EF"}
    assert main.Camera(**cam).mod == "" and main.Camera(**cam, mod="full").mod == "full"
    with pytest.raises(ValueError): main.Camera(**cam, mod="other")
    def need(ha):
        k, r = copy.deepcopy(e.DEFAULTS["kit"]), copy.deepcopy(e.DEFAULTS["rigs"][0]); k["cameras"].append({**cam, "mono": False, "ha_pass": ha}); r["camera"] = "dslr"
        return by(e.evaluate({**e.DEFAULTS, "gear": main.kit.resolve(k, r)}, HOME, date(2026, 12, 24)))["ngc1499"]
    assert need(95)["ref_hours"]["home"] < need(25)["ref_hours"]["home"] / 2 and need(95)["score"] > need(25)["score"]

def test_neighbors_nudge_the_score():
    t = lambda i: e.TARGETS[e.BY_ID[i]]; ids = lambda i: [x for x, _ in e.PAIRS[i]]; g = BOTH["gear"]
    fish = next(x["id"] for x in e.TARGETS if x["name"].startswith("Fish Head")); assert fish not in ids("ic1805") and "ic1805" not in ids(fish)     # a piece of the Heart
    assert "pelican" in " ".join(e.TARGETS[e.BY_ID[x]]["name"].lower() for x in ids("ngc7000"))      # touching, but a target of its own
    man = next(x["id"] for x in e.TARGETS if x["name"].startswith("Running Man")); assert e.share_frame(t("m42"), [t(man)], g, 90) == [man] and e.share_frame(t("ic1805"), [t("ic1848")], g, 90) == []
    res = e.evaluate(BOTH, HOME, date(2026, 12, 24)); r = by(res)
    assert {"id": man, "same_frame": True} in r["m42"]["neighbors"] and {"id": "ic1805", "same_frame": False} in r["ic1848"]["neighbors"]
    assert [x["score"] for x in res] == sorted((x["score"] for x in res), reverse=True) and all(0 <= x["score"] <= 100 for x in res)
    assert all(r[n["id"]]["fits_filter"] for x in res for n in x["neighbors"]) and fish not in [n["id"] for n in r["ic1848"]["neighbors"]]
    for x in res:       # everything named as sharing the frame fits at once
        both = [t(n["id"]) for n in x["neighbors"] if n["same_frame"]]
        assert not both or any(len(e.share_frame(t(x["id"]), both, g, a)) == len(both) for a in (x["frame"]["angle"], 90, 0))
    narrow = by(e.evaluate(with_extras(on=(False, True)), HOME, date(2026, 12, 24)))      # the Running Man only reflects light, so a narrow filter rules it out
    assert man not in [n["id"] for n in narrow["m42"]["neighbors"]]
    alone = by(e.evaluate(BOTH, HOME, date(2026, 12, 24), flags={"ic1805": "hidden", fish: "hidden"}))      # hidden targets add nothing
    assert "ic1805" not in [n["id"] for n in alone["ic1848"]["neighbors"]] and alone["ic1848"]["score"] < r["ic1848"]["score"] <= alone["ic1848"]["score"] * 1.16

def test_my_own_picks_lead_the_night():
    d = date(2026, 12, 24); ng = e.site_night(HOME, d); res = e.evaluate(BOTH, HOME, d); r = by(res)
    length = lambda x: x["end"] - x["start"]
    def check(seq):
        assert all(x["end"] <= y["start"] + 1 for x, y in zip(seq, seq[1:])) and all(x["from"] <= x["start"] < x["end"] <= x["to"] for x in seq)
        for x in seq: assert r[x["id"]]["start"] - 1 <= x["start"] and x["end"] <= r[x["id"]]["end"] + 1
    assert not any(x["pick"] or x["near"] for x in e.sequence(res, ng))
    two = e.sequence(res, ng, picks={"ic1805", "ic1848"}); check(two)       # the same hours, so they share them fairly
    mine = [x for x in two if x["pick"]]; assert {x["id"] for x in mine} == {"ic1805", "ic1848"} and max(map(length, mine)) < 2 * min(map(length, mine))
    six = e.sequence(res, ng, picks={"ic1805", "ic1848", "m42", "ngc281", "ngc2237", "ngc1499"}); check(six); assert sum(x["pick"] for x in six) == 6
    one = e.sequence(res, ng, picks={"m42"}); check(one); assert next(x for x in one if x["id"] == "m42")["pick"] and len(one) > 1       # the rest of the night is still filled
    alt = e.alternates(res, ng, one, picks={"m42"}); near = {n["id"] for n in r["m42"]["neighbors"]}
    assert near and any(x["near"] for x in alt + one) and all(x["id"] in near for x in alt + one if x["near"])
    never = next(x["id"] for x in res if not x["hours"]); assert [x["id"] for x in e.sequence(res, ng, picks={never})] == [x["id"] for x in e.sequence(res, ng)]
    low = e.sequence(res, ng, block=(float(ng["unix"][0]), float(ng["unix"][0]) + 6000), picks={"m42"}); assert any(x["id"] == "m42" for x in low)      # a pick counts even outside the clear stretch

def test_picks_are_saved_for_one_night(client):
    put = lambda i, on=True: client.put(f"/api/target/{i}/tonight", json={"on": on}, headers=W)
    assert put("nope").status_code == 404 and client.put("/api/target/m42/tonight", json={"on": True}).status_code == 403
    try:
        assert put("m42").status_code == 200 and put("m42").status_code == 200
        d = client.get("/api/tonight").json(); assert by(d["targets"])["m42"]["pick"] and not by(d["targets"])["m31"]["pick"]
        other = (date.fromisoformat(d["day"]) + main.timedelta(days=1)).isoformat()
        assert not by(client.get(f"/api/tonight?day={other}").json()["targets"])["m42"]["pick"]
        ids = [t["id"] for t in e.TARGETS if t["id"] != "m42"][:6]
        assert [put(i).status_code for i in ids] == [200] * 5 + [422]
    finally:
        main.query("DELETE FROM picks")

def test_wheel_and_rotator():
    on = lambda s: [f["id"] for f in s["gear"]["filters"] if f["on"]]
    assert on(with_extras()) == ["l-ultimate"] and on(with_extras(on=(True, False))) == ["none"] and on(BOTH) == ["none", "l-ultimate"]
    d = date(2027, 1, 7); ng = e.site_night(HOME, d)
    for s, dual in ((with_extras(), True), (with_extras(on=(True, False)), None)):      # one filter, so everything planned suits it
        res = e.evaluate(s, HOME, d); seq = e.sequence(res, ng)
        assert seq and all(by(res)[x["id"]]["fits_filter"] and by(res)[x["id"]]["filter_id"] == on(s)[0] for x in seq)
    r = lambda i, score, a, b, angle: {"id": i, "score": score, "start": a, "end": b, "hours": (b - a) / 3600, "flag": None, "fits_filter": True, "frame": {"angle": angle}}
    dark = ng["unix"][ng["sun"] < -14]; a, b = float(dark[0]), float(dark[-1]); mid = (a + b) / 2
    rows = [r("lead", 90, a, mid, 90), r("tilted", 80, mid, b, 35), r("level", 60, mid, b, 90)]
    assert [x["id"] for x in e.sequence(rows, ng)] == ["lead", "level"] and [x["id"] for x in e.sequence(rows, ng, rotator=True)] == ["lead", "tilted"]
    assert [x["turn"] for x in e.sequence(rows[:2], ng)] == [False, True]
    assert not any(x["turn"] for x in e.sequence(rows[:2], ng, rotator=True))
    rows3 = by(e.evaluate(BOTH, HOME, date(2026, 12, 24))); run = e.sequence(list(rows3.values()), e.site_night(HOME, date(2026, 12, 24)), picks={"ic1805", "ic1848", "m42"})
    for x, y in zip(run, run[1:]):     # each switch is compared with the target just before it
        gap = abs(rows3[x["id"]]["frame"]["angle"] - rows3[y["id"]]["frame"]["angle"]) % 180; assert y["turn"] == (min(gap, 180 - gap) > 10)
    assert not run[0]["turn"]
    assert [x["prime"] for x in e.sequence(rows, ng)] == [True, False]
    early = [r("lead", 90, mid, b, 90), r("before", 60, a, mid, 90)]        # the best pick is not always the first one up
    assert [(x["id"], x["prime"]) for x in e.sequence(early, ng)] == [("before", False), ("lead", True)]
    turned = with_extras({"id": "caa", "name": "CAA", "role": "rotator"})["gear"]; assert turned["rotator"] and not turned["wheel"]
    f = [(e.framing(t, turned), e.framing(t, BOTH["gear"])) for t in e.TARGETS]
    assert sum(x["angle"] != y["angle"] for x, y in f) > 3 and all(x["fill"] <= y["fill"] * 1.09 for x, y in f if not y["mosaic"])

def test_lenses():
    K = copy.deepcopy(e.DEFAULTS["kit"]); R = e.DEFAULTS["rigs"][0]
    K["optics"] += [dict(LENS, id="s85", name="85", focal=85, focal_max=None, fstop=1.4, fstop_max=None), dict(LENS, id="zoom", name="Z", focal=150, focal_max=600, fstop=5, fstop_max=6.3)]
    g = main.kit.resolve(K, {**R, "optic": "s85", "fstop": 2.8}); o = e.optics(g)
    assert g["aperture"] == pytest.approx(30.36, abs=.01) and o["fov_w"] / 60 == pytest.approx(15.7, abs=.1)
    assert e.optics(main.kit.resolve(K, {**R, "optic": "s85", "fstop": 1.0}))["f_ratio"] == pytest.approx(1.4)      # cannot open past the lens
    z = lambda **k: e.optics(main.kit.resolve(K, {**R, "optic": "zoom", **k}))
    assert z(focal=600)["f_ratio"] == pytest.approx(6.3) and z()["focal"] == 150 and z(focal=900)["focal"] == 600 and 5 < z(focal=300)["f_ratio"] < 6.3
    assert e.optics({"focal": 15, "aperture": 5, "pixel": 4.39, "px_w": 8192, "px_h": 5464})["fov_w"] / 60 == pytest.approx(100, abs=1)
    assert e.filter_pass(5.4, 3) == 1 and .5 < e.filter_pass(2.8, 3) < .7 and e.filter_pass(1.4, 3) < .2
    r = by(e.evaluate({**e.DEFAULTS, "gear": g}, HOME, date(2027, 1, 7)))
    assert r["orion-the-whole-constellation"]["score"] > r["m57"]["score"]
    assert by(e.evaluate(BOTH, HOME, date(2027, 1, 7)))["summer-triangle"]["score"] == 0

def test_rigs_saved_and_switched(client):
    s = client.get("/api/settings").json(); save = lambda x: client.put("/api/settings", json=x, headers=W)
    s["kit"]["optics"].append({"id": "c8", "name": "C8", "focal": 2032, "aperture": 203, "obstruction": 34})
    s["rigs"].append({**s["rigs"][0], "id": "c8", "name": "C8 rig", "optic": "c8", "filters": [{"id": "none", "sub": 60, "on": True}]})
    assert save(s).status_code == 200
    assert client.get("/api/tonight").json()["gear"]["id"] == "main"
    assert client.put("/api/rig/c8/use", headers=W).json()["gear"]["name"] == "C8 rig"
    assert client.get("/api/tonight").json()["optics"]["f_ratio"] == pytest.approx(10, abs=.1)
    client.post("/api/log", json={"target": "m57", "day": "2026-12-23", "filter": "No filter", "hours": 1, "site": "x"}, headers=W)
    row = client.get("/api/log").json()[0]; assert row["gear"] == "C8 rig"; client.delete(f"/api/log/{row['id']}", headers=W)
    assert client.put("/api/rig/nope/use", headers=W).status_code == 404
    # filter toggles stick, and one always stays on
    on = lambda *f: client.put("/api/rig/main/filters", json={"on": f}, headers=W)
    assert on("none").status_code == 200 and [f["on"] for f in client.get("/api/settings").json()["rigs"][0]["filters"]] == [True, False]
    assert on().status_code == 422; assert on("none", "l-ultimate").status_code == 200
    # equipment in use cannot disappear, and bad references are refused
    s = client.get("/api/settings").json(); bad = copy.deepcopy(s); bad["kit"]["optics"].pop(); r = save(bad)
    assert r.status_code == 422 and "C8 rig" in r.json()["detail"]
    bad = copy.deepcopy(s); bad["kit"]["filters"] = []; assert save(bad).status_code == 422
    bad = copy.deepcopy(s); bad["kit"]["optics"][1]["aperture"] = None; assert save(bad).status_code == 422
    s["rigs"].pop(); s["kit"]["optics"].pop()
    assert save(s).json()["active_rig"] == "main"

def test_old_settings_and_log_upgrade(client):
    put = lambda o: main.query("INSERT INTO settings(id,body) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body", json.dumps(o))
    put({"active_site": "home", "sites": e.DEFAULTS["sites"], "gear": {"name": "Old rig", "aperture": 61, "focal": 360}})
    s = client.get("/api/settings").json()
    assert s["gear"]["name"] == "Old rig" and s["gear"]["focal"] == 360 and s["gear"]["pixel"] == 3.76
    # the release with whole rigs: shared items are stored once
    G = {**main.LEGACY_GEAR, "notes": "AM3N, TC40 tripod, EAF, AC power"}
    put({"active_site": "home", "sites": e.DEFAULTS["sites"], "active_gear": "b", "gears": [G, {**G, "id": "b", "name": "Reduced", "reducer": .75, "dual_bw": None, "dual_name": "", "notes": "mine"}]})
    s = client.get("/api/settings").json()
    assert [len(s["kit"][k]) for k in ("optics", "reducers", "cameras", "filters", "extras")] == [1, 1, 1, 1, 3]
    assert s["active_rig"] == "b" and len(s["gear"]["filters"]) == 1 and s["rigs"][1]["notes"] == "mine" and s["rigs"][0]["notes"] == "AC power"
    assert client.put("/api/settings", json=s, headers=W).status_code == 200 and "gears" not in json.loads(main.query("SELECT body FROM settings")[0]["body"])
    main.query("ALTER TABLE log DROP COLUMN gear"); main.init_db()
    assert client.get("/api/log").status_code == 200
    main.query("DELETE FROM settings")

def test_gear_library():
    lib = json.loads((main.STATIC / "gear.json").read_text())
    model = {"optics": main.Optic, "reducers": main.Reducer, "cameras": main.Camera, "filters": main.Filter, "extras": main.Extra}
    assert set(lib) == set(model)
    for k, items in lib.items():
        assert len({x["name"] for x in items}) == len(items)
        for x in items: model[k](id="x", **{a: b for a, b in x.items() if a != "group"})
    for o in lib["optics"]: assert o["fstop"] if o["kind"] == "lens" else 1.3 < o["focal"] / o["aperture"] < 16, o["name"]
    for k in ("optics", "cameras", "filters", "extras"):     # the starting equipment matches the catalog
        for x in e.DEFAULTS["kit"][k]:
            c = next(y for y in lib[k] if y["name"] == x["name"]); assert all(x[a] == b for a, b in c.items() if a != "group"), x["name"]

def fits(path, **h):
    cards = ["SIMPLE  =                    T"] + [f"{k.replace('_', '-'):8}= " + (f"'{v}'" if isinstance(v, str) else f"{v:>20}") for k, v in h.items()] + ["END"]
    body = "".join(c.ljust(80) for c in cards).encode(); path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(body.ljust(-(-len(body) // 2880) * 2880) + b"\0" * 2880); os.utime(path, (1.79e9, 1.79e9))

@pytest.fixture
def images(tmp_path, monkeypatch, client):
    monkeypatch.setattr(main, "IMAGES", tmp_path)
    for t in ("files", "frames", "stacks", "aliases", "applied", "log"): main.query(f"DELETE FROM {t}")
    yield tmp_path
    for t in ("files", "frames", "stacks", "aliases", "applied", "log"): main.query(f"DELETE FROM {t}")

def rescan(client):
    main.library.scan(main.IMAGES, main.db, ["L-Ultimate"])
    r = client.get("/api/library").json(); assert not r["status"]["error"]
    return {t["id"]: t for t in r["targets"]}, r["unmatched"]

def test_captured_time(client, images):
    sub = lambda n, t, **k: fits(images / n, **{"EXPTIME": 300.0, "IMAGETYP": "Light Frame", "OBJECT": "M 31", "DATE_OBS": t, **k})
    sub("Autorun/Light/M 31/a1.fit", "2026-10-10T02:00:00.5"); sub("Autorun/Light/M 31/a2.fit", "2026-10-10T06:05:00.5")
    sub("work/copy_of_a1.fit", "2026-10-10T02:00:00.5")                                   # a copy counts once
    sub("@eaDir/a9.fit", "2026-10-10T09:00:00"); sub("Dark/d.fit", "2026-10-10T10:00:00", IMAGETYP="Dark Frame")
    sub("L-Ultimate/h.fit", "2026-10-11T04:00:00", OBJECT="FOV", RA=38.2, DEC=61.4)       # placed by coordinates
    sub("x/z.fit", "2026-10-11T05:00:00", OBJECT="Comet X")
    (images / "bad.fit").write_bytes(b"junk"); os.utime(images / "bad.fit", (1.79e9, 1.79e9))
    lib, lost = rescan(client)
    assert lib["m31"]["subs"] == 2 and lib["m31"]["captured"] == pytest.approx(.17)
    assert [n["day"] for n in lib["m31"]["nights"]] == ["2026-10-09"]                     # UTC times, one local night
    assert lib["ic1805"]["filters"][0]["name"] == "L-Ultimate"
    assert [x["object"] for x in lost] == ["Comet X"]
    client.put("/api/library/alias", json={"object": "Comet X", "target": "ignore"}, headers=W)
    assert rescan(client)[1] == []
    e1 = {"target": "m31", "filter": "No filter", "hours": 5, "site": "x"}
    client.post("/api/log", json={**e1, "day": "2026-10-09"}, headers=W); client.post("/api/log", json={**e1, "day": "2026-09-01", "hours": 2}, headers=W)
    assert by(client.get("/api/tonight").json()["targets"])["m31"]["logged"] == pytest.approx(2.2, abs=.05)
    (images / "Autorun/Light/M 31/a2.fit").unlink()
    assert rescan(client)[0]["m31"]["subs"] == 2                                          # culled subs were still captured

def test_own_pictures_do_not_count_as_a_connected_folder(client, images):
    """Its photos may live in the image folder. When nothing else is there, the folder still counts as not connected and totals stay."""
    stack = images / "NGC_1499_stack.fits"
    fits(stack, OBJECT="NGC 1499", STACKCNT=44, EXPTIME=180.0, LIVETIME=7920.0)
    have, _ = rescan(client); assert "ngc1499" in have, have
    stack.unlink(); own = images / "nightwatch" / "photos"; own.mkdir(parents=True); (own / "m31_frame.jpg").write_bytes(b"x")
    assert not main.library.mounted(images)
    kept, _ = rescan(client); assert kept["ngc1499"]["applied"] == have["ngc1499"]["applied"]
    fits(images / "nightwatch" / "old.fits", OBJECT="M 31", EXPTIME=300.0); (images / "Lights").mkdir()
    assert main.library.mounted(images); after, _ = rescan(client); assert "m31" not in after and "ngc1499" not in after

def test_images_are_scanned_four_times_a_day(monkeypatch):
    clock, scans, forecasts = [1000.0], [], []
    async def scan(): scans.append(clock[0])
    async def get(*a): forecasts.append(clock[0])
    real = main.asyncio.sleep
    async def sleep(s):
        await real(0); clock[0] += s
        if clock[0] >= 1000 + 86400: raise main.asyncio.CancelledError
    class Clock: monotonic = staticmethod(lambda: clock[0])
    monkeypatch.setattr(main, "scan_images", scan); monkeypatch.setattr(main.weather, "get", get); monkeypatch.setattr(main, "time", Clock)
    monkeypatch.setattr(main, "load_settings", lambda: e.DEFAULTS); monkeypatch.setattr(main.app.state, "http", None, raising=False)
    monkeypatch.setattr(main.asyncio, "sleep", sleep)
    with pytest.raises(main.asyncio.CancelledError): main.asyncio.run(main.refresher())
    assert [round((x - 1000) / 3600) for x in scans] == [0, 6, 12, 18] and len(set(forecasts)) == 48      # the forecast keeps its half hour

def test_saving_during_a_slow_scan(client, images, monkeypatch):
    import threading, time
    for i in range(12): fits(images / f"{i}.fit", EXPTIME=60.0, IMAGETYP="Light", OBJECT="M31", DATE_OBS=f"2026-10-10T02:{i:02}:00")
    real = main.library.describe
    monkeypatch.setattr(main.library, "describe", lambda *a: (time.sleep(.1), real(*a))[1])
    t = threading.Thread(target=rescan, args=(client,)); t.start(); time.sleep(.4); a = time.time()
    assert client.put("/api/target/m42/flag", json={"flag": "favorite"}, headers=W).status_code == 200
    assert t.is_alive() and time.time() - a < .4; t.join()
    client.put("/api/target/m42/flag", json={"flag": None}, headers=W)
    assert rescan(client)[0]["m31"]["subs"] == 12

def test_applied_time(client, images):
    fits(images / "M31/r1.fit", EXPTIME=300.0, IMAGETYP="Light", OBJECT="M31", DATE_OBS="2026-10-10T02:00:00")
    fits(images / "M31/result_7200s.fit", EXPTIME=300.0, STACKCNT=24, LIVETIME=7200.0, OBJECT="M31", IMAGETYP="Light")
    fits(images / "M31/Stacked24_M31_300.0s_x.fit", EXPTIME=300.0, STACKCNT=99, OBJECT="M31")   # ASIAIR live stack
    lib, _ = rescan(client); assert (lib["m31"]["applied"], lib["m31"]["source"], lib["m31"]["subs"]) == (2.0, "stack", 1)
    xml = ('<?xml version="1.0"?><xisf xmlns="http://www.pixinsight.com/xisf"><Image><FITSKeyword name="EXPTIME" value="180." comment=""/>'
           '<FITSKeyword name="OBJECT" value="\'M 42\'" comment=""/><FITSKeyword name="HISTORY" value="" comment="ImageIntegration.numberOfImages: 40"/></Image></xisf>').encode()
    p = images / "pi/masterLight_BIN-1_FILTER-NoFilter.xisf"; p.parent.mkdir(); p.write_bytes(b"XISF0100" + len(xml).to_bytes(4, "little") + b"\0" * 4 + xml); os.utime(p, (1.79e9, 1.79e9))
    lib, _ = rescan(client); assert lib["m42"]["applied"] == 2.0
    client.put("/api/library/applied/m31", json={"hours": 1.5}, headers=W)
    assert rescan(client)[0]["m31"]["applied"] == 1.5
    client.put("/api/library/applied/m31", json={"hours": None}, headers=W); (images / "M31/result_7200s.fit").unlink()
    assert rescan(client)[0]["m31"]["applied"] is None

def test_names():
    m = lambda o, ra=None, dec=None: main.library.match(o, ra, dec, {})
    for o, t in (("M 31", "m31"), ("Messier 31", "m31"), ("NGC7000", "ngc7000"), ("Sh 2-129", "sh2-129"), ("SH2-101", "sh2-101"), ("heart nebula", "ic1805"), ("Andromeda Galaxy", "m31"), ("M 31 Panel 2", "m31")):
        assert m(o) == t, o
    assert m("B33", 85.25, -2.46) == "ic434" and m("Unknown") is None and m("Nowhere", 200, -60) is None

def test_own_photo(client):
    import base64
    b = lambda x: base64.b64encode(x).decode(); jpg = b"\xff\xd8\xff" ; put = lambda t="m31", **k: client.put(f"/api/target/{t}/photo", json={"frame": b(jpg + b"big"), "thumb": b(jpg + b"small"), **k}, headers=W)
    photo = lambda: by(client.get("/api/tonight").json()["targets"])["m31"]["photo"]
    assert photo() is None and client.get("/api/img/m31/mine").status_code == 404
    first = put().json()["photo"]; assert photo() == first
    assert client.get("/api/img/m31/mine?view=frame").content == jpg + b"big" and client.get("/api/img/m31/mine").content == jpg + b"small"
    assert put("nope").status_code == 404 and put(frame=b(b"GIF89a")).status_code == 422 and put(thumb="***").status_code == 422
    assert client.put("/api/target/m31/photo", json={}).status_code == 403
    assert client.get("/api/img/m31/mine?view=frame").content == jpg + b"big"        # a bad upload leaves the old one alone
    client.delete("/api/target/m31/photo", headers=W); assert photo() is None

def test_images_are_cached(client):
    for _ in range(2): assert client.get("/api/img/m42?view=frame").content.startswith(b"\xff\xd8")
    assert client.calls.count("alasky.cds.unistra.fr") == 1
    assert client.get("/api/img/..%2f").status_code == 404

def test_camera_angle():
    g = rig((NONE, ULT))["gear"]; f = lambda i, **k: e.framing({**e.TARGETS[e.BY_ID[i]], **k}, g)
    assert f("m57")["angle"] == 90 and f("ngc6992")["angle"] == 90           # fits level, so leave the camera alone
    m31 = f("m31"); assert m31["angle"] % 90 and abs(m31["angle"] - 35) <= 10 and m31["fill"] < 1 < m31["level_fill"] and not m31["mosaic"]
    assert f("ic434")["angle"] == 0 and f("ic434")["tall"] and f("barnard-s-loop-section")["panels"] == [2, 1]
    assert f("m31", pa=0)["angle"] == 0 and f("m31", pa=0)["tall"] and f("m31", pa=90)["angle"] == 90
    for pa in range(0, 180, 7):
        r = f("m31", pa=pa); assert -45 <= r["up"] <= 45 and r["fill"] <= r["level_fill"] + .001
    assert all(t["w"] >= t["h"] and 0 <= t["pa"] <= 180 for t in e.TARGETS)

def test_names_and_designations():
    from app import library
    t = {x["id"]: x for x in e.TARGETS}; at = lambda n: library.match(n, None, None, {})
    assert (t["m81"]["name"], t["m81"]["cat"]) == ("Bode's Galaxy", "M81, M82") and t["ngc2237"]["cat"] == "NGC 2237" and t["m3"]["name"] == "M3"
    assert [x["name"] for x in e.TARGETS if not x["cat"] and x["w"] < 500] == ["Integrated Flux Nebula near M81", "Orion's Belt and Sword"]      # only wide fields go without
    # saved lists and logs point at these ids, so renaming must not move them
    assert t["medusa-nebula-abell-21"]["cat"] == "Abell 21" and t["spaghetti-nebula-simeis-147"]["name"] == "Spaghetti Nebula"
    assert at("M82") == "m82" and at("M97") == "m97" and at("Owl Nebula") == "m97" and at("Sh2-240") == "spaghetti-nebula-simeis-147"
    assert at("Lobster Claw") == "sh2-157" and at("Flying Bat") == "sh2-129" and at("NGC 884") == "ngc869" and at("Orion") is None

def test_merged_targets_keep_their_history(client):
    import app.main as m
    m.query("INSERT INTO flags VALUES('sh2-184','favorite')"); m.query("INSERT INTO log(target,day,filter,hours,site) VALUES('sh2-240','2026-12-01','x',2,'s')")
    m.init_db()
    t = by(client.get("/api/tonight").json()["targets"])
    assert t["ngc281"]["flag"] == "favorite" and t["spaghetti-nebula-simeis-147"]["logged"] == 2

def test_tiny_targets_are_not_suggested():
    d = date(2027, 4, 8); ng = e.site_night(HOME, d); s = with_extras(); res = e.evaluate(s, HOME, d); r = by(res)       # dual-band in spring, when little else is up
    owl = next(t["id"] for t in e.TARGETS if t["name"] == "Owl Nebula"); assert r[owl]["hours"] > 4 and r[owl]["fits_filter"] and r[owl]["score"] < 20
    seq = e.sequence(res, ng); assert seq and all(r[x["id"]]["frame"]["fill"] >= e.TINY for x in seq + e.alternates(res, ng, seq))
    assert any(x["id"] == owl for x in e.sequence(res, ng, picks={owl}))       # the owner can still choose one
    long = by(e.evaluate({**s, "gear": {**s["gear"], "focal": 2800, "aperture": 280}}, HOME, d)); assert long[owl]["frame"]["fill"] > e.TINY and long[owl]["score"] > 2 * r[owl]["score"]
    small = [{"frame": {"fill": .01}}]; assert e.big_enough(small) == small       # a very wide lens still gets something

def test_rise_and_set_follow_the_site_horizon():
    d = date(2027, 1, 7); run = lambda **k: by(e.evaluate(BOTH, {**HOME, **k}, d)); ng = e.site_night(HOME, d); flat = run(min_alt=30, horizon=[]); i = next(n for n, t in enumerate(e.TARGETS) if t["id"] == "m42")
    m = flat["m42"]; assert m["rise"] <= m["start"] < m["end"] <= m["set"] + 600       # the plan works in 10 minute steps
    for t in (m["rise"], m["set"]): assert np.interp(t, ng["unix"], ng["alt"][i]) == pytest.approx(30, abs=.05)
    low = run(min_alt=15, horizon=[])["m42"]; assert low["rise"] < m["rise"] and low["set"] > m["set"]
    trees = run(min_alt=30, horizon=[[0, 0], [90, 0], [100, 40], [170, 40], [180, 0]])["m42"]        # trees in the southeast only delay the rise
    assert trees["rise"] > m["rise"] + 600 and trees["set"] == pytest.approx(m["set"], abs=1)
    assert all(r["rise"] is None and r["set"] is None for r in flat.values() if not r["start"])
    never = [r for r in run(min_alt=5, horizon=[]).values() if r["start"] and r["rise"] is None and r["set"] is None]; assert never and all(r["dec"] > 50 for r in never)

def test_planning_another_night_leaves_weather_out(client):
    now = client.get("/api/tonight").json(); assert now["day"] == now["tonight"] and not now["ahead"] and now["weather"]["hours"]
    same = client.get(f"/api/tonight?day={now['tonight']}").json(); assert not same["ahead"] and same["weather"]["hours"]
    for n in (1, 200):      # tomorrow has a forecast, and it is still left out
        day = (date.fromisoformat(now["tonight"]) + main.timedelta(days=n)).isoformat(); d = client.get(f"/api/tonight?day={day}").json()
        assert d["ahead"] and d["day"] == day and d["verdict"]["status"] == "ahead" and "clear_hours" not in d["verdict"]
        assert not d["weather"]["hours"] and not d["weather"]["sky"] and not d["weather"]["compare"] and all(t["clear_hours"] is None for t in d["targets"]) and d["sequence"]
        plain = by(e.evaluate(main.load_settings(), d["site"], date.fromisoformat(day), None, *main.history())); assert all(t["score"] == plain[t["id"]]["score"] for t in d["targets"])
    try:
        put = lambda night: client.put("/api/target/m42/tonight", json={"on": True, "night": night}, headers=W).status_code
        assert put(day) == 200 and put("2020-01-01") == 422 and put("9999-01-01") == 422
        pick = lambda q="": by(client.get("/api/tonight" + q).json()["targets"])["m42"]["pick"]; assert pick(f"?day={day}") and not pick()
    finally: main.query("DELETE FROM picks")
    assert client.get("/api/tonight?day=9999-01-01").status_code == 422

def test_wind_direction(client):
    assert all(h["dir"] == 10 for h in client.get("/api/tonight").json()["weather"]["hours"])
    row = lambda p, way: {"timepoint": p, "cloudcover": 1, "temp2m": 0, "rh2m": 5, "wind10m": {"speed": 2, "direction": way}}
    hours = weather.backup_hours({"init": "2026122312", "dataseries": [row(3, "NW"), row(6, "??"), row(9, "N"), row(12, "N")]})
    assert [h["dir"] for h in hours] == [315] * 3 + [None] * 3 + [0] * 3

def test_sunset_color_rating():
    from app import glow
    r = lambda here, *out: glow.rate(here, out, "west"); clear, solid = (0, 0, 0), (100, 100, 100)
    assert r((0, 10, 50), (0, 0, 40), clear, clear)["rating"] == "good"
    assert r(clear, clear, clear, clear)["rating"] == "poor" and "Not much cloud" in r(clear, clear, clear, clear)["why"]
    assert r((100, 0, 50), (0, 0, 40), clear, clear) ["rating"] == "poor" and "Low cloud" in r((100, 0, 50), (0, 0, 40), clear, clear)["why"]
    far = r((0, 10, 50), (0, 0, 40), (90, 50, 0), solid); assert far["rating"] == "poor" and "to the west" in far["why"]       # looks perfect here, but the light never arrives
    assert r(solid, solid, solid, solid)["rating"] == "poor" and .2 < r((0, 0, 100), (0, 0, 100), clear, clear)["score"] < r((0, 0, 50), (0, 0, 50), clear, clear)["score"]
    lat, lon = glow.toward(43.5, -96.7, 270, 320); assert abs(lat - 43.5) < .2 and -100.8 < lon < -100.5 and glow.toward(0, 179.5, 90, 100)[1] < -179

def test_sunset_is_timed_and_aimed():
    from app import glow
    day = date(2026, 12, 31); ev = e.events(e.site_night(HOME, day)); m = glow.moments(HOME, day, ev["sunset"] - 3600)
    assert m["sunset"][0] == ev["sunset"] and 232 < m["sunset"][1] < 242 and m["sunrise"][0] == ev["sunrise"] and 118 < m["sunrise"][1] < 128
    june = glow.moments(HOME, date(2027, 6, 21), 0); assert 298 < june["sunset"][1] < 310
    assert glow.moments(HOME, day, ev["sunset"] + 3000)["sunset"] is None
    last = e.events(e.site_night(HOME, date(2026, 12, 30)))["sunrise"]; assert glow.moments(HOME, day, last - 600)["sunrise"][0] == last        # after 6 am, before the Sun is up

def test_sunset_forecast(client, monkeypatch):
    from app import glow
    seen, broken = [], []; start = int(datetime.now(timezone.utc).timestamp()) // 86400 * 86400 - 86400
    class Net:
        async def aclose(self): pass
        async def get(self, url, params):
            n = len(params["latitude"].split(",")); seen.append(n); t = [start + 3600 * i for i in range(96)]; req = httpx.Request("GET", url)
            if broken: return httpx.Response(500, request=req)
            return httpx.Response(200, request=req, json=[{"hourly": {"time": t, "cloud_cover_low": [0] * 96, "cloud_cover_mid": [0] * 96, "cloud_cover_high": [50 if i % 3 < 2 else 0] * 96}} for i in range(n)])
    monkeypatch.setattr(main.app.state, "http", Net()); monkeypatch.setattr(glow, "_kept", {})
    a = client.get("/api/glow").json(); up = [x for x in a.values() if x]; assert up and all(x["rating"] and x["why"] for x in up) and seen == [1 + 3 * len(up)]
    assert client.get("/api/glow").json() == a and len(seen) == 1 and client.get("/api/glow?site=nope").status_code == 404
    glow._kept.clear(); broken.append(1); b = client.get("/api/glow").json(); assert [x["t"] for x in b.values() if x] == [x["t"] for x in up] and all(x["rating"] is None for x in b.values() if x)
    client.get("/api/glow"); assert len(seen) == 2       # a failure is not retried right away
