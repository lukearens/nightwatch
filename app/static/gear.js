/* Rigs: pick a scope, camera and filter from the library, then save the combination */
let lib; const library = () => lib ??= fetch('gear.json').then(r => { if (!r.ok) throw new Error('Gear list did not load'); return r.json(); }).catch(e => { lib = null; throw e; });
const REDUCERS = [[1, 'None'], [.63, '0.63x reducer'], [.7, '0.7x reducer'], [.75, '0.75x reducer'], [.8, '0.8x reducer'], [1.5, '1.5x extender'], [2, '2x Barlow']];
const fov = g => { const f = g.focal * g.reducer, s = 206.265 * g.pixel / f; return { f, s, w: g.px_w * s / 60, h: g.px_h * s / 60, r: f / g.aperture }; };
const deg = m => m >= 90 ? `${(m / 60).toFixed(1)}°` : `${Math.round(m)}′`;
export const rigText = g => { const o = fov(g); return `${Math.round(o.f)} mm f/${o.r.toFixed(1)}, ${deg(o.w)} x ${deg(o.h)}, ${g.dual_bw ? g.dual_name || 'filter' : 'no filter'}`; };

function preview(g) {
  const o = fov(g); if (![o.w, o.h].every(x => x > 0 && isFinite(x))) return '';
  /* Compare the frame with something of a similar size, all to scale */
  const refs = [['Andromeda Galaxy', 178, 70], ['Orion Nebula', 85, 60], ['the Moon', 31, 31], ['Whirlpool Galaxy', 13.7, 11.7], ['Ring Nebula', 2, 2]];
  const [name, a, b] = refs.find(r => r[1] <= o.w * 1.15) || refs.at(-1), W = Math.max(o.w, a) * 1.12, H = Math.max(o.h, b) * 1.12;
  return `<svg viewBox="${-W / 2} ${-H / 2} ${W} ${H}" role="img" aria-label="Your frame next to ${name}"><defs><radialGradient id="pg"><stop offset="0" stop-color="#f2dcae"/><stop offset=".35" stop-color="#8d95c0" stop-opacity=".6"/><stop offset="1" stop-color="#7a8fc4" stop-opacity=".12"/></radialGradient></defs><ellipse rx="${a / 2}" ry="${b / 2}" fill="url(#pg)"/><rect x="${-o.w / 2}" y="${-o.h / 2}" width="${o.w}" height="${o.h}" fill="none" stroke="#f2c879" stroke-width="2" vector-effect="non-scaling-stroke"/></svg><p class="num"><b>${deg(o.w)} x ${deg(o.h)}</b> at ${o.s.toFixed(2)}″ per pixel, ${Math.round(o.f)} mm f/${o.r.toFixed(1)}. Shown with ${name}.</p>`;
}

