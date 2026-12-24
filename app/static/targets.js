import { title, fullName } from './names.js';
/* The whole catalog, and the ones you want to shoot */
const M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const SEASONS = [['winter', 'Winter', [11, 0, 1]], ['spring', 'Spring', [2, 3, 4]], ['summer', 'Summer', [5, 6, 7]], ['fall', 'Fall', [8, 9, 10]]];
const st = { season: '', mode: null, q: '', kind: '', sort: 'score', shown: 40, swap: false };

/* Best months have at least 70% of the peak month's usable hours. Five usable hours is well placed in any month. */
export function season(v, now) {
  const mx = Math.max(...v); if (mx < 1) return { never: true, wait: 99, ok: [], text: 'Never high enough here' };
  const ok = v.map(x => x >= mx * .7); if (ok.every(Boolean)) return { now: true, wait: 0, ok, text: 'Good all year' };
  let wait = 0; while (!ok[(now + wait) % 12]) wait++;
  let a = (now + wait) % 12; while (ok[(a + 11) % 12]) a = (a + 11) % 12;
  let b = a; while (ok[(b + 1) % 12]) b = (b + 1) % 12;
  const s = i => M[i].slice(0, 3);
  const placed = !wait || v[now] >= 5;
  return { ok, now: placed, wait: placed ? 0 : wait, last: !wait && b === now, from: a, text: `Best ${a === b ? `in ${M[a]}` : `${s(a)} to ${s(b)}`}` };
}
const KINDS = { nebula: /emission|snr|planetary/, galaxy: /galaxy/, cluster: /cluster|globular/, dust: /reflection|dark/, wide: /milky way/ };

