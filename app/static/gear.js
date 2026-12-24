/* Equipment library, and rigs built from it */
let lib; const library = () => lib ??= fetch('gear.json').then(r => { if (!r.ok) throw new Error('Gear list did not load'); return r.json(); }).catch(e => { lib = null; throw e; });
export const CATS = [['optics', 'Scopes and lenses', 'scope or lens'], ['reducers', 'Reducers and extenders', 'reducer or extender'], ['cameras', 'Cameras', 'camera'], ['filters', 'Filters', 'filter'], ['extras', 'Mounts and accessories', 'mount or accessory']];
const STOPS = [1.2, 1.4, 1.8, 2, 2.2, 2.5, 2.8, 3.2, 3.5, 4, 4.5, 5, 5.6, 6.3, 7.1, 8, 11];
const MOUNTS = [['', 'Not sure, or it varies'], ['EF', 'Canon EF'], ['RF', 'Canon RF'], ['F', 'Nikon F'], ['Z', 'Nikon Z'], ['E', 'Sony E'], ['astro', 'Astronomy camera thread']];
const KEYS = { optics: ['kind', 'focal', 'focal_max', 'aperture', 'fstop', 'fstop_max', 'obstruction', 'mount'], reducers: ['factor'], cameras: ['pixel', 'px_w', 'px_h', 'read_noise', 'qe', 'ha_pass', 'mono', 'mount', 'mod'], filters: ['bw'], extras: ['role'] };
/* Bodies each lens mount can reach, with an adapter if the mounts differ */
const FITS = { EF: ['EF', 'RF', 'E', 'Z', 'astro'], F: ['F', 'Z', 'E', 'RF', 'astro'], RF: ['RF'], Z: ['Z'], E: ['E', 'Z'] };
/* What can be done to a DSLR or mirrorless camera, and how much Ha it then lets in. Catalog versions get the mod in their name, so a stock and a modified one can both be saved. */
const MODS = [['', 'Stock, not modified', 0], ['astro', 'Astro modified', 95], ['full', 'Full spectrum', 100]], modName = m => MODS.find(x => x[0] === m)[1].toLowerCase();
const bare = n => n.replace(/, (astro modified|full spectrum)$/, ''), listed = (L, c) => L.cameras.find(x => x.name === bare(c.name));
const moddable = (L, c) => !!c && !c.mono && !!c.mount && c.mount !== 'astro' && !(listed(L, c)?.ha_pass >= 90);
const modOf = c => c.mod || (c.ha_pass >= 90 ? 'astro' : '');
const modded = (L, c, m) => ({ ...c, mod: m, ha_pass: m ? MODS.find(x => x[0] === m)[2] : listed(L, c)?.ha_pass ?? 25, name: listed(L, c) ? bare(c.name) + (m ? `, ${modName(m)}` : '') : c.name });
const nextMod = (own, name) => !own.some(x => x.name === name) ? '' : own.some(x => x.name === `${name}, ${modName('astro')}`) ? 'full' : 'astro';
const modLabel = own => x => own.some(y => y.name === x.name) ? `${x.name}, another version` : x.name;
const UVIR = 'Full spectrum cameras also see infrared, which can soften the stars. Use a UV/IR cut filter when you shoot without another filter, above all with camera lenses.';
const r1 = x => +x.toFixed(1), byId = (l, id) => l.find(x => x.id === id);
const fits = (o, c) => !o || !c || o.kind !== 'lens' || !o.mount || !c.mount || (FITS[o.mount] || []).includes(c.mount);
const widest = (o, f) => { const a = o.fstop, b = o.fstop_max || a, hi = o.focal_max || o.focal; return a === b || hi === o.focal ? a : a * (b / a) ** (Math.log(f / o.focal) / Math.log(hi / o.focal)); };
const slug = (name, taken) => { let b = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 34).replace(/-$/, '') || 'item'; if (b === 'none') b = 'item'; let id = b, i = 2; while (taken.includes(id)) id = `${b}-${i++}`; return id; };
const deg = m => m >= 90 ? `${(m / 60).toFixed(1)}°` : `${Math.round(m)}′`;
export const size = (w, h) => Math.max(w, h) >= 240 ? `${r1(w / 60)}° x ${r1(h / 60)}°` : `${r1(w)}′ x ${r1(h)}′`;