export async function rigSheet(ctx, rig) {
  const { $, $$, esc, api, toast, sheet } = ctx;
  let all, L; try { [all, L] = await Promise.all([api('api/settings'), library()]); } catch (e) { return toast(e.message); }
  const isNew = !rig?.id, g = structuredClone(rig || { ...all.gear, id: undefined, name: '', scope: '', camera: '', notes: '' });
  let dirty = false, warned = 0, named = !!rig;
  const guard = () => { if (!dirty || Date.now() - warned < 5000) return true; warned = Date.now(); toast('Not saved yet. Close again to discard'); return false; };
  const opts = (list, cur, custom) => { const groups = [...new Set(list.map(x => x.group))]; return `${cur ? '' : '<option value="" disabled selected>Choose one</option>'}${groups.map(k => `<optgroup label="${esc(k)}">${list.filter(x => x.group === k).map(x => `<option ${x.name === cur ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>`).join('')}<option value="custom" ${cur && !list.some(x => x.name === cur) ? 'selected' : ''}>${custom}</option>`; };
  const N = (l, k, x = '') => `<label class="field">${l}<input name="${k}" type="number" step="any" value="${g[k] ?? ''}" ${x}></label>`;
  const known = REDUCERS.some(r => r[0] === g.reducer);
  ctx.showSheet(isNew ? 'rig:new' : `rig:${rig.id}`, () => {
    sheet.innerHTML = `<div class="grab"></div><button class="close" aria-label="Close"><svg viewBox="0 0 18 18"><path d="M3 3l12 12M15 3L3 15"/></svg></button>
    <form class="body site-form" novalidate><h2 id="sheet-title">${isNew ? 'Add a rig' : esc(rig.name)}</h2><p class="sub">Pick your gear and the numbers fill in.</p>
    <label class="field">Scope or lens<select name="scope">${opts(L.scopes, g.scope, 'Something else')}</select></label>
    <label class="field">Reducer or extender<select name="reducer">${REDUCERS.map(r => `<option value="${r[0]}" ${r[0] === g.reducer ? 'selected' : ''}>${r[1]}</option>`).join('')}${known ? '' : `<option value="${g.reducer}" selected>${g.reducer}x</option>`}</select></label>
    <label class="field">Camera<select name="camera">${opts(L.cameras, g.camera, 'Something else')}</select></label>
    <label class="field">Filter for nebulae<select name="filter"><option value="none" ${g.dual_bw ? '' : 'selected'}>None</option>${opts(L.filters, g.dual_bw ? g.dual_name || 'custom' : 'none', 'Something else').replace(/(<option value="custom") selected/, g.dual_bw ? '$1 selected' : '$1')}</select></label>
    <div class="rigview" id="rigview"></div>
    <label class="field">Name<input name="name" maxlength="80" value="${esc(g.name)}"></label>
    <label class="field">Mount, power and other notes<textarea name="notes" rows="2" maxlength="1000">${esc(g.notes)}</textarea></label>
    <details><summary>Exact numbers</summary><div class="two">${N('Aperture, mm', 'aperture')}${N('Focal length, mm', 'focal')}${N('Center blocked, % of width', 'obstruction')}${N('Pixel size, µm', 'pixel')}${N('Pixels wide', 'px_w')}${N('Pixels high', 'px_h')}${N('Read noise, e', 'read_noise')}${N('Peak QE, %', 'qe')}${N('Ha the camera lets in, %', 'ha_pass')}<label class="field">Sensor<select name="mono"><option value="0">Color</option><option value="1" ${g.mono ? 'selected' : ''}>Mono</option></select></label><label class="field">Filter name<input name="dual_name" maxlength="40" value="${esc(g.dual_name)}"></label>${N('Filter width, nm', 'dual_bw', 'placeholder="none"')}${N('Sub without filter, s', 'sub_broadband')}${N('Sub with filter, s', 'sub_dual')}${N('Gust limit, km/h', 'gust_limit')}</div></details>
    <div class="savebar"><button class="btn main">${isNew ? 'Add and use this rig' : 'Save rig'}</button></div>
    ${isNew ? '' : '<div class="acts"><button type="button" class="btn" id="dup">Duplicate</button><button type="button" class="btn" id="rm">Delete</button></div>'}</form>`;
  }, guard);
  const f = $('form', sheet), el = n => f.elements[n], NUM = ['aperture', 'focal', 'obstruction', 'pixel', 'px_w', 'px_h', 'read_noise', 'qe', 'ha_pass', 'dual_bw', 'sub_broadband', 'sub_dual', 'gust_limit'];
  const read = () => { for (const k of NUM) g[k] = el(k).value.trim() === '' ? null : +el(k).value; g.mono = el('mono').value === '1'; g.reducer = +el('reducer').value; g.dual_name = g.dual_bw ? el('dual_name').value.trim() : ''; g.scope = el('scope').value === 'custom' ? '' : el('scope').value; g.camera = el('camera').value === 'custom' ? '' : el('camera').value; };
  const show = () => { read(); $('#rigview', sheet).innerHTML = preview(g); if (!named) { const n = [g.scope, g.camera.replace(/^ZWO /, '')].filter(Boolean).join(' + '); el('name').value = n + (n && g.reducer !== 1 ? `, ${g.reducer}x` : ''); } };
  const fill = (o, keys) => { for (const k of keys) el(k).value = k === 'mono' ? +o[k] : o[k]; }, open = () => { $('details', sheet).open = true; };
  el('scope').onchange = e => { const s = L.scopes.find(x => x.name === e.target.value); s ? fill(s, ['aperture', 'focal', 'obstruction']) : open(); show(); };
  el('camera').onchange = e => { const c = L.cameras.find(x => x.name === e.target.value); c ? fill(c, ['pixel', 'px_w', 'px_h', 'read_noise', 'qe', 'ha_pass', 'mono']) : open(); show(); };
  el('filter').onchange = e => { const v = e.target.value, x = L.filters.find(y => y.name === v); if (x) { el('dual_name').value = x.name; el('dual_bw').value = x.bw; } else if (v === 'none') { el('dual_name').value = ''; el('dual_bw').value = ''; } else { el('dual_name').value = ''; el('dual_bw').value ||= 7; open(); } show(); };
  f.addEventListener('input', e => { dirty = true; if (e.target.name === 'name') named = !!e.target.value; else if (e.target.tagName !== 'SELECT') show(); });
  el('reducer').onchange = show; show();
  const put = async (gears, active, msg) => { try { await api('api/settings', 'PUT', { ...all, gears, active_gear: active }); dirty = false; await ctx.saved(msg); } catch (e) { toast(e.message); } };
  f.onsubmit = async e => {
    e.preventDefault(); const b = $('.savebar .btn', sheet); if (b.disabled) return;
    if (!el('scope').value) return toast('Pick a scope or lens'); if (!el('camera').value) return toast('Pick a camera');
    read(); g.name = el('name').value.trim(); g.notes = el('notes').value.trim(); if (!g.name) { el('name').focus(); return toast('Give the rig a name'); }
    if (g.dual_bw && !g.dual_name) g.dual_name = `${g.dual_bw}nm filter`;
    g.obstruction ??= 0; g.gust_limit ??= 35; b.disabled = true;
    try { all = await api('api/settings'); } catch (x) { b.disabled = false; return toast(x.message); }
    if (isNew) { let n = 1; while (all.gears.some(x => x.id === `rig-${n}`)) n++; g.id = `rig-${n}`; await put([...all.gears, g], g.id, `${g.name} added`); }
    else await put(all.gears.map(x => x.id === g.id ? g : x), all.active_gear, 'Rig saved');
    b.disabled = false;
  };
  if (!isNew) {
    $('#dup', sheet).onclick = () => { if (!guard()) return; ctx.closeSheet(true); rigSheet(ctx, { ...structuredClone(rig), id: undefined, name: `${rig.name.slice(0, 74)} copy` }); };
    $('#rm', sheet).onclick = e => { if (all.gears.length === 1) return toast('Keep at least one rig'); if (e.currentTarget.textContent === 'Delete') { e.currentTarget.textContent = 'Confirm delete'; return; } const l = all.gears.filter(x => x.id !== rig.id); put(l, all.active_gear === rig.id ? l[0].id : all.active_gear, 'Rig deleted'); };
  }
}
export function rigList(ctx, box, s) {
  const { $$, esc } = ctx;
  box.innerHTML = `${s.gears.map(g => `<div class="siterow"><button data-rig="${g.id}"><b>${esc(g.name)}</b><span class="num">${esc(rigText(g))}</span></button><button class="btn ${g.id === s.active_gear ? 'on' : ''}" data-userig="${g.id}" aria-pressed="${g.id === s.active_gear}">${g.id === s.active_gear ? 'In use' : 'Use'}</button></div>`).join('')}<div class="acts" style="margin-top:16px"><button class="btn main" id="addrig">Add rig</button></div>`;
  $$('[data-rig]', box).forEach(b => b.onclick = () => rigSheet(ctx, s.gears.find(g => g.id === b.dataset.rig)));
  $$('[data-userig]', box).forEach(b => b.onclick = () => ctx.useRig(b.dataset.userig));
  box.querySelector('#addrig').onclick = () => rigSheet(ctx, null);
}
