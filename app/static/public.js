/* The limited page for visitors from outside the home network */
import { title } from './names.js';
const main = document.querySelector('#main'), esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const hrs = h => h == null ? 'n/a' : `${h} h`, cap = s => s ? s[0].toUpperCase() + s.slice(1) : 'n/a';
const band = d => `<span class="band" aria-hidden="true">${d ? '<i class="h"></i><i class="o"></i>' : '<i></i>'}</span>`;
function draw(d) {
  const lead = d.stretch ? `Best clear stretch runs ${d.stretch[0]} to ${d.stretch[1]}, averaging ${d.stretch_cloud}% cloud. ${Math.abs(d.cloud - d.stretch_cloud) >= 5 ? `The whole night, dusk to dawn, averages ${d.cloud}%.` : ''}` : d.cloud != null ? `Cloud averages ${d.cloud}% over the whole night.` : '';
  const fact = (k, v) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`;
  main.innerHTML = `<p class="when">${esc(d.night)}</p><h1><i class="${esc(d.status)}"></i>${esc(d.title)}</h1><p class="lead">${esc([lead, ...d.notes].join(' '))}</p>
  <dl class="num">${fact('Dark from', d.dark[0] ?? 'n/a')}${fact('Until', d.dark[1] ?? 'n/a')}${fact('Clear', hrs(d.clear))}${fact('Moon', `${d.moon.lit}% lit`)}${fact('Seeing', cap(d.seeing))}${fact('Transparency', cap(d.transparency))}</dl>
  ${d.hours.length ? `<div class="hours num" tabindex="0" role="group" aria-label="Hourly forecast">${d.hours.map(h => `<div>${esc(h.at)}<b class="${h.cloud <= 35 ? 'clear' : ''}">${h.cloud}%</b>${h.temp ?? ''}°<br>${h.wind ?? ''} mph</div>`).join('')}</div><p class="cap">Cloud, temperature in °F and wind. Green is clear enough to shoot.</p>` : ''}
  <h2>Good targets tonight</h2>${d.targets.length ? `<p class="key"><span>${band(true)}Use a dual-band filter</span><span>${band(false)}Use no filter</span></p>
  <ul>${d.targets.map(t => `<li><div class="pic"><img alt="" loading="lazy" src="api/img/${esc(t.id)}?view=thumb"></div><div class="txt"><h3>${title(t)}</h3><p class="num">${band(t.dual)}${esc(t.from)} to ${esc(t.to)}${t.clear != null ? `, ${hrs(t.clear)} clear` : ''}</p><p>${esc(cap(t.why.join(', ')).replace(/^n\/a$/, ''))}</p></div></li>`).join('')}</ul>` : '<p class="lead">Nothing is well placed tonight.</p>'}`;
  main.querySelectorAll('img').forEach(i => { const on = () => i.classList.add('in'); i.complete && i.naturalWidth ? on() : i.onload = on; i.onerror = () => i.remove(); });
}
/* Location is asked for only when the button is pressed, rounded here, and forgotten when the page closes */
const $ = s => document.querySelector(s), btn = $('#here'), say = $('#say'), about = say.textContent;
let here = null, sky = 'suburb', shown = 0, turn = 0;
function place(text) {
  btn.disabled = false; btn.textContent = here ? 'Back to the usual site' : 'Use my location'; $('#sky').hidden = !here; say.textContent = text ?? (here ? 'Showing tonight where you are.' : about);
  document.querySelectorAll('[data-sky]').forEach(b => b.setAttribute('aria-pressed', b.dataset.sky === sky));
}
async function look(pos, dark) {
  const mine = ++turn; btn.disabled = true; say.textContent = 'Checking the sky there';
  try {
    const r = await fetch('api/public/here', { method: 'POST', headers: { 'content-type': 'application/json', 'x-nightwatch': '1' }, body: JSON.stringify({ ...pos, sky: dark }) });
    const d = await r.json(); if (mine !== turn) return;
    if (!r.ok) return place(typeof d.detail === 'string' ? d.detail : 'That did not work. Try again in a minute.');
    here = pos; sky = dark; shown = Date.now(); draw(d); place();
  } catch { if (mine === turn) place('That did not work. Check your connection and try again.'); }
}
btn.onclick = () => {
  if (here) { here = null; turn++; place(); return load(); }
  if (!navigator.geolocation || !isSecureContext) return place('Location only works when the address starts with https.');
  btn.disabled = true; say.textContent = 'Finding you';
  const near = v => Math.round(v * 10) / 10;
  navigator.geolocation.getCurrentPosition(p => look({ lat: near(p.coords.latitude), lon: near(p.coords.longitude) }, sky),
    e => place(e.code === 1 ? 'Location is turned off for this page. You can allow it in your browser settings.' : 'Your location could not be found. Try again in a minute.'), { timeout: 15000, maximumAge: 300000 });
};
$('#sky').onclick = e => { const s = e.target.dataset.sky; if (s && s !== sky && !btn.disabled) look(here, s); };
async function load() {
  if (here) return Date.now() - shown > 6e5 ? look(here, sky) : undefined;
  const mine = ++turn;
  try { const r = await fetch('api/public/tonight'); if (!r.ok) throw 0; const d = await r.json(); if (mine === turn) draw(d); }
  catch { if (main.querySelector('.wait')) main.innerHTML = '<p class="wait">Tonight could not be loaded. Try again in a minute.</p>'; }
}
place(); load();
/* The owner can sign in for the full app */
const form = $('#login form'), note = $('#login [role=status]'), ua = navigator.userAgent;
const device = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows PC' : 'Browser';
$('#signin').onclick = e => { const open = $('#login').hidden; $('#login').hidden = !open; e.currentTarget.setAttribute('aria-expanded', open); if (open) form.password.focus(); };
form.onsubmit = async e => {
  e.preventDefault(); const b = $('#login button'); b.disabled = true; note.textContent = 'Signing in';
  try {
    const r = await fetch('api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-nightwatch': '1' }, body: JSON.stringify({ password: form.password.value, name: device }) }), d = await r.json();
    if (r.ok) { try { localStorage.setItem('signedin', '1'); } catch {} return location.reload(); }
    note.textContent = typeof d.detail === 'string' ? `${d.detail}.` : 'That did not work.';
  } catch { note.textContent = 'That did not work. Check your connection and try again.'; }
  b.disabled = false; form.password.select();
};
/* If this browser was signed in and no longer is, clear what it saved of the full app */
try { if (localStorage.getItem('signedin') && !location.pathname.endsWith('public.html')) { localStorage.removeItem('signedin'); caches.keys().then(k => k.forEach(x => caches.delete(x))); } } catch {}
/* Back on the home network, the same address opens the full app */
document.addEventListener('visibilitychange', async () => { if (document.hidden) return; try { if (!location.pathname.endsWith('public.html') && (await (await fetch('api/access')).json()).view !== 'outside') location.reload(); else load(); } catch {} });
