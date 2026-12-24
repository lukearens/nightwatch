const R = Math.PI / 180;
let sky; const ready = fetch('sky.json').then(r => r.json()).then(s => sky = s).catch(() => sky = { stars: [], lines: [] });
const bv = c => c < 0 ? '#b9ccff' : c < .4 ? '#e3eaff' : c < .8 ? '#fff6e6' : c < 1.2 ? '#ffe0b3' : '#ffc48c';
const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
/* Whole sky seen from below: zenith in the middle, north up, east left. */
export class Dome {
  constructor(canvas, data, onPick, calm) {
    Object.assign(this, { c: canvas, g: canvas.getContext('2d'), d: data, onPick, calm, targets: [], sel: null, hover: null, t: 0, goal: 0, pos: [], raf: 0, grow: calm ? 1 : 0 });
    this.sl = Math.sin(data.site.lat * R); this.cl = Math.cos(data.site.lat * R);
    this.ro = new ResizeObserver(() => { this.size(); this.dirty(); }); this.ro.observe(canvas);
    canvas.onclick = e => onPick(this.near(e)?.id ?? null);
    canvas.onpointermove = e => { if (e.pointerType !== 'mouse') return; const p = this.near(e); if (p?.id !== this.hover) { this.hover = p?.id ?? null; canvas.style.cursor = p ? 'pointer' : 'default'; this.dirty(); } };
    canvas.onpointerleave = () => { this.hover = null; this.dirty(); };
    ready.then(() => this.dirty()); document.fonts?.ready.then(() => this.dirty());
  }
  destroy() { this.dead = true; cancelAnimationFrame(this.raf); this.ro.disconnect(); }
  size() { const w = this.c.clientWidth, r = Math.min(devicePixelRatio || 1, 2.5); this.w = w; this.r = w / 2 - 17; this.c.width = this.c.height = Math.round(w * r); this.g.setTransform(r, 0, 0, r, 0, 0); }
  near(e) { const b = this.c.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; let best = null, m = 24; for (const p of this.pos) { const d = Math.hypot(p.x - x, p.y - y); if (d < m) { m = d; best = p; } } return best; }
  setTargets(l) { this.targets = l; this.dirty(); }
  select(id) { this.sel = id; this.dirty(); }
  setTime(t, now) { this.goal = t; if (now || !this.t) this.t = t; this.dirty(); }
  dirty() { if (!this.raf && !this.dead) this.raf = requestAnimationFrame(() => this.tick()); }
  tick() {
    this.raf = 0; if (this.dead) return; if (!this.w) this.size(); if (!this.w) return;
    const gap = this.goal - this.t; this.t = Math.abs(gap) < 20 ? this.goal : this.t + gap * .075;
    if (this.grow < 1) this.grow = Math.min(1, this.grow + .03);
    if (sky) this.draw();
    if (this.t !== this.goal || this.grow < 1) this.dirty();
  }
  lst(t) { return this.d.lst0 + (t - this.d.t0) * 360.98564737 / 86400; }
  aa(ra, dec, lst) { const h = (lst - ra) * R, d = dec * R, sd = Math.sin(d), cd = Math.cos(d), ch = Math.cos(h); return [Math.asin(sd * this.sl + cd * this.cl * ch) / R, Math.atan2(-cd * Math.sin(h), sd * this.cl - cd * ch * this.sl)]; }
  xy(alt, az) { const q = (90 - alt) / 90 * this.r; return [this.w / 2 - q * Math.sin(az), this.w / 2 - q * Math.cos(az)]; }
  track(arr, t) { const u = this.d.track.unix, i = Math.max(0, Math.min(arr.length - 1.001, (t - u[0]) / 1800)), j = Math.floor(i); let a = arr[j], b = arr[j + 1]; if (arr === this.d.track.moon_az && Math.abs(b - a) > 180) b += b < a ? 360 : -360; return a + (b - a) * (i - j); }
  hz(azd) { const s = this.d.site, p = [...s.horizon].sort((a, b) => a[0] - b[0]); if (!p.length) return s.min_alt; azd = (azd % 360 + 360) % 360; let j = p.findIndex(q => q[0] >= azd), a, b, x = azd; if (j <= 0) { a = p.at(-1); b = p[0]; const w = b[0] + 360 - a[0] || 360; x = (azd - a[0] + 360) % 360; return Math.max(s.min_alt, a[1] + (b[1] - a[1]) * x / w); } a = p[j - 1]; b = p[j]; return Math.max(s.min_alt, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0] || 1)); }
  /* Where a target is at a given time, in words */
  where(t, u) {
    const [a, z] = this.aa(t.ra, t.dec, this.lst(u)), az = (z / R + 360) % 360; if (a < 0) return 'Below the horizon';
    const deg = `${Math.round(a)}° up`; if (a > 80) return `${deg}, nearly overhead`;
    return `${deg} in the ${['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(az / 45) % 8]}${a < this.hz(az) ? ', too low or blocked' : ''}`;
  }
  draw() {
    const { g, w, r } = this, c = w / 2, lst = this.lst(this.t), tr = this.d.track, sun = this.track(tr.sun, this.t), ma = this.track(tr.moon, this.t), maz = this.track(tr.moon_az, this.t) * R;
    const day = Math.max(0, Math.min(1, (sun + 18) / 18)), il = this.d.events.illum, glow = Math.max(0, Math.sin(ma * R)) * il;
    const dome = v => `rgb(${v})`, top = mix(mix([7, 11, 20], [18, 28, 46], glow), [48, 82, 132], day), low = mix(mix([17, 27, 44], [32, 46, 70], glow), [204, 142, 108], day ** 1.6);
    g.clearRect(0, 0, w, w); g.save(); g.beginPath(); g.arc(c, c, r, 0, 7); g.clip();
    let G = g.createRadialGradient(c, c, 0, c, c, r); G.addColorStop(0, dome(top)); G.addColorStop(.62, dome(mix(top, low, .3))); G.addColorStop(1, dome(low)); g.fillStyle = G; g.fillRect(0, 0, w, w);
    if (ma > -2) { const [x, y] = this.xy(ma, maz); G = g.createRadialGradient(x, y, 0, x, y, r * .75); G.addColorStop(0, `rgba(214,206,180,${.3 * il})`); G.addColorStop(1, 'rgba(214,206,180,0)'); g.fillStyle = G; g.fillRect(0, 0, w, w); }
    const vis = 1 - day * .92;
    g.strokeStyle = `rgba(148,172,206,${.2 * vis})`; g.lineWidth = 1; g.beginPath();
    for (const l of sky.lines) { let on = false; for (const [ra, de] of l) { const [a, z] = this.aa(ra, de, lst); if (a < -4) { on = false; continue; } const p = this.xy(a, z); on ? g.lineTo(...p) : g.moveTo(...p); on = true; } } g.stroke();
    const k = w / 560;
    for (const [ra, de, m, col] of sky.stars) { const [a, z] = this.aa(ra, de, lst); if (a < 0) continue; const [x, y] = this.xy(a, z), s = Math.max(.45, (5.9 - m) * .36) * Math.max(.75, k); g.globalAlpha = Math.min(1, .28 + (5.6 - m) * .2) * vis; g.fillStyle = bv(col); g.beginPath(); g.arc(x, y, s, 0, 7); g.fill(); }
    g.globalAlpha = 1;
    /* Blocked or too low */
    g.beginPath(); g.arc(c, c, r + 2, 0, 7); for (let a = 0; a <= 360; a += 4) { const p = this.xy(this.hz(a), a * R); a ? g.lineTo(...p) : g.moveTo(...p); } g.closePath(); g.fillStyle = 'rgba(4,7,12,.5)'; g.fill('evenodd');
    g.beginPath(); for (let a = 0; a <= 360; a += 4) { const p = this.xy(this.hz(a), a * R); a ? g.lineTo(...p) : g.moveTo(...p); } g.strokeStyle = 'rgba(154,168,184,.4)'; g.setLineDash([3, 5]); g.stroke(); g.setLineDash([]);
    if (ma > -1) { const [x, y] = this.xy(ma, maz), q = Math.max(9, 12 * k); g.save(); g.translate(x, y); if (!this.d.events.waxing) g.rotate(Math.PI); g.fillStyle = '#2b3547'; g.beginPath(); g.arc(0, 0, q, 0, 7); g.fill(); const e = 1 - 2 * il; g.fillStyle = '#fbedc9'; g.beginPath(); g.arc(0, 0, q, -Math.PI / 2, Math.PI / 2); g.ellipse(0, 0, Math.abs(e) * q, q, 0, Math.PI / 2, -Math.PI / 2, e > 0); g.fill(); g.restore(); }
    const act = this.sel ?? this.hover, at = this.d.targets.find(t => t.id === act);
    if (at) { const [a, b] = [this.d.events.sunset, this.d.events.sunrise]; g.beginPath(); let on = false; for (let t = a; t <= b; t += 600) { const [al, z] = this.aa(at.ra, at.dec, this.lst(t)); if (al < 0) { on = false; continue; } const p = this.xy(al, z); on ? g.lineTo(...p) : g.moveTo(...p); on = true; } g.strokeStyle = 'rgba(242,200,121,.75)'; g.lineWidth = 1.6; g.stroke(); }
    g.restore();
    this.pos = []; const boxes = []; if (ma > 0) { const [x, y] = this.xy(ma, maz), q = Math.max(9, 12 * k); boxes.push([x - q, y - q, x + q, y + q]); } g.textBaseline = 'middle';
    const list = at && !this.targets.includes(at) ? [at, ...this.targets] : at ? [at, ...this.targets.filter(t => t !== at)] : this.targets;
    list.forEach((t, i) => { const [a, z] = this.aa(t.ra, t.dec, lst); if (a < 2) return; const [x, y] = this.xy(a, z), low = a < this.hz(z / R), big = t.id === this.sel || t.id === this.hover; this.pos.push({ id: t.id, x, y, t, low, big, i }); });
    const focus = this.sel && this.targets.length, fade = p => focus && !p.big ? .4 : 1;
    for (const p of [...this.pos].reverse()) { const q = (p.big ? 6.5 : p.i < 6 ? 5 : 3.6) * Math.max(.85, Math.min(1.15, k)) * this.grow; g.globalAlpha = (p.low ? .35 : 1) * fade(p); g.lineWidth = 2; g.strokeStyle = 'rgba(6,9,15,.8)'; g.beginPath(); g.arc(p.x, p.y, q + 1, 0, 7); g.stroke(); if (p.t.dual) { g.fillStyle = '#ff6157'; g.beginPath(); g.arc(p.x, p.y, q, Math.PI / 2, -Math.PI / 2); g.fill(); g.fillStyle = '#2cc5b4'; g.beginPath(); g.arc(p.x, p.y, q, -Math.PI / 2, Math.PI / 2); g.fill(); } else { g.fillStyle = '#f2c879'; g.beginPath(); g.arc(p.x, p.y, q, 0, 7); g.fill(); } if (p.t.id === this.sel) { g.globalAlpha = 1; g.strokeStyle = '#f2c879'; g.lineWidth = 1.6; g.beginPath(); g.arc(p.x, p.y, q + 5, 0, 7); g.stroke(); } }
    g.globalAlpha = 1; g.font = `550 ${w < 420 ? 12 : 13}px "Instrument Sans",sans-serif`; let n = 0;
    for (const p of this.pos) { if (!p.big && (p.low || n >= (w < 420 ? 5 : 8))) continue; const s = p.t.name.replace(/ \(.*/, '').replace(/ Nebula$| Galaxy$| region$/i, ''), tw = g.measureText(s).width; let ok = null;
      for (const side of (p.x > c ? [-1, 1] : [1, -1])) { const off = p.t.id === this.sel ? 17 : 11, x = side > 0 ? p.x + off : p.x - off - tw, b = [x - 3, p.y - 9, x + tw + 3, p.y + 9]; if (b[0] < 2 || b[2] > w - 2) continue; if (boxes.some(o => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue; if (this.pos.some(o => o !== p && o.x > b[0] - 4 && o.x < b[2] + 4 && Math.abs(o.y - p.y) < 11) && !p.big) continue; ok = [x, b]; break; }
      if (!ok) continue; boxes.push(ok[1]); n++; g.globalAlpha = this.grow * fade(p); g.lineWidth = 3.5; g.lineJoin = 'round'; g.strokeStyle = 'rgba(6,9,15,.72)'; g.strokeText(s, ok[0], p.y); g.fillStyle = p.big ? '#f2c879' : '#eef2f6'; g.fillText(s, ok[0], p.y); }
    g.globalAlpha = 1; g.textAlign = 'center'; g.fillStyle = '#9aa8b8'; g.font = '600 13px "Instrument Sans",sans-serif'; [['N', 0, -1], ['E', -1, 0], ['S', 0, 1], ['W', 1, 0]].forEach(([l, x, y]) => g.fillText(l, c + x * (r + 9), c + y * (r + 9))); g.textAlign = 'left';
  }
}