/* Same formulas as the server, for the live preview */
function numbers(o, red, c, rig) {
  let f = o.focal, a = o.aperture; if (o.kind === 'lens') { f = Math.min(Math.max(rig.focal || f, f), o.focal_max || f); a = f / Math.max(rig.fstop || 0, widest(o, f)); }
  f *= red?.factor || 1; const ang = px => 120 * Math.atan(px * c.pixel / 2000 / f) * 180 / Math.PI;
  return { f, s: 206.265 * c.pixel / f, w: ang(c.px_w), h: ang(c.px_h), r: f / a };
}
const through = (r, bw) => Math.min(1, bw / 2 / (656.3 * (1 - Math.sqrt(1 - (Math.sin(Math.atan(.5 / r)) / 2) ** 2))));
function preview(o) {
  if (![o.w, o.h, o.r].every(x => x > 0 && isFinite(x))) return '';
  const refs = [['the Big Dipper', 1530, 600], ['the Pleiades and Hyades', 900, 420], ['the Orion Nebula to the Belt', 330, 180], ['Andromeda Galaxy', 178, 70], ['Orion Nebula', 85, 60], ['the Moon', 31, 31], ['Whirlpool Galaxy', 13.7, 11.7], ['Ring Nebula', 2, 2]];
  const [name, a, b] = refs.find(r => r[1] <= o.w * 1.15) || refs.at(-1), W = Math.max(o.w, a) * 1.12, H = Math.max(o.h, b) * 1.12;
  return `<svg viewBox="${-W / 2} ${-H / 2} ${W} ${H}" role="img" aria-label="Your frame next to ${name}"><defs><radialGradient id="pg"><stop offset="0" stop-color="#f2dcae"/><stop offset=".35" stop-color="#8d95c0" stop-opacity=".6"/><stop offset="1" stop-color="#7a8fc4" stop-opacity=".12"/></radialGradient></defs><ellipse rx="${a / 2}" ry="${b / 2}" fill="url(#pg)"/><rect x="${-o.w / 2}" y="${-o.h / 2}" width="${o.w}" height="${o.h}" fill="none" stroke="#f2c879" stroke-width="2" vector-effect="non-scaling-stroke"/></svg><p class="num"><b>${deg(o.w)} x ${deg(o.h)}</b> at ${o.s.toFixed(2)}″ per pixel, ${Math.round(o.f)} mm f/${o.r.toFixed(1)}. Shown with the size of ${name}.</p>`;
}
const spec = { optics: o => o.kind === 'lens' ? `${o.focal_max ? `${o.focal} to ${o.focal_max}` : o.focal} mm f/${o.fstop}${o.fstop_max && o.fstop_max !== o.fstop ? ` to f/${o.fstop_max}` : ''}` : `${r1(o.aperture)} mm, ${Math.round(o.focal)} mm f/${r1(o.focal / o.aperture)}`, reducers: r => `${r.factor}x`, cameras: c => `${c.px_w} x ${c.px_h}, ${c.pixel} µm, ${c.mono ? 'mono' : 'color'}`, filters: f => `${f.bw} nm`, extras: x => ({ wheel: 'filter wheel', rotator: 'rotator' })[x.role] || '' };
const uses = (cat, id, rigs) => rigs.filter(r => cat === 'optics' ? r.optic === id : cat === 'cameras' ? r.camera === id : cat === 'reducers' ? r.reducer === id : cat === 'filters' ? r.filters.some(f => f.id === id) : r.extras.includes(id));
const CLOSE = '<div class="grab"></div><button class="close" aria-label="Close"><svg viewBox="0 0 18 18"><path d="M3 3l12 12M15 3L3 15"/></svg></button>';
const guarded = (toast, st) => () => { if (!st.dirty || Date.now() - st.warned < 5000) return true; st.warned = Date.now(); toast('Not saved yet. Close again to discard'); return false; };
const groups = (esc, list, val, off = () => '', label = x => x.name) => [...new Set(list.map(x => x.group))].map(k => `<optgroup label="${esc(k)}">${list.filter(x => x.group === k).map(x => `<option value="${esc(val(x))}" ${off(x) ? 'disabled' : ''}>${esc(label(x))}${off(x)}</option>`).join('')}</optgroup>`).join('');

