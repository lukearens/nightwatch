import { title } from './names.js';
/* Adding, editing and comparing observing sites */
const BORTLE = [[22, 'Pristine'], [21.9, 'Truly dark'], [21.8, 'Rural'], [21.1, 'Rural edge'], [20, 'Suburban'], [19.2, 'Bright suburb'], [18.7, 'Suburb to city'], [18.1, 'City'], [17.5, 'Inner city']];

/* Accepts plain decimals, degrees with minutes and seconds, and full Google, Apple or OpenStreetMap links */
export function parseCoords(text) {
  let s = text.trim(); try { s = decodeURIComponent(s.replace(/\+/g, ' ')); } catch {}
  const n = '(-?\\d{1,3}(?:\\.\\d+)?)', ok = (a, b) => { a = +a; b = +b; return Math.abs(a) <= 89 && Math.abs(b) <= 180 ? [a, b] : null; };
  if (/^(https?:|geo:)|maps/i.test(s)) {
    for (const p of [`!3d${n}!4d${n}`, `[?&](?:q|query|ll|sll|center|destination|daddr)=(?:loc:)?\\s*${n}\\s*,\\s*${n}`, `mlat=${n}&mlon=${n}`, `@${n},${n}`, `geo:${n},${n}`, `#map=[\\d.]+/${n}/${n}`, `/${n},\\s*${n}`]) { const m = s.match(new RegExp(p)); if (m) return ok(m[1], m[2]); }
    return null;
  }
  /* Letters come either before both numbers or after both, never mixed */
  const body = String.raw`(-?\d+(?:\.\d+)?)\s*(?:°|º|d\b)?\s*(?:(\d+(?:\.\d+)?)\s*['′’]\s*)?(?:(\d+(?:\.\d+)?)\s*(?:["″”]|'')\s*)?`;
  const lead = /^[NSEW]/i.test(s), parts = [...s.matchAll(new RegExp(lead ? `([NSEW])\\s*${body}` : `()${body}([NSEW])?`, 'gi'))];
  if (parts.length !== 2) return null;
  const v = parts.map(m => { const h = (m[5] || m[1] || '').toUpperCase(), d = +m[2], x = Math.abs(d) + (+m[3] || 0) / 60 + (+m[4] || 0) / 3600; return { x: (d < 0 || /[SW]/.test(h) ? -1 : 1) * x, h }; });
  return /[EW]/.test(v[0].h) || /[NS]/.test(v[1].h) ? ok(v[1].x, v[0].x) : ok(v[0].x, v[1].x);
}
let leaflet;
const loadMap = () => leaflet ??= new Promise((res, rej) => {
  const l = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: 'leaflet.css' }), s = Object.assign(document.createElement('script'), { src: 'leaflet.js', onload: () => res(window.L), onerror: () => { leaflet = null; rej(new Error('map')); } });
  document.head.append(l, s);
});
const slug = (name, taken) => { const b = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'site'; let id = b, i = 2; while (taken.includes(id)) id = `${b}-${i++}`; return id; };
const drive = m => m == null ? '' : m === 0 ? 'no drive' : m < 60 ? `${m} min drive` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''} drive`;

/* One sheet covers adding (site is null or a copy without an id) and editing */
export async function siteSheet(ctx, site) {
  const { $, $$, esc, api, toast, sheet } = ctx;
  let all; try { all = await api('api/settings'); } catch (e) { return toast(e.message); }
  const isNew = !site?.id, live = all.sites.filter(s => !s.archived), base = live[0];
  const d = site ? structuredClone(site) : { name: '', lat: null, lon: null, elev: null, tz: '', sqm: null, bortle: null, min_alt: 25, glow_az: null, glow: 0, horizon: [], drive_min: null, notes: '', archived: false };
  let dirty = false, warned = 0, map, pin, seq = 0, looking = null;
  const touch = () => { dirty = true; };
  const guard = () => { if (!dirty || Date.now() - warned < 5000) return true; warned = Date.now(); toast('Not saved yet. Close again to discard'); return false; };
  const V = v => v ?? '';
  ctx.showSheet(isNew ? 'site:new' : `site:${site.id}`, () => {
    sheet.innerHTML = `<div class="grab"></div><button class="close" aria-label="Close"><svg viewBox="0 0 18 18"><path d="M3 3l12 12M15 3L3 15"/></svg></button>
    <form class="body site-form" novalidate><h2 id="sheet-title">${isNew ? 'Add a site' : esc(site.name)}</h2>
    <p class="sub">Tap the map, use your location, or paste a position.</p>
    <div class="map" id="map"><p>Loading map</p></div>
    <div class="paste"><input id="paste" placeholder="Coordinates or full map link" aria-label="Coordinates or map link" autocomplete="off"><button type="button" class="btn" id="here">Use my location</button></div>
    <p class="where num" id="where" aria-live="polite"></p>
    <label class="field">Name<input name="name" value="${esc(d.name)}" maxlength="60" placeholder="State park, farm, driveway"></label>
    <h3>Sky brightness</h3><div class="bortle num" role="group" aria-label="Bortle class">${BORTLE.map((b, i) => `<button type="button" data-b="${i + 1}" aria-pressed="${d.bortle === i + 1}" aria-label="Bortle ${i + 1}, ${b[1]}">${i + 1}</button>`).join('')}</div>
    <p class="note num" id="bnote"></p>
    <div class="two"><label class="field">SQM, change if measured<input name="sqm" type="number" step="any" inputmode="decimal" value="${V(d.sqm)}"></label><label class="field">Drive, minutes one way<input name="drive_min" type="number" min="0" step="1" inputmode="numeric" value="${V(d.drive_min)}"></label></div>
    <label class="field">Notes<textarea name="notes" rows="2" maxlength="1000" placeholder="Power, gate hours, who to call">${esc(d.notes)}</textarea></label>
    <details><summary>Horizon and city glow</summary><div class="two"><label class="field">Lowest useful height, °<input name="min_alt" type="number" step="any" value="${V(d.min_alt)}"></label><label class="field">Direction of city glow, °<input name="glow_az" type="number" step="any" min="0" max="360" placeholder="even" value="${V(d.glow_az)}"></label><label class="field">Glow strength, 0 to 10<input name="glow" type="number" step="any" value="${V(d.glow)}"></label></div>
      <div class="field hz">Trees and rooftops<canvas></canvas><small>Drag across to trace what blocks your view. North is at both ends, south in the middle.</small></div><button type="button" class="btn" id="hzclear">Clear horizon</button></details>
    <details><summary>Exact position</summary><div class="two"><label class="field">Latitude<input name="lat" type="number" step="any" value="${V(d.lat)}"></label><label class="field">Longitude (- is west)<input name="lon" type="number" step="any" value="${V(d.lon)}"></label><label class="field">Elevation, m<input name="elev" type="number" step="any" value="${V(d.elev)}"></label><label class="field">Time zone<input name="tz" value="${esc(d.tz)}"></label></div></details>
    <div class="savebar"><button class="btn main">${isNew ? 'Add site' : 'Save site'}</button></div>
    ${isNew ? '' : `<div class="acts"><button type="button" class="btn" id="dup">Duplicate</button><button type="button" class="btn" id="arch">${site.archived ? 'Restore' : 'Archive'}</button><button type="button" class="btn" id="rm">Delete</button></div>`}</form>`;
  }, guard);
  const f = $('form', sheet), el = n => f.elements[n], num = n => el(n).value.trim() === '' ? null : +el(n).value;
  const where = t => { $('#where', sheet).textContent = t; };
  const bnote = () => { const b = BORTLE[d.bortle - 1], n = $('#bnote', sheet), p = d.lat != null ? `#zoom=9.00&lat=${d.lat.toFixed(4)}&lon=${d.lon.toFixed(4)}` : ''; n.innerHTML = `${b ? `${b[1]}, typically SQM ${b[0]}.` : 'Pick a Bortle class.'} <a href="https://www.lightpollutionmap.info/${p}" target="_blank" rel="noopener noreferrer">Look it up</a>`; };
  const describe = extra => where(d.lat == null ? 'No position yet.' : `${d.lat.toFixed(4)}, ${d.lon.toFixed(4)}${el('elev').value !== '' ? `, ${el('elev').value} m` : ''}${el('tz').value ? `, ${el('tz').value}` : ''}${extra ? `. ${extra}` : ''}`);
  const place = () => { if (!map) return; const p = [d.lat, d.lon]; if (pin) pin.setLatLng(p); else pin = window.L.marker(p, { icon: window.L.divIcon({ className: 'pin', iconSize: [22, 22] }), keyboard: false }).addTo(map); };
  function setPos(lat, lon, { view = true, elev } = {}) {
    d.lat = +lat.toFixed(5); d.lon = +lon.toFixed(5); touch(); el('lat').value = d.lat; el('lon').value = d.lon; place(); if (view) map?.setView([d.lat, d.lon], Math.max(map.getZoom(), 11));
    el('elev').value = ''; el('tz').value = ''; bnote(); describe('Looking up elevation and time zone');
    const mine = ++seq;
    looking = api(`api/locate?lat=${d.lat}&lon=${d.lon}`).catch(() => ({ source: 'none' })).then(r => {
      if (mine !== seq || !f.isConnected) return;
      el('elev').value = r.elev ?? (elev != null ? Math.round(elev) : 0); el('tz').value = r.tz || Intl.DateTimeFormat().resolvedOptions().timeZone;
      describe(r.source === 'lookup' ? '' : r.source === 'nearby' ? `Lookup is down, so elevation and time zone come from ${r.from}` : 'Lookup is down, so check elevation and time zone below');
    });
  }
  f.addEventListener('input', e => { if (e.target.id !== 'paste') touch(); });
  $('#paste', sheet).addEventListener('input', e => { const t = e.target.value; if (!t.trim()) return; const p = parseCoords(t); if (p) setPos(...p); else if (/goo\.gl/.test(t)) where('Short links hide the position. Open it, then copy the full address or the coordinates.'); });
  $('#paste', sheet).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (!parseCoords(e.target.value)) where('Could not read a position from that.'); } });
  $('#here', sheet).onclick = e => { if (!navigator.geolocation || !isSecureContext) return toast('Location needs an HTTPS address'); const b = e.currentTarget; b.disabled = true; b.textContent = 'Finding you'; const end = () => { b.disabled = false; b.textContent = 'Use my location'; }; navigator.geolocation.getCurrentPosition(p => { end(); if (f.isConnected) setPos(p.coords.latitude, p.coords.longitude, { elev: p.coords.altitude }); }, () => { end(); toast('Location was not available'); }, { enableHighAccuracy: true, timeout: 15000 }); };
  $$('[data-b]', sheet).forEach(b => b.onclick = () => { d.bortle = +b.dataset.b; el('sqm').value = BORTLE[d.bortle - 1][0]; touch(); $$('[data-b]', sheet).forEach(x => x.setAttribute('aria-pressed', x === b)); bnote(); });
  for (const n of ['lat', 'lon']) el(n).onchange = () => { const a = num('lat'), b = num('lon'); if (a != null && b != null && Math.abs(a) <= 89 && Math.abs(b) <= 180) setPos(a, b); };
  for (const n of ['elev', 'tz']) el(n).onchange = () => describe();
  $('details', sheet).addEventListener('toggle', e => { const c = $('canvas', sheet); if (e.target.open && !c.dataset.on) { c.dataset.on = 1; horizon(c, d, $('#hzclear', sheet), touch); } });
  bnote(); describe();
  const put = async (sites, active, message, use) => { try { await api('api/settings', 'PUT', { ...all, sites, active_site: active }); dirty = false; await ctx.saved(message, use); } catch (e) { toast(e.message); } };
  f.onsubmit = async e => {
    e.preventDefault(); const btn = $('.savebar .btn', sheet); if (btn.disabled) return;
    const name = el('name').value.trim();
    if (d.lat == null) { where('Set a position first.'); $('#map', sheet).scrollIntoView({ block: 'center', behavior: 'smooth' }); return toast('Set a position first'); }
    if (!name) { el('name').focus(); return toast('Give the site a name'); }
    if (num('sqm') == null) return toast('Pick a Bortle class or enter an SQM');
    btn.disabled = true; await looking;
    try { all = await api('api/settings'); } catch (x) { btn.disabled = false; return toast(x.message); }
    const sqm = num('sqm'), out = { ...d, name, sqm, bortle: d.bortle ?? BORTLE.reduce((m, b, i) => Math.abs(b[0] - sqm) < Math.abs(BORTLE[m][0] - sqm) ? i : m, 0) + 1, drive_min: num('drive_min'), notes: el('notes').value.trim(), min_alt: num('min_alt') ?? 25, glow_az: num('glow_az'), glow: num('glow') ?? 0, elev: num('elev') ?? 0, tz: el('tz').value.trim() };
    if (isNew) { out.id = slug(name, all.sites.map(s => s.id)); out.archived = false; await put([...all.sites, out], all.active_site, `${name} added`, out.id); }
    else await put(all.sites.map(s => s.id === site.id ? out : s), all.active_site, 'Site saved');
    btn.disabled = false;
  };
  if (!isNew) {
    const lastLive = !site.archived && live.length === 1, next = live.find(s => s.id !== site.id)?.id;
    $('#dup', sheet).onclick = () => { if (!guard()) return; ctx.closeSheet(true); siteSheet(ctx, { ...structuredClone(site), id: undefined, name: `${site.name.slice(0, 54)} copy` }); };
    $('#arch', sheet).onclick = () => { if (lastLive) return toast('Keep at least one site'); if (!guard()) return; put(all.sites.map(s => s.id === site.id ? { ...s, archived: !s.archived } : s), all.active_site, site.archived ? 'Site restored' : 'Site archived', site.archived ? null : next); };
    $('#rm', sheet).onclick = e => { if (lastLive) return toast('Keep at least one site'); if (e.currentTarget.textContent === 'Delete') { e.currentTarget.textContent = 'Confirm delete'; return; } put(all.sites.filter(s => s.id !== site.id), all.active_site, 'Site deleted', site.archived ? null : next); };
  }
  const box = $('#map', sheet);
  try {
    const L = await loadMap(); await new Promise(r => setTimeout(r, 380)); if (!box.isConnected) return;
    box.innerHTML = ''; const c = d.lat != null ? [d.lat, d.lon] : base ? [base.lat, base.lon] : [43.5, -96.7];
    map = L.map(box, { attributionControl: false, zoomControl: true }).setView(c, d.lat != null ? 11 : 9);
    L.control.attribution({ prefix: false }).addTo(map);
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(map);
    let good = false; tiles.on('tileload', () => { good = true; }); tiles.on('tileerror', () => { if (!good && !$('.nomap', box)) { const n = document.createElement('p'); n.className = 'nomap'; n.textContent = 'The map needs internet. Pasting coordinates still works.'; box.append(n); } }); tiles.on('tileload', () => $('.nomap', box)?.remove());
    all.sites.filter(s => s.id !== site?.id && !s.archived).forEach(s => L.marker([s.lat, s.lon], { icon: L.divIcon({ className: 'pin other', iconSize: [12, 12] }), title: s.name, keyboard: false }).addTo(map));
    map.on('click', e => { const p = e.latlng.wrap(); setPos(p.lat, p.lng, { view: false }); }); if (d.lat != null) place();
    new ResizeObserver(() => box.isConnected && map.invalidateSize()).observe(box);
  } catch { box.innerHTML = '<p>The map could not load. Pasting coordinates still works.</p>'; }
}

