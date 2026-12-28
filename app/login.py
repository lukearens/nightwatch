"""One password for using the full app away from home. It is set at home, or with app/newpassword.py on the NAS.

A browser that signs in holds a random key in a cookie, and only a hash of it is stored. Wrong guesses are limited for
each visitor and for everyone together. Being locked out never affects home or devices already signed in.
"""
from __future__ import annotations
import hashlib, hmac, logging, re, secrets, sqlite3, threading, time
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

log = logging.getLogger("nightwatch.access")
COOKIE = "__Host-nightwatch"        # browsers only accept this name over https, for this exact address
UNUSED, TOUCH = 90 * 86400, 3600    # seconds until an unused sign in ends, and between renewals
SCHEMA = """
CREATE TABLE IF NOT EXISTS password(id INTEGER PRIMARY KEY CHECK(id=1), salt BLOB NOT NULL, hash BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, key TEXT NOT NULL UNIQUE,
    added REAL NOT NULL, used REAL NOT NULL);"""
query = None        # set by main.py
router = APIRouter()
_one = threading.Lock()     # one password check at a time, since each takes 32 MB

def _hash(v): return hashlib.sha256(v.encode()).hexdigest()
def _slow(password, salt): return hashlib.scrypt(password.encode(), salt=salt, n=2**15, r=8, p=1, maxmem=64 * 2**20)

def find(headers):
    """The signed in browser behind this request, or None. 'fresh' means its cookie should be renewed."""
    sent = [p.strip().split("=", 1)[1] for h, v in headers if h == b"cookie" for p in v.decode("latin-1").split(";") if p.strip().startswith(COOKIE + "=")]
    if len(sent) != 1 or not re.fullmatch(r"[\w-]{43}", sent[0], re.ASCII): return None
    now = time.time()
    try:
        rows = query("SELECT id, name, used FROM sessions WHERE key=? AND used>?", _hash(sent[0]), now - UNUSED)
        if not rows: return None
        fresh = now - rows[0]["used"] > TOUCH
        if fresh: query("UPDATE sessions SET used=? WHERE id=?", now, rows[0]["id"])
    except sqlite3.Error:
        log.exception("could not look up a sign in"); return None
    return {"id": rows[0]["id"], "name": rows[0]["name"], "key": sent[0], "fresh": fresh}

def cookie(key, age=UNUSED): return f"{COOKIE}={key}; Path=/; Max-Age={age}; Secure; HttpOnly; SameSite=Lax"

class Tries:
    """Five guesses from one visitor in 15 minutes, and fifty from everyone in an hour."""
    def __init__(self, each=5, total=50): self.each, self.total, self.made, self.lock = each, total, [], threading.Lock()
    def take(self, who):
        """Counted before the password is checked, so many guesses at once cannot slip through."""
        now = time.monotonic()
        with self.lock:
            self.made = [x for x in self.made if now - x[0] < 3600]
            if len(self.made) >= self.total or sum(w == who and now - t < 900 for t, w in self.made) >= self.each: return None
            self.made.append(mine := (now, who)); return mine
    def give_back(self, mine):
        with self.lock:
            if mine in self.made: self.made.remove(mine)
TRIES = Tries()

def _who(request): return request.scope["nightwatch"]        # set by access.Gate for every request
def _home(request):
    if not _who(request)["home"]: raise HTTPException(403, "This only works on your home network")
def _secure(request):
    if not _who(request)["secure"]: raise HTTPException(400, "Open Nightwatch at its https address first")

class Password(BaseModel):
    password: str = Field(min_length=12, max_length=128)
    current: str = Field("", max_length=128)
class SignIn(BaseModel):
    password: str = Field(max_length=128)
    name: str = Field("Browser", min_length=1, max_length=40)

@router.get("/api/login")
def status(request: Request):
    w = _who(request); me = w["device"]
    out = {"home": w["home"], "secure": w["secure"], "this": me and {"id": me["id"], "name": me["name"]}}
    if w["home"]:
        out["set"] = bool(query("SELECT id FROM password"))
        out["sessions"] = query("SELECT id, name, added, used FROM sessions WHERE used>? ORDER BY used DESC", time.time() - UNUSED)
    return out

def store(password, keep=0):
    """Save a new password and sign out every device but `keep`."""
    salt = secrets.token_bytes(16)
    with _one: h = _slow(password, salt)
    query("INSERT INTO password VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET salt=excluded.salt, hash=excluded.hash", salt, h)
    query("DELETE FROM sessions WHERE id<>?", keep); log.info("the password was set, and other devices signed out")

def check(password, who):
    """The saved password's row if this is it. Refuses otherwise, and counts the guess."""
    row = query("SELECT salt, hash FROM password")
    if not row: raise HTTPException(409, "Sign in is not set up yet. Set a password in Settings at home")
    if not (mine := TRIES.take(who)): raise HTTPException(429, "Too many tries. Wait 15 minutes to an hour, then try again")
    with _one: right = hmac.compare_digest(_slow(password, row[0]["salt"]), row[0]["hash"])
    if not right: log.warning("wrong password from %s", who); raise HTTPException(403, "That password is wrong")
    TRIES.give_back(mine); return row[0]

@router.put("/api/login/password")
def set_password(body: Password, request: Request):
    """At home, or on a signed in device that also gives the current password, so a borrowed phone cannot take over."""
    w = _who(request); _secure(request)
    if w["home"]: store(body.password)
    else: check(body.current, w["visitor"]); store(body.password, keep=w["device"]["id"])
    return {"ok": True}

@router.delete("/api/login/password")
def drop_password(request: Request):
    _home(request); query("DELETE FROM password"); query("DELETE FROM sessions"); log.info("sign in was turned off")
    return {"ok": True}

@router.delete("/api/login/sessions/{sid}")
def end_session(sid: int, request: Request):
    _home(request); query("DELETE FROM sessions WHERE id=?", sid)
    return {"ok": True}

@router.post("/api/login", status_code=201)
def sign_in(body: SignIn, request: Request, response: Response):
    """The one way in from outside. access.py lets it through and caps its size."""
    _secure(request); w = _who(request); row = check(body.password, w["visitor"])
    key, now = secrets.token_urlsafe(32), time.time()
    if w["device"]: query("DELETE FROM sessions WHERE id=?", w["device"]["id"])
    # Tied to the password just checked, in case it is changed at this very moment
    query("INSERT INTO sessions(name, key, added, used) SELECT ?,?,?,? FROM password WHERE hash=?", body.name, _hash(key), now, now, row["hash"])
    response.headers["Set-Cookie"] = cookie(key); log.info("%r signed in from %s", body.name, w["visitor"])
    return {"ok": True}

@router.delete("/api/login")
def sign_out(request: Request, response: Response):
    if me := _who(request)["device"]: query("DELETE FROM sessions WHERE id=?", me["id"])
    response.headers["Set-Cookie"] = cookie("", 0)
    return {"ok": True}