/* A rig: pick from what you own, or straight from the catalog, which adds it to your equipment on save */
export async function rigSheet(ctx, rig) {
  const { $, $$, esc, api, toast, sheet } = ctx;
  let all, L; try { [all, L] = await Promise.all([api('api/settings'), library()]); } catch (e) { return toast(e.message); }
  const kit = all.kit, isNew = !rig?.id, st = { dirty: false, warned: 0, mod: '' }; let named = !!rig;
  const g = structuredClone(rig || { name: '', optic: '', camera: '', reducer: null, focal: null, fstop: null, filters: [{ id: 'none', sub: 120, on: true }], extras: [], gust_limit: 35, notes: '' });
  const get = (cat, id) => !id ? null : !id.startsWith('+') ? byId(kit[cat], id) : cat === 'cameras' && st.mod ? modded(L, L.cameras.find(x => x.name === id.slice(1)), st.mod) : L[cat].find(x => x.name === id.slice(1));
  const pick = (cat, cur, off = () => '', skip = []) => { const own = kit[cat].filter(x => !skip.includes(x.id)), have = kit[cat].map(x => x.name), rest = L[cat].filter(x => (!have.includes(x.name) || cat === 'cameras' && moddable(L, x)) && !skip.includes('+' + x.name));
    return `${own.length ? `<optgroup label="Your equipment">${own.map(x => `<option value="${x.id}" ${off(x) ? 'disabled' : ''}>${esc(x.name)}${off(x)}</option>`).join('')}</optgroup>` : ''}${groups(esc, rest, x => '+' + x.name, off, modLabel(kit[cat]))}`; };
  ctx.showSheet(isNew ? 'rig:new' : `rig:${rig.id}`, () => {
    sheet.innerHTML = `${CLOSE}<form class="body site-form" novalidate><h2 id="sheet-title">${isNew ? 'Build a rig' : esc(rig.name)}</h2><p class="sub">Anything you pick from the catalog is added to your equipment.</p>
    <label class="field">Scope or lens<select name="optic"></select></label>
    <div class="two" id="lensrow"><label class="field" id="zoomf">Focal length, mm<input name="focal" type="number" step="any" inputmode="decimal"></label><label class="field">F-stop you shoot at<select name="fstop"></select></label></div>
    <label class="field" id="redf">Reducer or extender<select name="reducer"></select></label>
    <label class="field">Camera<select name="camera"></select></label>
    <label class="field" id="modf">Astro mod<select name="mod">${MODS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></label><p class="note" id="modn"></p>
    <div class="rigview" id="rigview"></div><div id="hints"></div>
    <h3>Filters for this rig</h3><div id="rf"></div><select id="addf" aria-label="Add a filter"></select>
    <h3>Mount and accessories</h3><div class="chips" id="rx"></div><select id="addx" aria-label="Add a mount or accessory"></select><p class="note" id="plan"></p>
    <label class="field" style="margin-top:26px">Name<input name="name" maxlength="80" value="${esc(g.name)}"></label>
    <div class="two"><label class="field">Gust limit, mph<input name="gust" type="number" step="any" inputmode="decimal" value="${Math.round(g.gust_limit * .6214)}"></label></div>
    <label class="field">Notes<textarea name="notes" rows="2" maxlength="1000">${esc(g.notes)}</textarea></label>
    <div class="savebar"><button class="btn main">${isNew ? 'Save and use this rig' : 'Save rig'}</button></div>
    ${isNew ? '' : '<div class="acts"><button type="button" class="btn" id="dup">Duplicate</button><button type="button" class="btn" id="rm">Delete</button></div>'}</form>`;
  }, guarded(toast, st));
  const f = $('form', sheet), el = n => f.elements[n], nofit = ' (does not fit)';
  const draw = () => {
    const o = get('optics', g.optic), c = get('cameras', g.camera), red = get('reducers', g.reducer), lens = o?.kind === 'lens', first = '<option value="" disabled>Choose one</option>';
    el('optic').innerHTML = first + pick('optics', g.optic); el('optic').value = g.optic;
    el('camera').innerHTML = first + pick('cameras', g.camera, x => fits(o, x) ? '' : nofit); el('camera').value = g.camera;
    const can = moddable(L, c), fresh = g.camera.startsWith('+'); $('#modf', sheet).hidden = !can || !fresh; el('mod').value = st.mod;
    $('#modn', sheet).textContent = !can ? '' : fresh ? 'Stock cameras block most of the red light from hydrogen nebulas.' : `Saved as ${modName(modOf(c))}. You can change that on the camera under Equipment.`; $('#modn', sheet).hidden = !can;
    el('reducer').innerHTML = `<option value="">None</option>${pick('reducers', g.reducer)}`; el('reducer').value = g.reducer || '';
    $('#redf', sheet).hidden = lens; $('#lensrow', sheet).hidden = !lens;
    if (lens) { const F = Math.min(Math.max(g.focal || o.focal, o.focal), o.focal_max || o.focal), w = r1(widest(o, F)), l = [w, ...STOPS.filter(s => s > w + .05)]; if (g.fstop && !l.includes(g.fstop)) g.fstop > w ? l.push(g.fstop) : g.fstop = null;
      $('#zoomf', sheet).hidden = !o.focal_max; if (document.activeElement !== el('focal')) el('focal').value = F; el('fstop').innerHTML = l.sort((a, b) => a - b).map(s => `<option value="${s}">f/${s}${s === w ? ', wide open' : ''}</option>`).join(''); el('fstop').value = g.fstop || w; }
    const n = o && c ? numbers(o, lens ? null : red, c, g) : null; $('#rigview', sheet).innerHTML = n ? preview(n) : '';
    const h = [];
    if (!fits(o, c)) h.push(`This lens cannot focus on the ${esc(c.name)}. Pick another camera.`);
    else if (lens && c && o.mount && c.mount && o.mount !== c.mount) { h.push(`Needs ${o.mount === "Z" ? "a" : "an"} ${o.mount} to ${c.mount === 'astro' ? 'astronomy camera' : c.mount} adapter.`); if (c.mount === 'astro' && o.mount === 'EF' && g.fstop > widest(o, g.focal || o.focal) + .05) h.push(`Set f/${g.fstop} on a Canon body first, hold the preview button, and take the lens off. Check that the blades stayed closed.`); }
    if (n) for (const x of g.filters) { const y = x.id !== 'none' && get('filters', x.id), t = y ? through(n.r, y.bw) : 1; if (t < .75) h.push(`At f/${r1(n.r)}, the ${esc(y.name)} passes roughly ${Math.round(t * 100)}% of the nebula light it should. Hours include this.`); }
    if (c?.mod === 'full') h.push(UVIR);
    $('#hints', sheet).innerHTML = h.map(x => `<p class="hint">${x}</p>`).join('');
    $('#rf', sheet).innerHTML = g.filters.map((x, i) => `<div class="fline"><b>${x.id === 'none' ? 'No filter' : esc(get('filters', x.id).name)}</b><label><input data-sub="${i}" type="number" step="any" inputmode="decimal" value="${x.sub}" aria-label="Sub length in seconds"> s subs</label>${x.id === 'none' ? '<span></span>' : `<button type="button" data-rmf="${i}" aria-label="Remove ${esc(get('filters', x.id).name)}">Remove</button>`}</div>`).join('');
    $('#addf', sheet).innerHTML = `<option value="">Add a filter</option>${pick('filters', '', () => '', g.filters.map(x => x.id))}`; $('#addf', sheet).hidden = g.filters.length >= 8;
    $('#rx', sheet).innerHTML = g.extras.map((x, i) => `<button type="button" class="btn" data-rmx="${i}" aria-label="Remove ${esc(get('extras', x).name)}">${esc(get('extras', x).name)} <i aria-hidden="true">x</i></button>`).join('');
    const has = k => g.extras.some(x => get('extras', x).role === k); st.wheel = has('wheel');
    $('#plan', sheet).textContent = `${st.wheel ? 'Filter wheel: the plan can switch filters during the night.' : 'No filter wheel: you pick one filter for the night, and targets that do not suit it are left out.'} ${has('rotator') ? 'Rotator: every target gets its best camera angle.' : 'No rotator: the plan avoids turning the camera partway through.'}`;
    $('#addx', sheet).innerHTML = `<option value="">Add a mount or accessory</option>${pick('extras', '', () => '', g.extras)}`;
    if (!named) { const s = [o?.name, c?.name.replace(/^ZWO /, '')].filter(Boolean).join(' + '); el('name').value = (s + (s && red && !lens ? `, ${red.factor}x` : '') + (s && lens && o.focal_max && g.focal ? ` at ${g.focal}mm` : '')).slice(0, 80); }
    $$('[data-rmf]', sheet).forEach(b => b.onclick = () => { g.filters.splice(+b.dataset.rmf, 1); if (!g.filters.some(x => x.on)) g.filters[0].on = true; change(); $('#addf', sheet).focus(); });
    $$('[data-rmx]', sheet).forEach(b => b.onclick = () => { g.extras.splice(+b.dataset.rmx, 1); change(); $('#addx', sheet).focus(); });
    $$('[data-sub]', sheet).forEach(i => i.oninput = () => { g.filters[+i.dataset.sub].sub = +i.value; });
  };
  const change = () => { st.dirty = true; draw(); };
  f.addEventListener('input', e => { st.dirty = true; if (e.target.name === 'name') named = !!e.target.value; });
  el('optic').onchange = e => { g.optic = e.target.value; g.focal = g.fstop = null; if (get('optics', g.optic).kind === 'lens') g.reducer = null; change(); };
  el('camera').onchange = e => { g.camera = e.target.value; st.mod = g.camera.startsWith('+') ? nextMod(kit.cameras, g.camera.slice(1)) : ''; change(); };
  el('mod').onchange = e => { st.mod = e.target.value; change(); };
  el('reducer').onchange = e => { g.reducer = e.target.value || null; change(); };
  el('focal').onchange = e => { g.focal = +e.target.value || null; e.target.blur(); const o = get('optics', g.optic); if (g.focal) g.focal = Math.min(Math.max(g.focal, o.focal), o.focal_max); change(); };
  el('fstop').onchange = e => { g.fstop = +e.target.value; change(); };
  $('#addf', sheet).onchange = e => { const v = e.target.value; if (v) { g.filters.push({ id: v, sub: get('filters', v).bw <= 12 ? 300 : 180, on: true }); change(); } };
  $('#addx', sheet).onchange = e => { const v = e.target.value; if (v) { g.extras.push(v); change(); } };
  draw();
  const put = async (body, msg) => { try { await api('api/settings', 'PUT', body); st.dirty = false; await ctx.saved(msg); return true; } catch (e) { toast(e.message); return false; } };
  f.onsubmit = async e => {
    e.preventDefault(); const b = $('.savebar .btn', sheet); if (b.disabled) return;
    if (!g.optic) return toast('Pick a scope or lens'); if (!g.camera) return toast('Pick a camera');
    if (!fits(get('optics', g.optic), get('cameras', g.camera))) return toast('That lens does not fit that camera');
    if (g.filters.some(x => !(x.sub >= 1))) return toast('Give every filter a sub length');
    g.name = el('name').value.trim(); if (!g.name) { el('name').focus(); return toast('Give the rig a name'); }
    g.notes = el('notes').value.trim(); if (st.gust) g.gust_limit = (+el('gust').value || 22) / .6214;
    b.disabled = true;
    try {
      const now = await api('api/settings'), k = now.kit, out = structuredClone(g);
      const own = (cat, id) => { if (!id?.startsWith('+')) return id; const { group, ...x } = get(cat, id), had = k[cat].find(y => y.name === x.name); if (had) return had.id; const nid = slug(x.name, k[cat].map(y => y.id)); k[cat].push({ id: nid, ...x }); return nid; };
      out.optic = own('optics', g.optic); out.camera = own('cameras', g.camera); out.reducer = own('reducers', g.reducer) || null; out.extras = g.extras.map(x => own('extras', x)); out.filters = g.filters.map(x => ({ ...x, id: own('filters', x.id) }));
      if (isNew) { out.id = slug(g.name, now.rigs.map(x => x.id)); await put({ ...now, rigs: [...now.rigs, out], active_rig: out.id }, `${g.name} added`); }
      else { const live = byId(now.rigs, g.id); for (const x of out.filters) { const y = live?.filters.find(z => z.id === x.id); if (y) x.on = y.on; } if (st.wheel && !live?.extras.some(x => byId(k.extras, x)?.role === 'wheel')) for (const x of out.filters) x.on = true; if (!out.filters.some(x => x.on)) out.filters[0].on = true; await put({ ...now, rigs: now.rigs.map(x => x.id === g.id ? out : x) }, 'Rig saved'); }
    } catch (x) { toast(x.message); }
    b.disabled = false;
  };
  el('gust').oninput = () => { st.gust = true; };
  if (!isNew) {
    $('#dup', sheet).onclick = () => { if (!guarded(toast, st)()) return; ctx.closeSheet(true); rigSheet(ctx, { ...structuredClone(rig), id: undefined, name: `${rig.name.slice(0, 74)} copy` }); };
    $('#rm', sheet).onclick = e => { if (all.rigs.length === 1) return toast('Keep at least one rig'); if (e.currentTarget.textContent === 'Delete') { e.currentTarget.textContent = 'Confirm delete'; return; } put({ ...all, rigs: all.rigs.filter(x => x.id !== rig.id) }, 'Rig deleted'); };
  }
}