export function siteList(ctx, box, settings, add) {
  const { $$, esc, api, toast } = ctx, live = settings.sites.filter(s => !s.archived), old = settings.sites.filter(s => s.archived);
  const row = (s, i, n) => `<div class="siterow"><button data-edit="${s.id}"><b>${esc(s.name)}</b><span class="num">Bortle ${s.bortle}, SQM ${s.sqm}${s.drive_min != null ? `, ${drive(s.drive_min)}` : ''}</span></button>${s.archived ? '' : `<button class="icon-btn" data-up="${s.id}" ${i ? '' : 'disabled'} aria-label="Move ${esc(s.name)} up"><svg viewBox="0 0 24 24"><path d="m7 14 5-5 5 5"/></svg></button><button class="icon-btn" data-down="${s.id}" ${i < n - 1 ? '' : 'disabled'} aria-label="Move ${esc(s.name)} down"><svg viewBox="0 0 24 24"><path d="m7 10 5 5 5-5"/></svg></button>`}</div>`;
  box.innerHTML = `${live.map((s, i) => row(s, i, live.length)).join('')}<p class="note" style="color:var(--dim);margin:12px 0 16px">The first site is your home base. Comparisons are measured against it.</p><div class="acts"><button class="btn main" id="addsite">Add site</button><a class="btn" href="#compare">Compare sites</a></div>${old.length ? `<details><summary>Archived (${old.length})</summary>${old.map(s => row(s, 0, 0)).join('')}</details>` : ''}`;
  box.querySelector('#addsite').onclick = add;
  $$('[data-edit]', box).forEach(b => b.onclick = () => siteSheet(ctx, settings.sites.find(s => s.id === b.dataset.edit)));
  const move = async (id, by) => { const i = live.findIndex(s => s.id === id), l = [...live]; [l[i], l[i + by]] = [l[i + by], l[i]]; try { const now = await api('api/settings'); await api('api/settings', 'PUT', { ...now, sites: [...l, ...old].map(s => now.sites.find(x => x.id === s.id)).filter(Boolean) }); await ctx.saved(l[0].id !== live[0].id ? `${l[0].name} is now home base` : 'Order saved'); } catch (e) { toast(e.message); } };
  $$('[data-up]', box).forEach(b => b.onclick = () => move(b.dataset.up, -1)); $$('[data-down]', box).forEach(b => b.onclick = () => move(b.dataset.down, 1));
}

