import { Dome } from './dome.js';
import { siteSheet, siteList, compareHTML } from './sites.js';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const view = $('#view'), sheet = $('#sheet'), app = $('#app');
const store = { get(k) { try { return localStorage.getItem(k) } catch { return null } }, set(k, v) { try { localStorage.setItem(k, v) } catch {} } };
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const S = { data: null, site: store.get('site'), filter: 'any', kind: '', q: '', gems: false, shown: 14, dome: null, tab: '' };

async function api(path, method = 'GET', body) {
  const r = await fetch(path, { method, headers: method === 'GET' ? {} : { 'content-type': 'application/json', 'x-nightwatch': '1' }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) {
    let d; try { d = (await r.json()).detail } catch {}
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
const kindName = k => ({ snr: 'supernova remnant', reflection: 'reflection nebula', emission: 'emission nebula', planetary: 'planetary nebula', dark: 'dark nebula', globular: 'globular cluster' })[k] || k;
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
const pic = (t, v, W, Hh) => `<div class="ph">${stand(t, W, Hh)}</div><img alt="" loading="lazy" decoding="async" src="api/img/${t.id}?view=${v}">`;
function wirePics(root) { $$('.pic img, .frame img', root).forEach(i => { const ok = () => i.naturalWidth && i.classList.add('in'); i.complete ? ok() : i.addEventListener('load', ok); i.addEventListener('error', () => i.remove()); }); }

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
  return `<svg class="wx" viewBox="0 0 24 24" ${label ? `role="img" aria-label="${label}"` : 'aria-hidden="true"'}>${art}</svg>`;
}

/* Tonight */
const span = () => [S.data.events.sunset ?? S.data.t0 + 6 * 3600, S.data.events.sunrise ?? S.data.t0 + 18 * 3600];
function verdictText(d) {
  const v = d.verdict, e = d.events, b = [];
  if (v.status === 'unknown') b.push('The forecast could not be loaded, so rankings assume a clear sky.');
  else if (v.status === 'none') b.push('The Sun never gets far enough down tonight.');
  else {
    b.push(v.block && v.longest >= 1 ? `Best clear stretch runs ${hr(v.block[0])} to ${hr(v.block[1])}, with ${v.cloud}% average cloud after dark.` : `Cloud averages ${v.cloud}% after dark.`);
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
const needs = t => t.need == null ? 'not up tonight' : t.logged ? `${H(t.logged)} logged, ${H(t.need)} goal` : `${t.clear_hours != null ? H(t.clear_hours) + ' clear' : H(t.hours) + ' up'}, needs ${H(t.need)}`;
function matches() {
  const q = S.q.trim().toLowerCase().replace(/\s+/g, '');
  return S.data.targets.filter(t => (q || (t.score > 0 && t.hours > 0 && t.flag !== 'hidden')) && (S.filter === 'any' || (S.filter === 'dual') === t.dual)
    && (!S.kind || (S.kind === 'cluster' ? /cluster|globular/.test(t.kind) : S.kind === 'nebula' ? /emission|snr|planetary/.test(t.kind) : S.kind === 'dust' ? /reflection|dark/.test(t.kind) : t.kind === S.kind))
    && (!S.gems || !t.show) && (!q || (t.ref + t.name + t.kind).toLowerCase().replace(/\s+/g, '').includes(q)));
}
const rowHTML = (t, i) => `<button class="row in" style="--i:${Math.min(i, 14)}" data-id="${t.id}"><div class="pic">${pic(t, 'thumb', 60, 60)}</div>
 <div><h3>${esc(t.name)}</h3><div class="meta num">${band(t)}<span>${needs(t)}${t.ref && t.ref !== t.name ? ', ' + esc(t.ref) : ''}</span></div><div class="why">${esc(t.why.join(', ') || kindName(t.kind))}</div></div>
 ${spark(t, S.data)}<div class="score num" title="Score out of 100">${Math.round(t.score)}</div></button>`;
function renderList() {
  const all = matches(), box = $('#list'), plain = !S.q && all.length;
  const hero = plain ? all[0] : null, rest = hero ? all.slice(1) : all;
  $('#hero').innerHTML = hero ? `<button class="hero" data-id="${hero.id}"><div class="pic">${pic(hero, 'frame', 120, 66)}</div><div class="shade"></div><div class="cap"><h2>${esc(hero.name)}</h2><p class="num">${band(hero)} ${esc(hero.filter)}, ${hr(hero.start)} to ${hr(hero.end)}. ${needs(hero)}.</p></div></button>` : '';
  box.innerHTML = rest.slice(0, S.shown).map(rowHTML).join('') || (hero ? '' : `<p class="empty">Nothing matches. Clear the search or pick a different filter.</p>`);
  $('#more').hidden = rest.length <= S.shown;
  $('#more').textContent = `Show ${Math.min(20, rest.length - S.shown)} more of ${rest.length - S.shown}`;
  wirePics($('.rest'));
  S.dome?.setTargets(all.slice(0, 24));
}
function timeline(d) {
  const [a, b] = span(), X = t => (t - a) / (b - a) * 1000, tr = d.track, w = d.weather.hours;
  const col = s => s < -18 ? '#0b1220' : s < -12 ? '#14243d' : s < -6 ? '#24426a' : s < 0 ? '#5a6d92' : '#c99b76';
  let stops = ''; for (let i = 0; i <= 24; i++) { const t = a + (b - a) * i / 24, j = Math.min(tr.sun.length - 1, Math.max(0, Math.round((t - tr.unix[0]) / 1800))); stops += `<stop offset="${i / 24}" stop-color="${col(tr.sun[j])}"/>`; }
  const mp = tr.unix.map((t, i) => [X(t), 54 - Math.max(0, tr.moon[i]) / 90 * 50]).filter(p => p[0] > -60 && p[0] < 1060);
  const cl = w.map(h => { const x = X(h.t - 1800), v = h.cloud / 100; return v < .05 ? '' : `<rect x="${x + 1}" y="0" width="${3600 / (b - a) * 1000 - 2}" height="${v * 54}" fill="#b9c6d6" opacity="${.14 + v * .4}"/>`; }).join('');
  let hours = ''; const h0 = Math.ceil(a / 3600) * 3600, step = innerWidth < 940 ? 3 : 2;
  for (let t = h0, i = 0; t < b; t += 3600 * step) { const x = X(t) / 10; if (x > 3 && x < 97) hours += `<span style="left:${x}%">${hr(t)}</span>`; }
  const wx = w.map(h => {
    const x = X(h.t) / 10; if (x < 2 || x > 98) return '';
    const full = (h.t - h0) % (3600 * step) === 0 && x > 3 && x < 97;
    return `<div data-t="${h.t}" style="left:${x}%">${wxSVG(wxKind(h))}${full ? `<b>${F(h.temp).slice(0, -1)}</b><small class="${h.gust > d.gear.gust_limit ? 'gusty' : ''}">${mph(h.wind)}</small>` : ''}</div>`;
  }).join('');
  const seq = d.sequence.map(s => { const t = d.targets.find(x => x.id === s.id), l = X(s.start) / 10; return `<button data-id="${s.id}" title="${esc(t.name)}, ${clock(s.start)} to ${clock(s.end)}" style="left:${l}%;width:calc(${X(s.end) / 10 - l}% - 2px)">${esc(t.name)}</button>`; }).join('');
  return `<div class="tl-track"><svg viewBox="0 0 1000 54" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="tl">${stops}</linearGradient></defs><rect width="1000" height="54" fill="url(#tl)"/><polygon points="${mp.length ? `${mp[0][0]},54 ${mp.map(p => p.map(n => n.toFixed(1)).join()).join(' ')} ${mp.at(-1)[0]},54` : ''}" fill="#f2c879" opacity=".2"/><polyline points="${mp.map(p => p.map(n => n.toFixed(1)).join()).join(' ')}" fill="none" stroke="#f2c879" stroke-width="1.5" vector-effect="non-scaling-stroke"/>${cl}</svg></div>
  <input type="range" id="scrub" min="${Math.floor(a)}" max="${Math.ceil(b)}" step="60" title="" aria-label="Time of night"><div class="tl-head"></div><div class="tl-hours num">${hours}</div>${wx ? `<div class="tl-wx num" aria-hidden="true">${wx}</div>` : ''}
  ${seq ? `<div class="tl-seq">${seq}</div><p class="tl-cap">Suggested run for the night. Gold line is the Moon's height${w.length ? ', gray bars are cloud, red wind means gusts over your limit' : ''}.</p>` : ''}`;
}
const PLAY = '<svg viewBox="0 0 20 20"><path d="M5 3.2v13.6L16.5 10z"/></svg>', PAUSE = '<svg viewBox="0 0 20 20"><path d="M4.5 3h4v14h-4zM11.5 3h4v14h-4z"/></svg>';
function setTime(u, instant) {
  const [a, b] = span(); S.t = u = Math.min(b, Math.max(a, u));
  const s = $('#scrub'); if (!s) return;
  s.value = u; s.setAttribute('aria-valuetext', clock(u)); $('.tl-head').style.left = `${(u - a) / (b - a) * 100}%`; $('.clock time').textContent = clock(u);
  const near = (l, gap) => l.length ? l.reduce((m, h) => Math.abs(h.t - u) < Math.abs(m.t - u) ? h : m) : null;
  const h = near(S.data.weather.hours), k = near(S.data.weather.sky), sun = S.data.track.sun[Math.round((u - S.data.track.unix[0]) / 1800)];
  const phase = sun < -18 ? 'Fully dark' : sun < -12 ? 'Nearly dark' : 'Twilight', see = k?.seeing ? `, ${k.seeing <= 3 ? 'good' : k.seeing <= 5 ? 'average' : 'poor'} seeing` : '', tr = k?.transparency ? `, ${k.transparency <= 3 ? 'good' : k.transparency <= 5 ? 'average' : 'poor'} transparency` : '';
  const kind = h && wxKind(h), now = $('.now-wx');
  if (now.dataset.k !== (kind || '')) { now.dataset.k = kind || ''; now.innerHTML = kind ? wxSVG(kind, WX[kind]) : ''; }
  $$('.tl-wx > div').forEach(x => x.classList.toggle('on', !!h && +x.dataset.t === h.t));
  $('.cond').innerHTML = h ? `${/fog|rain|snow|storm/.test(kind) ? WX[kind] + ', ' : ''}${h.cloud}% cloud, ${F(h.temp)}, wind ${mph(h.wind)}<br>${phase}${see}${tr}` : phase;
  S.dome?.setTime(u, instant);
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
function renderTonight() {
  const d = S.data, e = d.events, keep = view.scrollTop, was = S.t, again = !!$('.tonight');
  const next = e.moonrise && e.moonrise > e.sunset && e.moonrise < e.sunrise ? `rises ${hr(e.moonrise)}` : e.moonset && e.moonset > e.sunset && e.moonset < e.sunrise ? `sets ${hr(e.moonset)}` : e.illum > .5 ? 'up all night' : 'stays down';
  play(false); S.dome?.destroy(); S.dome = null;
  view.innerHTML = `<div class="tonight"><section class="stage" aria-label="Sky tonight"><div class="dome"><canvas role="img" aria-label="Map of the sky overhead showing suggested targets. The same targets are in the list."></canvas></div>
   <div class="clock"><button class="play" aria-label="Play the night">${PLAY}</button><time class="num"></time><div class="now"><div class="now-wx"></div><div class="cond num"></div></div></div><div class="timeline">${timeline(d)}</div></section>
   <section class="side"><div class="verdict"><h1><i class="state ${d.verdict.status}"></i>${esc(d.verdict.title)}</h1><p>${esc(verdictText(d))}</p>
   <dl class="facts num"><div><dt>Dark from</dt><dd>${hr(e.dark_start)}</dd></div><div><dt>Until</dt><dd>${hr(e.dark_end)}</dd></div><div><dt>Moon ${next}</dt><dd>${Math.round(e.illum * 100)}%</dd></div><div><dt>Clear</dt><dd>${d.verdict.clear_hours == null ? 'n/a' : H(d.verdict.clear_hours)}</dd></div></dl></div>
   <div class="rest"><div id="hero"></div><div class="filters"><div class="seg" id="ff" role="group" aria-label="Filter in use">${[['any', 'Any'], ['dual', d.gear.dual_name], ['none', 'No filter']].map(([v, l]) => `<button data-v="${v}" aria-pressed="${S.filter === v}">${esc(l)}</button>`).join('')}</div>
   <select id="kind" aria-label="Kind of target">${[['', 'All kinds'], ['nebula', 'Nebulae'], ['galaxy', 'Galaxies'], ['cluster', 'Clusters'], ['dust', 'Dust']].map(([v, l]) => `<option value="${v}" ${S.kind === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
   <button class="btn ${S.gems ? 'on' : ''}" id="gems" aria-pressed="${S.gems}">Hidden gems</button><input type="search" id="q" placeholder="Search all ${d.targets.length}" value="${esc(S.q)}" aria-label="Search targets"></div>
   <div class="list" id="list"></div><button class="more" id="more"></button></div></section></div>`;
  S.dome = new Dome($('.dome canvas'), d, id => openTarget(id), calm);
  renderList();
  $('#scrub').addEventListener('input', ev => { play(false); setTime(+ev.target.value, true); });
  $('.play').onclick = () => play(!playing);
  $('#ff').onclick = ev => { const b = ev.target.closest('button'); if (!b) return; S.filter = b.dataset.v; $$('#ff button').forEach(x => x.setAttribute('aria-pressed', x === b)); S.shown = 14; renderList(); };
  $('#kind').onchange = ev => { S.kind = ev.target.value; renderList(); };
  $('#gems').onclick = ev => { S.gems = !S.gems; ev.currentTarget.classList.toggle('on', S.gems); ev.currentTarget.setAttribute('aria-pressed', S.gems); renderList(); };
  let qt; $('#q').oninput = ev => { S.q = ev.target.value; clearTimeout(qt); qt = setTimeout(renderList, 140); };
  $('#more').onclick = () => { S.shown += 20; renderList(); };
  const now = Date.now() / 1000, [a, b] = span();
  if (again && was) { setTime(was, true); view.scrollTop = keep; }
  else { const goal = now > a && now < b ? now : d.sequence[0] ? Math.min(d.sequence[0].start + 5400, b) : (a + b) / 2; if (!calm) S.dome.setTime(goal - 2.4 * 3600, true); setTime(goal, calm); }
}
view.addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (b) openTarget(b.dataset.id); });

/* Target sheet */
let lastFocus, openId = null, guard = null;
/* A guard may return false once to protect unsaved input */
function closeSheet(force) { if (!openId || (force !== true && guard && !guard())) return; openId = guard = null; closeMenu(); app.classList.remove('sheet-open'); sheet.inert = true; sheet.style.transform = ''; S.dome?.select(null); lastFocus?.focus?.({ preventScroll: true }); }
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
  const d = S.data, o = d.optics, tall = t.h > t.w, W = tall ? o.fov_h : o.fov_w, Hh = tall ? o.fov_w : o.fov_h, P = t.frame.panels;
  const refs = d.sites.map(s => [s.name, t.ref_hours[s.id]]).sort((a, b) => a[1] - b[1]).slice(0, 8), mx = Math.max(...refs.map(r => Math.min(r[1], 400)));
  // Until mid afternoon, a new log entry is most likely about last night
  const lastNight = new Date(Date.now() - 15 * 3600e3).toLocaleDateString('en-CA', { timeZone: tz() });
  const pa = t.pa != null && t.w !== t.h && !tall ? ` Long axis is at position angle ${Math.round(t.pa)}°.` : '';
  sheet.innerHTML = `<div class="grab"></div><button class="close" aria-label="Close"><svg viewBox="0 0 18 18"><path d="M3 3l12 12M15 3L3 15"/></svg></button>
  <div class="frame" style="--ar:${(W / Hh).toFixed(3)}">${pic(t, 'frame', 150, Math.round(150 * Hh / W))}<svg class="outline" viewBox="0 0 ${W} ${Hh}" aria-hidden="true"><ellipse cx="${W / 2}" cy="${Hh / 2}" rx="${t.w / 2}" ry="${t.h / 2}" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="1" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/></svg><span class="tag num">Your frame: ${(W / 60).toFixed(1)}° x ${(Hh / 60).toFixed(1)}°</span></div>
  <div class="body"><h2 id="sheet-title">${esc(t.name)}</h2><p class="sub num">${t.ref && t.ref !== t.name ? esc(t.ref) + ', ' : ''}${kindName(t.kind)}, ${t.w}′ x ${t.h}′${t.mag ? `, mag ${t.mag}` : ''}</p>
  <div class="acts">${[['favorite', 'Favorite'], ['done', 'Done'], ['hidden', 'Hide']].map(([f, l]) => `<button class="btn ${t.flag === f ? 'on' : ''}" data-flag="${f}" aria-pressed="${t.flag === f}">${l}</button>`).join('')}<button class="btn" id="copy">Copy coordinates</button></div>
  ${t.note ? `<p class="note">${esc(t.note)}.</p>` : ''}${t.why.length ? `<p class="note">Tonight: ${esc(t.why.join(', '))}.</p>` : ''}
  <dl class="facts num"><div><dt>Shoot with</dt><dd>${esc(t.filter)}</dd></div><div><dt>Up tonight${t.clear_hours != null ? ', clear' : ''}</dt><dd>${H(t.hours)}${t.clear_hours != null ? ', ' + H(t.clear_hours) : ''}</dd></div><div><dt>Hours to goal</dt><dd>${H(t.need)}</dd></div>
  <div><dt>Peak height</dt><dd>${t.peak_alt}°</dd></div><div><dt>Meridian flip</dt><dd>${t.transit ? clock(t.transit) : 'none'}</dd></div><div><dt>Moon distance</dt><dd>${t.moon_sep == null ? 'n/a' : t.moon_sep + '°'}</dd></div></dl>
  <h3>Height through the night</h3><div class="chart" id="alt"></div>
  <h3>Hours to goal, high up with no Moon</h3><div class="cmp num">${refs.map(r => `<span>${esc(r[0])}</span><div><div class="bar" style="width:${Math.min(r[1], 400) / mx * 100}%"></div></div><b>${H(r[1])}</b>`).join('')}</div>
  ${t.dual && t.need_o3 && t.need_ha && t.ha ? `<p class="note num">Tonight, Ha needs about ${H(t.need_ha)} and OIII about ${H(t.need_o3)}.</p>` : ''}<p class="note">Estimates are good to about a factor of two.</p>
  <h3>Usable hours per night by month</h3><div class="months num" id="months"></div>
  <h3>Framing</h3><p class="note" style="margin-top:0">${P[0] * P[1] > 1 ? `Plan a ${P[0]} by ${P[1]} mosaic to cover all of it.` : `Covers ${Math.round(t.frame.fill * 100)}% of the frame in its tightest direction.`}${tall ? ' Turn the camera to portrait.' : ''}${pa}</p>
  <h3>Log imaging time</h3><form class="grid" id="logf"><label class="field">Night of<input type="date" name="day" value="${lastNight}" required></label><label class="field">Hours<input type="number" name="hours" min="0.1" max="24" step="any" inputmode="decimal" required></label>
  <label class="field wide">Filter<select name="filter"><option>${esc(t.filter)}</option><option>${t.dual ? 'No filter' : esc(d.gear.dual_name)}</option></select></label><label class="field wide">Notes<input name="notes" maxlength="1000"></label><button class="btn main wide">Save to log</button></form></div>`;
  wirePics(sheet); drawAlt(t);
  $$('[data-flag]', sheet).forEach(b => b.onclick = async () => { const f = t.flag === b.dataset.flag ? null : b.dataset.flag; try { await api(`api/target/${t.id}/flag`, 'PUT', { flag: f }); toast(f ? ({ favorite: 'Added to favorites', done: 'Marked done', hidden: 'Hidden from suggestions' })[f] : 'Cleared'); await load(); refreshOpen(t.id); } catch (e) { toast(e.message); } });
  $('#copy').onclick = async () => { const s = `${hms(t.ra)}, ${dms(t.dec)}`; try { await navigator.clipboard.writeText(s); toast(`Copied ${s}`); } catch { toast(s); } };
  $('#logf').onsubmit = async e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); try { await api('api/log', 'POST', { ...f, hours: +f.hours, target: t.id, site: d.site.name }); toast('Saved to log'); await load(); refreshOpen(t.id); } catch (x) { toast(x.message); } };
  api(`api/target/${t.id}/months?site=${d.site.id}`).then(r => { const el = $('#months'); if (!el || openId !== t.id) return; const m = Math.max(...r.months, 1), n = +d.day.slice(5, 7) - 1; el.innerHTML = r.months.map((v, i) => `<div class="${i === n ? 'now' : ''}" title="${v} h"><div class="m"><i style="height:${v / m * 100}%"></i></div>${'JFMAMJJASOND'[i]}<br>${Math.round(v)}</div>`).join(''); }).catch(() => {});
}
function refreshOpen(id) { if (S.tab === 'tonight') { renderTonight(); } if (openId === id) { const y = sheet.scrollTop; renderSheet(S.data.targets.find(x => x.id === id)); $('.close', sheet).onclick = () => closeSheet(); dragClose(); sheet.scrollTop = y; S.dome?.select(id); } }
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
  if (!openId) return; if (e.key === 'Escape') closeSheet();
  if (e.key === 'Tab') { const f = $$('button,input,select,summary,[tabindex="0"]', sheet).filter(x => x.offsetParent !== null || x.tagName === 'svg'), i = f.indexOf(document.activeElement); if (e.shiftKey ? i <= 0 : i === f.length - 1) { e.preventDefault(); f.at(e.shiftKey ? -1 : 0).focus(); } }
});

/* Outlook */
async function renderOutlook() {
  const d = await api(`api/outlook${S.site ? `?site=${encodeURIComponent(S.site)}` : ''}`); if (S.tab !== 'outlook') return;
  const pickB = (t, l, dual) => t ? `<button data-night="${t.id}">${band({ dual })}<b>${esc(t.name)}</b><span>${esc(l)}, score ${Math.round(t.score)}</span></button>` : '<span></span>';
  view.innerHTML = `<div class="page"><h1>Next ten nights</h1><p>${esc(d.site.name)}. Scores assume clear sky, so you can weigh the forecast yourself.</p>${d.nights.map((n, i) => {
    const v = n.verdict, dt = new Date(n.day + 'T12:00:00Z'), f = o => dt.toLocaleDateString('en-US', { timeZone: 'UTC', ...o });
    return `<div class="night"><div class="d"><b>${i ? f({ weekday: 'long' }) : 'Tonight'}</b>${f({ month: 'short', day: 'numeric' })}</div>${moonSVG(n.events.illum, n.events.waxing)}<div class="x"><b><i class="state ${v.status}"></i>${v.cloud == null ? 'No forecast yet' : `${v.cloud}% cloud`}</b>${n.events.dark_hours} h dark, ${n.events.moonless_hours} h without Moon</div>${pickB(n.top.dual, d.gear.dual_name, true)}${pickB(n.top.broad, 'No filter', false)}</div>`; }).join('')}</div>`;
  $$('[data-night]').forEach(b => b.onclick = () => openTarget(b.dataset.night));
}
/* Log */
async function renderLog() {
  const [rows] = await Promise.all([api('api/log'), S.data ? 0 : load()]); if (S.tab !== 'log') return;
  const sum = {}; rows.forEach(r => { (sum[r.target] ??= { name: r.name, id: r.target, h: 0 }).h += r.hours; });
  const proj = Object.values(sum).map(p => ({ ...p, t: S.data.targets.find(t => t.id === p.id) })).filter(p => p.t).sort((a, b) => b.h - a.h);
  view.innerHTML = `<div class="page"><h1>Imaging log</h1><p>${rows.length ? `${H(rows.reduce((a, r) => a + r.hours, 0))} across ${proj.length} ${proj.length === 1 ? 'target' : 'targets'}. Goals are for ${esc(S.data.site.name)}.` : 'Nothing logged yet. Open a target and save the hours you captured. Unfinished projects then move up the nightly list.'}</p>
  <div class="projects">${proj.map(p => { const g = p.t.ref_hours[S.data.site.id]; return `<button class="proj" data-id="${p.id}"><b>${esc(p.name)}</b><span class="num">${H(p.h)} of ${H(g)}</span><span class="meter"><i style="width:${Math.min(100, p.h / g * 100)}%"></i></span></button>`; }).join('')}</div>
  ${rows.length ? `<table class="num"><tr><th>Night</th><th>Target</th><th>Hours</th><th>Filter</th><th></th></tr>${rows.map(r => `<tr><td>${esc(r.day)}</td><td>${esc(r.name)}${r.notes ? `<br><small style="color:var(--dim)">${esc(r.notes)}</small>` : ''}</td><td>${r.hours}</td><td>${esc(r.filter)}</td><td><button data-del="${r.id}" style="color:var(--dim)">Delete</button></td></tr>`).join('')}</table>` : ''}</div>`;
  $$('[data-del]').forEach(b => b.onclick = async () => { if (b.textContent === 'Delete') { b.textContent = 'Confirm'; b.style.color = 'var(--no)'; setTimeout(() => { b.textContent = 'Delete'; b.style.color = 'var(--dim)'; }, 3000); return; } try { await api(`api/log/${b.dataset.del}`, 'DELETE'); await load(); renderLog(); } catch (e) { toast(e.message); } });
}
/* Sites */
const siteCtx = {
  $, $$, esc, api, toast, sheet, showSheet, closeSheet, hours: H,
  async saved(message, siteId) {
    if (siteId) S.site = siteId;
    closeSheet(true); compareCache = {}; await load(); store.set('site', S.site); toast(message);
    await swap(VIEWS[S.tab]);
  }
};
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
  const N = (l, k, v) => `<label class="field">${l}<input type="number" step="any" data-k="${k}" value="${v ?? ''}" required></label>`, G = s.gear;
  view.innerHTML = `<div class="page"><h1>Settings</h1><p>Every estimate comes from these numbers.</p>
  <section class="block"><h2>Sites</h2><div id="sitelist"></div></section>
  <section class="block"><h2>Gear</h2><form id="setf"><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px"><label class="field wide">Name<input data-k="name" value="${esc(G.name)}" maxlength="80"></label>
  ${N('Aperture, mm', 'aperture', G.aperture)}${N('Focal length, mm', 'focal', G.focal)}${N('Pixel size, µm', 'pixel', G.pixel)}${N('Pixels wide', 'px_w', G.px_w)}${N('Pixels high', 'px_h', G.px_h)}${N('Read noise, e', 'read_noise', G.read_noise)}${N('Sub length without filter, s', 'sub_broadband', G.sub_broadband)}${N('Sub length with filter, s', 'sub_dual', G.sub_dual)}<label class="field">Dual band filter<input data-k="dual_name" value="${esc(G.dual_name)}" maxlength="40"></label>${N('Filter width, nm', 'dual_bw', G.dual_bw)}${N('Gust limit, km/h', 'gust_limit', G.gust_limit)}</div>
  <button class="btn main" style="width:100%;margin-top:18px">Save gear</button></form></section><p class="note" style="color:var(--faint);font-size:13.5px">Weather from Open-Meteo and 7Timer. Images from the Digitized Sky Survey via CDS. Maps from OpenStreetMap contributors. Catalog positions from OpenNGC (CC BY-SA 4.0) and Stellarium. Star map from d3-celestial.</p></div>`;
  siteList(siteCtx, $('#sitelist'), s, addSite);
  $('#setf').onsubmit = async e => { e.preventDefault(); try { const now = await api('api/settings'); $$('#setf [data-k]').forEach(i => now.gear[i.dataset.k] = i.type === 'number' ? +i.value : i.value); await api('api/settings', 'PUT', now); await siteCtx.saved('Gear saved'); } catch (x) { toast(x.message); } };
}
/* Shell */
async function load() { const r = await api(`api/tonight${S.site ? `?site=${encodeURIComponent(S.site)}` : ''}`).catch(e => { if (e.status === 404 && S.site) { S.site = null; return api('api/tonight'); } throw e; }); S.data = r; S.site = r.site.id; S.loaded = Date.now(); renderSites(); }
/* Site switcher */
const shortName = n => n.split(' (')[0];
function renderSites() { $('#site-now').textContent = shortName(S.data.site.name); $('#site-btn').hidden = false; }
function closeMenu(refocus) { const m = $('#site-menu'); if (m.hidden) return; m.hidden = true; $('#site-btn').setAttribute('aria-expanded', false); if (refocus) $('#site-btn').focus(); }
async function openMenu() {
  const m = $('#site-menu');
  const draw = c => { m.innerHTML = `<div class="opts">${S.data.sites.map(s => { const r = c?.sites.find(x => x.id === s.id), v = r?.verdict; return `<button data-s="${s.id}" aria-current="${s.id === S.site}"><i class="state ${v?.status || ''}"></i><span><b>${esc(s.name)}</b><small class="num">Bortle ${s.bortle}${v ? `, ${esc(v.title.toLowerCase())}${v.clear_hours != null ? `, ${H(v.clear_hours)} clear` : ''}` : c === null ? '' : ', checking tonight'}</small></span></button>`; }).join('')}</div><div class="foot"><a class="btn" href="#compare">Compare sites</a><button class="btn" data-new>Add site</button></div>`; };
  draw(); m.hidden = false; $('#site-btn').setAttribute('aria-expanded', true); $('[aria-current=true]', m)?.focus({ preventScroll: true });
  let c = null; try { c = await compare(); } catch {}
  if (!m.hidden) { const f = document.activeElement?.dataset?.s; draw(c); if (f) $(`[data-s="${f}"]`, m)?.focus({ preventScroll: true }); }
}
$('#site-btn').onclick = () => $('#site-menu').hidden ? openMenu() : closeMenu();
$('#site-menu').onclick = async e => { if (e.target.closest('[data-new]')) return addSite(); if (e.target.closest('a')) return closeMenu(); const b = e.target.closest('[data-s]'); if (b) { closeMenu(true); if (await useSite(b.dataset.s)) await swap(VIEWS[S.tab]); } };
document.addEventListener('pointerdown', e => { if (!e.target.closest('.site-pick')) closeMenu(); });
addEventListener('keydown', e => { const m = $('#site-menu'); if (m.hidden) return; if (e.key === 'Escape') closeMenu(true); const l = $$('button,a', m), i = l.indexOf(document.activeElement), d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (d) { e.preventDefault(); l.at((i + d + l.length) % l.length).focus(); } });
async function useSite(id) { if (id === S.site) return true; const old = S.site; S.site = id; $('#site-now').textContent = shortName(S.data.sites.find(x => x.id === id)?.name || ''); try { await load(); store.set('site', S.site); return true; } catch (x) { S.site = old; renderSites(); toast(x.message); return false; } }
const VIEWS = { tonight: renderTonight, outlook: renderOutlook, log: renderLog, settings: renderSettings, compare: renderCompare };
const spinner = '<div class="loading"><div><svg viewBox="0 0 32 32"><circle cx="16" cy="16" r="13" class="b-ring"/><circle cx="16" cy="3" r="2" class="b-dot"/></svg>Working out tonight</div></div>';
async function swap(fn) { view.style.transition = 'none'; await fn(); if (!calm) view.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.22,.9,.28,1)' }); }
async function route() {
  const tab = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'tonight'; if (tab === S.tab) return; S.tab = tab; closeSheet(true); closeMenu(); play(false);
  if (tab !== 'tonight') { S.dome?.destroy(); S.dome = null; }
  $$('.tabs a').forEach(a => { const on = a.hash === '#' + tab; a.classList.toggle('on', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
  if (!S.data) view.innerHTML = spinner; view.scrollTop = 0;
  try { if (!S.data) await load(); if (S.tab === tab) await swap(VIEWS[tab]); }
  catch (e) { view.innerHTML = `<div class="page"><h1>Could not load</h1><p>${esc(e.message)}. Check that the NAS is reachable.</p><button class="btn main" id="retry">Try again</button></div>`; $('#retry').onclick = () => { S.tab = ''; route(); }; }
}
addEventListener('hashchange', route);
const setRed = on => { document.documentElement.classList.toggle('redmode', on); $('#red').setAttribute('aria-pressed', on); $('meta[name=theme-color]').content = on ? '#000000' : '#06090f'; store.set('red', on ? '1' : ''); };
$('#red').onclick = () => setRed($('#red').getAttribute('aria-pressed') !== 'true'); setRed(!!store.get('red'));
document.addEventListener('visibilitychange', async () => { if (!document.hidden && S.data && Date.now() - S.loaded > 15 * 60e3 && !openId && S.tab === 'tonight') { try { await load(); renderTonight(); } catch {} } });
let rw = innerWidth; addEventListener('resize', () => { if (innerWidth === rw) return; rw = innerWidth; const t = openId && S.data.targets.find(t => t.id === openId); if (t) drawAlt(t); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
route();