/* One piece of equipment */
export async function itemSheet(ctx, cat, item) {
  const { $, esc, api, toast, sheet } = ctx, what = CATS.find(c => c[0] === cat)[2];
  let all, L; try { [all, L] = await Promise.all([api('api/settings'), library()]); } catch (e) { return toast(e.message); }
  const st = { dirty: false, warned: 0 }, have = all.kit[cat].map(x => x.name), used = item ? uses(cat, item.id, all.rigs) : [];
  const blank = { optics: { kind: 'scope', obstruction: 0, mount: '' }, reducers: {}, cameras: { qe: 80, ha_pass: 100, mono: false, mount: 'astro', mod: '' }, filters: {}, extras: { role: '' } }[cat];
  let v = { name: '', ...blank, ...structuredClone(item || {}) }; const can = () => cat === 'cameras' && moddable(L, v); if (can()) v.mod = modOf(v);
  const N = (l, k, ph = '') => `<label class="field">${l}<input name="${k}" type="number" step="any" inputmode="decimal" value="${v[k] ?? ''}" placeholder="${ph}"></label>`;
  const S = (l, k, o) => `<label class="field">${l}<select name="${k}">${o.map(([a, b]) => `<option value="${a}" ${String(v[k] ?? '') === String(a) ? 'selected' : ''}>${b}</option>`).join('')}</select></label>`;
  const fields = () => ({
    optics: () => S('Type', 'kind', [['scope', 'Telescope'], ['lens', 'Camera lens']]) + (v.kind === 'lens' ? `<div class="two">${N('Focal length, mm', 'focal')}${N('Long end, if it zooms', 'focal_max', 'none')}${N('Widest f-stop', 'fstop')}${N('Widest at the long end', 'fstop_max', 'same')}</div>${S('Lens mount', 'mount', MOUNTS.slice(0, 6))}` : `<div class="two">${N('Aperture, mm', 'aperture')}${N('Focal length, mm', 'focal')}${N('Center blocked, % of width', 'obstruction')}</div>`),
    reducers: () => N('Multiplies focal length by', 'factor', '0.75'),
    cameras: () => `${can() ? S('Astro mod', 'mod', MODS) : ''}${can() && v.mod === 'full' ? `<p class="hint" style="margin:0 0 16px">${UVIR}</p>` : ''}<div class="two">${N('Pixel size, µm', 'pixel')}${N('Pixels wide', 'px_w')}${N('Pixels high', 'px_h')}${N('Read noise, e', 'read_noise')}${N('Peak QE, %', 'qe')}${N('Ha it lets in, %', 'ha_pass')}${S('Sensor', 'mono', [['false', 'Color'], ['true', 'Mono']])}${S('Mount', 'mount', MOUNTS)}</div><p class="note">An unmodified DSLR or mirrorless camera lets in about 25% of Ha. A modified or astronomy camera is close to 100%. These are typical figures, so type in a better one if you have it.</p>`,
    filters: () => N('Width of each band, nm', 'bw') + '<p class="note">Use this for nebula filters. Shooting without one is always an option on every rig.</p>', extras: () => S('What it does', 'role', [['', 'Nothing that changes the plan'], ['wheel', 'Filter wheel'], ['rotator', 'Camera rotator']])
  })[cat]();
  const rest = L[cat].filter(x => !have.includes(x.name) || cat === 'cameras' && moddable(L, x));
  ctx.showSheet(`item:${cat}:${item?.id || 'new'}`, () => {
    sheet.innerHTML = `${CLOSE}<form class="body site-form" novalidate><h2 id="sheet-title">${item ? esc(item.name) : `Add a ${what}`}</h2><p class="sub">${item ? used.length ? `Used in ${esc(used.map(r => r.name).join(', '))}. Changes apply there too.` : 'Not used in a rig yet.' : 'Pick from the catalog or enter your own.'}</p>
    ${item ? '' : `<label class="field">Catalog<select id="cat"><option value="">Enter my own</option>${groups(esc, rest, x => x.name, undefined, modLabel(all.kit[cat]))}</select></label>`}
    <label class="field">Name<input name="name" maxlength="60" value="${esc(v.name)}"></label><div id="spec">${fields()}</div>
    <div class="savebar"><button class="btn main">${item ? 'Save' : 'Add to equipment'}</button></div>${item ? '<div class="acts"><button type="button" class="btn" id="rm">Delete</button></div>' : ''}</form>`;
  }, guarded(toast, st));
  const f = $('form', sheet), box = $('#spec', sheet);
  const read = () => { v.name = f.elements.name.value.trim(); for (const k of KEYS[cat]) { const e = f.elements[k]; if (!e) continue; v[k] = k === 'mono' ? e.value === 'true' : e.tagName === 'SELECT' ? e.value : e.value.trim() === '' ? null : +e.value; } };
  const redraw = () => { box.innerHTML = fields(); }; f.addEventListener('input', () => { st.dirty = true; });
  box.addEventListener('change', e => { const n = e.target.name; if (!['kind', 'mod', 'mount', 'mono'].includes(n) || cat === 'optics' && n === 'mount') return;
    read(); if (n === 'mod') { v = modded(L, v, v.mod); f.elements.name.value = v.name; } else if (can()) v.mod = modOf(v); redraw(); if (n !== 'kind') f.elements[n]?.focus(); });
  if (!item) $('#cat', sheet).onchange = e => { const x = L[cat].find(y => y.name === e.target.value); st.dirty = true; const { group, ...y } = x || { name: '' }; v = { ...blank, ...y }; if (can()) v = modded(L, v, nextMod(all.kit.cameras, v.name)); f.elements.name.value = v.name; redraw(); };
  const put = async (items, msg) => { try { const now = await api('api/settings'); await api('api/settings', 'PUT', { ...now, kit: { ...now.kit, [cat]: items(now.kit[cat]) } }); st.dirty = false; await ctx.saved(msg); } catch (e) { toast(e.message); } };
  f.onsubmit = async e => {
    e.preventDefault(); const b = $('.savebar .btn', sheet); if (b.disabled) return; read(); if (!v.name) { f.elements.name.focus(); return toast('Give it a name'); }
    const must = { optics: v.kind === 'lens' ? ['focal', 'fstop'] : ['focal', 'aperture'], reducers: ['factor'], cameras: ['pixel', 'px_w', 'px_h', 'read_noise', 'qe', 'ha_pass'], filters: ['bw'], extras: [] }[cat].find(k => v[k] == null || !isFinite(v[k])); if (must) { f.elements[must].focus(); return toast('Fill in the missing number'); }
    if (cat === 'optics') { if (v.focal_max && v.focal_max <= v.focal) v.focal_max = null; if (v.kind === 'lens') v.aperture = null; else v.fstop = v.fstop_max = v.focal_max = null; v.obstruction ??= 0; }
    if (cat === 'cameras') { if (!can()) v.mod = ''; if (!item && have.includes(v.name)) { f.elements.name.focus(); return toast('You already have a camera with that name'); } }
    b.disabled = true; await put(l => item ? l.map(x => x.id === item.id ? { ...v, id: item.id } : x) : [...l, { ...v, id: slug(v.name, l.map(x => x.id)) }], item ? 'Saved' : `${v.name} added`); b.disabled = false;
  };
  if (item) $('#rm', sheet).onclick = e => {
    if (used.length) return toast(`Used in ${used.map(r => r.name).join(', ')}. Change or delete that rig first`);
    if (e.currentTarget.textContent === 'Delete') { e.currentTarget.textContent = 'Confirm delete'; return; } put(l => l.filter(x => x.id !== item.id), 'Deleted');
  };
}