const times = g => g >= 10 ? Math.round(g) : +g.toFixed(1);
export function compareHTML({ esc, hours }, data, days, band) {
  const base = data.sites.find(s => s.id === data.base), top = data.sites[0], day = d => { const t = new Date(d + 'T12:00:00Z'); return `${t.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short' })} ${t.getUTCDate()}`; };
  const usable = top.verdict.status !== 'no' && top.hours >= 1, trip = (top.drive_min || 0) * 2 / 60, extra = top.worth - base.worth;
  let title, text;
  if (data.sites.length < 2) { title = 'Add another site'; text = 'With two or more sites, this page tells you which one is worth it each night.'; }
  else if (!usable) { title = 'Nowhere looks good'; text = 'No site has a decent clear stretch on this night.'; }
  else if (top.id === base.id || extra < Math.max(1.5, trip) || top.worth < base.worth * 1.25) { title = 'Stay home'; text = `${base.name} does about as well as anywhere else${data.sites.some(s => s.drive_min) ? ' once you count the drive' : ''}.`; }
  else { title = `Go to ${top.name.split(' (')[0]}`; text = `Its ${hours(top.hours)} do the work of ${hours(top.worth)} at ${base.name}${trip ? `, for ${hours(trip)} of driving` : ''}.${top.drive_min == null ? ' Add its drive time to count the trip too.' : ''}`; }
  if (data.sites.some(s => !s.known) && data.sites.length > 1) text += ' There is no forecast for some sites on this night, so those assume a clear sky.';
  const mx = Math.max(...data.sites.map(s => s.worth), .1);
  return `<div class="page"><h1>${esc(title)}</h1><p>${esc(text)}</p><div class="days" role="group" aria-label="Night">${days.map((d, i) => `<button data-day="${d}" aria-pressed="${d === data.day}">${i ? day(d) : 'Tonight'}</button>`).join('')}</div>
  <div class="cmp-list">${data.sites.map(s => { const v = s.verdict, g = s.gain; return `<article class="cmp-site"><div class="hd"><h2>${esc(s.name)}</h2><button class="btn" data-use="${s.id}" aria-label="Plan at ${esc(s.name)}">Plan here</button></div>
    <p class="num"><i class="state ${v.status}"></i>${esc(v.title)}. ${s.known ? `${hours(s.hours)} clear` : `${hours(s.hours)} dark`}, Bortle ${s.bortle}${s.drive_min != null ? `, ${drive(s.drive_min)}` : ''}.</p>
    <div class="worth"><div class="bar" style="width:${Math.max(.5, s.worth / mx * 100)}%"></div><b class="num">${hours(s.worth)}</b></div>
    <p class="num">${s.id === data.base ? 'Home base, the yardstick for the others.' : g.all == null ? 'Too few shared targets to compare speed.' : [g.dual != null && `<span>${band({ dual: true })} ${times(g.dual)}x home speed with filter</span>`, g.broad != null && `<span>${band({ dual: false })} ${times(g.broad)}x without</span>`].filter(Boolean).join(' ')}</p>
    ${s.best ? `<p>Best target: ${title(s.best)}</p>` : ''}${s.notes ? `<p class="faint">${esc(s.notes)}</p>` : ''}</article>`; }).join('')}</div>
  <p class="faint">Bars show what each night is worth in hours at your home base. The current Moon and forecast are included.</p><button class="btn" data-add style="margin-top:16px">Add site</button></div>`;
}

