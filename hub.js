/* LadrHex v32 hub layer (UI + pure models). READ-ONLY: it never builds, signs or sends a transaction and never touches the guard, TXSEL,
   encode, simulate or plan code. It only reads window.__HL / window.__LF for display, scrolls to sections that already exist, and copies text.
   Network: one chain check per listed RPC (eth_chainId + eth_blockNumber + HEX currentDay(); no address is ever sent), display only.
   Ending a stake still goes through app.js verifiedStake(): at least two RPCs that agree, or nothing is sent. */
(() => {
  'use strict';
  const HEX = '0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39', STALE = 30, GRACE = 14;
  const host = u => String(u || '').replace(/^https:\/\//, '').split('/')[0];
  const nf = x => Number(x).toLocaleString('en-US', { maximumFractionDigits: 0 });
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const nice = d => { const t = new Date(Date.UTC(2019, 11, 3) + d * 864e5); return t.getUTCDate() + ' ' + MON[t.getUTCMonth()] + ' ' + t.getUTCFullYear(); };
  const hexOf = h => Number(BigInt(h) / 10000n) / 1e4;
  const cmp = x => x >= 1e9 ? (x / 1e9).toFixed(2) + 'B' : x >= 1e6 ? (x / 1e6).toFixed(2) + 'M' : x >= 1e4 ? (x / 1e3).toFixed(1) + 'K' : nf(x);

  /* ---------- pure: chain verdict from one round of RPC answers. res: [{url, chain, block, day}] (nulls on failure).
     state 'ok' = at least two fresh RPCs on the right chain agree on the HEX day; 'one' = only one; 'down' = none. ---------- */
  function rpcVerdict(res, chainId, primary, dflt) {
    const all = Array.isArray(res) ? res : [];
    const ok = all.filter(r => r && r.chain === chainId && Number.isFinite(r.block) && r.block > 0 && Number.isFinite(r.day) && r.day >= 0);
    const top = ok.length ? Math.max(...ok.map(r => r.block)) : 0, fresh = ok.filter(r => top - r.block <= STALE);
    const by = new Map(); fresh.forEach(r => by.set(r.day, (by.get(r.day) || []).concat(r)));
    let best = []; by.forEach(v => { if (v.length > best.length || (v.length === best.length && v[0].day > (best[0] || {}).day)) best = v; });
    const good = new Set(best.map(r => r.url)), n = best.length;
    const state = n >= 2 ? 'ok' : n === 1 ? 'one' : 'down';
    const pDead = !!primary && all.some(r => r && r.url === primary) && !good.has(primary);
    const dDead = !!dflt && dflt !== primary && all.some(r => r && r.url === dflt) && !good.has(dflt) && good.size > 0;
    const using = good.has(primary) ? primary : (all.find(r => r && good.has(r.url)) || {}).url || null;
    const switched = state !== 'down' && (pDead || dDead);
    const day = n ? best[0].day : null, wrong = all.filter(r => r && r.chain !== null && r.chain !== undefined && r.chain !== chainId).map(r => r.url);
    const text = state === 'ok' ? `Chain OK · HEX day ${day} · ${n}/${all.length} RPCs agree` + (switched ? ' · switched RPC' : '')
      : state === 'one' ? 'Only 1 RPC answering · ending stays blocked until 2 agree'
      : 'Can\u2019t reach the chain right now · your HEX is safe on-chain';
    return { state, n, total: all.length, day, switched, using, wrong, text };
  }
  /** pure: parse app.js's own "#rpcStat" line ("host: 12✓ 3✗ · host2: 4✓") → { host: {ok, fail} } */
  function parseStat(t) { const o = {}; String(t || '').split(' · ').forEach(p => { const m = /^([\w.-]+): (\d+)✓(?: (\d+)✗)?$/.exec(p.trim()); if (m) o[m[1]] = { ok: +m[2], fail: +(m[3] || 0) }; }); return o; }
  /** pure: live failover seen in the app's own reads: the primary host failed and another host answered */
  const liveSwitch = (st, primary) => { const p = st[host(primary)]; return !!(p && p.fail > 0 && Object.entries(st).some(([h, v]) => h !== host(primary) && v.ok > 0)); };

  /* ---------- pure: the one next step for a loaded address. list = window.__LF.collect(S, true) ---------- */
  function nextStep(S, list) {
    if (!S || !S.addr || S.cur === null || S.cur === undefined || !Array.isArray(list)) return null;
    const cur = S.cur, own = list.filter(x => x.src === 'wallet'), ext = list.filter(x => x.src !== 'wallet');
    const late = own.filter(x => x.status === 'late'), ready = own.filter(x => x.status === 'matured');
    const running = own.filter(x => x.status === 'active').sort((a, b) => a.due - b.due), pending = own.filter(x => x.status === 'pending');
    const extReady = ext.filter(x => x.status === 'matured' || x.status === 'late').length;
    const liq = S.bal && S.bal.HEX != null ? hexOf(S.bal.HEX) : null;
    const pl = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
    let r;
    if (late.length) r = { k: 'late', tone: 'hot', title: pl(late.length, 'stake') + ' past the free window', sub: 'HEX takes a late penalty that grows every day. End it soon.', act: 'end' };
    else if (ready.length) { const left = Math.max(0, ready[0].due + GRACE - cur); r = { k: 'ready', tone: 'go', title: pl(ready.length, 'stake') + ' ready to end', sub: `No penalty · ${left === 1 ? '1 day' : left + ' days'} left in the free window`, act: 'end' }; }
    else if (running.length) { const d = running[0].due - cur; r = { k: 'wait', tone: 'calm', title: `Next stake ends in ${d === 1 ? '1 day' : nf(d) + ' days'}`, sub: `${nice(running[0].due)} · ${cmp(running[0].hex)} HEX`, act: 'cal' }; }
    else if (pending.length) r = { k: 'pending', tone: 'calm', title: pl(pending.length, 'stake') + ' starting', sub: 'They begin on the next HEX day.', act: 'build' };
    else r = { k: 'none', tone: 'calm', title: 'No HEX stakes yet', sub: liq ? `${cmp(liq)} HEX here is not staked. Unstaked HEX earns nothing.` : 'Build a ladder in a few taps.', act: 'build' };
    r.extra = [];
    if (liq && liq >= 1 && r.k !== 'none') r.extra.push(`${cmp(liq)} HEX not staked`);
    if (extReady) r.extra.push(`${extReady} held via Hedron/Actuator: end ${extReady === 1 ? 'it' : 'them'} there`);
    r.counts = { late: late.length, ready: ready.length, running: running.length, pending: pending.length, ext: ext.length };
    return r;
  }

  /* ---------- routes onto each chain and into a stake. Every URL here was checked live (README: research/v32-hub). ---------- */
  const RISK = { direct: 'Direct', low: 'Low risk', med: 'Medium risk', swap: 'Swap risk' };
  const ROUTES = {
    pls: [
      { k: 'have', ic: '⬡', t: 'Have HEX on PulseChain', d: 'Go straight to staking.', risk: 'direct' },
      { k: 'cex', ic: '🏦', t: 'Exchange → PulseChain', via: 'Liberty Swap · CEX Deposit', d: 'Withdraw USDC, USDT or ETH from your exchange to a one-time address. Get HEX on PulseChain.', lim: 'Beta: its docs say the contract is not audited yet. 0.3% fee. Start small.', risk: 'med', links: [['https://libertyswap.finance/cex-deposit/', 'libertyswap.finance']] },
      { k: 'bank', ic: '💵', t: 'Bank → PulseChain', via: '0xCoast · US: Old Glory Bank', d: 'Buy PLS or HEX with dollars, sent to your own wallet.', lim: 'Needs a KYC account. Coast holds your dollars until you buy.', risk: 'med', links: [['https://0xcoast.com/start', '0xcoast.com'], ['https://oldglorybank.com/', 'oldglorybank.com']] },
      { k: 'bridge', ic: '🌉', t: 'Ethereum → PulseChain', via: 'Official bridge', d: 'Bridge ETH or USDC, then swap to HEX.', lim: 'Gas spikes cause delays: on 14 Oct 2026 crossings waited ~8.8h. Bridged eHEX is a different token and can\u2019t be staked here.', risk: 'med', links: [['https://bridge.pulsechain.com/', 'bridge.pulsechain.com']] },
      { k: 'swap', ic: '🔁', t: 'Swap to HEX', via: 'PulseX', d: 'Swap PLS or a stablecoin for HEX.', lim: 'Thin liquidity: big swaps move the price.', mev: 'Set a tight slippage limit. Bots (MEV) can front-run loose swaps.', risk: 'swap', links: [['https://app.pulsex.com/', 'app.pulsex.com']] }
    ],
    eth: [
      { k: 'have', ic: '⬡', t: 'Have HEX on Ethereum', d: 'Go straight to staking.', risk: 'direct' },
      { k: 'cex', ic: '🏦', t: 'Exchange → Ethereum', via: 'Your exchange', d: 'Withdraw ETH to your own wallet on Ethereum.', lim: 'Pick the Ethereum network when you withdraw. Keep ETH for gas.', risk: 'low' },
      { k: 'swap', ic: '🔁', t: 'Swap ETH to HEX', via: 'Uniswap', d: 'Swap ETH for HEX.', lim: 'Gas can cost more than a small stake earns.', mev: 'Set a tight slippage limit. An MEV-protected RPC such as MEV Blocker helps against front-running.', risk: 'swap', links: [['https://app.uniswap.org/', 'app.uniswap.org'], ['https://mevblocker.io/', 'mevblocker.io']] }
    ]
  };
  const routesFor = id => ROUTES[id === 'eth' ? 'eth' : 'pls'];
  const HUB = { rpcVerdict, parseStat, liveSwitch, nextStep, routesFor, ROUTES, RISK, host };
  if (typeof document === 'undefined' || !document.getElementById('hubRpc')) { if (typeof module !== 'undefined' && module.exports) module.exports = HUB; return; }
  window.__HUB = HUB;

  /* ================= DOM ================= */
  const $ = id => document.getElementById(id), H = () => window.__HL, body = document.body;
  const mk = (t, cls, txt, at) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; if (at) for (const k in at) e.setAttribute(k, at[k]); return e; };
  const NET = () => (H() && H().NET) || { id: 'pls', chainId: 369, rpcs: [] };
  const loaded = () => body.classList.contains('clLoaded') && !!(H() && H().S && H().S.addr);
  const primary = () => { const c = ($('rpcCustom') || {}).value; return c && /^https:\/\/\S+$/.test(c.trim()) ? c.trim() : ($('rpcSel') || {}).value || NET().rpcs[0]; };
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const go = (el, focus) => { if (!el) return; el.scrollIntoView({ behavior: reduce.matches ? 'auto' : 'smooth', block: 'start' }); if (focus) try { focus.focus({ preventScroll: true }); } catch (_) { focus.focus(); } };

  /* ---- chain check (display only) ---- */
  const hub = { v: null, at: 0, live: false, run: 0 };
  async function ask(url) {
    const ac = new AbortController(), to = setTimeout(() => ac.abort(), 6000);
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ac.signal,
        body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }, { jsonrpc: '2.0', id: 2, method: 'eth_blockNumber', params: [] }, { jsonrpc: '2.0', id: 3, method: 'eth_call', params: [{ to: HEX, data: '0x5c9302c9' }, 'latest'] }]) });
      const j = await r.json(); if (!Array.isArray(j)) return { url, chain: null, block: null, day: null };
      const g = id => { const x = j.find(y => y && y.id === id); return x && typeof x.result === 'string' && /^0x[0-9a-fA-F]+$/.test(x.result) ? x.result : null; };
      const num = h => { if (!h) return null; const v = Number(BigInt(h)); return Number.isSafeInteger(v) ? v : null; };
      return { url, chain: num(g(1)), block: num(g(2)), day: g(3) && g(3).length === 66 ? num(g(3)) : null };
    } catch (_) { return { url, chain: null, block: null, day: null }; } finally { clearTimeout(to); }
  }
  function paintRpc() {
    const b = $('hubRpc'), t = $('hubRpcT'); if (!b || !t) return; const v = hub.v; if (!v) return;
    const sw = v.switched || hub.live, txt = v.state === 'ok' && sw && !v.switched ? v.text + ' · switched RPC' : v.text;
    t.textContent = txt; b.dataset.h = v.state === 'ok' ? (sw ? 'sw' : 'ok') : v.state === 'one' ? 'warn' : 'bad';
    b.title = (v.using ? 'Using ' + host(v.using) + '. ' : '') + (v.wrong.length ? 'Wrong chain: ' + v.wrong.map(host).join(', ') + '. ' : '') + 'Click for every RPC.';
  }
  async function check() {
    const N = NET(), urls = [...new Set(N.rpcs || [])]; if (!urls.length) return; const run = ++hub.run;
    const res = await Promise.all(urls.map(ask)); if (run !== hub.run) return;
    hub.v = rpcVerdict(res, N.chainId, primary(), urls[0]); hub.at = Date.now(); paintRpc();
  }
  $('hubRpc').addEventListener('click', () => { const r = $('clRpcBtn'); if (r) r.click(); });
  const statEl = $('rpcStat'); if (statEl) new MutationObserver(() => { const was = hub.live; hub.live = liveSwitch(parseStat(statEl.textContent), primary()); if (was !== hub.live) paintRpc(); }).observe(statEl, { childList: true, characterData: true, subtree: true });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - hub.at > 300000) check().catch(() => {}); });

  /* ---- next step card ---- */
  const btn = (txt, cls, fn) => { const b = mk('button', 'hubBtn' + (cls ? ' ' + cls : ''), txt, { type: 'button' }); b.addEventListener('click', fn); return b; };
  const toBuild = () => go($('ladderP'));
  const toGap = () => { const L = window.__LF; if (L && L.gapOpen) L.gapOpen(); go($('lfGapP')); };
  const toEnd = () => { const q = $('lfQEndA'); if (q && !q.hidden) q.click(); else if (H() && H().openOldestMatured) H().openOldestMatured(); else go($('activeP')); };
  let nsig = '';
  function paintNext() {
    const box = $('hubNext'); if (!box) return; const S = H() && H().S, L = window.__LF;
    if (!loaded() || !L || !L.collect) { box.hidden = true; nsig = ''; return; }
    const r = nextStep(S, L.collect(S, true)); if (!r) { box.hidden = true; return; }
    const sig = JSON.stringify([S.addr, r]); if (sig === nsig) return; nsig = sig;
    const main = r.act === 'end' ? btn('End & mint →', 'primary', toEnd) : r.act === 'cal' ? btn('Stake calendar →', '', () => go($('lfCalP'))) : btn('Build a ladder →', 'primary', toBuild);
    const row = mk('div', 'hubNextB'); row.append(main);
    if (r.act !== 'build') row.append(btn('Build a ladder', 'ghost', toBuild));
    row.append(btn('Fill The Gap', 'ghost', toGap));
    const link = btn('🔗 Copy link', 'ghost', async () => { const u = location.origin + location.pathname + '#' + S.addr; try { await navigator.clipboard.writeText(u); link.textContent = '✓ Link copied'; } catch (_) { link.textContent = u; } setTimeout(() => { link.textContent = '🔗 Copy link'; }, 2500); });
    link.title = 'A read-only link to this view. Anyone with it can see these stakes; nothing can be signed from it.'; row.append(link);
    const txt = mk('div', 'hubNextT'); txt.append(mk('span', 'hubNextK', 'Next step'), mk('b', null, r.title), mk('span', 'small', r.sub));
    if (r.extra.length) txt.append(mk('span', 'small hubNextX', r.extra.join(' · ')));
    box.replaceChildren(txt, row); box.dataset.tone = r.tone; box.dataset.k = r.k; box.hidden = false;
  }
  let nt = 0; const nsched = () => { clearTimeout(nt); nt = setTimeout(() => { try { paintNext(); } catch (e) { console.error('hub: ' + (e && e.message)); } }, 200); };
  ['cards', 'active', 'ext'].forEach(id => { const e = $(id); if (e) new MutationObserver(nsched).observe(e, { childList: true }); });
  { const c = $('cardsP'); if (c) new MutationObserver(nsched).observe(c, { attributes: true, attributeFilter: ['hidden'] }); }
  new MutationObserver(nsched).observe(body, { attributes: true, attributeFilter: ['class'] });
  $('addr').addEventListener('input', () => { $('hubNext').hidden = true; nsig = ''; });

  /* ---- easy-route tiles + route buttons: build / gap need a loaded address first ---- */
  let want = null;
  const hint = msg => { let h = $('hubHint'); if (!h) { h = mk('div', 'small hubHint', null, { id: 'hubHint', role: 'status' }); $('status').after(h); } h.textContent = msg; h.hidden = !msg; };
  function goTo(k) {
    if (k === 'find') { go($('clConnect'), $('addr')); return; }
    if (k === 'routes') { go($('hubRoutes')); return; }
    if (k === 'safety') { go($('clSafety')); return; }
    if (k === 'build' || k === 'gap') {
      if (loaded()) { want = null; hint(''); return k === 'gap' ? toGap() : toBuild(); }
      want = k; go($('clConnect'), $('addr')); hint('Paste your address first. Then ' + (k === 'gap' ? 'Fill The Gap' : 'the ladder builder') + ' opens.');
    }
  }
  document.addEventListener('click', e => { const a = e.target && e.target.closest && e.target.closest('[data-go]'); if (!a) return; e.preventDefault(); goTo(a.getAttribute('data-go')); });
  new MutationObserver(() => { if (want && loaded()) { const k = want; want = null; hint(''); setTimeout(() => goTo(k), 400); } }).observe(body, { attributes: true, attributeFilter: ['class'] });

  /* ---- routes ---- */
  function paintRoutes() {
    const box = $('hubRL'); if (!box) return; const id = NET().id;
    box.replaceChildren(...routesFor(id).map((r, i) => {
      const c = mk('article', 'hubR', null, { 'data-k': r.k, 'data-risk': r.risk });
      const hd = mk('div', 'hubRH'); hd.append(mk('i', 'hubRI', r.ic, { 'aria-hidden': 'true' }), mk('b', null, r.t), mk('span', 'hubRisk ' + r.risk, RISK[r.risk]));
      c.append(mk('span', 'hubRN', String(i + 1), { 'aria-hidden': 'true' }), hd);
      if (r.via) c.append(mk('span', 'small hubRV', r.via));
      c.append(mk('p', 'hubRD', r.d));
      if (r.lim) c.append(mk('p', 'small hubRL2', '⚠ ' + r.lim));
      if (r.mev) c.append(mk('p', 'small hubMev', '🛡 ' + r.mev));
      const row = mk('div', 'hubRB');
      (r.links || []).forEach(([u, t]) => row.append(mk('a', 'hubExt', t + ' ↗', { href: u, target: '_blank', rel: 'noopener noreferrer', referrerpolicy: 'no-referrer' })));
      const then = mk('div', 'hubRT'); then.append(mk('span', 'small', 'Then'), mk('button', 'hubBtn primary', 'Build a ladder', { type: 'button', 'data-go': 'build' }), mk('button', 'hubBtn ghost', 'Fill The Gap', { type: 'button', 'data-go': 'gap' }));
      if (row.childElementCount) c.append(row); c.append(then); return c; }));
  }

  /* ---- safety: copy the official HEX address ---- */
  { const b = $('hubHexCopy'); if (b) b.addEventListener('click', async () => { const o = $('hubHexCopied'); try { await navigator.clipboard.writeText(HEX); o.textContent = 'Copied'; } catch (_) { const r = document.createRange(); r.selectNodeContents($('hubHexAddr')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); o.textContent = 'Selected: copy it'; } setTimeout(() => { o.textContent = ''; }, 2500); }); }

  paintRoutes(); nsched(); check().catch(() => {});
})();
