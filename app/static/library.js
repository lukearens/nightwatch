import { title, fullName } from './names.js';
/* Captured and applied time, read from the image folder or entered by hand */
const ago = u => { const m = Math.round((Date.now() / 1000 - u) / 60); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
const kept = v => v?.applied != null && v.captured ? Math.round(v.applied / v.captured * 100) : null;

export async function logPage(ctx) {
  const { $, $$, esc, api, toast, hours: H, view } = ctx, [rows, lib] = await Promise.all([api('api/log'), api('api/library')]); if (!ctx.current()) return;
  const data = ctx.data(), site = data.site, L = Object.fromEntries(lib.targets.map(t => [t.id, t])), st = lib.status;
  const list = data.targets.filter(t => t.logged || L[t.id]).map(t => ({ t, l: L[t.id], got: Math.max(t.logged, L[t.id]?.captured || 0), last: [L[t.id]?.nights[0]?.day, ...rows.filter(r => r.target === t.id).map(r => r.day)].filter(Boolean).sort().at(-1) || '' })).sort((a, b) => b.last.localeCompare(a.last));
  const got = list.reduce((a, x) => a + x.got, 0), used = list.reduce((a, x) => a + (x.l?.applied || 0), 0);
  const stat = !st.mounted ? 'No image folder is connected, so totals come from what you enter. The README shows how to connect the one on your NAS.' : st.scanning ? `Reading image files, ${st.seen.toLocaleString()} so far.` : st.last ? `${st.seen.toLocaleString()} image files checked ${ago(st.last)}.` : 'Image folder connected, not read yet.';
  const row = ({ t, l, got }) => { const goal = t.ref_hours[site.id], mx = Math.max(goal, got, .01), k = kept(l);
    return `<button class="proj" data-id="${t.id}"><b>${title(t)}</b><span class="num">${H(got)} of ${H(goal)}</span><span class="meter two-tone"><i class="cap" style="width:${got / mx * 100}%"></i>${l?.applied != null ? `<i style="width:${Math.min(1, l.applied / mx) * 100}%"></i>` : ''}</span><span class="sub num">${H(got)} captured${l?.subs ? ` in ${l.subs} subs` : ''}${l?.applied != null ? `, ${H(l.applied)} applied${k != null ? ` (${k}%)` : ''}` : ', no stack yet'}</span></button>`; };
  view.innerHTML = `<div class="page"><h1>Imaging log</h1><p>${list.length ? `Goals are for ${esc(site.name)} with your current rig.` : 'Nothing here yet. Connect your image folder, or open a target and enter the hours you captured.'}</p>
  ${list.length ? `<dl class="facts num logfacts"><div><dt>Captured</dt><dd>${H(got)}</dd></div><div><dt>Applied</dt><dd>${H(used)}</dd></div><div><dt>Targets</dt><dd>${list.length}</dd></div></dl>` : ''}
  <div class="scanbar"><span class="num">${stat}${st.error ? ` ${esc(st.error)}` : ''}</span>${st.mounted ? `<button class="btn" id="scan" ${st.scanning ? 'disabled' : ''}>Check now</button>` : ''}</div>
  ${lib.unmatched.length ? `<section class="block"><h2>Which target is this?</h2>${lib.unmatched.map((u, i) => `<label class="who-row"><span><b>${esc(u.object || 'No name in the file')}</b><small class="num">${H(u.hours)}, ${u.subs} subs</small></span><select data-un="${i}"><option value="">Choose a target</option><option value="ignore">Not in the catalog, ignore</option>${[...data.targets].sort((a, b) => a.name.localeCompare(b.name)).map(t => `<option value="${t.id}">${esc(fullName(t))}</option>`).join('')}</select></label>`).join('')}</section>` : ''}
  ${list.length ? `<div class="projects" style="margin-top:28px">${list.map(row).join('')}</div>` : ''}
  ${rows.length ? `<h2 class="group">Entered by hand</h2>${lib.targets.length ? '<p class="count">A night that also has image files uses the files instead.</p>' : ''}<table class="num"><tr><th>Night</th><th>Target</th><th>Hours</th><th>Setup</th><th></th></tr>${rows.map(r => `<tr><td>${esc(r.day)}</td><td>${title(r)}${r.notes ? `<br><small>${esc(r.notes)}</small>` : ''}</td><td>${r.hours}</td><td>${esc(r.filter)}${r.gear ? `<br><small>${esc(r.gear)}</small>` : ''}</td><td><button data-del="${r.id}">Delete</button></td></tr>`).join('')}</table>` : ''}</div>`;
  $$('[data-un]').forEach(s => s.onchange = async () => { if (!s.value) return; try { await api('api/library/alias', 'PUT', { object: lib.unmatched[+s.dataset.un].object, target: s.value }); toast('Saved'); await ctx.reload(); } catch (e) { toast(e.message); } });
  $$('[data-del]').forEach(b => b.onclick = async () => { if (b.textContent === 'Delete') { b.textContent = 'Confirm'; b.style.color = 'var(--no)'; setTimeout(() => { b.textContent = 'Delete'; b.style.color = ''; }, 3000); return; } try { await api(`api/log/${b.dataset.del}`, 'DELETE'); await ctx.reload(); } catch (e) { toast(e.message); } });
  const wait = async () => { try { const s = (await api('api/library')).status; if (!ctx.current()) return; if (!s.scanning) return ctx.reload(); const e = $('.scanbar span'); if (e) e.textContent = `Reading image files, ${s.seen.toLocaleString()} so far.`; setTimeout(wait, 1500); } catch { if (ctx.current() && $('#scan')) $('#scan').disabled = false; } };
  if ($('#scan')) $('#scan').onclick = async e => { e.currentTarget.disabled = true; try { await api('api/library/scan', 'POST'); setTimeout(wait, 700); } catch (x) { toast(x.message); if ($('#scan')) $('#scan').disabled = false; } };
  if (st.scanning) setTimeout(wait, 1500);
}

/* The section inside a target's sheet */
export async function exposure(ctx, box, t) {
  const { esc, api, toast, hours: H } = ctx; let lib; try { lib = await api('api/library'); } catch { return; } if (!box.isConnected) return;
  const l = lib.targets.find(x => x.id === t.id), got = Math.max(t.logged, l?.captured || 0), k = kept(l);
  box.innerHTML = `<h3>Your exposure time</h3><dl class="facts num" style="margin-top:0"><div><dt>Captured</dt><dd>${got ? H(got) : 'none'}</dd></div><div><dt>Applied</dt><dd>${l?.applied != null ? H(l.applied) : 'not set'}</dd></div><div><dt>Kept</dt><dd>${k != null ? `${k}%` : 'n/a'}</dd></div></dl>
  ${l?.nights.length ? `<details><summary>Nights and filters</summary><table class="num">${l.filters.map(f => `<tr><td>${esc(f.name || 'Filter not recorded')}</td><td>${H(f.hours)}</td></tr>`).join('')}${l.nights.map(n => `<tr><td>${n.day}</td><td>${H(n.hours)}</td></tr>`).join('')}</table></details>` : ''}
  <form class="applied"><label class="field">Hours in your finished stack<input type="number" step="any" min="0" inputmode="decimal" value="${l?.applied ?? ''}"></label><button class="btn">Save</button></form>
  <p class="note num">${l?.source === 'stack' ? `Read from ${esc(l.stack_files.join(', '))}.` : l?.source === 'manual' ? 'You entered this. Clear it to read it from stack files again.' : 'Fills in by itself when a stack that records it is in your image folder.'}</p>`;
  box.querySelector('form').onsubmit = async e => { e.preventDefault(); const v = box.querySelector('input').value.trim(); try { await api(`api/library/applied/${t.id}`, 'PUT', { hours: v === '' ? null : +v }); toast(v === '' ? 'Cleared' : 'Applied time saved'); await exposure(ctx, box, t); ctx.changed(); } catch (x) { toast(x.message); } };
}
