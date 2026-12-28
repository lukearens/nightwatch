"""Decide whether a request comes from the home network. Anything unclear counts as outside.

The container shares the NAS's network, so the address of whoever connects is real. DSM's reverse proxy connects from
the NAS itself (loopback) and overwrites X-Real-IP with the address it saw, then adds the same address to the end of
X-Forwarded-For. Those headers are believed only from loopback, and only when both agree.
"""
from __future__ import annotations
import asyncio, ipaddress as ip, logging, os, re, socket, struct, time
from starlette.responses import JSONResponse, FileResponse
from . import login

log = logging.getLogger("nightwatch.access")
FORWARDED = (b"x-forwarded-for", b"x-real-ip", b"forwarded")
LAN = re.compile(r"^(ovs_)?(eth|bond|en|wl)")       # wired and wireless ports, never VPN or Docker ones

def parse(v):
    try: a = ip.ip_address(v.strip())
    except (ValueError, AttributeError): return None
    return getattr(a, "ipv4_mapped", None) or a

def routes(path="/proc/net/route"):
    """The home subnet on the default route's port, and every router address in use."""
    try: rows = [l.split() for l in open(path).read().splitlines()[1:]]
    except OSError: return None, set()
    addr = lambda h: ip.IPv4Address(struct.pack("<L", int(h, 16)))
    gates = {addr(r[2]) for r in rows if r[2] != "00000000"}
    ports = [r[0] for r in sorted(rows, key=lambda r: int(r[6])) if r[1] == r[7] == "00000000" and LAN.match(r[0])]
    for r in rows:
        if ports and r[0] == ports[0] and r[2] == "00000000" and r[7] != "00000000":
            return ip.ip_network(f"{addr(r[1])}/{addr(r[7])}", strict=False), gates
    return None, gates

def own_address(towards):
    """This machine's address on the network of `towards`. Nothing is sent."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s: s.connect((str(towards), 9)); return parse(s.getsockname()[0])
    except OSError: return None

class Home:
    """Which addresses are home. HOME_SUBNET is 'auto' or a list like 192.168.1.0/24. Unset means nobody is."""
    def __init__(self): self.at, self.nets, self.never = -1e9, [], set()

    def refresh(self):
        if time.monotonic() - self.at < 60: return      # read again now and then, in case the network came up late
        self.at = time.monotonic()
        found, gates = routes(); nets = []
        for part in filter(None, re.split(r"[,\s]+", os.environ.get("HOME_SUBNET", ""))):
            try: n = found if part == "auto" else ip.ip_network(part, strict=False)
            except ValueError: n = None
            # A home network is private and small. Home IPv6 ranges are public, so only their size is checked.
            if n and (n.version == 6 and n.prefixlen >= 56 or n.version == 4 and n.is_private and n.prefixlen >= 16): nets.append(n)
            else: log.error("HOME_SUBNET %s does not give a usable home network", part)
        never = set(gates) | {a for a in map(parse, re.split(r"[,\s]+", os.environ.get("NOT_HOME", ""))) if a}
        for n in nets:
            if n.version == 4 and not any(g in n for g in gates): never.add(n[1])      # the usual router address
            if n.version == 4: never.add(own_address(n[1]))
        if (nets, never) != (self.nets, self.never):
            log.info("home network: %s. Never home: %s", ", ".join(map(str, nets)) or "none, so everyone gets the limited view",
                     ", ".join(sorted(str(a) for a in never if a)))
        self.nets, self.never = nets, never

    def has(self, a):
        self.refresh()
        return bool(a and not a.is_loopback and a not in self.never and any(a in n for n in self.nets if n.version == a.version))

HOME = Home()
_seen = set()

def who(scope):
    """(is home, address, how it arrived)"""
    peer = parse((scope.get("client") or ("",))[0])
    got = {k: [v.decode("latin-1") for h, v in scope["headers"] if h == k] for k in FORWARDED}
    if peer and peer.is_loopback:
        real, chain = got[b"x-real-ip"], got[b"x-forwarded-for"]
        a = parse(real[0]) if len(real) == 1 else None
        if not a or len(chain) != 1 or parse(chain[0].split(",")[-1]) != a: out = (False, None, "proxy without a clear client address")
        else: out = (HOME.has(a), a, "proxy")
    elif any(got.values()): out = (False, peer, "forwarded by something other than the NAS")
    else: out = (HOME.has(peer), peer, "direct")
    if (key := (out[0], str(out[1]), out[2])) not in _seen:
        if len(_seen) > 500: _seen.clear()
        _seen.add(key); log.info("%s view for %s, %s", "full" if out[0] else "limited", out[1] or peer, out[2])
    return out

IMG = re.compile(r"^/api/img/[a-z0-9-]+$")
HERE = "/api/public/here"
SEND = {HERE: 200, "/api/login": 700}        # all a visitor may send, and the largest size of each in bytes

def small(scope, most):
    """The body's size is stated once, and is small. Anything without a plain size is refused unread."""
    sizes = [v for h, v in scope["headers"] if h == b"content-length"]
    return len(sizes) == 1 and re.fullmatch(rb"[0-9]{1,4}", sizes[0]) and int(sizes[0]) <= most and not any(h == b"transfer-encoding" for h, _ in scope["headers"])

