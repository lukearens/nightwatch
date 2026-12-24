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
async function load() {
  try { const r = await fetch('api/public/tonight'); if (!r.ok) throw 0; draw(await r.json()); }
  catch { if (main.querySelector('.wait')) main.innerHTML = '<p class="wait">Tonight could not be loaded. Try again in a minute.</p>'; }
}
load();
/* Back on the home network, the same address opens the full app */
document.addEventListener('visibilitychange', async () => { if (document.hidden) return; try { if (!location.pathname.endsWith('public.html') && (await (await fetch('api/access')).json()).view === 'home') location.reload(); else load(); } catch {} });
