/* The user's own finished picture for a target, resized here so the NAS only stores what it needs */
const open = file => new Promise((res, rej) => {
  const url = URL.createObjectURL(file), i = new Image();
  i.onload = () => { URL.revokeObjectURL(url); res(i); };
  i.onerror = () => { URL.revokeObjectURL(url); rej(new Error(/\.(fits?|fts|xisf|tiff?)$/i.test(file.name) ? 'Browsers cannot open that format. Export a JPG or PNG first' : 'That file could not be opened as a picture')); };
  i.src = url;
});
/* Halving in steps keeps small stars from vanishing in one big jump */
function draw(img, sx, sy, sw, sh, w, h) {
  let src = img, box = [sx, sy, sw, sh], cw = Math.max(w, Math.min(sw, 4096, w * 4)), ch = Math.round(cw * h / w), c;
  for (;;) {
    c = document.createElement('canvas'); c.width = cw; c.height = ch; const g = c.getContext('2d'); if (!g) throw new Error('This picture is too large for this device');
    g.imageSmoothingQuality = 'high'; g.fillStyle = '#000'; g.fillRect(0, 0, cw, ch); g.drawImage(src, ...box, 0, 0, cw, ch);
    if (cw <= w) return c; src = c; box = [0, 0, cw, ch]; cw = Math.max(w, Math.round(cw / 2)); ch = cw === w ? h : Math.round(cw * h / w);
  }
}
const jpeg = (c, q) => { const u = c.toDataURL('image/jpeg', q); if (!u.startsWith('data:image/jpeg')) throw new Error('This picture is too large for this device'); return u.slice(u.indexOf(',') + 1); };

export function photoBox({ $, api, toast, changed }, box, t) {
  if (t.flag !== 'done' && !t.photo) return;
  box.innerHTML = `<div class="photobox"><p>${t.photo ? 'This is your photo. It shows everywhere in Nightwatch.' : 'Finished this one? Use your own photo here and in your lists.'}</p><input type="file" accept="image/*" hidden><button class="btn" data-up>${t.photo ? 'Replace photo' : 'Add my photo'}</button>${t.photo ? '<button class="btn" data-rm>Remove</button>' : ''}</div>`;
  const wrap = box.firstElementChild, input = $('input', box), up = $('[data-up]', box);
  const send = async file => {
    if (!file || up.disabled) return; const label = up.textContent; up.disabled = true; up.textContent = 'Saving';
    try {
      const i = await open(file), W = i.naturalWidth, H = i.naturalHeight, k = Math.min(1, 2400 / Math.max(W, H)), s = Math.min(W, H);
      const frame = jpeg(draw(i, 0, 0, W, H, Math.max(1, Math.round(W * k)), Math.max(1, Math.round(H * k))), .9), thumb = jpeg(draw(i, (W - s) / 2, (H - s) / 2, s, s, 320, 320), .88);
      await api(`api/target/${t.id}/photo`, 'PUT', { frame, thumb }); toast(`Your ${t.name} photo is in`); await changed();
    } catch (e) { toast(e.message); up.disabled = false; up.textContent = label; }
    input.value = '';
  };
  up.onclick = () => input.click(); input.onchange = () => send(input.files[0]);
  wrap.ondragover = e => { e.preventDefault(); wrap.classList.add('drop'); }; wrap.ondragleave = () => wrap.classList.remove('drop');
  wrap.ondrop = e => { e.preventDefault(); wrap.classList.remove('drop'); send(e.dataTransfer.files[0]); };
  const rm = $('[data-rm]', box); if (rm) rm.onclick = async () => { if (rm.textContent === 'Remove') { rm.textContent = 'Confirm remove'; return; } try { await api(`api/target/${t.id}/photo`, 'DELETE'); toast('Back to the survey photo'); await changed(); } catch (e) { toast(e.message); } };
}
