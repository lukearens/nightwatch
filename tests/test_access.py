import asyncio, ipaddress, re
import httpx, pytest
from fastapi.testclient import TestClient
from app import access, engine, main, public, weather
from tests.test_app import HOME, METEO

PHONE, OUT, ROUTER, NAS = "192.168.1.50", "8.8.4.4", "192.168.1.1", "192.168.1.5"

@pytest.fixture
def net(monkeypatch):
    monkeypatch.setenv("HOME_SUBNET", "auto")
    monkeypatch.setattr(access, "routes", lambda: (ipaddress.ip_network("192.168.1.0/24"), {access.parse(ROUTER), access.parse("172.17.0.1")}))
    monkeypatch.setattr(access, "own_address", lambda _: access.parse(NAS))
    monkeypatch.setattr(access, "HOME", access.Home())
    async def idle(): pass          # no background refresh, which would hold locks from another event loop
    monkeypatch.setattr(main, "refresher", idle); monkeypatch.setattr(weather, "_locks", {}); monkeypatch.setattr(main, "PUBLIC_LOCK", asyncio.Lock())
    main.init_db()
    reply = lambda q: httpx.Response(200, json=METEO) if "open-meteo" in q.url.host else httpx.Response(500)
    main.app.state.http = httpx.AsyncClient(transport=httpx.MockTransport(reply)); yield

def ask(peer, path="/api/settings", method="GET", **h):
    c = TestClient(main.app, client=(peer, 5000), raise_server_exceptions=False)
    return c.request(method, path, headers={k.replace("_", "-"): v for k, v in h.items()})
def dsm(real, sent=None, **k): return ask("127.0.0.1", x_real_ip=real, x_forwarded_for=f"{sent}, {real}" if sent else real, **k)

def test_who_is_home(net):
    ok = lambda r: r.status_code == 200
    assert ok(ask(PHONE)) and ok(ask("::ffff:" + PHONE)) and ok(dsm(PHONE)) and ok(dsm(PHONE, sent=OUT))
    for r in (ask(OUT), dsm(OUT), ask(ROUTER), dsm(ROUTER), ask(NAS), dsm(NAS), ask("172.17.0.1"), dsm("172.17.0.1"), ask("127.0.0.1"), dsm("127.0.0.1"), dsm("::1"),
              dsm("fd00::5"), ask("192.168.2.9"), ask("testclient"),
              dsm(OUT, sent=PHONE), dsm(OUT, sent=f"{PHONE}, {PHONE}"),               # faked list, real address added by the proxy
              ask("127.0.0.1", x_real_ip=PHONE), ask("127.0.0.1", x_forwarded_for=PHONE),   # half of what DSM sends
              ask("127.0.0.1", x_real_ip=PHONE, x_forwarded_for=f"{PHONE}, {OUT}"), dsm("nonsense"),
              ask(OUT, x_real_ip=PHONE, x_forwarded_for=PHONE), ask(PHONE, x_forwarded_for=OUT), ask("172.17.0.1", x_real_ip=PHONE, x_forwarded_for=PHONE)):
        assert r.status_code == 403, r.request.headers
    r = TestClient(main.app, client=("127.0.0.1", 1)).get("/api/settings", headers=[("x-real-ip", PHONE), ("x-real-ip", OUT), ("x-forwarded-for", PHONE)])
    assert r.status_code == 403

def test_nobody_is_home_without_a_usable_subnet(net, monkeypatch):
    for v in ("", "0.0.0.0/0", "8.8.4.0/24", "junk", "10.0.0.0/8"):
        monkeypatch.setenv("HOME_SUBNET", v); monkeypatch.setattr(access, "HOME", access.Home())
        assert ask(PHONE).status_code == 403, v

def test_reads_the_route_table(tmp_path):
    f = tmp_path / "route"; head = "Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT\n"
    f.write_text(head + "tun0 00000000 0100080A 3 0 0 0 00000000 0 0 0\novs_eth0 00000000 0101A8C0 3 0 0 5 00000000 0 0 0\n"
                 "docker0 000011AC 00000000 1 0 0 0 0000FFFF 0 0 0\novs_eth0 0001A8C0 00000000 1 0 0 0 00FFFFFF 0 0 0\n")
    net, gates = access.routes(f); assert str(net) == "192.168.1.0/24" and access.parse(ROUTER) in gates
    assert access.routes(tmp_path / "none") == (None, set())