/* A season fits when two of its three months are among the best, or it holds the peak month */
export function inSeason(s, v, pick, south) {
  if (!pick) return true; if (s.never) return false; if (pick === 'now') return s.now;
  if (/^\d+$/.test(pick)) return s.ok[+pick];
  const m = SEASONS.find(x => x[0] === pick)[2].map(i => south ? (i + 6) % 12 : i); return m.filter(i => s.ok[i]).length >= 2 || m.includes(v.indexOf(Math.max(...v)));
}
export function targetsPage(ctx) {
  const { $, $$, esc, hours, band, dotKey, pic, wirePics, view, store, toast, data, seasons } = ctx, now = +data.day.slice(5, 7) - 1, site = data.site.id;
  const all = data.targets.map(t => ({ t, s: season(seasons[t.id], now), v: seasons[t.id] }));
  const mine = () => all.filter(x => x.t.flag === 'favorite');
  st.mode ??= store.get('tmode') || 'all';
  const row = ({ t, s, v }) => { const mx = Math.max(...v, 1), goal = t.ref_hours[site];
    return `<div class="trow" data-row="${t.id}"><button class="row" data-id="${t.id}"><div class="pic">${pic(t, 'thumb', 60, 60)}</div><div><h3>${title(t)}</h3><div class="meta num">${band(t)}<span>${s.text}</span></div><div class="why num">${t.flag === 'done' ? 'Done, ' : t.flag === 'hidden' ? 'Hidden, ' : ''}${s.never ? ctx.kindName(t.kind) : t.logged ? `${hours(t.logged)} of ${hours(goal)} logged` : `needs about ${hours(goal)} at this site`}${s.last ? ', last good month' : ''}</div></div>
    <div class="ticks" aria-hidden="true">${v.map((x, i) => `<i class="${i === now ? 'now' : ''}" style="height:${x / mx * 100}%"></i>`).join('')}</div></button>
    <button class="pick" data-pick="${t.id}" aria-pressed="${t.flag === 'favorite'}" aria-label="${esc(fullName(t))} on my list"><svg class="no" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg><svg class="yes" viewBox="0 0 24 24"><path d="m5 12.500 4.500 4.500L19 7.500"/></svg></button></div>`; };
  const group = (name, l) => l.length ? `<h2 class="group">${name}<small class="num">${l.length}</small></h2>${l.map(row).join('')}` : '';
  const by = { score: (a, b) => b.t.score - a.t.score, season: (a, b) => a.s.wait - b.s.wait || b.s.last - a.s.last || b.t.score - a.t.score, easy: (a, b) => a.t.ref_hours[site] - b.t.ref_hours[site] || b.t.score - a.t.score, name: (a, b) => a.t.name.localeCompare(b.t.name) };
  view.innerHTML = `<div class="page"><h1>Targets</h1><p id="tsum"></p><div class="tbar"><div class="seg" role="group" aria-label="Which targets"><button data-mode="mine">My list</button><button data-mode="all">All ${all.length}</button></div>
    <select id="tseason" aria-label="Season"><option value="">Any season</option><option value="now">Well placed now</option><optgroup label="Best in">${SEASONS.map(x => `<option value="${x[0]}">${x[1]}</option>`).join('')}</optgroup><optgroup label="Best in month">${M.map((m, i) => `<option value="${i}">${m}</option>`).join('')}</optgroup></select>
    <select id="tkind" aria-label="Kind of target">${[['', 'All kinds'], ['nebula', 'Nebulae'], ['galaxy', 'Galaxies'], ['cluster', 'Clusters'], ['dust', 'Dust'], ['wide', 'Milky Way']].map(([k, l]) => `<option value="${k}" ${st.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <select id="tsort" aria-label="Sort by">${[['score', 'Best tonight'], ['season', 'Next in season'], ['easy', 'Fewest hours'], ['name', 'Name']].map(([k, l]) => `<option value="${k}" ${st.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <input type="search" id="tq" placeholder="Name or number" aria-label="Search targets" value="${esc(st.q)}"></div>${dotKey()}<div id="tlist"></div></div>`;
  const summary = () => { if (!$('#tsum')) return; const m = mine(), n = m.filter(x => x.s.now).length; $('#tsum').textContent = m.length ? `${m.length} on your list, ${n} well placed now at ${data.site.name}.` : 'Tap the plus on anything you want to shoot. Your list is then sorted by season for you.'; };
  const draw = () => {
    const q = st.q.trim().toLowerCase().replace(/\s+/g, ''), fit = l => l.filter(({ t, s, v }) => inSeason(s, v, st.season, data.site.lat < 0) && (!st.kind || KINDS[st.kind].test(t.kind)) && (!q || (t.cat + ' ' + t.name + ctx.kindName(t.kind)).toLowerCase().replace(/\s+/g, '').includes(q))).sort(by[st.sort]);
    $$('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === st.mode)); summary();
    let h;
    if (st.mode === 'mine') {
      const l = fit(mine()), later = l.filter(x => !x.s.now && !x.s.never).sort((a, b) => st.sort === 'score' || st.sort === 'season' ? a.s.wait - b.s.wait : 0);
      const suits = x => x.t.fits_filter;
      h = group('Well placed now', l.filter(x => x.s.now && suits(x))) + group('Coming up', later.filter(suits)) + group('Needs a different filter', l.filter(x => !x.s.never && !suits(x))) + group('Not reachable from this site', l.filter(x => x.s.never)) + group('Done', fit(all.filter(x => x.t.flag === 'done')));
      if (!h) h = `<p class="empty">${mine().length ? 'Nothing on your list matches.' : 'Your list is empty. Switch to All and tap the plus on the ones you like.'}</p>`;
    } else { const every = fit([...all]), l = q || st.swap ? every : every.filter(x => x.t.fits_filter), left = every.length - l.length, off = every.filter(x => !x.t.fits_filter).length; const head = x => x.s.never ? 'Not reachable from this site' : x.s.now ? 'Well placed now' : `From ${M[(now + x.s.wait) % 12]}`; let last;
      h = `<p class="count num">${l.length} ${l.length === 1 ? 'target' : 'targets'}${off && !q ? `${left ? `, ${left} more need a different filter` : ''} <button class="link" id="tswap">${left ? 'Show them' : `Hide the ${off} that need a different filter`}</button>` : ''}</p>` + l.slice(0, st.shown).map(x => { const k = head(x), t = st.sort === 'season' && k !== last ? `<h2 class="group">${k}<small class="num">${l.filter(y => head(y) === k).length}</small></h2>` : ''; last = k; return t + row(x); }).join('') + (l.length > st.shown ? `<button class="more" id="tmore">Show ${Math.min(40, l.length - st.shown)} more of ${l.length - st.shown}</button>` : '') ; if (!l.length && !(off && !q)) h = '<p class="empty">Nothing matches. Try another season, kind or name.</p>'; }
    $('#tlist').innerHTML = h; wirePics($('#tlist'));
    if ($('#tswap')) $('#tswap').onclick = () => { st.swap = !st.swap; draw(); };
    if ($('#tmore')) $('#tmore').onclick = () => { st.shown += 40; draw(); };
  };
  $('#tlist').onclick = async e => {
    const b = e.target.closest('[data-pick]'); if (!b || b.disabled) return; const { t } = all.find(x => x.t.id === b.dataset.pick), on = t.flag !== 'favorite';
    b.disabled = true; b.setAttribute('aria-pressed', on);
    /* In My list a removed row stays put, so a slip can be undone with a second tap */
    try { await ctx.flag(t, on ? 'favorite' : null); summary(); toast(on ? 'Added to your list' : 'Removed from your list'); if (st.mode === 'mine' && b.isConnected) b.closest('.trow').style.opacity = on ? 1 : .45; }
    catch (x) { b.setAttribute('aria-pressed', !on); toast(x.message); } b.disabled = false;
  };
  $$('[data-mode]').forEach(b => b.onclick = () => { st.mode = b.dataset.mode; store.set('tmode', st.mode); draw(); });
  $('#tseason').value = st.season; $('#tseason').onchange = e => { st.season = e.target.value; st.shown = 40; draw(); };
  $('#tkind').onchange = e => { st.kind = e.target.value; draw(); }; $('#tsort').onchange = e => { st.sort = e.target.value; draw(); };
  let w; $('#tq').oninput = e => { st.q = e.target.value; clearTimeout(w); w = setTimeout(draw, 140); };
  draw();
}