function horizon(c, site, clear, touch) {
  const n = 36, pts = [...(site.horizon || [])].sort((a, b) => a[0] - b[0]);
  const v = Array.from({ length: n + 1 }, (_, i) => { const az = i * 10; if (!pts.length) return 0; let j = pts.findIndex(p => p[0] >= az); if (j === 0) return pts[0][1]; if (j < 0) return pts.at(-1)[1]; const [a, b] = [pts[j - 1], pts[j]]; return a[1] + (b[1] - a[1]) * (az - a[0]) / (b[0] - a[0]); });
  const put = () => { site.horizon = v.some(x => x > 0) ? v.slice(0, n).map((h, i) => [i * 10, Math.round(h)]) : []; };
  const draw = () => { const w = c.clientWidth, h = c.clientHeight, r = devicePixelRatio || 1; c.width = w * r; c.height = h * r; const g = c.getContext('2d'); g.scale(r, r); g.font = '12px "Instrument Sans"'; g.fillStyle = '#73829a'; g.strokeStyle = '#26344a'; for (const a of [20, 40, 60]) { const y = h - 20 - a / 70 * (h - 28); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); g.fillText(a + '°', 6, y - 4); } g.fillStyle = '#4a617f'; g.beginPath(); g.moveTo(0, h - 20); v.forEach((a, i) => g.lineTo(i / n * w, h - 20 - a / 70 * (h - 28))); g.lineTo(w, h - 20); g.fill(); g.fillStyle = '#9aa8b8'; g.textAlign = 'center'; ['N', 'E', 'S', 'W', 'N'].forEach((l, i) => g.fillText(l, Math.min(w - 8, Math.max(8, i / 4 * w)), h - 5)); };
  let last = null;
  const at = e => { const r = c.getBoundingClientRect(), i = Math.max(0, Math.min(n, Math.round((e.clientX - r.left) / r.width * n))), a = Math.max(0, Math.min(70, (r.height - 20 - (e.clientY - r.top)) / (r.height - 28) * 70)); const from = last ?? i, fa = last == null ? a : v[last]; for (let k = Math.min(from, i); k <= Math.max(from, i); k++) v[k] = from === i ? a : fa + (a - fa) * (k - from) / (i - from); if (i === 0 || i === n) v[0] = v[n] = a; last = i; put(); draw(); touch(); };
  c.onpointerdown = e => { c.setPointerCapture(e.pointerId); last = null; at(e); c.onpointermove = at; }; c.onpointerup = c.onpointercancel = () => c.onpointermove = null;
  clear.onclick = () => { v.fill(0); put(); draw(); touch(); }; draw();
}

