import { Dome } from './dome.js';
import { targetsPage } from './targets.js';
import { rigSheet, rigList, size } from './gear.js';
import { photoBox } from './photo.js';
import { kindName, desig, fullName, title, nick } from './names.js';
import { logPage, exposure } from './library.js';
import { siteSheet, siteList, compareHTML } from './sites.js';
import { loginBox } from './login.js';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const view = $('#view'), sheet = $('#sheet'), app = $('#app');
const store = { get(k) { try { return localStorage.getItem(k) } catch { return null } }, set(k, v) { try { localStorage.setItem(k, v) } catch {} } };
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const S = { data: null, day: null, site: store.get('site'), kind: '', sort: '', q: '', gems: false, mine: false, shown: 14, focus: null, dome: null, tab: '' };

async function api(path, method = 'GET', body) {
  /* Everything but adding a log entry is safe to send twice, so one hiccup gets a quiet second try */
  const send = () => fetch(path, { method, headers: method === 'GET' ? {} : { 'content-type': 'application/json', 'x-nightwatch': '1' }, body: body ? JSON.stringify(body) : undefined }), again = method !== 'POST'; let r;
  try { r = await send(); } catch (e) { r = null; }
  if (again && (!r || r.status >= 500)) { await new Promise(f => setTimeout(f, 800)); try { r = await send(); } catch (e) { r = null; } }
  if (!r) throw new Error('Could not reach Nightwatch. Try again');
  if (!r.ok) {
    let d; try { const j = await r.json(); if (j.outside) location.reload(); d = j.detail } catch {}
    const e = new Error(Array.isArray(d) ? d.map(x => `${x.loc.slice(1).join(' ')}: ${x.msg}`).join('. ') : d || `Server answered ${r.status}`); e.status = r.status; throw e;
  }
  return r.json();
}
let toastT;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200); }
const tz = () => S.data?.site.tz;
const clock = (u, o = {}) => u ? new Date(u * 1000).toLocaleTimeString('en-US', { timeZone: tz(), hour: 'numeric', minute: '2-digit', ...o }) : 'none';
const hr = u => clock(u, { minute: undefined });
const F = c => `${Math.round(c * 9 / 5 + 32)}°F`, mph = k => `${Math.round(k * .6214)} mph`;
const H = h => h == null ? 'n/a' : h >= 100 ? '100+ h' : `${h >= 10 ? Math.round(h) : +h.toFixed(1)} h`;
const dotKey = () => `<p class="dotkey"><span>${band({ dual: true })}Glows in hydrogen and oxygen, use a dual-band filter</span><span>${band({})}Shines in every color, use no filter</span></p>`;
const band = t => `<span class="band" aria-hidden="true">${t.dual ? '<i class="h"></i><i class="o"></i>' : '<i></i>'}</span>`;

function moonSVG(illum, waxing) {
  const r = 15, k = 1 - 2 * illum, sweep = k > 0 ? 0 : 1;
  const d = `M18 3A${r} ${r} 0 0 1 18 33A${Math.abs(k) * r} ${r} 0 0 ${sweep} 18 3Z`;
  return `<svg class="moon" viewBox="0 0 36 36" role="img" aria-label="Moon ${Math.round(illum * 100)}% lit"><circle cx="18" cy="18" r="15" fill="#1d2838"/><path d="${d}" fill="#f2e3bd" ${waxing ? '' : 'transform="matrix(-1 0 0 1 36 0)"'}/></svg>`;
}
function seeded(str) { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ h >>> 15, 2246822507) ^ Math.imul(h ^ h >>> 13, 3266489909)) >>> 0) / 4294967296; }
/* Drawn stand-in shown until (or instead of) the survey photo */
function stand(t, W, Hh) {
  const r = seeded(t.id), id = 'g' + t.id + W, cx = W / 2, cy = Hh / 2;
  const c = t.dual ? (t.o3 > t.ha ? ['#2cc5b4', '#ff6157'] : ['#ff6157', '#2cc5b4']) : t.kind === 'reflection' ? ['#6fa3f0', '#3a5c99'] : t.kind === 'dark' ? ['#5a4a3c', '#2a2420'] : ['#f2dcae', '#7a8fc4'];
  let s = ''; for (let i = 0; i < 42; i++) s += `<circle cx="${(r() * W).toFixed(1)}" cy="${(r() * Hh).toFixed(1)}" r="${(r() ** 4 * Hh * .011 + Hh * .0025).toFixed(2)}" fill="#fff" opacity="${(.25 + r() * .6).toFixed(2)}"/>`;
  const a = r() * 180, q = t.kind === 'galaxy' ? Math.max(.25, t.h / t.w) : .75, m = Hh * .42;
  return `<svg viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="xMidYMid slice"><defs><radialGradient id="${id}"><stop offset="0" stop-color="${c[0]}" stop-opacity=".85"/><stop offset=".45" stop-color="${c[1]}" stop-opacity=".3"/><stop offset="1" stop-color="${c[1]}" stop-opacity="0"/></radialGradient></defs><rect width="${W}" height="${Hh}" fill="#080c14"/><ellipse cx="${cx}" cy="${cy}" rx="${m * 1.25}" ry="${m * 1.25 * q}" fill="url(#${id})" transform="rotate(${a} ${cx} ${cy})"/><ellipse cx="${cx + m * .2}" cy="${cy - m * .1}" rx="${m * .8}" ry="${m * .4}" fill="url(#${id})" opacity=".6" transform="rotate(${a + 50} ${cx} ${cy})"/>${s}</svg>`;
}
const pic = (t, v, W, Hh) => `<div class="ph">${stand(t, W, Hh)}</div><img alt="" decoding="async" data-src="${t.photo ? `api/img/${t.id}/mine?view=${v}&v=${t.photo}` : `api/img/${t.id}?view=${v}&c=${t.ra},${t.dec},${t.w}${v === 'frame' ? `&f=${S.data.optics.fov_w.toFixed(1)}x${S.data.optics.fov_h.toFixed(1)}_${t.frame.up}` : ''}`}">`;
/* Browsers allow six connections at a time. Loading three pictures at once keeps the rest free for taps. */
const picQ = []; let picN = 0;
function nextPic() {
  while (picN < 3 && picQ.length) {
    const i = picQ.shift(); if (!i.isConnected || !i.dataset.src) continue;
    let open = true; const done = () => { if (open) { open = false; picN--; clearInterval(gone); nextPic(); } };
    const gone = setInterval(() => { if (!i.isConnected) { i.removeAttribute('src'); done(); } }, 500);
    picN++; i.addEventListener('load', () => { i.classList.add('in'); done(); }); i.addEventListener('error', () => { i.remove(); done(); });
    i.src = i.dataset.src; delete i.dataset.src;
  }
}
const picSeen = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { picSeen.unobserve(e.target); e.target.closest('.frame') ? picQ.unshift(e.target) : picQ.push(e.target); } nextPic(); }, { rootMargin: '300px', scrollMargin: '300px' });
function wirePics(root) { $$('img[data-src]', root).forEach(i => picSeen.observe(i)); }

