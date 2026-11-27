/* LadrHex Classic v2 UI layer (UI only). Never builds, signs or sends a transaction: it only fills the same inputs a user
   would type into, clicks the app's own buttons, reads window.__HL.S for display, and draws the background.
   Network: none, except the optional "Test speeds" button (one eth_blockNumber per listed RPC, no address). */
(() => {
  'use strict';
  const $ = id => document.getElementById(id), H = () => window.__HL, body = document.body;
  const mk = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const DAY0 = Date.UTC(2019, 11, 3), MS = 864e5;
  const iso = d => new Date(DAY0 + d * MS).toISOString().slice(0, 10);
  const hexDayNow = () => Math.floor((Date.now() - DAY0) / MS);
  const nf = (x, d = 0) => x.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 });
  const big = (v, dec) => v == null ? null : Number(v / 10n ** BigInt(Math.max(0, dec - 4))) / 1e4;   // BigInt units -> Number (display only)
  const compact = x => x >= 1e12 ? nf(x / 1e12, 2) + 'T' : x >= 1e9 ? nf(x / 1e9, 2) + 'B' : x >= 1e6 ? nf(x / 1e6, 2) + 'M' : x >= 1e5 ? nf(x / 1e3, 1) + 'K' : nf(x, x < 10 ? 2 : 0);
  const unitStr = (v, dec) => { const s = v.toString().padStart(dec + 1, '0'); const i = s.slice(0, -dec), f = s.slice(-dec).replace(/0+$/, ''); return f ? i + '.' + f : i; };
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const fire = (el, ev) => el.dispatchEvent(new Event(ev, { bubbles: true }));

  /* ---------- background: honeycomb in the logo palette; a few cells softly light up. Static grid is pre-drawn once;
     each frame only blits it and fills <=9 hexes. Capped at 12 fps, stops when hidden / reduced-motion / paused. ---------- */
  const STOPS = [[255, 196, 0], [255, 122, 26], [255, 45, 135], [232, 60, 240]];
  const mix = f => { f = Math.max(0, Math.min(1, f)) * 3; const i = Math.min(2, Math.floor(f)), r = f - i, a = STOPS[i], b = STOPS[i + 1]; return a.map((v, j) => Math.round(v + (b[j] - v) * r)).join(','); };
  const col = f => `rgb(${mix(f)})`;
  const cv = $('clBg'), cx = cv.getContext('2d'); let W = 0, Hh = 0, cells = [], lit = [], timer = 0, on = true, base = null;
  const R = 30, FPS = 12;
  const hexPath = (c, x, y, r) => { c.beginPath(); for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i - Math.PI / 2; c.lineTo(x + r * Math.cos(a), y + r * Math.sin(a)); } c.closePath(); };
  function resize() { W = cv.width = innerWidth; Hh = cv.height = innerHeight; const w = Math.sqrt(3) * R, h = 1.5 * R; cells = [];
    for (let row = 0; row * h < Hh + 2 * R; row++) for (let x = row & 1 ? w / 2 : 0; x < W + w; x += w) cells.push([x, row * h]);
    base = document.createElement('canvas'); base.width = W; base.height = Hh; const b = base.getContext('2d');
    const g = b.createLinearGradient(0, 0, W, Hh); g.addColorStop(0, 'rgba(255,196,0,.10)'); g.addColorStop(.35, 'rgba(255,122,26,.09)'); g.addColorStop(.7, 'rgba(255,45,135,.08)'); g.addColorStop(1, 'rgba(232,60,240,.07)');
    b.strokeStyle = g; b.lineWidth = 1; for (const [x, y] of cells) { hexPath(b, x, y, R - 1.5); b.stroke(); }
    const fade = b.createLinearGradient(0, 0, 0, Hh); fade.addColorStop(0, 'rgba(0,0,0,1)'); fade.addColorStop(1, 'rgba(0,0,0,.35)');
    b.globalCompositeOperation = 'destination-in'; b.fillStyle = fade; b.fillRect(0, 0, W, Hh);
    lit = []; frame(performance.now()); }
  function frame(t) { cx.clearRect(0, 0, W, Hh); if (base) cx.drawImage(base, 0, 0); const k = t / 1000;
    if (on && lit.length < Math.min(9, cells.length / 30) && Math.random() < .3) { const c = cells[Math.floor(Math.random() * cells.length)]; lit.push({ x: c[0], y: c[1], b: k, l: 2.5 + Math.random() * 3 }); }
    lit = lit.filter(q => k - q.b < q.l);
    for (const q of lit) { const a = Math.sin(Math.PI * (k - q.b) / q.l), m = mix(q.x / W * .6 + q.y / Hh * .4);
      hexPath(cx, q.x, q.y, R - 3); cx.fillStyle = `rgba(${m},${a * .09})`; cx.fill(); cx.strokeStyle = `rgba(${m},${a * .5})`; cx.lineWidth = 1.2; cx.stroke(); } }
  const loop = () => { timer = 0; if (!on || document.hidden) return; requestAnimationFrame(ts => { frame(ts); sp.step(ts); }); timer = setTimeout(loop, 1000 / FPS); };
  /* ---------- space layer: slow 3-layer parallax starfield with gentle twinkle + an occasional shooting star (every ~8-20 s).
     Own canvas behind everything, pointer-events none. ~60-170 stars, drawn in the same 12 fps tick as the honeycomb (one repaint, not two; 33 fps only during a shooting star), DPR capped at 1.5, no work while the tab is hidden, static when motion is off / reduced. ---------- */
  const sp = (() => { const c = $('clSpace'), x = c.getContext('2d'); let w = 0, h = 0, dpr = 1, stars = [], run = false, raf = 0, last = 0, t0 = 0, shoot = null, nextShoot = 0, frames = 0, shoots = 0, builds = 0;
    const TINT = ['255,255,255', '255,233,196', '255,206,230', '226,214,255'], LAY = [{ f: .5, r: .85, v: 1.2, a: .5 }, { f: .35, r: 1.2, v: 2.6, a: .68 }, { f: .15, r: 1.7, v: 4.6, a: .95 }];
    const rnd = (a, b) => a + Math.random() * (b - a);
    function build() { builds++; dpr = Math.min(window.devicePixelRatio || 1, 1.5); w = innerWidth; h = innerHeight; c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      const n = Math.max(60, Math.min(170, Math.round(w * h / 9000))); stars = [];
      LAY.forEach((L, li) => { for (let i = 0; i < Math.round(n * L.f); i++) stars.push({ l: li, x: Math.random() * w, y: Math.random() * h, p: Math.random() * 6.283, s: rnd(.5, 1.5), c: TINT[Math.floor(Math.random() * TINT.length)] }); }); }
    function draw(t, dt) { x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h);
      for (const s of stars) { const L = LAY[s.l]; if (dt) { s.x -= L.v * dt; s.y += L.v * .22 * dt; if (s.x < -2) s.x += w + 4; if (s.y > h + 2) s.y -= h + 4; }
        const a = L.a * (run ? .68 + .32 * Math.sin(t * s.s + s.p) : .85); x.fillStyle = `rgba(${s.c},${a.toFixed(3)})`;
        if (L.r > 1) { x.beginPath(); x.arc(s.x, s.y, L.r * .8, 0, 6.283); x.fill(); } else x.fillRect(s.x, s.y, L.r * 1.4, L.r * 1.4); }
      if (shoot) { const k = (t - shoot.b) / shoot.l; if (k >= 1) shoot = null; else { const hx = shoot.x + shoot.dx * shoot.v * (t - shoot.b), hy = shoot.y + shoot.dy * shoot.v * (t - shoot.b), len = shoot.len * Math.sin(Math.PI * Math.min(1, k * 1.15)), al = Math.sin(Math.PI * k);
          const g = x.createLinearGradient(hx, hy, hx - shoot.dx * len, hy - shoot.dy * len); g.addColorStop(0, `rgba(255,236,214,${(.85 * al).toFixed(3)})`); g.addColorStop(.35, `rgba(255,122,26,${(.35 * al).toFixed(3)})`); g.addColorStop(1, 'rgba(232,60,240,0)');
          x.strokeStyle = g; x.lineWidth = 1.6; x.lineCap = 'round'; x.beginPath(); x.moveTo(hx, hy); x.lineTo(hx - shoot.dx * len, hy - shoot.dy * len); x.stroke();
          x.fillStyle = `rgba(255,244,230,${(.9 * al).toFixed(3)})`; x.beginPath(); x.arc(hx, hy, 1.4, 0, 6.283); x.fill(); } } }
    function launch(t, o) { const dir = Math.random() < .5 ? 1 : -1, ang = rnd(.38, .6); shoot = Object.assign({ b: t, l: rnd(.8, 1.2), x: dir > 0 ? rnd(0, w * .6) : rnd(w * .4, w), y: rnd(0, h * .4), dx: dir * Math.cos(ang), dy: Math.sin(ang), v: rnd(620, 900), len: rnd(110, 170) }, o || {}); shoots++; }   /* o: test/demo override of the start point only */
    function step(ts) { if (!run || document.hidden) return; const dt = Math.min(.25, (ts - last) / 1000 || 0); last = ts; const t = ts / 1000; frames++;
      if (!nextShoot) nextShoot = t + rnd(4, 9); if (!shoot && t >= nextShoot) { launch(t); nextShoot = t + rnd(8, 20); if (!raf) raf = requestAnimationFrame(fast); } draw(t, dt); }
    function fast(ts) { raf = 0; if (!run || document.hidden || !shoot) return; raf = requestAnimationFrame(fast); if (ts - last < 30) return; step(ts); }   /* ~33 fps only while a shooting star is crossing */
    function set(v) { run = v; if (raf) { cancelAnimationFrame(raf); raf = 0; } if (!v) { shoot = null; draw(0, 0); } else { last = performance.now(); nextShoot = 0; } }
    function resume() { if (run && !document.hidden) last = performance.now(); }
    addEventListener('resize', () => { clearTimeout(build.t); build.t = setTimeout(() => { if (innerWidth === w && Math.abs(innerHeight - h) < 160) return;   /* phone address bar sliding in/out while scrolling: keep the same stars (rebuilding re-randomised them = a visible flash) */
        build(); if (!run) draw(0, 0); }, 150); });
    document.addEventListener('visibilitychange', resume); build(); draw(0, 0);
    window.__LSPACE = { stats: () => ({ builds, running: run, stars: stars.length, frames, shoots, dpr, shooting: !!shoot, hidden: document.hidden }), shoot: o => { launch(performance.now() / 1000, o); if (run && !raf) raf = requestAnimationFrame(fast); if (!run) draw(performance.now() / 1000, 0); } };
    return { set, step }; })();
  const mBtn = $('clMotion');
  function setMotion(v, save) { on = v && !reduce.matches; mBtn.setAttribute('aria-pressed', String(!on)); mBtn.title = on ? 'Pause background animation' : 'Play background animation'; body.classList.toggle('clStill', !on); sp.set(on);
    if (save) try { localStorage.setItem('ladr.motion', v ? 'on' : 'off'); } catch (_) {}
    clearTimeout(timer); timer = 0; if (on) loop(); }
  mBtn.addEventListener('click', () => setMotion(!on, true));
  let pref = 'on'; try { pref = localStorage.getItem('ladr.motion') || 'on'; } catch (_) {}
  addEventListener('resize', () => { clearTimeout(resize.t); resize.t = setTimeout(resize, 150); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && on && !timer) loop(); });
  reduce.addEventListener && reduce.addEventListener('change', () => setMotion(pref !== 'off', false));
  resize(); setMotion(pref !== 'off', false);

  /* ---------- vertical ladder (example + live builder): one hexagon node per rung, soonest at the bottom.
     Planned rungs have served 0 days, so the fill shows how close each rung's end is on HEX's 5555-day scale. ---------- */
  const yrs = d => d >= 365 ? '≈' + nf(d / 365.25, 1) + ' yrs' : d + ' days';
  function timeline(box, rungs, lock, opts = {}) {
    const ok = rungs.filter(r => r.ok); const L = mk('div', 'lad');
    L.setAttribute('role', 'list'); L.setAttribute('aria-label', 'Ladder, one rung per stake, longest at the top');
    L.append(mk('div', 'ladCap', '↑ ends later'));
    rungs.map((r, i) => [r, i]).sort((a, b) => (b[0].ok ? b[0].days : -1) - (a[0].ok ? a[0].days : -1)).forEach(([r, i]) => {
      const row = mk('div', 'lr' + (r.ok ? '' : ' bad')); row.setAttribute('role', 'listitem');
      const end = r.ok && lock != null ? iso(lock + r.days) : null;
      row.setAttribute('aria-label', r.ok ? `Rung ${i + 1}: ${r.days} days${end ? ', ends ' + end : ''}${r.amt ? ', ' + r.amt + ' HEX' : ''}` : `Rung ${i + 1}: invalid days`);
      const l = mk('div', 'lrL'); l.append(mk('b', '', end || (r.ok ? nf(r.days) + ' days' : 'invalid')), mk('small', '', r.ok ? nf(r.days) + 'd · ' + yrs(r.days) : 'days must be 1–5555'));
      const m = mk('div', 'lrM'), hx = mk('span', 'hx'), fill = mk('i');
      const f = r.ok ? Math.max(.08, 1 - r.days / 5555) : 0; hx.style.setProperty('--f', (f * 100).toFixed(1) + '%');
      hx.style.setProperty('--c', r.ok ? col(r.days / 5555) : '#ff4545'); hx.append(fill, mk('b', '', String(i + 1))); m.append(hx);
      const rr = mk('div', 'lrR'); rr.append(mk('b', '', r.amt ? r.amt + ' HEX' : '— HEX'), mk('small', '', 'rung ' + (i + 1)));
      row.append(l, m, rr); L.append(row); });
    L.append(mk('div', 'ladCap ground', 'today · stakes lock from the next HEX day'));
    const sum = mk('div', 'tls');
    if (ok.length && lock != null) { const ds = ok.map(r => r.days).sort((a, b) => a - b); const gap = ds.length > 1 ? Math.round((ds[ds.length - 1] - ds[0]) / (ds.length - 1)) : null;
      sum.append(mk('span', '', 'First unlock '), mk('b', '', iso(lock + ds[0])), mk('span', '', ' · last '), mk('b', '', iso(lock + ds[ds.length - 1])), gap ? mk('span', '', ` · a rung about every ${gap >= 365 ? (Math.abs(gap / 365.25 - 1) < .05 ? 'year' : nf(gap / 365.25, 1) + ' years') : gap + ' days'}`) : ''); }
    if (opts.note) sum.append(mk('span', 'small', ' ' + opts.note));
    box.replaceChildren(L, sum);
  }
  /* example (labelled, not anyone's data) */
  timeline($('clDemoTL'), [5555, 4444, 3333, 2222, 1111].map(d => ({ days: d, ok: true, amt: '1,000' })), hexDayNow() + 1, { note: 'Example amounts. Dates assume you start today.' });

  /* ---------- ladder builder helpers ---------- */
  const S = () => H() && H().S;
  const rows = () => [...document.querySelectorAll('#ladRows .lrow')];
  function liveTL() { const s = S(); if (!s) return; const lock = s.cur != null ? s.cur + 1 : null;
    const r = rows().map(x => { const d = Number(x.querySelector('.ld').value), a = x.querySelector('.la').value.trim(); return { days: d, ok: Number.isInteger(d) && d >= 1 && d <= 5555, amt: a && !isNaN(+a) ? nf(+a, 2) : '' }; });
    timeline($('clTL'), r, lock);
    const b = s.bal && s.bal.HEX; $('clBal').textContent = b != null ? 'Liquid: ' + nf(big(b, 8), 2) + ' HEX' : '';
  }
  new MutationObserver(liveTL).observe($('ladTot'), { childList: true, characterData: true, subtree: true });
  $('clYearly').addEventListener('click', () => { rows().forEach((r, i) => { const d = r.querySelector('.ld'); d.value = Math.min(5555, 365 * (i + 1)); fire(d, 'input'); }); });
  $('clCustom').addEventListener('click', () => { const d = document.querySelector('#ladRows .lrow .ld'); if (d) { d.scrollIntoView({ block: 'center', behavior: reduce.matches ? 'auto' : 'smooth' }); d.focus(); d.select(); } });
  const stepN = k => { const n = $('ladN'); n.value = Math.max(1, Math.min(20, (Number(n.value) | 0) + k)); fire(n, 'change'); };
  $('clMinus').addEventListener('click', () => stepN(-1)); $('clPlus').addEventListener('click', () => stepN(1));
  document.querySelectorAll('[data-pct]').forEach(b => b.addEventListener('click', () => { const s = S(); const bal = s && s.bal && s.bal.HEX;
    if (bal == null) { $('clBal').textContent = 'Load an address first'; return; }
    $('ladTotal').value = unitStr(bal * BigInt(b.dataset.pct) / 100n, 8); document.querySelector('[data-preset="split"]').click(); }));
  $('clTxOn').addEventListener('click', () => { const t = $('txMode'); if (!t.checked) { t.checked = true; fire(t, 'change'); } });

  /* ---------- hexagon progress badges on stake rows: fill = % of the stake served; ready to End & mint = glowing pulse.
     Badges carry no text (aria-label/title only), so the tables' text, filters and CSV are unchanged. ---------- */
  function badge(x) { const s = S(), d = H().derive(x); const served = x.unlockedDay ? 1 : s.cur < x.lockedDay ? 0 : Math.min(1, (s.cur - x.lockedDay) / x.stakedDays);
    const ready = d.matured && !x.unlockedDay, p = Math.floor(served * 100), lab = `${p}% served` + (ready ? ', ready to End & mint' : '');
    const b = mk('span', 'hxb' + (ready ? ' ready' : '')); b.setAttribute('role', 'img'); b.setAttribute('aria-label', lab); b.title = lab; b.style.setProperty('--p', p + '%'); b.append(mk('i')); return b; }
  function badges() { const s = S(); if (!s || s.cur == null || !s.stakes) return; const m = new Map(s.stakes.filter(x => !x.failed).map(x => [String(x.stakeId), x]));
    document.querySelectorAll('#active tbody tr').forEach(tr => { const td = tr.children[1]; if (!td || td.querySelector('.hxb')) return; const x = m.get(td.textContent.trim()); if (x) td.prepend(badge(x)); });
    document.querySelectorAll('#tbl tbody tr[data-id]').forEach(tr => { const x = m.get(tr.dataset.id), td = tr.querySelector('td.mono'); if (x && td && !td.querySelector('.hxb') && td.textContent.trim() === tr.dataset.id) td.prepend(badge(x)); });
    document.querySelectorAll('#acts .act').forEach(a => { if (a.querySelector('.hxb')) return; const t = a.querySelector('b'), mm = t && /^Stake (\d+) /.exec(t.textContent), x = mm && m.get(mm[1]); if (x) t.prepend(badge(x)); }); }
  const bo = new MutationObserver(badges); bo.observe($('active'), { childList: true }); bo.observe($('tbl').tBodies[0], { childList: true }); bo.observe($('acts'), { childList: true });

  /* ---------- overview stats (real data only, from the loaded address) ---------- */
  function stats() { const s = S(); const box = $('clStats'); if (!s || s.cur == null || !s.stakes) { box.replaceChildren(); return; }
    const ok = s.stakes.filter(x => !x.failed); const D = ok.map(x => [x, H().derive(x)]);
    const hearts = ok.reduce((a, x) => a + x.hearts, 0n), shares = ok.reduce((a, x) => a + x.shares, 0n);
    const ready = D.filter(([x, d]) => d.matured && !x.unlockedDay); const up = D.filter(([, d]) => !d.matured).sort((a, b) => a[1].due - b[1].due);
    const tile = (k, v, u, sub, cls, href) => { const t = mk(href ? 'a' : 'div', 'st' + (cls ? ' ' + cls : '')); if (href) t.href = href; const vv = mk('div', 'v', v); if (u) vv.append(mk('small', '', u)); t.append(mk('div', 'k', k), vv, mk('div', 's', sub)); return t; };
    const n = up[0];
    box.replaceChildren(
      tile('Total HEX staked', compact(big(hearts, 8)), 'HEX', `${ok.length} stake${ok.length === 1 ? '' : 's'}`),
      tile('T-shares', nf(big(shares, 12), 3), 'T', 'your share of daily payouts'),
      n ? tile('Next stake ending', n[1].daysLeft + (n[1].daysLeft === 1 ? ' day' : ' days'), '', `${iso(n[1].due)} · ${compact(big(n[0].hearts, 8))} HEX`, '', '#activeP') : tile('Next stake ending', '—', '', 'no running stakes'),
      tile('Ready to End & mint', String(ready.length), '', ready.length ? `stake${ready.length === 1 ? '' : 's'} at or past due` : 'nothing due right now', ready.length ? 'hot' : 'calm', '#activeP'));
    badges();
    const nb = $('clNavReady'); nb.hidden = !ready.length; nb.textContent = ready.length;
  }
  new MutationObserver(stats).observe($('cards'), { childList: true });
  /* v18/v20: Liquid + Staked + Combined + Estimated total HEX at the top of "Your stakes" (read-only; figures from window.__HL.holdTotals, same as Overview) */
  function hold() { const s = S(), box = $('clHold'), Hh = H(); if (!box) return; if (!s || !s.addr || !s.stakes || !s.bal || $('cardsP').hidden) { box.hidden = true; return; }
    const t = Hh.holdTotals(s), f = v => v == null ? '—' : nf(big(v, 8), 2);
    $('clHoldLiq').textContent = f(t.liquid); $('clHoldStk').textContent = nf(big(t.staked, 8), 2);
    $('clHoldN').textContent = `in ${t.n} stake${t.n === 1 ? '' : 's'}`;
    $('clHoldComb').textContent = f(t.combined); $('clHoldEst').textContent = t.estimated == null ? '—' : '~' + f(t.estimated);
    const ct = $('clHoldCombTip'); if (ct) ct.textContent = t.tipCombined;
    const et = $('clHoldEstTip'); if (et) et.textContent = t.tipEstimated;
    box.hidden = false; }
  new MutationObserver(hold).observe($('cards'), { childList: true }); new MutationObserver(hold).observe($('cardsP'), { attributes: true, attributeFilter: ['hidden'] });
  new MutationObserver(hold).observe($('banners'), { childList: true, subtree: true, characterData: true }); new MutationObserver(hold).observe($('ladTot'), { childList: true, subtree: true, characterData: true }); hold();

  /* ---------- loaded state ---------- */
  let wasLoaded = false;
  /* Start, then Build: the connect box stays first and Build follows it. Jump to the top after the first load. */
  const syncLoaded = () => { const l = !$('cardsP').hidden; body.classList.toggle('clLoaded', l); $('load').textContent = l ? 'Reload' : 'Find stakes'; $('clDemo').hidden = l; if (l && !wasLoaded && scrollY > 0) scrollTo({ top: 0, behavior: 'instant' }); wasLoaded = l; };
  new MutationObserver(syncLoaded).observe($('cardsP'), { attributes: true, attributeFilter: ['hidden'] }); syncLoaded();
  /* the read-only hint sits under the ladder CTA */
  /* mirror of the Transaction mode switch at the top of the Stakes sheet: it only drives the app's own #txMode (same change event), nothing else */
  const mirrors = ['clTxTop', 'clTxAct'].map($);
  const syncTx = () => { body.classList.toggle('clTx', $('txMode').checked); mirrors.forEach(m => { m.checked = $('txMode').checked; }); };
  mirrors.forEach(m => m.addEventListener('change', () => { const t = $('txMode'); if (t.checked !== m.checked) { t.checked = m.checked; fire(t, 'change'); } }));
  $('txMode').addEventListener('change', syncTx); new MutationObserver(syncTx).observe($('roLine'), { childList: true }); syncTx();

  /* Portfolio remains above the builder. Urgency is shown on the relevant stake, never a separate box. */
  /* ---------- network switch (PulseChain default, Ethereum optional): saves the choice and reloads, so Transaction mode is OFF afterwards ---------- */
  { const sw = $('clNetSw'), cur = () => (H() && H().NET ? H().NET.id : 'pls');
    const mark = () => sw.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.n === cur())));
    sw.querySelectorAll('button').forEach(b => b.addEventListener('click', () => { if (b.dataset.n !== cur()) H().setNet(b.dataset.n); })); mark(); addEventListener('load', mark); }

  /* ---------- transaction preview: tag the fixed-contract lines (app.js only renders names from its fixed list) ---------- */
  new MutationObserver(() => { const b = $('dlgBody');
    b.querySelectorAll(':scope > div.small').forEach(d => { const t = d.textContent;
      if (/^(Contract|Recipient|Token recipient|Function|Value sent):/.test(t)) d.classList.add('clTxLine');
      if (/^Contract: /.test(t)) d.classList.add('clFixed'); });
    const det = b.querySelector(':scope > details'); if (det) det.classList.add('clMore'); }).observe($('dlgBody'), { childList: true });

  /* ---------- RPC picker with latency + health ---------- */
  const sel = $('rpcSel'), dlg = $('clRpcDlg'), list = $('clRpcList'); let res = {};
  const host = u => u.replace(/^https:\/\//, '').split('/')[0];
  const label = () => { const u = /^https:\/\/\S+$/.test($('rpcCustom').value.trim()) ? $('rpcCustom').value.trim() : sel.value; const r = res[u];
    $('clRpcLbl').textContent = host(u || 'RPC').replace(/^(pulsechain-rpc|rpc-pulsechain|ethereum-rpc|eth-mainnet|virginia\.rpc|rpc)\./, '').replace(/\.(com|io|org)$/, '') + (r && r.ms != null ? ' · ' + r.ms + 'ms' : '');
    $('clRpcBtn').dataset.h = r ? r.h : ''; };
  async function probe(u) { const ac = new AbortController(), to = setTimeout(() => ac.abort(), 5000), t0 = performance.now();
    try { const r = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}', signal: ac.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
      const j = await r.json(); const ms = Math.round(performance.now() - t0); const bn = parseInt(j.result, 16); return Number.isFinite(bn) ? { ms, bn } : { err: 'bad reply' };
    } catch (e) { return { err: e.name === 'AbortError' ? 'timeout' : 'unreachable' }; } finally { clearTimeout(to); } }
  const urls = () => { const u = [...sel.options].map(o => o.value); const c = $('rpcCustom').value.trim(); if (/^https:\/\/\S+$/.test(c) && !u.includes(c)) u.unshift(c); return u; };
  function drawList() { const c = $('rpcCustom').value.trim(), custom = /^https:\/\/\S+$/.test(c);
    const tested = Object.values(res).filter(r => r.ms != null); const fastest = tested.length ? tested.reduce((a, b) => a.ms <= b.ms ? a : b) : null;
    list.replaceChildren(...urls().map(u => { const r = res[u], isC = custom && u === c, cur = isC || (!custom && u === sel.value);
      const b = mk('button', 'rpcRow' + (cur ? ' on' : '')); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(cur));
      const nm = mk('span', 'nm'); nm.append(mk('b', '', host(u)), mk('small', '', isC ? 'custom (used first)' : r && fastest && r === fastest ? 'fastest' : ''));
      const st = mk('span', 'lat ' + (r ? r.h : 'wait'), r ? (r.ms != null ? r.ms + 'ms' : r.err) : '…');
      if (r && r.bn) st.title = 'block ' + r.bn.toLocaleString() + (r.lag ? ` (${r.lag} behind)` : '');
      b.append(mk('i', 'radio'), nm, st);
      b.addEventListener('click', () => { if (isC) return; if (custom) { $('clRpcSum').textContent = 'A custom RPC is set in Network settings and is used first. Clear it to use this one.'; return; } sel.value = u; fire(sel, 'change'); drawList(); label(); });
      return b; })); }
  async function test() { res = {}; drawList(); $('clRpcSum').textContent = 'testing…';
    const us = urls(); const out = await Promise.all(us.map(probe)); const best = Math.max(0, ...out.map(o => o.bn || 0));
    us.forEach((u, i) => { const o = out[i]; o.lag = o.bn ? best - o.bn : null; o.h = o.err ? 'bad' : o.lag > 5 ? 'warn' : 'ok'; res[u] = o; });
    const good = out.filter(o => o.h === 'ok').length; $('clRpcSum').textContent = `${good}/${us.length} healthy · checked ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`; drawList(); label(); }
  const openRpc = () => { drawList(); if (!dlg.open) dlg.showModal(); test(); };
  $('clRpcBtn').addEventListener('click', openRpc); $('clRpcTest').addEventListener('click', openRpc);
  $('clRpcRe').addEventListener('click', test); $('clRpcX').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  sel.addEventListener('change', label); $('rpcCustom').addEventListener('change', label); label();

  /* ---------- COM referral: a plain-language card where COM is minted. UI only: it READS the existing #selfRef checkbox and, when the user presses the
     button, clicks that same checkbox (so the app's own change handler saves it). It never sets a referrer address itself. ---------- */
  { const ref = $('selfRef'), st = $('refState'), flip = $('refFlip'), note = $('refNote');
    if (ref && st && flip) { const sync = () => { const on = ref.checked;
        st.textContent = on ? 'ON · goes to the LadrHex creators' : 'OFF · goes to the COM creator'; st.className = 'clRefState ' + (on ? 'on' : 'off');
        flip.textContent = on ? 'Turn off' : 'Turn on'; flip.setAttribute('aria-label', on ? 'Turn off the 1% COM referral to the LadrHex creators' : 'Turn on the 1% COM referral to the LadrHex creators');
        if (note) note.textContent = on ? 'COM referral is ON: the extra 1% that Communis creates on each COM mint goes to the LadrHex creators and costs you nothing. You can turn it off in the COM panel.' : 'COM referral is OFF: the extra 1% that Communis creates on each COM mint goes to the COM creator. You can turn it on in the COM panel.'; };
      flip.addEventListener('click', () => ref.click()); ref.addEventListener('change', sync); sync(); } }

  /* ---------- nav: highlight the section in view ---------- */
  if ('IntersectionObserver' in window) { const links = [...document.querySelectorAll('.clNav a')];
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) links.forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + e.target.id)); }), { rootMargin: '-40% 0px -55% 0px' });
    links.forEach(a => { const t = document.querySelector(a.getAttribute('href')); if (t) io.observe(t); }); }
})();
