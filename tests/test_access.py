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
    allowed = {("GET", "/api/public/tonight"), ("GET", "/api/health"), ("GET", "/api/img/{tid}"), ("POST", "/api/public/here"), ("POST", "/api/login")}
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

@pytest.fixture
def here(net, monkeypatch):
    """Ask for tonight at a position, as a visitor. `calls` lists what was sent to the weather services."""
    calls, up = [], {"ok": True}
    def reply(q):
        calls.append(q.url)
        return httpx.Response(200, json={**METEO, "timezone": "America/Denver", "elevation": 1604.4}) if up["ok"] and "open-meteo" in q.url.host else httpx.Response(500)
    main.app.state.http = httpx.AsyncClient(transport=httpx.MockTransport(reply))
    monkeypatch.setattr(main, "HERE", {"wx": {}, "body": {}}); monkeypatch.setattr(main, "HERE_LOCK", asyncio.Lock()); monkeypatch.setattr(main, "HERE_LIMIT", public.Limit())
    def go(lat=43.8765, lon=-103.4567, sky="suburb", real=OUT, **k):
        c = TestClient(main.app, client=("127.0.0.1", 1), raise_server_exceptions=False)
        return c.post("/api/public/here", **{"json": {"lat": lat, "lon": lon, "sky": sky}, "headers": {"x-real-ip": real, "x-forwarded-for": real, "x-nightwatch": "1"}, **k})
    go.calls, go.up = calls, up
    return go

def test_here_answers_with_the_limited_view(here, caplog):
    before = {p.name for p in main.DATA.rglob("*")}
    with caplog.at_level("INFO"): r = here()
    assert r.status_code == 200 and set(r.json()) == set(dsm(OUT, path="/api/public/tonight").json())
    s = main.load_settings()
    private = [x["name"] for x in s["sites"]] + [str(x[k]) for x in s["sites"] for k in ("lat", "lon")] + [s["gear"]["name"], "43.9", "103.5", "denver"]
    assert [w for w in private if w.lower() in r.text.lower()] == []
    # Only the rounded position leaves the NAS, and it is neither saved nor logged, also when a service fails
    sent = [u for u in here.calls if u.params.get("ac") == "0" or u.params.get("timezone") == "auto"]
    assert len(sent) == 2 and all((u.params.get("latitude") or u.params.get("lat"), u.params.get("longitude") or u.params.get("lon")) == ("43.9", "-103.5") for u in sent)
    assert "7Timer failed" in caplog.text and "43." not in caplog.text and "103." not in caplog.text
    assert not [n for n in {p.name for p in main.DATA.rglob("*")} - before if "43." in n]

def test_here_reuses_answers_and_sky_changes_targets(here):
    first = here().json(); n = len(here.calls)
    assert here(43.91, -103.49).json() == first and len(here.calls) == n        # the same rounded spot
    dark = here(sky="dark").json(); assert len(here.calls) == n and dark["hours"] == first["hours"] and dark["targets"] != first["targets"]

def test_here_limits(here, monkeypatch):
    monkeypatch.setattr(main, "HERE_LIMIT", public.Limit(each=2, total=3))
    assert [here(lat=x).status_code for x in (10, 11, 12)] == [200, 200, 429] and here(lat=10).status_code == 200
    assert here(lat=13, real="1.1.1.1").status_code == 200 and here(lat=14, real="9.9.9.9").status_code == 429
    clock = main.time.monotonic; monkeypatch.setattr(public.time, "monotonic", lambda: clock() + 3700)
    assert here(lat=15).status_code == 200
    scope = lambda a: {"client": ("127.0.0.1", 1), "headers": [(b"x-real-ip", a.encode()), (b"x-forwarded-for", a.encode())]}
    assert access.visitor(scope("2606:4700::1")) == access.visitor(scope("2606:4700::ffff:2")) != access.visitor(scope("2606:4700:0:1::1"))

