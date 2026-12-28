/* Signing in from away, in Settings */
const ago = u => { const d = Math.floor((Date.now() / 1000 - u) / 86400); return d < 1 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`; };
export async function loginBox(ctx, el) {
  const { esc, api, toast } = ctx; let d; try { d = await api('api/login'); } catch (e) { if (el.isConnected) el.innerHTML = `<h2>Away from home</h2><p>${esc(e.message)}</p>`; return; }
  if (!el.isConnected) return; const again = () => loginBox(ctx, el), $ = s => el.querySelector(s);
  const field = `<form class="pw"><input type="text" autocomplete="username" value="nightwatch" hidden>${d.home ? '' : '<label class="field">Current password<input type="password" name="c" maxlength="128" autocomplete="current-password" required></label>'}<label class="field">New password<input type="password" name="a" minlength="12" maxlength="128" autocomplete="new-password" required></label><label class="field">Type it again<input type="password" name="b" maxlength="128" autocomplete="new-password" required></label><button class="btn main">${d.set || !d.home ? 'Change password' : 'Set password'}</button></form><p class="faint">At least 12 characters, and not one you use anywhere else.${!d.home ? ' Changing it signs your other devices out.' : d.set ? ' Changing it signs every device out.' : ''}</p>`;
  el.innerHTML = `<h2>Away from home</h2>${!d.home ? `<p>You are signed in on this device. You can see and sign out your other devices when you are at home.</p><details><summary>Change password</summary>${field}</details><button class="btn" id="out">Sign out</button>` : `
  <p>${d.set ? 'Sign in with your password at the top of the limited page to get the full app from anywhere. A device stays signed in until it goes unused for 90 days.' : 'Set a password to use the full app from anywhere. Until then, there is no way to sign in from outside. You never need it at home.'}</p>
  ${d.sessions.map(x => `<div class="siterow"><div class="who-in"><b>${esc(x.name)}</b><span>${x.id === d.this?.id ? 'This device' : `Used ${ago(x.used)}`}, signed in ${ago(x.added)}</span></div><button class="btn" data-end="${x.id}" aria-label="Sign out ${esc(x.name)}">Sign out</button></div>`).join('')}
  ${!d.secure ? `<p class="faint">To ${d.set ? 'change the' : 'set a'} password, open Nightwatch at its https address first.</p>` : d.set ? `<details><summary>Change password</summary>${field}</details>` : field}
  ${d.set ? '<button class="btn" id="off">Turn off sign in</button>' : ''}`}`;
  const sure = (b, fn) => { if (b) b.onclick = async () => { if (!b.dataset.sure) { const t = b.textContent; b.dataset.sure = 1; b.textContent = 'Confirm'; b.style.color = 'var(--no)'; setTimeout(() => { delete b.dataset.sure; b.textContent = t; b.style.color = ''; }, 3000); return; } try { await fn(); } catch (e) { toast(e.message); } }; };
  const f = $('.pw'); if (f) f.onsubmit = async e => {
    e.preventDefault(); if (f.elements.a.value !== f.elements.b.value) return toast('The two passwords do not match');
    const b = f.querySelector('button'); b.disabled = true;
    try { await api('api/login/password', 'PUT', { password: f.elements.a.value, current: f.elements.c?.value ?? '' }); toast('Password changed'); again(); } catch (x) { toast(x.message); b.disabled = false; }
  };
  el.querySelectorAll('[data-end]').forEach(b => sure(b, async () => { await api(`api/login/sessions/${b.dataset.end}`, 'DELETE'); toast('Signed out'); again(); }));
  sure($('#off'), async () => { await api('api/login/password', 'DELETE'); toast('Sign in is off'); again(); });
  sure($('#out'), async () => { await api('api/login', 'DELETE'); try { localStorage.removeItem('signedin'); await Promise.all((await caches.keys()).map(k => caches.delete(k))); } catch {} location.reload(); });
}