export function rigList(ctx, box, kitBox, s) {
  const { $$, esc } = ctx, line = r => { const o = byId(s.kit.optics, r.optic), c = byId(s.kit.cameras, r.camera), n = numbers(o, r.reducer && byId(s.kit.reducers, r.reducer), c, r); return `${Math.round(n.f)} mm f/${n.r.toFixed(1)}, ${deg(n.w)} x ${deg(n.h)}, ${r.filters.map(f => f.id === 'none' ? 'no filter' : byId(s.kit.filters, f.id).name).join(' or ')}`; };
  box.innerHTML = `${s.rigs.map(g => `<div class="siterow"><button data-rig="${g.id}"><b>${esc(g.name)}</b><span class="num">${esc(line(g))}</span></button><button class="btn ${g.id === s.active_rig ? 'on' : ''}" data-userig="${g.id}" aria-pressed="${g.id === s.active_rig}">${g.id === s.active_rig ? 'In use' : 'Use'}</button></div>`).join('')}<div class="acts" style="margin-top:16px"><button class="btn main" id="addrig">Build a rig</button></div>`;
  kitBox.innerHTML = CATS.map(([k, label, what]) => `<div class="kitcat"><h3>${label}</h3>${s.kit[k].map(x => { const n = uses(k, x.id, s.rigs).length; return `<button class="kitrow" data-item="${k}:${x.id}"><b>${esc(x.name)}</b><span class="num">${[spec[k](x), n ? '' : 'not in a rig'].filter(Boolean).join(', ')}</span></button>`; }).join('')}<button class="btn" data-additem="${k}">Add ${what}</button></div>`).join('');
  $$('[data-rig]', box).forEach(b => b.onclick = () => rigSheet(ctx, byId(s.rigs, b.dataset.rig)));
  $$('[data-userig]', box).forEach(b => b.onclick = () => ctx.useRig(b.dataset.userig));
  box.querySelector('#addrig').onclick = () => rigSheet(ctx, null);
  $$('[data-item]', kitBox).forEach(b => b.onclick = () => { const [k, id] = b.dataset.item.split(':'); itemSheet(ctx, k, byId(s.kit[k], id)); });
  $$('[data-additem]', kitBox).forEach(b => b.onclick = () => itemSheet(ctx, b.dataset.additem, null));
}
