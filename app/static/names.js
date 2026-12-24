/* How a target is named: the common name, with its catalog designation beside it */
const KIND = { snr: 'supernova remnant', reflection: 'reflection nebula', emission: 'emission nebula', planetary: 'planetary nebula', dark: 'dark nebula', globular: 'globular cluster', 'milky way': 'Milky Way field' };
export const kindName = k => KIND[k] || k;
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
/* Designations the name does not already say. Many targets have no nickname, so their name is the designation. */
export const desig = t => (t.cat || '').split(', ').filter(c => c && !t.name.includes(c)).join(', ');
/* As one line of text, for labels and menus */
export const fullName = t => desig(t) ? `${t.name} (${desig(t)})` : t.name;
/* As a heading. Without a nickname, the kind of object says more than repeating the number. */
export const title = t => { const c = desig(t) || (t.cat && kindName(t.kind)); return esc(t.name) + (c ? ` <small class="cat">${esc(c)}</small>` : ''); };
/* Short, for the sky and the timeline */
export const nick = t => t.name.replace(/ \(.*/, '').replace(/ Nebula$| Galaxy$| region$/i, '');