/* Tonight, or another night chosen on the page */
const nite = () => S.data.ahead ? 'that night' : 'tonight', Nite = () => S.data.ahead ? 'That night' : 'Tonight';
const EDGE = 1500;       // seconds of daylight at each end, so sunset and sunrise have room
const span = () => { const { sunset, sunrise } = S.data.events; return [sunset ? sunset - EDGE : S.data.t0 + 6 * 3600, sunrise ? sunrise + EDGE : S.data.t0 + 18 * 3600]; };
function verdictText(d) {
  const v = d.verdict, e = d.events, b = [];
  if (v.status === 'unknown') b.push('The forecast could not be loaded, so rankings assume a clear sky.');
  else if (v.status === 'none') b.push(`The Sun never gets far enough down ${nite()}.`);
  else if (v.status === 'ahead') b.push('Weather is left out, so everything assumes a clear sky.');
  else {
    b.push(v.block && v.longest >= 1 ? `Best clear stretch runs ${hr(v.block[0])} to ${hr(v.block[1])}, averaging ${v.block_cloud}% cloud.${Math.abs(v.cloud - v.block_cloud) >= 5 ? ` The whole night, dusk to dawn, averages ${v.cloud}%.` : ''}` : `Cloud averages ${v.cloud}% over the whole night.`);
    for (const n of v.notes) b.push(n.k === 'gust' ? `Gusts reach ${mph(n.v)}.` : n.k === 'dew' ? 'Dew or frost is likely, so run the heater.' : `It drops to ${F(n.v)}, so expect stiff cables.`);
  }
  if (d.weather.source === '7Timer') b.push('This is the coarser backup forecast, without gusts.');
  if (e.illum > .5 && e.moonless_hours < 2) b.push(`A ${Math.round(e.illum * 100)}% Moon is up nearly all night.`);
  else if (e.illum > .25 && e.moonless_hours) b.push(`${H(e.moonless_hours)} of darkness has no Moon.`);
  return b.join(' ');
}
const spark = (t, d) => {
  const [a, b] = span(), u = d.track.unix, pts = t.curve.map((y, i) => [u[i], y]).filter(p => p[0] >= a && p[0] <= b);
  const X = x => ((x - a) / (b - a) * 100).toFixed(1), Y = y => (34 - Math.max(0, y) / 90 * 32).toFixed(1);
  const all = pts.map(p => `${X(p[0])},${Y(p[1])}`).join(' '), up = pts.filter(p => t.start && p[0] >= t.start && p[0] <= t.end).map(p => `${X(p[0])},${Y(p[1])}`).join(' ');
  return `<svg class="spark" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true"><polyline points="${all}" fill="none" stroke="#33435a" stroke-width="1.5" vector-effect="non-scaling-stroke"/><polyline points="${up}" fill="none" stroke="#eef2f6" stroke-width="2" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
};
const needs = t => t.need == null ? `not up ${nite()}` : t.logged ? `${H(t.logged)} logged, ${H(t.need)} goal` : `${t.clear_hours != null ? H(t.clear_hours) + ' clear' : H(t.hours) + ' up'}, needs ${H(t.need)}`;
/* By when each clears or drops behind the site's horizon. Up since noon counts as first to rise, and up until noon as last to set.
   Only good targets are listed, or the first ones would be whatever happens to be low in the west. */
const goodScore = l => S.q || S.mine ? 0 : Math.max(0, ...l.map(t => t.score)) / 2;
function byTime(l) {
  const least = goodScore(l), key = t => !t.start ? 1e12 : S.sort === 'rise' ? t.rise ?? 0 : t.set ?? 1e11;
  S.least = Math.ceil(least); return l.filter(t => t.pick || t.score >= least).sort((x, y) => key(x) - key(y) || y.score - x.score);
}
const upDown = t => !t.start ? `not up ${nite()}` : t.rise == null && t.set == null ? 'Never sets' : t.rise == null ? `Up until ${clock(t.set)}` : t.set == null ? `Up from ${clock(t.rise)}` : `Up ${clock(t.rise)} to ${clock(t.set)}`;
function matches() {
  const q = S.q.trim().toLowerCase().replace(/\s+/g, '');
  const rank = t => t.pick ? 0 : byPick(t) ? 1 : 2, order = l => S.sort ? byTime(l) : q ? l : l.sort((x, y) => rank(x) - rank(y));     // picks, then what goes well with them, then by score
  return order(S.data.targets.filter(t => (q || (t.hours > 0 && (t.pick || (t.fits_filter && t.score > 0 && t.flag !== 'hidden'))))
    && (!S.kind || (S.kind === 'cluster' ? /cluster|globular/.test(t.kind) : S.kind === 'nebula' ? /emission|snr|planetary/.test(t.kind) : S.kind === 'dust' ? /reflection|dark/.test(t.kind) : S.kind === 'wide' ? t.kind === 'milky way' : t.kind === S.kind))
    && (!S.gems || !t.show) && (!S.mine || t.flag === 'favorite') && (!q || (t.cat + ' ' + t.name + kindName(t.kind)).toLowerCase().replace(/\s+/g, '').includes(q))));
}
/* Shown on the focused target: where it is right now, and the way to its page */
const LIVE = '<div class="live num"><span data-live></span><b>Details</b></div>';
const stacked = matchMedia('(max-width:1240px)');
function liveText() {
  const t = S.focus && S.data.targets.find(x => x.id === S.focus); if (!t || !S.dome) return;
  const s = S.dome.where(t, S.t); $$('.focus [data-live], #fcard [data-live]', view).forEach(e => { if (e.textContent !== s) e.textContent = s; });
}
function markFocus() {
  if (!$('.tonight')) return;
  $$('.rest [data-id], .tl-seq [data-id]').forEach(b => { const on = b.dataset.id === S.focus; b.classList.toggle('focus', on); on ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'); });
  const t = S.data.targets.find(x => x.id === S.focus), c = $('#fcard'); c.hidden = !t;
  if (t && c.dataset.id !== t.id) { c.dataset.id = t.id; c.innerHTML = `<div class="pic">${pic(t, 'thumb', 60, 60)}</div><div><h3>${title(t)}</h3>${LIVE}</div>`; if (stacked.matches) wirePics(c); }
  S.dome?.select(S.focus); liveText();
}
/* One focused target, shared by the sky, the list and the timeline. It stays while the night plays. */
function focusTarget(id, scroll) {
  S.focus = id; const at = id ? matches().findIndex(t => t.id === id) : -1;
  if (at >= S.shown + (S.q || S.sort ? 0 : 1)) { S.shown = at + 5; renderList(); } else markFocus();
  if (!scroll || at < 0 || stacked.matches) return;
  const el = $(`.rest [data-id="${id}"]`), r = el?.getBoundingClientRect(), v = view.getBoundingClientRect();
  if (r && (r.top < v.top + 8 || r.bottom > v.bottom - 8)) view.scrollBy({ top: (r.top + r.bottom - v.top - v.bottom) / 2, behavior: calm ? 'auto' : 'smooth' });
}
const STAR = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.6l2.6 5.4 5.9.8-4.3 4.1 1 5.9L10 15l-5.2 2.8 1-5.9L1.5 7.8l5.9-.8z"/></svg>';
const FLAG = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 2h1.800v16H4zM7 3h9.500l-2.700 3.700 2.700 3.800H7z"/></svg>';
/* The owner's pick that this target sits next to, if any */
const byPick = t => { if (t.pick) return null; for (const p of S.data.targets) { const n = p.pick && p.neighbors.find(x => x.id === t.id); if (n) return { p, same: n.same_frame }; } return null; };
/* Turning the camera by hand between two targets. Says nothing when the rig has a rotator or the angle is the same. */
const fillAt = (t, a) => { const o = S.data.optics, r = (a - (t.pa || 0)) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); return Math.max(Math.hypot(t.w * c, t.h * s) / o.fov_w, Math.hypot(t.w * s, t.h * c) / o.fov_h); };
const turnFor = (t, from) => {
  const a = t.frame.angle, b = from.frame.angle, gap = Math.abs(a - b) % 180; if (S.data.gear.rotator || Math.min(gap, 180 - gap) <= 10) return null;
  return { to: a === 90 ? 'level' : a === 0 ? 'upright' : `to ${a}°`, stay: !t.frame.mosaic && fillAt(t, b) <= 1 };
};
const turnText = (t, from) => { const x = turnFor(t, from); return x ? `Turn the camera ${x.to}${x.stay ? ', or leave it as it is for a tighter fit' : ''}.` : ''; };
const turnNote = () => {
  const l = S.data.sequence, at = id => S.data.targets.find(x => x.id === id);
  const all = l.slice(1).map((s, i) => { const t = at(s.id), x = turnFor(t, at(l[i].id)); return x && `At ${clock(s.start)}, turn it ${x.to} for ${nick(t)}${x.stay ? ', or leave it as it is for a tighter fit' : ''}.`; }).filter(Boolean);
  if (!all.length) return ''; const f = at(l[0].id).frame.angle;
  return `<b>Camera angle changes ${nite()}.</b> Start with it ${f === 90 ? 'level' : f === 0 ? 'upright' : `at ${f}°`} for ${esc(nick(at(l[0].id)))}. ${esc(all.join(' '))} Shoot new flats after each turn.`;
};
/* When to shoot a pick, and what to switch to when it is done */
const planFor = t => {
  if (!t.pick) return ''; const l = S.data.sequence, i = l.findIndex(s => s.id === t.id), next = l[i + 1];
  if (i < 0) return t.hours > 0 ? `It is not up long enough ${nite()} to fit the plan.` : `It is not up in the dark ${nite()}.`;
  const n = next && S.data.targets.find(x => x.id === next.id);
  return `Shoot ${clock(l[i].start)} to ${clock(l[i].end)}.${n ? ` Then switch to ${nick(n)}${next.start - l[i].end > 900 ? ` at ${clock(next.start)}` : ''}.${turnFor(n, t) ? ` ${turnText(n, t)}` : ''}` : ''}`;
};
/* The owner's picks, then what is close to them, then the top target of the night, which gets the main slot in the suggested run */
const prime = t => t.pick ? `<span class="prime">${FLAG}Your pick</span>` : byPick(t) ? `<span class="prime near">Also try: ${byPick(t).same ? 'same frame as' : 'right by'} ${esc(nick(byPick(t).p))}${!byPick(t).same && turnFor(t, byPick(t).p) ? `, ${turnFor(t, byPick(t).p).stay ? 'better with the camera turned' : 'turn the camera'}` : ''}</span>` : S.data.sequence.some(s => s.prime && s.id === t.id) ? `<span class="prime">${STAR}Prime target</span>` : '';
/* Good company, which adds a little to the score */
const company = (t, most = 2) => {
  const names = same => t.neighbors.filter(x => x.same_frame === same).map(x => S.data.targets.find(y => y.id === x.id)).filter(Boolean).slice(0, most).map(nick);
  const list = l => l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0], a = names(true), b = names(false);
  return [a.length ? `${list(a)} in the same frame` : '', b.length ? `${list(b)} nearby` : ''].filter(Boolean);
};
const rowHTML = (t, i) => `<button class="row in" style="--i:${Math.min(i, 14)}" data-id="${t.id}"><div class="pic">${pic(t, 'thumb', 60, 60)}</div>
 <div>${prime(t)}<h3>${title(t)}</h3><div class="meta num ${S.sort ? 'wrap' : ''}">${band(t)}<span>${S.sort ? upDown(t) : needs(t)}</span></div><div class="why">${esc([...company(t, 1), ...t.why].join(', ') || kindName(t.kind))}</div>${LIVE}</div>
 ${spark(t, S.data)}<div class="score num" title="Score out of 100" aria-label="Score ${Math.round(t.score)} out of 100">${Math.round(t.score)}</div></button>`;
const listHead = () => { const [a, b] = span(), near = t => Math.round(t / 3600) * 3600; return `<div class="lhead num"><span>${S.sort ? `Times are for ${S.data.site.horizon.length ? 'the horizon you traced' : `${S.data.site.min_alt}° up`} at ${esc(S.data.site.name)}.${S.least ? ` Only targets scoring ${S.least} or more.` : ''}` : 'The white part of each line is when to shoot'}</span><div><b>Height<em> in sky</em></b><span><i>${hr(near(a))}</i><i>${hr(near(b))}</i></span></div><b class="sc">Score</b></div>`; };
function renderList() {
  const all = matches(), box = $('#list'), plain = !S.q && !S.sort && all.length;
  const hero = plain ? all[0] : null, rest = hero ? all.slice(1) : all;
  $('#hero').innerHTML = hero ? `<button class="hero" data-id="${hero.id}"><div class="pic">${pic(hero, 'frame', 120, 66)}</div><div class="shade"></div><div class="cap">${prime(hero)}<h2>${title(hero)}</h2><p class="num">${band(hero)} ${esc(hero.filter)}, ${hr(hero.start)} to ${hr(hero.end)}. ${needs(hero)}.</p>${hero.pick || company(hero).length ? `<p class="co">${esc([planFor(hero), company(hero).join('. ')].filter(Boolean).join(' '))}</p>` : ''}${LIVE}</div></button>` : '';
  const turn = $('#turn'); turn.innerHTML = turnNote(); turn.hidden = !turn.innerHTML;
  box.innerHTML = (rest.length ? listHead() : '') + rest.slice(0, S.shown).map(rowHTML).join('') || (hero ? '' : `<p class="empty">${S.mine && !S.data.targets.some(t => t.flag === 'favorite') ? 'Your list is empty. Add targets from the Targets page.' : 'Nothing matches. Clear the search or pick a different filter.'}</p>`);
  $('#more').hidden = rest.length <= S.shown;
  $('#more').textContent = `Show ${Math.min(20, rest.length - S.shown)} more of ${rest.length - S.shown}`;
  /* What the filter choice leaves out, and the best of it, so it is easy to tell when a swap is worth it */
  const out = S.data.targets.filter(t => !t.fits_filter && t.score > 0 && t.hours > 0 && !['hidden', 'done'].includes(t.flag)), top = out[0], n = $('#fnote'); n.hidden = !top || !!S.q;
  if (top) n.textContent = `${out.length} ${out.length === 1 ? 'target is' : 'targets are'} left out because ${out.length === 1 ? 'it needs' : 'they need'} a different filter. The best is ${top.name.replace(/ \(.*/, '')}, which scores ${Math.round(top.score)} ${top.filter_id === 'none' ? 'without a filter' : `with the ${top.filter}`}.`;
  wirePics($('.rest'));
  S.dome?.setTargets((S.sort ? [...all].sort((x, y) => y.score - x.score) : all).slice(0, 24)); markFocus();
}
/* Weather drawings. The forecast's own code decides rain, snow, fog and storms; cloud cover decides the rest. */
const WX = { clear: 'Clear', partly: 'Partly cloudy', cloudy: 'Overcast', fog: 'Fog', rain: 'Rain', snow: 'Snow', storm: 'Thunderstorm' };
function wxKind(h) {
  const c = h.code;
  if (c >= 95) return 'storm';
  if (c >= 71 && c <= 77 || c === 85 || c === 86) return 'snow';
  if (c >= 51) return 'rain';
  if (c === 45 || c === 48) return 'fog';
  if (c == null && h.precip >= 50) return h.temp <= 0 ? 'snow' : 'rain';
  return h.cloud <= 20 ? 'clear' : h.cloud <= 70 ? 'partly' : 'cloudy';
}
function wxSVG(k, label = '') {
  const moon = '<path class="w-moon" d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z"/>';
  const cloud = y => `<path class="w-cloud" transform="translate(0 ${y})" d="M7 17.5a4.2 4.2 0 0 1-.4-8.4 5.6 5.6 0 0 1 10.7-.9A4.7 4.7 0 0 1 17 17.5Z"/>`;
  const art = {
    clear: moon, cloudy: cloud(0),
    partly: `<g transform="translate(8.5 0) scale(.62)">${moon}</g><g transform="translate(-.5 5.5) scale(.86)">${cloud(0)}</g>`,
    fog: `${cloud(-3.5)}<path class="w-fog" d="M4 17.5h16M7 21h10"/>`,
    rain: `${cloud(-3.5)}<path class="w-rain" d="m8.5 17-1.2 4M12.6 17l-1.2 4M16.7 17l-1.2 4"/>`,
    snow: `${cloud(-3.5)}<path class="w-snow" d="M8 17.5v.01M12 17.5v.01M16 17.5v.01M10 21v.01M14 21v.01"/>`,
    storm: `${cloud(-3.5)}<path class="w-bolt" d="m13 12.5-3.5 5h2.7L11 22l4.5-6h-2.8l1.3-3.5Z"/>`,
  }[k];
  return `<svg class="wi" viewBox="0 0 24 24" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}>${art}</svg>`;
}

/* The dark hours in short */
function weatherSummary(d) {
  const [a, b] = span(), e = d.events, hs = d.weather.hours.filter(h => h.t >= a - 1800 && h.t <= b + 1800);
  if (!hs.length) return '';
  const s = e.dark_start || a, f = e.dark_end || b, inDark = h => h.t >= s - 1800 && h.t <= f + 1800, dark = hs.filter(inDark), use = dark.length ? dark : hs;
  const nums = k => use.map(h => h[k]).filter(v => v != null), sky = d.weather.sky.filter(k => k.t >= s - 5400 && k.t <= f + 5400);
  const avg = k => { const v = sky.map(x => x[k]).filter(x => x != null); return v.length ? v.reduce((x, y) => x + y) / v.length : null; };
  const word = v => v == null ? 'n/a' : v <= 3.5 ? 'Good' : v <= 5.5 ? 'Average' : 'Poor', max = v => v.length ? Math.max(...v) : null, temps = nums('temp');
  const gap = use.filter(h => h.temp != null && h.dew != null).map(h => h.temp - h.dew), dew = gap.length ? Math.min(...gap) : null, gust = max(nums('gust')), wind = max(nums('wind')), wet = max(nums('precip'));
  const tiles = [['Low', temps.length ? F(Math.min(...temps)) : 'n/a'], gust != null ? ['Gusts', mph(gust)] : ['Wind', wind == null ? 'n/a' : mph(wind)],
    [temps.length && Math.min(...temps) < 0 ? 'Frost' : 'Dew', dew == null ? 'n/a' : dew < 2.5 ? 'Likely' : dew < 5 ? 'Possible' : 'Unlikely'],
    [temps.length && Math.max(...temps) < 1 ? 'Snow' : 'Rain', wet == null ? 'n/a' : `${Math.round(wet)}%`], ['Seeing', word(avg('seeing'))], ['Transparency', word(avg('transparency'))]];
  return tiles.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
}
/* Forecasts give where the wind comes from. The arrow points where it is going. A calm hour has no direction worth showing. */
const windFrom = h => h.dir == null || Math.round(h.wind * .6214) < 1 ? '' : ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(h.dir / 45) % 8];
const windArrow = h => windFrom(h) ? `<svg class="wd" viewBox="0 0 20 20" style="transform:rotate(${Math.round(h.dir + 180) % 360}deg)" aria-hidden="true"><path d="M10 17V3.500M5.500 8 10 3.500 14.500 8"/></svg>` : '';
/* Dew, or frost below freezing, once the air is close to its dew point. The night summary uses the same limits. */
const dewRisk = h => { const gap = h.temp == null || h.dew == null ? 99 : h.temp - h.dew; return gap < 5 ? [h.temp < 0 ? 'Frost' : 'Dew', gap < 2.5 ? 'likely' : 'possible'] : null; };
const dewIcon = h => { const r = dewRisk(h); return r ? `<svg class="dw ${r[1]}" viewBox="0 0 20 20" aria-hidden="true"><path d="${r[0] === 'Dew' ? 'M10 2.500c3 4 5 6.500 5 9.500a5 5 0 0 1-10 0c0-3 2-5.500 5-9.500Z' : 'M10 2v16M3 6l14 8M17 6 3 14'}"/></svg>` : '<i></i>'; };
const LAYERS = [['high', 'High'], ['mid', 'Middle'], ['low', 'Low']], layered = h => LAYERS.every(([k]) => h[k] != null);
/* Total cloud, and the heights that make up most of it */
const cloudText = h => { const l = layered(h) && h.cloud >= 15 ? LAYERS.filter(([k]) => h[k] >= 30).map(([, n]) => n.toLowerCase()) : []; return `${h.cloud}% ${l.length === 3 ? 'cloud at every height' : l.length ? `${l.join(' and ')} cloud` : 'cloud'}`; };
/* One column per hour, centered under that hour on the timeline. Narrow screens show every other hour. */
function hourly(d) {
  const [a, b] = span(), e = d.events, room = innerWidth <= 940 ? innerWidth - 32 : stacked.matches ? innerWidth - 72 : Math.max(420, (Math.min(innerWidth, 1500) - 96) * .505), px = room / (b - a) * 3600;
  const step = px < 21 ? 2 : 1, half = 1800 * step, s = e.dark_start || a, f = e.dark_end || b;
  const from = e.sunset ? e.sunset + 1200 : a - 300, to = e.sunrise ? e.sunrise - 1200 : b + 300;
  const hs = d.weather.hours.filter(h => h.t - half >= from && h.t + half <= to).filter((h, i) => i % step === 0);
  if (!hs.length) {
    let out = ''; for (let t = Math.ceil(a / 3600) * 3600; t < b; t += 7200) { const x = (t - a) / (b - a) * 100; if (x > 3 && x < 97) out += `<span style="left:${x}%">${hr(t)}</span>`; }
    return `<div class="tl-hours num">${out}</div>`;
  }
  /* A tile runs from the end of the timeline to the nearest hour, but no wider than about an hour and a half */
  const pc = t => (t - a) / (b - a) * 100, l = Math.min(hs[0].t - half, a + 5400), r = Math.max(hs.at(-1).t + half, b - 5400);
  const sun = [['sunset', a, l], ['sunrise', r, b]].filter(([k]) => e[k]).map(([k, x, y]) => `<button class="sun" data-sun="${k}" data-t="${e[k]}" style="left:${pc(x)}%;width:${pc(y) - pc(x)}%"></button>`).join('');
  const clear = h => h.cloud <= 35 && (h.precip || 0) < 30, name = u => px * step >= 42 ? hr(u) : hr(u).replace(' ', '').toLowerCase().replace('m', '');
  return `<div class="wx-cols num ${hs.some(h => h.rh != null) ? 'hum' : ''} ${hs.some(dewRisk) ? 'dew' : ''}">${hs.map(h => `<button data-t="${h.t}" class="${h.t >= s - 1800 && h.t <= f + 1800 ? '' : 'dusk'}" style="left:${(h.t - half - a) / (b - a) * 100}%;width:${half * 2 / (b - a) * 100}%" aria-label="${hr(h.t)}, ${WX[wxKind(h)].toLowerCase()}, ${cloudText(h)}${h.temp == null ? '' : `, ${F(h.temp)}`}${h.wind == null ? '' : `, wind ${mph(h.wind)}${windFrom(h) && ` from the ${windFrom(h)}`}`}${h.rh == null ? '' : `, humidity ${Math.round(h.rh)}%`}${dewRisk(h) ? `, ${dewRisk(h).join(' ').toLowerCase()}` : ''}"><span>${name(h.t)}</span>${wxSVG(wxKind(h))}<b class="${clear(h) ? 'ok' : ''}" style="--c:${(.08 + h.cloud / 100 * .42).toFixed(2)}">${h.cloud}</b><span>${h.temp == null ? '' : Math.round(h.temp * 9 / 5 + 32) + '°'}</span><span class="wn">${h.wind == null ? '' : Math.round(h.wind * .6214)}${windArrow(h)}</span><span>${h.rh == null ? '' : Math.round(h.rh)}</span>${dewIcon(h)}</button>`).join('')}${sun}</div>`;
}
/* What each cloud model expects, and whether they tell the same story */
const AGREE = { agree: 'Cloud models agree', mostly: 'Cloud models mostly agree', split: 'Cloud models disagree' };
function models(d) {
  const c = d.weather.compare; if (!c) return '';
  const [a, b] = span(), open = store.get('models') === '1', e = d.events, half = 1800;
  const cell = ([t, v]) => `<i class="${v <= 35 ? 'ok' : ''} ${t >= e.dark_start - half && t <= e.dark_end + half ? '' : 'dusk'}" style="left:${(t - half - a) / (b - a) * 100}%;width:${half * 2 / (b - a) * 100}%;--c:${(.08 + v / 100 * .42).toFixed(2)}" title="${hr(t)}, ${Math.round(v)}% cloud"></i>`;
  return `<button class="cm-top" aria-expanded="${open}" aria-controls="cm"><b><i class="cm-dot ${c.level}"></i>${AGREE[c.level]}</b><span class="num">Clear: ${c.models.map(m => `<span>${m.name} ${H(m.clear)}</span>`).join(', ')}</span><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 8l5 5 5-5"/></svg></button>
  <div id="cm" ${open ? '' : 'hidden'}>${c.models.map(m => `<div class="cm-row"><span>${m.name}</span><div role="img" aria-label="${m.name}, ${H(m.clear)} clear while dark">${m.hours.filter(([t]) => t - half >= a - 300 && t + half <= b + 300).map(cell).join('')}</div></div>`).join('')}<p class="tl-cap">Green is clear, brighter gray is more cloud.${d.weather.source !== '7Timer' && c.models.some(m => m.name === 'HRRR') ? ' The verdict uses HRRR.' : ''}</p></div>`;
}
function timeline(d) {
  const [lo, hi] = span(), dews = ['Dew', 'Frost'].filter(k => d.weather.hours.some(h => h.t >= lo - 1800 && h.t <= hi + 1800 && dewRisk(h)?.[0] === k));
  const [a, b] = span(), X = t => (t - a) / (b - a) * 1000, tr = d.track, w = d.weather.hours;
  const col = s => s < -18 ? '#0b1220' : s < -12 ? '#1a2148' : s < -6 ? '#45298f' : s < -2.5 ? '#a8327f' : s < 1 ? '#d9552f' : '#f09a4e';
  let stops = ''; for (let i = 0; i <= 24; i++) { const t = a + (b - a) * i / 24, j = Math.min(tr.sun.length - 1, Math.max(0, Math.round((t - tr.unix[0]) / 1800))); stops += `<stop offset="${i / 24}" stop-color="${col(tr.sun[j])}"/>`; }
  const lay = w.some(layered), T = lay ? 69 : 54;
  const mp = tr.unix.map((t, i) => [X(t), T - Math.max(0, tr.moon[i]) / 90 * (T - 4)]).filter(p => p[0] > -60 && p[0] < 1060);
  /* Cloud at its own height in the sky, brighter where there is more. The backup forecast only has the total, drawn as one bar. */
  const cloudBox = (h, y, tall, v, o) => v < .05 ? '' : `<rect x="${X(h.t - 1800) + 1}" y="${y}" width="${3600 / (b - a) * 1000 - 2}" height="${tall}" fill="#c3cfdd" opacity="${o.toFixed(2)}"/>`;
  const cl = w.map(h => lay ? LAYERS.map(([k], i) => cloudBox(h, i * 23 + 1, 21, (h[k] ?? 0) / 100, .08 + (h[k] ?? 0) / 100 * .77)).join('') : cloudBox(h, 0, h.cloud / 100 * T, h.cloud / 100, .14 + h.cloud / 250)).join('');
  /* A bar is the whole time a target is well placed, and the bright part is its slot in the suggested run. Bars that overlap stack, and ones that do not share a row. */
  const rows = [], bar = (s, r) => {
    const t = d.targets.find(x => x.id === s.id), from = s.from ?? s.start, to = s.to ?? s.end, l = X(from) / 10, w = X(to) / 10 - l, pc = u => (u - from) / (to - from) * 100;
    const when = `${s.pick ? 'Your pick: ' : s.near ? 'Near your pick: ' : s.alt ? 'Also good: ' : s.prime ? 'Prime target: ' : ''}${esc(fullName(t))}, well placed ${clock(from)} to ${clock(to)}${s.alt ? '' : `. Suggested ${clock(s.start)} to ${clock(s.end)}`}`;
    return `<button data-id="${s.id}" class="${s.alt ? 'alt' : ''}" title="${when}${s.turn ? '. Turn the camera first' : ''}" style="--r:${r};left:${l}%;width:calc(${w}% - 3px)" aria-label="${when}">${s.alt ? '' : `<i class="slot" style="left:${pc(s.start)}%;width:${pc(s.end) - pc(s.start)}%"></i>`}${band(t)}${s.pick ? `<b class="pt">${FLAG}<em>Your pick</em></b>` : s.near ? '<b class="pt near"><em>Nearby</em></b>' : s.prime ? `<b class="pt">${STAR}<em>Prime target</em></b>` : ''}<span>${esc(nick(t))}</span></button>`;
  };
  for (const s of [...d.sequence, ...(d.alternates || []).map(x => ({ ...x, alt: true }))]) {
    const from = s.from ?? s.start, to = s.to ?? s.end, free = l => l.every(x => from >= (x.to ?? x.end) - 60 || to <= (x.from ?? x.start) + 60);
    let r = rows.findIndex(free); if (r < 0) r = rows.push([]) - 1; rows[r].push(s);
  }
  const seq = rows.map((l, r) => l.map(s => bar(s, r)).join('')).join('');
  return `<div class="tl-track"><svg viewBox="0 0 1000 ${T}" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="tl">${stops}</linearGradient></defs><rect width="1000" height="${T}" fill="url(#tl)"/>${lay ? cl : ''}<polygon points="${mp.length ? `${mp[0][0]},${T} ${mp.map(p => p.map(n => n.toFixed(1)).join()).join(' ')} ${mp.at(-1)[0]},${T}` : ''}" fill="#f2c879" opacity="${lay ? 0 : .2}"/>${lay ? `<polyline points="${mp.map(p => p.map(n => n.toFixed(1)).join()).join(' ')}" fill="none" stroke="#06090f" stroke-width="4.5" opacity=".75" vector-effect="non-scaling-stroke"/>` : ''}<polyline points="${mp.map(p => p.map(n => n.toFixed(1)).join()).join(' ')}" fill="none" stroke="#f2c879" stroke-width="${lay ? 2 : 1.5}" vector-effect="non-scaling-stroke"/>${lay ? '' : cl}</svg>${lay ? `<div class="tl-lay" aria-hidden="true">${LAYERS.map(([, n]) => `<span>${n}</span>`).join('')}</div>` : ''}</div>
  <input type="range" id="scrub" title="" min="${Math.floor(a / 60) * 60}" max="${Math.ceil(b / 60) * 60}" step="60" aria-label="Time of night"><div class="tl-head"></div>${hourly(d)}
  ${seq ? `<div class="tl-seq" data-rows="${rows.length}" style="--n:${rows.length}">${seq}</div>` : ''}${models(d)}
  <p class="tl-cap">${w.length ? `${lay ? 'The top strip shows high, middle and low cloud, brighter where there is more. ' : ''}Rows are ${lay ? 'total ' : ''}cloud %, temperature, wind in mph${w.some(windFrom) ? ' with an arrow for the way it blows' : ''}${w.some(h => h.rh != null) ? ' and humidity %' : ''}. Green is clear enough to shoot. Tap the sunset or sunrise tile to see why it is rated that way.${dews.length ? ` A ${[dews.includes('Dew') ? 'drop' : '', dews.includes('Frost') ? 'snowflake' : ''].filter(Boolean).join(' or ')} means ${dews.join(' or ').toLowerCase()} is likely, or possible if faint.` : ''}` : d.ahead ? 'Weather is left out when you plan another night.' : 'The forecast could not be loaded. It tries again every few minutes.'} Gold line is the Moon.${seq ? ' Named bars show when each target is well placed, and the bright part is when to shoot it in the suggested run. ' + [d.sequence.some(s => s.pick) ? 'The flag marks your picks.' : '', d.sequence.some(s => s.prime && !s.pick && !s.near) ? 'The star marks the prime target, the best of the night.' : ''].filter(Boolean).join(' ') : ''}${w.length ? ` Updated ${clock(d.weather.fetched)}.` : ''}</p>`;
}
const PLAY = '<svg viewBox="0 0 20 20"><path d="M5 3.2v13.6L16.5 10z"/></svg>', PAUSE = '<svg viewBox="0 0 20 20"><path d="M4.5 3h4v14h-4zM11.5 3h4v14h-4z"/></svg>';
function setTime(u, instant) {
  const [a, b] = span(); S.t = u = Math.min(b, Math.max(a, u));
  const s = $('#scrub'); if (!s) return;
  s.value = Math.round(u / 60) * 60; s.setAttribute('aria-valuetext', clock(u)); $('.tl-head').style.left = `${(u - a) / (b - a) * 100}%`; $('.clock time').textContent = clock(u);
  const cols = $$('.wx-cols button'), hour = cols.length ? cols.reduce((m, x) => Math.abs(x.dataset.t - u) < Math.abs(m.dataset.t - u) ? x : m) : null;
  if (hour && !hour.classList.contains('on')) { $('.wx-cols .on')?.classList.remove('on'); hour.classList.add('on'); }
  const near = (l, gap) => l.length ? l.reduce((m, h) => Math.abs(h.t - u) < Math.abs(m.t - u) ? h : m) : null;
  const h = near(S.data.weather.hours), k = near(S.data.weather.sky), sun = S.data.track.sun[Math.round((u - S.data.track.unix[0]) / 1800)];
  const phase = sun < -18 ? 'Fully dark' : sun < -12 ? 'Nearly dark' : sun < -.8 ? 'Twilight' : 'Sun is up', see = k?.seeing ? `, ${k.seeing <= 3 ? 'good' : k.seeing <= 5 ? 'average' : 'poor'} seeing` : '', tr = k?.transparency ? `, ${k.transparency <= 3 ? 'good' : k.transparency <= 5 ? 'average' : 'poor'} transparency` : '';
  const kind = h ? wxKind(h) : '', now = $('.now-wx');
  if (now.dataset.k !== kind) { now.dataset.k = kind; now.innerHTML = kind && wxSVG(kind, WX[kind]); }
  $('.cond').innerHTML = h ? `${/fog|rain|snow|storm/.test(kind) ? WX[kind] + ', ' : ''}${cloudText(h)}, ${F(h.temp)}, wind ${mph(h.wind)}${windFrom(h) && ` from the ${windFrom(h)}`}<br>${h.rh == null ? '' : `Humidity ${Math.round(h.rh)}%${dewRisk(h) ? `, ${dewRisk(h).join(' ').toLowerCase()}` : ''}<br>`}${phase}${see}${tr}` : phase;
  if (hour?.dataset.sun) { const x = glowOf(hour.dataset.sun); $('.cond').innerHTML = `<b>${x.name} ${clock(x.t)}</b>${x.rating ? `, ${GLOW[x.rating][1]}<br>${esc(x.why)}` : ''}${h ? `<br>${cloudText(h)}, ${F(h.temp)}, wind ${mph(h.wind)}` : ''}`; }
  S.dome?.setTime(u, instant); liveText();
}
let playing = 0;
function play(on) {
  cancelAnimationFrame(playing); playing = 0; const btn = $('.play'); if (!btn) return;
  btn.innerHTML = on ? PAUSE : PLAY; btn.setAttribute('aria-label', on ? 'Pause' : 'Play the night');
  if (!on) return;
  const [a, b] = span(); if (S.t >= b - 60) S.t = a; let last = performance.now();
  const tick = n => { setTime(S.t + (n - last) / 1000 * (b - a) / 16, true); last = n; if (S.t >= b) return play(false); playing = requestAnimationFrame(tick); };
  playing = requestAnimationFrame(tick);
}
let toggling = false;
async function toggleFilter(id) {
  if (toggling) return; const g = S.data.gear, on = g.wheel ? g.filters.filter(f => f.id === id ? !f.on : f.on).map(f => f.id) : [id];
  if (!g.wheel && g.filters.find(f => f.id === id).on) return;
  if (!on.length) return toast('Keep at least one on');
  toggling = true; $('#ff').classList.add('busy'); $$('#ff [data-f]').forEach(b => b.setAttribute('aria-pressed', on.includes(b.dataset.f)));
  try { await api(`api/rig/${g.id}/filters`, 'PUT', { on }); compareCache = {}; await load(); } catch (e) { toast(e.message); }
  toggling = false; if (S.tab === 'tonight') { renderTonight(); $(`#ff [data-f="${id}"]`)?.focus({ preventScroll: true }); }
}
/* Sunset and sunrise as tiles on the hour grid. The times show at once, and how colorful they may be arrives a moment later. */
const GLOW = { good: ['Good color', 'good chance of color'], fair: ['Some color', 'some color possible'], poor: ['Little color', 'little color likely'] };
const glowOf = k => { const d = S.data, g = S.glow; return { t: d.events[k], name: k === 'sunset' ? 'Sunset' : 'Sunrise', ...(g && g.site === d.site.id && g.day === d.day && g.data?.[k]?.rating ? g.data[k] : {}) }; };
function paintSun() {
  $$('.wx-cols .sun').forEach(b => { const k = b.dataset.sun, x = glowOf(k), r = GLOW[x.rating], say = `${x.name} ${clock(x.t)}${r ? `, ${r[1]}. ${x.why}` : ''}`;
    b.classList.remove('good', 'fair', 'poor'); if (r) b.classList.add(x.rating); b.title = say; b.setAttribute('aria-label', say);
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18.500h18M7 18.500a5 5 0 0 1 10 0M3.800 12.700l1.600 1M20.200 12.700l-1.600 1M12 ${k === 'sunset' ? '3v6.500M9.300 7 12 9.700 14.700 7' : '9.700V3.200M9.300 5.700 12 3l2.700 2.700'}"/></svg><em>${clock(x.t).replace(/ .*/, '')}${r ? ` <b>${r[0]}</b>` : ''}</em>`; });
}
let glowing = '';
async function loadGlow() {
  const d = S.data, g = S.glow, key = d.site.id + d.day; if (d.ahead || glowing === key || (g && g.site === d.site.id && g.day === d.day && Date.now() - g.at < (g.ok ? 18e5 : 3e5))) return;
  glowing = key; let data = null; try { data = await api(`api/glow?site=${encodeURIComponent(d.site.id)}`); } catch {}
  if (glowing === key) glowing = '';
  if (S.data.site.id !== d.site.id || S.data.day !== d.day) return;
  S.glow = { site: d.site.id, day: d.day, at: Date.now(), data, ok: !!data && ['sunset', 'sunrise'].every(k => !data[k] || data[k].rating) }; if ($('.wx-cols .sun')) { paintSun(); setTime(S.t, true); }
}
/* Choosing another night */
const shift = (day, n) => new Date(Date.parse(day + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10), DAYS = 5 * 366;
const dayName = day => new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', ...(day.slice(0, 4) === S.data.tonight.slice(0, 4) ? {} : { year: 'numeric' }) });
const dayBar = d => { const arrow = p => `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${p}"/></svg>`;
  return `<div class="days num" role="group" aria-label="Night to plan"><button id="day-1" aria-label="Night before" ${d.ahead ? '' : 'disabled'}>${arrow('M12 5l-5 5 5 5')}</button><label><span>${d.ahead ? dayName(d.day) : `Tonight, ${dayName(d.day).replace(/^\w+, /, '')}`}</span><input type="date" id="day" aria-label="Choose a night" value="${d.day}" min="${d.tonight}" max="${shift(d.tonight, DAYS)}"></label><button id="day1" aria-label="Next night">${arrow('M8 5l5 5-5 5')}</button>${d.ahead ? '<button id="day0">Back to tonight</button>' : ''}</div>`; };
async function goDay(day, from) {
  if (!/^\d{4}-/.test(day) || day < S.data.tonight || day > shift(S.data.tonight, DAYS)) return;
  const old = S.data.day, t0 = S.data.t0, want = S.day = day === S.data.tonight ? null : day; if (day === old) return;
  $('.days').classList.add('busy'); $('.days span').textContent = dayName(day);
  try { await load(); } catch (e) { if (S.day === want) { S.day = S.data.ahead ? S.data.day : null; toast(e.message); if (S.tab === 'tonight') renderTonight(); } return; }
  if (S.day !== want || S.tab !== 'tonight') return;
  S.t += S.data.t0 - t0; S.shown = 14; renderTonight(); ($(`#${from}:not(:disabled)`) || $('#day')).focus({ preventScroll: true });       // the same time of night
}
function wireDays() {
  const i = $('#day'), step = n => () => goDay(shift(S.day || S.data.tonight, n), n < 0 ? 'day-1' : 'day1');
  $('#day-1').onclick = step(-1); $('#day1').onclick = step(1); if ($('#day0')) $('#day0').onclick = () => goDay(S.data.tonight, 'day1');
  i.onclick = () => { try { i.showPicker(); } catch {} };
  /* An iPhone reports every tap in its calendar, so wait until that closes */
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  i[ios ? 'onblur' : 'onchange'] = () => { if (i.value && i.value !== S.data.day) goDay(i.value, 'day'); };
}
function renderTonight() {
  const d = S.data, e = d.events, keep = view.scrollTop, was = S.t, again = !!$('.tonight');
  const next = e.moonrise && e.moonrise > e.sunset && e.moonrise < e.sunrise ? `rises ${hr(e.moonrise)}` : e.moonset && e.moonset > e.sunset && e.moonset < e.sunrise ? `sets ${hr(e.moonset)}` : e.illum > .5 ? 'up all night' : 'stays down';
  play(false); S.dome?.destroy(); S.dome = null;
  view.innerHTML = `<div class="tonight"><section class="stage" aria-label="Sky tonight"><div class="dome"><canvas role="img" aria-label="Map of the sky overhead showing suggested targets. The same targets are in the list."></canvas></div><button id="fcard" hidden></button>
   <div class="clock"><button class="play" aria-label="Play the night">${PLAY}</button><time class="num"></time><div class="now"><div class="now-wx"></div><div class="cond num"></div></div></div><div class="timeline">${timeline(d)}</div></section>
   <section class="side"><div class="verdict">${dayBar(d)}<h1><i class="state ${d.verdict.status}"></i>${esc(d.verdict.title)}</h1><p>${esc(verdictText(d))}</p>
   <dl class="facts num"><div><dt>Dark from</dt><dd>${hr(e.dark_start)}</dd></div><div><dt>Until</dt><dd>${hr(e.dark_end)}</dd></div><div><dt>Moon ${next}</dt><dd>${Math.round(e.illum * 100)}%</dd></div><div><dt>${d.ahead ? 'Dark for' : 'Clear'}</dt><dd>${d.ahead ? H(e.dark_hours) : d.verdict.clear_hours == null ? 'n/a' : H(d.verdict.clear_hours)}</dd></div></dl>${e.polar_align ? `<p class="polar num"><b>Polar align from about ${clock(Math.round(e.polar_align / 300) * 300)}</b>${d.sequence.length ? `, then schedule ${esc(nick(d.targets.find(t => t.id === d.sequence[0].id)))} to start at <b>${clock(d.sequence[0].start)}</b>` : ', once the first stars are out'}.</p>` : ''}</div>
   <dl class="wx-sum num" aria-label="Weather while it is dark">${weatherSummary(d)}</dl>
   <div class="rest"><p class="turn" id="turn" hidden></p><div id="hero"></div><div class="filters">${d.gear.filters.length > 1 ? `<div class="fset ${d.gear.wheel ? '' : 'one'}" id="ff" role="group" aria-label="${d.gear.wheel ? 'Filters in the wheel' : 'Filter on the camera'}">${d.gear.filters.map(f => `<button data-f="${f.id}" aria-pressed="${f.on}"><i aria-hidden="true"></i>${esc(f.name)}</button>`).join('')}</div>` : ''}
   <select id="kind" aria-label="Kind of target">${[['', 'All kinds'], ['nebula', 'Nebulae'], ['galaxy', 'Galaxies'], ['cluster', 'Clusters'], ['dust', 'Dust'], ['wide', 'Milky Way']].map(([v, l]) => `<option value="${v}" ${S.kind === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
   <select id="sort" aria-label="Sort targets">${[['', 'Best score'], ['rise', 'Rise time'], ['set', 'Set time']].map(([v, l]) => `<option value="${v}" ${S.sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
   <button class="btn ${S.mine ? 'on' : ''}" id="mine" aria-pressed="${S.mine}">My list</button><button class="btn ${S.gems ? 'on' : ''}" id="gems" aria-pressed="${S.gems}">Hidden gems</button><input type="search" id="q" placeholder="Search all ${d.targets.length}" value="${esc(S.q)}" aria-label="Search targets"></div>
   ${dotKey()}<p class="fnote" id="fnote"></p><div class="list" id="list"></div><button class="more" id="more"></button></div></section></div>`;
  S.dome = new Dome($('.dome canvas'), d, id => focusTarget(id, true), calm);
  renderList(); wireDays(); paintSun(); loadGlow();
  $('#scrub').addEventListener('input', ev => { play(false); setTime(+ev.target.value, true); });
  $('.play').onclick = () => play(!playing);
  $('.timeline').onclick = ev => {
    const top = ev.target.closest('.cm-top');
    if (top) { const on = $('#cm').hidden; $('#cm').hidden = !on; top.setAttribute('aria-expanded', on); store.set('models', on ? '1' : '0'); return; }
    const x = ev.target.closest('[data-t]'); if (x) { play(false); setTime(+x.dataset.t); } };
  if ($('#ff')) $('#ff').onclick = ev => { const b = ev.target.closest('button'); if (b) toggleFilter(b.dataset.f); };
  $('#kind').onchange = ev => { S.kind = ev.target.value; renderList(); };
  $('#sort').onchange = ev => { S.sort = ev.target.value; S.shown = 14; renderList(); };
  $('#mine').onclick = ev => { S.mine = !S.mine; ev.currentTarget.classList.toggle('on', S.mine); ev.currentTarget.setAttribute('aria-pressed', S.mine); renderList(); };
  $('#gems').onclick = ev => { S.gems = !S.gems; ev.currentTarget.classList.toggle('on', S.gems); ev.currentTarget.setAttribute('aria-pressed', S.gems); renderList(); };
  let qt; $('#q').oninput = ev => { S.q = ev.target.value; clearTimeout(qt); qt = setTimeout(renderList, 140); };
  $('#more').onclick = () => { S.shown += 20; renderList(); };
  const now = Date.now() / 1000, [a, b] = span();
  if (again && was) { setTime(was, true); view.scrollTop = keep; }
  else { const goal = now > a && now < b ? now : d.sequence[0] ? Math.min(d.sequence[0].start + 5400, b) : (a + b) / 2; if (!calm) S.dome.setTime(goal - 2.4 * 3600, true); setTime(goal, calm); }
}
view.addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (!b) return;
  const id = b.dataset.id, inList = b.closest('.rest');
  // First click focuses, the next one opens. On a phone the list is below the sky, so it opens right away.
  if (S.tab !== 'tonight' || b.id === 'fcard' || S.focus === id || (inList && stacked.matches)) { if (S.tab === 'tonight') focusTarget(id); openTarget(id); }
  else focusTarget(id, !inList);
});

/* Target sheet */
let lastFocus, openId = null, guard = null;
/* A guard may return false once to protect unsaved input */
function closeSheet(force) { if (!openId || (force !== true && guard && !guard())) return; openId = guard = null; closeMenu(); app.classList.remove('sheet-open'); sheet.inert = true; sheet.style.transform = ''; S.dome?.select(S.focus); lastFocus?.focus?.({ preventScroll: true }); }
async function openTarget(id) {
  if (!S.data) await load();
  const t = S.data.targets.find(x => x.id === id); if (!t) return;
  showSheet(id, () => renderSheet(t)); S.dome?.select(id);
}
function showSheet(id, render, guardFn = null) {
  if (!openId) lastFocus = document.activeElement;
  openId = id; guard = guardFn; render(); sheet.scrollTop = 0; sheet.inert = false; app.classList.add('sheet-open');
  $('.close', sheet).onclick = () => closeSheet(); dragClose(); $('.close', sheet).focus({ preventScroll: true });
}
const hms = d => { const s = Math.round(d / 15 * 3600); return `${s / 3600 | 0}h ${s % 3600 / 60 | 0}m ${s % 60}s`; };
const dms = d => { const s = Math.round(Math.abs(d) * 3600); return `${d < 0 ? '-' : '+'}${s / 3600 | 0}° ${s % 3600 / 60 | 0}′ ${s % 60}″`; };
function renderSheet(t) {
  const d = S.data, o = d.optics, F = t.frame, tall = F.tall, W = tall ? o.fov_h : o.fov_w, Hh = tall ? o.fov_w : o.fov_h, P = F.panels;
  const refs = d.sites.map(s => [s.name, t.ref_hours[s.id]]).sort((a, b) => a[1] - b[1]).slice(0, 8), mx = Math.max(...refs.map(r => Math.min(r[1], 400)));
  // Until mid afternoon, a new log entry is most likely about last night
  const lastNight = new Date(Date.now() - 15 * 3600e3).toLocaleDateString('en-CA', { timeZone: tz() });
  const far = F.score === 0, mosaic = P[0] * P[1] > 1;
  const turn = far ? '' : F.angle === 90 ? ' Keep the camera level, with the long side running east to west.' : `${d.gear.rotator ? ' Set the rotator' : ' Turn the camera'} ${F.angle === 0 ? 'upright, with the long side running north to south' : `so its long side is at ${F.angle}°, measured from north toward east`}.${!mosaic && F.level_fill > 1.05 ? ' Kept level, the target would run past the edges.' : ''} Check the angle with a plate solve, and shoot ${d.gear.rotator ? 'flats at the same angle' : 'new flats after turning it'}.`;
  sheet.innerHTML = `<div class="grab"></div><button class="close" aria-label="Close"><svg viewBox="0 0 18 18"><path d="M3 3l12 12M15 3L3 15"/></svg></button>
  <div class="frame" style="--ar:${t.photo ? 1.5 : (W / Hh).toFixed(3)}">${pic(t, 'frame', 150, Math.round(150 * Hh / W))}${t.photo ? '<span class="tag">Your photo</span>' : `<svg class="outline" viewBox="0 0 ${W} ${Hh}" aria-hidden="true">${t.rough ? '' : `<ellipse cx="${W / 2}" cy="${Hh / 2}" rx="${t.w / 2}" ry="${t.h / 2}" transform="rotate(${90 - t.pa + F.up} ${W / 2} ${Hh / 2})" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="1" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>`}</svg><span class="north" title="North"><svg viewBox="0 0 34 34" aria-label="North arrow" role="img"><g transform="rotate(${F.up} 17 17)"><path d="M17 29V13m-4 5 4-6 4 6"/><text x="17" y="9" text-anchor="middle" transform="rotate(${-F.up} 17 6)">N</text></g></svg></span><span class="tag num">Your frame: ${(W / 60).toFixed(1)}° x ${(Hh / 60).toFixed(1)}°, camera ${F.angle === 90 ? 'level' : F.angle === 0 ? 'upright' : `at ${F.angle}°`}${t.rough ? '' : '<br>Dashed line: rough edge of the target'}</span>`}</div>
  <div class="body"><h2 id="sheet-title">${esc(t.name)}</h2><p class="sub num">${desig(t) ? `<b class="desig">${esc(desig(t))}</b>, ` : ''}${kindName(t.kind)}, ${size(t.w, t.h)}${t.mag ? `, mag ${t.mag}` : ''}</p>
  <div class="acts"><button class="btn ${t.pick ? 'on' : ''}" id="pick" aria-pressed="${!!t.pick}">${t.pick ? `Shooting ${nite()}` : `Shoot ${nite()}`}</button>${[['favorite', t.flag === 'favorite' ? 'On my list' : 'Add to my list'], ['done', 'Done'], ['hidden', 'Hide']].map(([f, l]) => `<button class="btn ${t.flag === f ? 'on' : ''}" data-flag="${f}" aria-pressed="${t.flag === f}">${l}</button>`).join('')}<button class="btn" id="copy">Copy coordinates</button></div><div id="photo"></div>
  ${t.note ? `<p class="note">${esc(t.note)}.</p>` : ''}${t.why.length ? `<p class="note">${Nite()}: ${esc(t.why.join(', '))}.</p>` : ''}${t.pick ? `<p class="note">Your pick for ${nite()}. ${esc(planFor(t))}${t.fits_filter ? '' : ` It needs ${t.filter_id === 'none' ? 'no filter' : `the ${esc(t.filter)}`}, which is not what is on the camera.`}</p>` : ''}${t.neighbors.length ? `<p class="note">${t.pick ? 'You could also shoot these, right there with it:' : 'Good neighbors, which add a little to its score:'}</p><div class="chips">${t.neighbors.map(n => { const x = d.targets.find(y => y.id === n.id); return `<button class="btn" data-near="${n.id}">${esc(nick(x))}<i>${n.same_frame ? 'same frame' : 'nearby'}</i></button>`; }).join('')}</div>${t.neighbors.map(n => { const x = !n.same_frame && d.targets.find(y => y.id === n.id), s = x && turnText(x, t); return s ? `<p class="note">Switching to ${esc(nick(x))}: ${esc(s)}</p>` : ''; }).join('')}` : ''}
  <dl class="facts num"><div><dt>Shoot with</dt><dd>${esc(t.filter)}</dd></div><div><dt>Up ${nite()}${t.clear_hours != null ? ', clear' : ''}</dt><dd>${H(t.hours)}${t.clear_hours != null ? ', ' + H(t.clear_hours) : ''}</dd></div><div><dt>Hours to goal</dt><dd>${H(t.need)}</dd></div>
  <div><dt>Peak height</dt><dd>${t.peak_alt}°</dd></div><div><dt>Meridian flip</dt><dd>${t.transit ? clock(t.transit) : 'none'}</dd></div><div><dt>Moon distance</dt><dd>${t.moon_sep == null ? 'n/a' : t.moon_sep + '°'}</dd></div></dl>
  ${t.filters.length > 1 ? `<h3>Hours by filter</h3><table class="num byf"><tr><th></th><th>${Nite()}</th><th>High up, no Moon</th></tr>${t.filters.map(x => { const f = d.gear.filters.find(y => y.id === x.id); return `<tr class="${x.id === t.filter_id ? 'best' : ''}"><td>${esc(f.name)}${f.on ? '' : ' (off)'}</td><td>${x.need == null ? 'n/a' : H(x.need)}</td><td>${H(x.ref)}</td></tr>`; }).join('')}</table>` : ''}
  <h3>Height through the night</h3><div class="chart" id="alt"></div>
  <h3>Hours to goal, high up with no Moon</h3><div class="cmp num">${refs.map(r => `<span>${esc(r[0])}</span><div><div class="bar" style="width:${Math.min(r[1], 400) / mx * 100}%"></div></div><b>${H(r[1])}</b>`).join('')}</div>
  ${t.dual && t.need_o3 && t.need_ha && t.ha ? `<p class="note num">${Nite()}, Ha needs ${H(t.need_ha)} and OIII ${H(t.need_o3)}.</p>` : ''}<p class="note">Estimates are good to about a factor of two.</p>
  <h3>Usable hours per night by month</h3><div class="months num" id="months"></div>
  <h3>Framing</h3><p class="note" style="margin-top:0">${P[0] * P[1] > 1 ? far ? 'Far bigger than this frame. Try it with a camera lens.' : `Plan a ${P[0]} by ${P[1]} mosaic to cover all of it.` : `Covers ${Math.round(F.fill * 100)}% of the frame in its tightest direction.`}${turn}</p>
  <div id="expo"></div>
  <h3>Log a night by hand</h3><form class="grid" id="logf"><label class="field">Night of<input type="date" name="day" value="${lastNight}" required></label><label class="field">Hours<input type="number" name="hours" min="0.1" max="24" step="any" inputmode="decimal" required></label>
  <label class="field wide">Filter<select name="filter">${[...new Set([t.filter, ...d.gear.filters.map(f => f.name), 'No filter'])].map(x => `<option>${esc(x)}</option>`).join('')}</select></label><label class="field wide">Notes<input name="notes" maxlength="1000"></label><button class="btn main wide">Save to log</button></form></div>`;
  if (t.photo) { const i = $('.frame img', sheet), fit = () => i.naturalWidth && $('.frame', sheet)?.style.setProperty('--ar', (i.naturalWidth / i.naturalHeight).toFixed(3)); i.addEventListener('load', fit); fit(); }
  photoBox({ $, esc, api, toast, async changed() { await load(); refreshOpen(t.id); } }, $('#photo'), t);
  wirePics(sheet); drawAlt(t); exposure(logCtx, $('#expo'), t);
  $$('[data-near]', sheet).forEach(b => b.onclick = () => openTarget(b.dataset.near));
  $('#pick', sheet).onclick = async e => {
    const b = e.currentTarget, on = !t.pick; b.disabled = true;
    try {
      await api(`api/target/${t.id}/tonight`, 'PUT', { on, site: d.site.id, night: d.day }); await load(); refreshOpen(t.id);
      const now = S.data.targets.find(x => x.id === t.id), pals = now.neighbors.slice(0, 2).map(n => nick(S.data.targets.find(x => x.id === n.id)));
      toast(!on ? `${nick(t)} is off for ${nite()}` : !S.data.sequence.some(s => s.id === t.id) ? `${nick(t)}: ${planFor(now)}` : `${nick(t)} is on for ${nite()}.${pals.length ? ` You could also shoot ${pals.join(' or ')}` : ''}`);
    } catch (x) { toast(x.message); b.disabled = false; }
  };
  $$('[data-flag]', sheet).forEach(b => b.onclick = async () => { const f = t.flag === b.dataset.flag ? null : b.dataset.flag; try { await api(`api/target/${t.id}/flag`, 'PUT', { flag: f }); toast(f ? ({ favorite: 'Added to your list', done: 'Marked done', hidden: 'Hidden from suggestions' })[f] : t.flag === 'favorite' ? 'Removed from your list' : 'Cleared'); await load(); refreshOpen(t.id); } catch (e) { toast(e.message); } });
  $('#copy').onclick = async () => { const s = `${hms(t.ra)}, ${dms(t.dec)}`; try { await navigator.clipboard.writeText(s); toast(`Copied ${s}`); } catch { toast(s); } };
  $('#logf').onsubmit = async e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); try { await api('api/log', 'POST', { ...f, hours: +f.hours, target: t.id, site: d.site.name }); toast('Saved to log'); await load(); refreshOpen(t.id); } catch (x) { toast(x.message); } };
  api(`api/target/${t.id}/months?site=${d.site.id}`).then(r => { const el = $('#months'); if (!el || openId !== t.id) return; const m = Math.max(...r.months, 1), n = +d.day.slice(5, 7) - 1; el.innerHTML = r.months.map((v, i) => `<div class="${i === n ? 'now' : ''}" title="${v} h"><div class="m"><i style="height:${v / m * 100}%"></i></div>${'JFMAMJJASOND'[i]}<br>${Math.round(v)}</div>`).join(''); }).catch(() => {});
}
function refreshOpen(id) { if (S.tab === 'tonight') renderTonight(); else if (S.tab === 'targets') renderTargets(); else if (S.tab === 'log') renderLog(); if (openId === id) { const y = sheet.scrollTop; renderSheet(S.data.targets.find(x => x.id === id)); $('.close', sheet).onclick = () => closeSheet(); dragClose(); sheet.scrollTop = y; S.dome?.select(id); } }
function dragClose() {
  const g = $('.grab', sheet); let y0 = null, dy = 0;
  g.onpointerdown = e => { y0 = e.clientY; g.setPointerCapture(e.pointerId); sheet.style.transition = 'none'; };
  g.onpointermove = e => { if (y0 == null) return; dy = Math.max(0, e.clientY - y0); sheet.style.transform = `translateY(${dy}px)`; };
  g.onpointerup = g.onpointercancel = () => { if (y0 == null) return; y0 = null; sheet.style.transition = ''; sheet.style.transform = ''; if (dy > 110) closeSheet(); dy = 0; };
}
function drawAlt(t) {
  const el = $('#alt'), d = S.data, [a, b] = span(), W = Math.max(300, el.clientWidth || 340), Hh = 210, L = 30, R = 4, T = 12, B = 24, tr = d.track;
  const X = u => L + (u - a) / (b - a) * (W - L - R), Y = v => T + (1 - Math.max(0, Math.min(90, v)) / 90) * (Hh - T - B);
  const at = (arr, u) => { const i = (u - tr.unix[0]) / 1800, j = Math.max(0, Math.min(arr.length - 2, Math.floor(i))); return arr[j] + (arr[j + 1] - arr[j]) * (i - j); };
  const us = Array.from({ length: 73 }, (_, i) => a + (b - a) * i / 72), path = arr => us.map((u, i) => `${i ? 'L' : 'M'}${X(u).toFixed(1)} ${Y(at(arr, u)).toFixed(1)}`).join('');
  const e = d.events, use = t.start ? `<rect x="${X(t.start)}" y="${T}" width="${X(t.end) - X(t.start)}" height="${Hh - T - B}" fill="#2cc5b4" opacity=".09"/>` : '';
  const step = W < 420 ? 3 : 2; let xs = ''; for (let u = Math.ceil(a / 3600) * 3600; u < b; u += 3600 * step) if (X(u) > L + 14 && X(u) < W - 18) xs += `<text x="${X(u)}" y="${Hh - 6}" text-anchor="middle">${hr(u)}</text>`;
  const grid = [0, 30, 60, 90].map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="#1f2a39"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end">${v}°</text>`).join('');
  el.innerHTML = `<svg viewBox="0 0 ${W} ${Hh}" tabindex="0" role="img" aria-label="Height of ${esc(t.name)} and the Moon through the night">${use}${grid}<line x1="${L}" x2="${W - R}" y1="${Y(d.site.min_alt)}" y2="${Y(d.site.min_alt)}" stroke="#73829a" stroke-dasharray="3 4"/><path d="${path(tr.moon)}" fill="none" stroke="#c98f1a" stroke-width="2"/><path d="${path(t.curve)}" fill="none" stroke="#1fa898" stroke-width="2.5" stroke-linecap="round"/>${xs}<g class="cross" opacity="0"><line y1="${T}" y2="${Hh - B}" stroke="#9aa8b8"/><circle r="4.5" fill="#1fa898" stroke="#0d131c" stroke-width="2"/></g></svg><div class="tip num"></div>
  <p class="note" style="margin-top:8px;font-size:13.5px"><span style="color:#1fa898">&#9644;</span> ${esc(t.name)} &nbsp; <span style="color:#c98f1a">&#9644;</span> Moon &nbsp; Dashed line is your ${d.site.min_alt}° limit, shading is usable time.</p>
  <details><summary>Show as table</summary><table class="num"><tr><th>Time</th><th>Target</th><th>Moon</th></tr>${us.filter((_, i) => i % 6 === 0).map(u => `<tr><td>${clock(u)}</td><td>${Math.round(at(t.curve, u))}°</td><td>${Math.round(at(tr.moon, u))}°</td></tr>`).join('')}</table></details>`;
  const svg = $('svg', el), cr = $('.cross', el), tip = $('.tip', el); let cur = (a + b) / 2;
  const show = u => { cur = u = Math.max(a, Math.min(b, u)); const x = X(u), v = at(t.curve, u); cr.setAttribute('opacity', 1); cr.children[0].setAttribute('x1', x); cr.children[0].setAttribute('x2', x); cr.children[1].setAttribute('cx', x); cr.children[1].setAttribute('cy', Y(v)); tip.innerHTML = `<b>${Math.round(v)}°</b> target, <b>${Math.round(at(tr.moon, u))}°</b> Moon<br>${clock(u)}`; tip.style.opacity = 1; tip.style.left = `${Math.max(0, Math.min(W - tip.offsetWidth, x - tip.offsetWidth / 2))}px`; };
  const hide = () => { cr.setAttribute('opacity', 0); tip.style.opacity = 0; };
  svg.onpointermove = svg.onpointerdown = ev => { const r = svg.getBoundingClientRect(); show(a + ((ev.clientX - r.left) / r.width * W - L) / (W - L - R) * (b - a)); };
  svg.onpointerleave = hide; svg.onblur = hide; svg.onfocus = () => svg.matches(':focus-visible') && show(cur);
  svg.onkeydown = ev => { const k = { ArrowLeft: -900, ArrowRight: 900 }[ev.key]; if (k) { ev.preventDefault(); show(cur + k); } };
}
$('#scrim').onclick = () => closeSheet();
addEventListener('keydown', e => {
  if (!openId) { if (e.key === 'Escape' && S.tab === 'tonight' && S.focus) focusTarget(null); return; }
  if (e.key === 'Escape') closeSheet();
  if (e.key === 'Tab') { const f = $$('button,input,select,summary,[tabindex="0"]', sheet).filter(x => x.offsetParent !== null || x.tagName === 'svg'), i = f.indexOf(document.activeElement); if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f.at(e.shiftKey ? -1 : 0).focus(); } }
});

/* Targets */
let seasonCache = {};
async function renderTargets() {
  const id = S.site, seasons = seasonCache[id] ??= await api(`api/seasons?site=${encodeURIComponent(id)}`); if (S.tab !== 'targets') return;
  targetsPage({ $, $$, esc, hours: H, band, dotKey, pic, wirePics, kindName, view, store, toast, data: S.data, seasons,
    async flag(t, f) { await api(`api/target/${t.id}/flag`, 'PUT', { flag: f }); t.flag = f; S.stale = true; } });
}
/* Outlook */
async function renderOutlook() {
  const d = await api(`api/outlook${S.site ? `?site=${encodeURIComponent(S.site)}` : ''}`); if (S.tab !== 'outlook') return;
  const pickB = (t, l, dual) => t ? `<button data-night="${t.id}">${band({ dual })}<b>${title(t)}</b><span>${esc(l)}, score ${Math.round(t.score)}</span></button>` : '<span></span>';
  view.innerHTML = `<div class="page"><h1>Next ten nights</h1><p>${esc(d.site.name)}. Scores assume clear sky, so you can weigh the forecast yourself.</p>${d.nights.map((n, i) => {
    const v = n.verdict, dt = new Date(n.day + 'T12:00:00Z'), f = o => dt.toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
    return `<div class="night"><div class="d"><b>${i ? f({ weekday: 'long' }) : 'Tonight'}</b>${f({ month: 'short', day: 'numeric' })}</div>${moonSVG(n.events.illum, n.events.waxing)}<div class="x"><b><i class="state ${v.status}"></i>${v.cloud == null ? 'No forecast yet' : `${v.cloud}% cloud`}</b>${n.events.dark_hours} h dark, ${n.events.moonless_hours} h without Moon</div>${pickB(n.top.dual, n.top.dual?.filter, true)}${pickB(n.top.broad, n.top.broad?.filter, false)}</div>`; }).join('')}</div>`;
  $$('[data-night]').forEach(b => b.onclick = () => openTarget(b.dataset.night));
}
/* Log */
const logCtx = { $, $$, esc, api, toast, hours: H, view, data: () => S.data, current: () => S.tab === 'log', async reload() { await load(); if (S.tab === 'log') { const y = view.scrollTop; await renderLog(); view.scrollTop = y; } }, changed() { if (S.tab === 'log') renderLog(); } };
async function renderLog() { if (!S.data) await load(); await logPage(logCtx); }
/* Sites */
const siteCtx = {
  $, $$, esc, api, toast, sheet, showSheet, closeSheet, hours: H,
  async saved(message, siteId) {
    if (siteId) S.site = siteId;
    closeSheet(true); compareCache = {}; seasonCache = {}; await load(); store.set('site', S.site); toast(message);
    await swap(VIEWS[S.tab]);
  }
};
siteCtx.useRig = async id => { if (id === S.data.gear.id) return; closeMenu(); try { await api(`api/rig/${id}/use`, 'PUT'); await siteCtx.saved(`Now planning with ${S.data.gears.find(g => g.id === id)?.name || 'this rig'}`); } catch (e) { toast(e.message); } };
const addRig = () => { closeMenu(); rigSheet(siteCtx, null); };
const addSite = () => { closeMenu(); siteSheet(siteCtx, null); };
let compareCache = {};
async function compare(day = '') {
  const c = compareCache[day]; if (c && Date.now() - c.at < 600e3) return c.data;
  const data = await api(`api/compare${day ? `?day=${day}` : ''}`); compareCache[day] = { at: Date.now(), data }; return data;
}
async function renderCompare() {
  const first = await compare(), day = S.cmpDay || first.day, data = day === first.day ? first : await compare(day); if (S.tab !== 'compare') return;
  const days = Array.from({ length: 8 }, (_, i) => new Date(Date.parse(first.day + 'T12:00:00Z') + i * 864e5).toISOString().slice(0, 10));
  view.innerHTML = compareHTML(siteCtx, data, days, band);
  $$('[data-day]').forEach(b => b.onclick = async () => { const old = S.cmpDay; S.cmpDay = b.dataset.day; $$('[data-day]').forEach(x => x.setAttribute('aria-pressed', x === b)); $('.cmp-list').style.opacity = .4; try { await renderCompare(); $(`[data-day="${S.cmpDay}"]`)?.focus({ preventScroll: true }); } catch (e) { S.cmpDay = old; toast(e.message); await renderCompare(); } });
  $$('[data-use]').forEach(b => b.onclick = async () => { if (await useSite(b.dataset.use)) location.hash = '#tonight'; });
  $$('[data-add]').forEach(b => b.onclick = addSite);
}
/* Settings */
async function renderSettings() {
  const s = await api('api/settings'); if (S.tab !== 'settings') return;
  view.innerHTML = `<div class="page"><h1>Settings</h1><p>Every estimate comes from your sites and rigs.</p>
  <section class="block"><h2>Sites</h2><div id="sitelist"></div></section>
  <section class="block"><h2>Rigs</h2><div id="riglist"></div></section>
  <section class="block"><h2>Equipment</h2><p>Everything you own, saved once. Rigs are built from it.</p><div id="kitlist"></div></section>
  <section class="block" id="away"></section><section class="block" id="install" hidden></section><p class="note" style="color:var(--faint);font-size:13.5px">Gear numbers are typical published values, and you can edit any of them. Weather from Open-Meteo and 7Timer. Images from the Digitized Sky Survey and the Mellinger Milky Way panorama via CDS. Maps from OpenStreetMap contributors. Catalog positions from OpenNGC (CC BY-SA 4.0) and Stellarium. Star map from d3-celestial.</p></div>`;
  siteList(siteCtx, $('#sitelist'), s, addSite); rigList(siteCtx, $('#riglist'), $('#kitlist'), s); renderInstall(); loginBox(siteCtx, $('#away'));
}
/* Shell */
let loads = 0;
async function load() {
  const n = ++loads, get = () => api(`api/tonight?${new URLSearchParams({ ...(S.site && { site: S.site }), ...(S.day && { day: S.day }) })}`), r = await get().catch(e => { if (e.status === 404 && S.site) { S.site = null; return get(); } throw e; });
  if (n !== loads) return;       // a newer request is on its way
  if (S.day && S.day <= r.tonight) { const past = S.day < r.tonight; S.day = null; if (past) return load(); }
  S.data = r; S.site = r.site.id; S.loaded = Date.now(); renderSites(); }
/* Site switcher */
const shortName = n => n.split(' (')[0];
function renderSites() { $('#site-now').textContent = shortName(S.data.site.name); $('#rig-now').textContent = S.data.gear.name; $('#site-btn').hidden = false; }
function closeMenu(refocus) { const m = $('#site-menu'); if (m.hidden) return; m.hidden = true; $('#site-btn').setAttribute('aria-expanded', false); if (refocus) $('#site-btn').focus(); }
async function openMenu() {
  const m = $('#site-menu');
  const draw = c => { m.innerHTML = `<div class="opts"><h3>Site</h3>${S.data.sites.map(s => { const r = c?.sites.find(x => x.id === s.id), v = r?.verdict; return `<button data-s="${s.id}" aria-current="${s.id === S.site}"><i class="state ${v?.status || ''}"></i><span><b>${esc(s.name)}</b><small class="num">Bortle ${s.bortle}${v ? `, ${esc(v.title.toLowerCase())}${v.clear_hours != null ? `, ${H(v.clear_hours)} clear` : ''}` : c === null ? '' : ', checking tonight'}</small></span></button>`; }).join('')}<h3>Gear</h3>${S.data.gears.map(g => `<button data-g="${g.id}" aria-current="${g.id === S.data.gear.id}"><i class="state ${g.id === S.data.gear.id ? 'sel' : ''}"></i><span><b>${esc(g.name)}</b></span></button>`).join('')}</div><div class="foot"><a class="btn" href="#compare">Compare sites</a><button class="btn" data-new>Add site</button><button class="btn" data-newrig>Build rig</button></div>`; };
  draw(S.data.ahead ? null : undefined); m.hidden = false; $('#site-btn').setAttribute('aria-expanded', true); $('[aria-current=true]', m)?.focus({ preventScroll: true });
  if (S.data.ahead) return;       // the sites' verdicts are for tonight
  let c = null; try { c = await compare(); } catch {}
  if (!m.hidden) { const f = document.activeElement?.dataset?.s; draw(c); if (f) $(`[data-s="${f}"]`, m)?.focus({ preventScroll: true }); }
}
$('#site-btn').onclick = () => $('#site-menu').hidden ? openMenu() : closeMenu();
$('#site-menu').onclick = async e => { if (e.target.closest('[data-new]')) return addSite(); if (e.target.closest('[data-newrig]')) return addRig(); const rb = e.target.closest('[data-g]'); if (rb) { closeMenu(true); return siteCtx.useRig(rb.dataset.g); } if (e.target.closest('a')) return closeMenu(); const b = e.target.closest('[data-s]'); if (b) { closeMenu(true); if (await useSite(b.dataset.s)) await swap(VIEWS[S.tab]); } };
document.addEventListener('pointerdown', e => { if (!e.target.closest('.site-pick')) closeMenu(); });
addEventListener('keydown', e => { const m = $('#site-menu'); if (m.hidden) return; if (e.key === 'Escape') closeMenu(true); const l = $$('button,a', m), i = l.indexOf(document.activeElement), d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (d) { e.preventDefault(); l.at((i + d + l.length) % l.length).focus(); } });
async function useSite(id) { if (id === S.site) return true; const old = S.site; S.site = id; $('#site-now').textContent = shortName(S.data.sites.find(x => x.id === id)?.name || ''); try { await load(); store.set('site', S.site); return true; } catch (x) { S.site = old; renderSites(); toast(x.message); return false; } }
const VIEWS = { tonight: renderTonight, outlook: renderOutlook, log: renderLog, settings: renderSettings, targets: renderTargets, compare: renderCompare };
const spinner = '<div class="loading"><div><svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="13" class="b-ring"/><circle cx="16" cy="3" r="2" class="b-dot"/></svg>Working out tonight</div></div>';
async function swap(fn) { view.style.transition = 'none'; await fn(); if (!calm) view.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.22,.9,.28,1)' }); }
async function route() {
  const tab = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'tonight'; if (tab === S.tab) return; S.tab = tab; closeSheet(true); closeMenu(); play(false);
  if (tab !== 'tonight') { S.dome?.destroy(); S.dome = null; }
  $$('.tabs a').forEach(a => { const on = a.hash === '#' + tab; a.classList.toggle('on', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
  if (!S.data) view.innerHTML = spinner; view.scrollTop = 0;
  try { if (!S.data || (S.stale && tab === 'tonight')) { await load(); S.stale = false; } if (S.tab === tab) await swap(VIEWS[tab]); }
  catch (e) { view.innerHTML = `<div class="page"><h1>Could not load</h1><p>${esc(e.message)}. Check that the NAS is reachable.</p><button class="btn main" id="retry">Try again</button></div>`; $('#retry').onclick = () => { S.tab = ''; route(); }; }
}
addEventListener('hashchange', route);
const setRed = on => { document.documentElement.classList.toggle('redmode', on); $('#red').setAttribute('aria-pressed', on); $('meta[name=theme-color]').content = on ? '#000000' : '#06090f'; store.set('red', on ? '1' : ''); };
$('#red').onclick = () => setRed($('#red').getAttribute('aria-pressed') !== 'true'); setRed(!!store.get('red'));
document.addEventListener('visibilitychange', async () => { if (!document.hidden && S.data && Date.now() - S.loaded > 15 * 60e3 && !openId && S.tab === 'tonight') { try { await load(); renderTonight(); } catch {} } });
/* Hour labels and the picture on the selected target depend on the layout */
for (const q of [stacked, matchMedia('(max-width:940px)')]) q.addEventListener('change', () => { if (S.data && S.tab === 'tonight') renderTonight(); });
let rw = innerWidth; addEventListener('resize', () => { if (innerWidth === rw) return; rw = innerWidth; const t = openId && S.data.targets.find(t => t.id === openId); if (t) drawAlt(t); });
/* Browsers built on Chrome can install from a button. Others only do it from their own menu. */
let installer = null;
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
function renderInstall() {
  const el = $('#install'); if (!el) return; el.hidden = installed;
  el.innerHTML = `<h2>Install as an app</h2>${installer ? '<p>Nightwatch gets its own icon and opens without the browser bars.</p><button class="btn main">Install</button>'
    : isSecureContext ? '<p>Open your browser menu and choose Install, Add app to Home screen or Add to Home Screen. On an iPhone it is under Share. Nightwatch then gets its own icon and opens without the browser bars.</p>'
    : '<p>Open Nightwatch at its https address first. Browsers only install apps from a secure address.</p>'}`;
  if (installer) $('button', el).onclick = async () => { const p = installer; installer = null; p.prompt(); await p.userChoice; renderInstall(); };
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; renderInstall(); });
addEventListener('appinstalled', () => { installer = null; toast('Installed'); renderInstall(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
route();