def test_here_refuses_anything_odd(here):
    head = {"x-real-ip": OUT, "x-forwarded-for": OUT, "x-nightwatch": "1", "content-type": "application/json"}
    assert here(lat=95).status_code == here(sky="moon").status_code == here(content=b'{"lat":NaN,"lon":1}', json=None, headers=head).status_code == 422
    assert here(content=b" " * 201, json=None, headers=head).status_code == 403                    # too big
    assert here(content=iter([b'{"lat":1,"lon":1}']), json=None, headers=head).status_code == 403  # size not stated
    assert here(headers={k: v for k, v in head.items() if k != "x-nightwatch"}).status_code == 403
    assert dsm(OUT, path="/api/public/here").status_code == 403 and not here.calls
    here.up["ok"] = False
    assert here().status_code == 503
    here.up["ok"] = True
    assert here().status_code == 200        # a failure is not kept

def test_here_near_the_poles(here):
    for lat in (-89, -65, 0, 65, 89): assert here(lat=lat).status_code == 200, lat

def test_clear_hours_agree():
    from datetime import date
    d = date(2027, 1, 7); ev = engine.events(engine.site_night(HOME, d))
    a = int(ev["sunset"] // 3600) * 3600 - 7200
    for cloud in (lambda i: 0, lambda i: 30, lambda i: 20 if i < 10 else 90, lambda i: 45):
        wx = {"hours": [{"t": a + i * 3600, "cloud": cloud(i), "precip": 0, "gust": 5, "temp": 0, "dew": -9} for i in range(20)]}
        v = weather.verdict(wx, ev, 35); res = engine.evaluate(engine.DEFAULTS, HOME, d, wx)
        assert max(r["clear_hours"] for r in res) == v["clear_hours"]

PASS = "correct horse battery"
@pytest.fixture
def away(net, monkeypatch):
    from app import login
    def clear():
        for t in ("password", "sessions"): main.query(f"DELETE FROM {t}")
    monkeypatch.setattr(login, "TRIES", login.Tries()); clear()
    def go(method, path, real=OUT, key=None, proto="https", peer="127.0.0.1", json=None, **h):
        head = {"x-real-ip": real, "x-forwarded-for": real, "x-forwarded-proto": proto, "x-nightwatch": "1", **h}
        if key: head["cookie"] = f"other=1; {login.COOKIE}={key}"
        return TestClient(main.app, client=(peer, 1), raise_server_exceptions=False).request(method, path, headers=head, json=json)
    go.key = lambda r: re.match(r"__Host-nightwatch=([\w-]{43}); Path=/; Max-Age=7776000; Secure; HttpOnly; SameSite=Lax$", r.headers["set-cookie"])[1]
    go.set = lambda p=PASS, **k: go("PUT", "/api/login/password", json={"password": p}, **{"real": PHONE, **k})
    go.sign = lambda p=PASS, **k: go("POST", "/api/login", json={"password": p, "name": "Work PC"}, **k)
    yield go
    clear()

def test_password_opens_the_full_app_from_outside(away):
    assert away.sign().status_code == 409                       # nothing to sign in to until a password is set
    assert away.set().status_code == 200; r = away.sign(); key = away.key(r); assert r.status_code == 201
    saved = str(main.query("SELECT * FROM password")) + str(main.query("SELECT * FROM sessions")); assert PASS not in saved and key not in saved
    assert away("GET", "/api/settings", key=key).status_code == 200 and "app.js" in away("GET", "/", key=key).text
    assert away("GET", "/api/access", key=key).json()["view"] == "signed in"
    assert away("PUT", "/api/target/m42/flag", key=key, json={"flag": None}).status_code == 200
    assert away("PUT", "/api/target/m42/flag", key=key, json={"flag": None}, **{"x-nightwatch": "0"}).status_code == 403     # another site cannot use the cookie
    assert away("GET", "/api/settings").status_code == 403 and "public.js" in away("GET", "/").text
    # The key counts only over https, through the proxy, from a clear address, and exactly as given
    for k in ({"proto": "http"}, {"peer": OUT}, {"x-forwarded-for": "9.9.9.9"}, {"key": key[:-1] + ("A" if key[-1] != "A" else "B")}, {"key": f"{key}; __Host-nightwatch={key}"}, {"key": "x' OR 1=1"}):
        assert away("GET", "/api/settings", **{"key": key, **k}).status_code == 403, k

def test_only_home_manages_sign_in(away):
    assert away.set("too short").status_code == 422 and away.set(proto="http").status_code == 400 and away.set(); key, other = away.key(away.sign()), away.key(away.sign())
    seen = away("GET", "/api/login", real=PHONE).json(); assert seen["set"] and len(seen["sessions"]) == 2
    mine = away("GET", "/api/login", key=key).json(); assert set(mine) == {"home", "secure", "this"} and not mine["home"]
    for k in (key, None):
        for m, p in (("PUT", "/api/login/password"), ("DELETE", "/api/login/password"), ("DELETE", f"/api/login/sessions/{seen['sessions'][0]['id']}")):
            assert away(m, p, key=k, json={"password": "another long password"}).status_code == 403, (m, p)
    get = lambda k: away("GET", "/api/settings", key=k).status_code
    r = away("DELETE", "/api/login", key=key); assert "Max-Age=0" in r.headers["set-cookie"] and (get(key), get(other)) == (403, 200)
    left = away("GET", "/api/login", real=PHONE).json()["sessions"]; away("DELETE", f"/api/login/sessions/{left[0]['id']}", real=PHONE); assert get(other) == 403
    key = away.key(away.sign()); away.set("a different password"); assert get(key) == 403 and away.sign().status_code == 403 and away.sign("a different password").status_code == 201
    away("DELETE", "/api/login/password", real=PHONE); assert away.sign("a different password").status_code == 409

def test_sign_in_is_renewed_then_ends(away):
    away.set(); key = away.key(away.sign()); get = lambda: away("GET", "/api/settings", key=key); assert "set-cookie" not in get().headers
    main.query("UPDATE sessions SET used=used-7200"); assert away.key(get()) == key and "set-cookie" not in get().headers
    main.query("UPDATE sessions SET used=used-91*86400"); assert get().status_code == 403

def test_wrong_passwords_lock_out(away, monkeypatch):
    from app import login
    away.set(); key = away.key(away.sign())
    assert [away.sign("wrong guess").status_code for _ in range(6)] == [403] * 5 + [429] and away.sign().status_code == 429
    assert away("GET", "/api/settings", key=key).status_code == 200 and away.sign(real="9.9.9.9").status_code == 201       # nobody else is affected
    assert away.sign(real="9.9.9.9", proto="http").status_code == 400 and away.sign(real="9.9.9.9", **{"x-nightwatch": "0"}).status_code == 403
    assert away.sign("x" * 800, real="9.9.9.9").status_code == 403 and away.sign("é" * 100, real="9.9.9.9").status_code == 403
    monkeypatch.setattr(login, "TRIES", login.Tries(total=3)); assert [away.sign("no", real=f"9.9.9.{i}").status_code for i in range(4)] == [403] * 3 + [429]

def test_changing_the_password_away_needs_the_current_one(away, capsys):
    from app import newpassword
    newpassword.run(); first = re.search(r"(\w{4}-){3}\w{4}", capsys.readouterr().out)[0]
    key, other = away.key(away.sign(first)), away.key(away.sign(first)); new = "a brand new password"
    put = lambda cur, **k: away("PUT", "/api/login/password", json={"password": new, "current": cur}, **k).status_code
    assert put(first) == 403 and put("wrong", key=key) == 403 and put("", key=key) == 403 and away.sign(new).status_code == 403
    assert put(first, key=key) == 200
    assert [away("GET", "/api/settings", key=k).status_code for k in (key, other)] == [200, 403]
    assert [away.sign(p).status_code for p in (first, first, new)] == [403, 403, 429]      # guesses at the current password count too, so that made five
    assert away.sign(new, real="9.9.9.9").status_code == 201