def test_every_route_is_shut_from_outside(net):
    allowed = {("GET", "/api/public/tonight"), ("GET", "/api/health"), ("GET", "/api/img/{tid}")}
    seen = 0
    for r in main.app.routes:
        for m in getattr(r, "methods", None) or ():
            if (m, r.path) in allowed or m == "HEAD": continue
            path = re.sub(r"\{\w+\}", "m42", r.path); seen += 1
            assert dsm(OUT, sent=PHONE, path=path, method=m, x_nightwatch="1").status_code == 403, (m, path)
    assert seen > 20
    for p in ("//api/settings", "/api/settings/", "/api/%73ettings", "/./api/settings", "/static/../api/log", "/API/settings", "/api/img/m42/mine", "/openapi.json", "/docs", "/api/img/../settings"):
        assert dsm(OUT, path=p).status_code in (403, 404), p
    for m in ("PUT", "POST", "DELETE", "PATCH", "OPTIONS"): assert dsm(OUT, path="/", method=m, x_nightwatch="1").status_code == 403

def test_pages(net):
    assert "public.js" in dsm(OUT, path="/").text and "public.js" in dsm(OUT, path="/index.html").text
    assert "app.js" in dsm(PHONE, path="/").text and "app.js" in ask(PHONE, path="/").text
    assert dsm(OUT, path="/public.js").status_code == 200
    # The same installed icon has to work from outside, and must never save the limited page over the full app
    assert "manifest.webmanifest" in dsm(OUT, path="/").text and dsm(OUT, path="/").headers["cache-control"] == "no-store"
    m = dsm(OUT, path="/manifest.webmanifest").json()
    assert m["display"] == "standalone" and all(dsm(OUT, path="/" + i["src"]).status_code == 200 for i in m["icons"])
    assert dsm(PHONE, path="/api/access").json() == {"view": "home", "address": PHONE, "via": "proxy"}
    assert dsm(OUT, path="/api/access").json()["address"] == OUT and ROUTER not in dsm(ROUTER, path="/api/access").text

def test_visitor_answer_has_nothing_private(net):
    main.PUBLIC["key"] = None
    ask(PHONE, "/api/target/m42/flag", "PUT", x_nightwatch="1")
    s = main.load_settings(); r = dsm(OUT, path="/api/public/tonight"); body = r.json(); text = r.text.lower()
    words = [x["name"] for x in s["sites"]] + [w for x in s["sites"] for w in re.findall(r"[a-z]{5,}", x["name"].lower())] + [s["gear"]["name"], s["sites"][0]["tz"]]
    words += [f["name"] for f in s["gear"]["filters"] if f["bw"]] + [c["name"] for k in ("optics", "cameras", "mounts") for c in s["kit"].get(k, [])]
    words += [str(x[k]) for x in s["sites"] for k in ("lat", "lon")] + ["faster at", "logged", "bortle", "sqm", "\"lat", "horizon", "lst0", "curve"]
    assert [w for w in words if w.lower() in text] == []
    assert set(body) == {"night", "status", "title", "clear", "cloud", "stretch_cloud", "stretch", "notes", "dark", "moon", "seeing", "transparency", "hours", "targets"}
    assert 0 < len(body["targets"]) <= 12
    assert set(body["targets"][0]) == {"id", "name", "cat", "kind", "dual", "score", "clear", "from", "to", "why"}

def test_clear_hours_agree():
    from datetime import date
    d = date(2027, 1, 7); ev = engine.events(engine.site_night(HOME, d))
    a = int(ev["sunset"] // 3600) * 3600 - 7200
    for cloud in (lambda i: 0, lambda i: 30, lambda i: 20 if i < 10 else 90, lambda i: 45):
        wx = {"hours": [{"t": a + i * 3600, "cloud": cloud(i), "precip": 0, "gust": 5, "temp": 0, "dew": -9} for i in range(20)]}
        v = weather.verdict(wx, ev, 35); res = engine.evaluate(engine.DEFAULTS, HOME, d, wx)
        assert max(r["clear_hours"] for r in res) == v["clear_hours"]