def visitor(scope):
    """Who to count a request against. An IPv6 home has a whole block of addresses, so the block counts as one."""
    a = who(scope)[1]
    return str(ip.ip_network(f"{a}/64", strict=False)) if a and a.version == 6 else str(a)

def renewing(send, key):
    """Send the cookie again now and then, so a device in use stays signed in."""
    async def go(m):
        if m["type"] == "http.response.start": m = {**m, "headers": [*m["headers"], (b"set-cookie", login.cookie(key).encode())]}
        await send(m)
    return go

class Gate:
    """Wraps the whole app. From outside, only what is listed here gets through."""
    def __init__(self, app, static): self.app, self.static = app, static

    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan": return await self.app(scope, receive, send)
        if scope["type"] != "http": return      # there are no websockets
        home, addr, how = who(scope); path, get = scope["path"], scope["method"] in ("GET", "HEAD")
        # Signing in counts only over https through the NAS's proxy, with a clear address, so a key is never sent in the open
        secure = how == "proxy" and [v for h, v in scope["headers"] if h == b"x-forwarded-proto"] == [b"https"]
        device = await asyncio.to_thread(login.find, scope["headers"]) if secure and any(h == b"cookie" for h, _ in scope["headers"]) else None
        scope = {**scope, "nightwatch": {"home": home, "secure": secure, "device": device, "visitor": visitor(scope)}}
        if device and not home and (key := (device["id"], str(addr))) not in _seen: _seen.add(key); log.info("full view for %s, signed in as %r", addr, device["name"])
        if device and device["fresh"] and not path.startswith("/api/login"): send = renewing(send, device["key"])
        if path == "/api/access" and get:
            # A visitor may see their own address, but not one that belongs to this network
            shown = str(addr) if addr and (home or addr.is_global) else "unknown, or the router or NAS itself"
            return await JSONResponse({"view": "home" if home else "signed in" if device else "outside", "address": shown, "via": how}, headers={"Cache-Control": "no-store"})(scope, receive, send)
        if home or device: return await self.app(scope, receive, send)
        if get and path in ("/", "/index.html"):
            return await FileResponse(self.static / "public.html", headers={"Cache-Control": "no-store", "X-Robots-Tag": "noindex"})(scope, receive, send)
        if get and IMG.match(path): scope = {**scope, "query_string": b"view=thumb"}       # the full frame shows the gear
        elif scope["method"] == "POST" and path in SEND and small(scope, SEND[path]): pass
        elif not (get and (path in ("/api/public/tonight", "/api/health") or path in self.files())):
            return await JSONResponse({"detail": "Only available at home or when signed in", "outside": True}, 403, headers={"Cache-Control": "no-store"})(scope, receive, send)
        await self.app(scope, receive, send)

    def files(self): return {f"/{p.name}" for p in self.static.iterdir() if p.is_file()}
