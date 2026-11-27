'use strict';
(() => {
/* ================= constants ================= */
const C = {
  HEX:  '0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39',
  HDRN: '0x3819f64f282bf135d62168C1e513280dAF905e06',
  HSIM: '0x8BD3d1472A656e312E94fB1BbdD599B8C51D18e3',
  COM:  '0x5A9780Bfe63f3ec57f01b087cD65BD656C9034A8',
  ICSA: '0xfc4913214444aF5c715cc9F7b52655e788A569ed',  // Icosa (optional HDRN staking only; verified on load: its storage slot 7 must equal C.HDRN)
  PLSX: '0x95B303987A60C71504D99Aa1b13B4DA07b0790ab'   // PulseX token: only ever used for an optional tip transfer() (verified on-chain: symbol PLSX, 18 decimals)
};
/* Optional tip jar. The ONLY address a tip can go to (EIP-55 checksummed; an ordinary wallet, no contract code). */
const TIP_ADDR = '0x4fFE5E4B30D8d566D445f793C9E8a3a21789dC07';
/* ---------- Networks. PulseChain (369) is the default; Ethereum (1) is an option. The HEX / Hedron / Communis / Icosa contracts are byte-identical at the SAME addresses on both
   (verified read-only: same bytecode hash), so the transaction code is shared. Everything that differs is in this table. The choice is a view setting (not a tx setting), is saved as
   'ladr.net' and applied by reloading the page, so Transaction mode is always OFF after a switch. ---------- */
const NETS = {
  pls: { id: 'pls', name: 'PulseChain', chainId: 369, chainHex: '0x171', native: 'PLS', scan: 'https://scan.pulsechain.com', scanHost: 'scan.pulsechain.com', kp: '',
    tipTokens: { PLS: { dec: 18, c: null }, HEX: { dec: 8, c: 'HEX' }, PLSX: { dec: 18, c: 'PLSX' } }, plsx: true, ext: true, actuator: true, fee: false,
    rpcs: ['https://pulsechain-rpc.publicnode.com','https://rpc.pulsechainrpc.com','https://rpc.pulsechain.com','https://rpc.degenprotocol.io','https://rpc.pulseheartbeat.com'] },   // v32: g4mm4 removed (shut down 25 Nov 2026); each checked live: chain 369, batch reads, CORS
  eth: { id: 'eth', name: 'Ethereum', chainId: 1, chainHex: '0x1', native: 'ETH', scan: 'https://etherscan.io', scanHost: 'etherscan.io', kp: 'eth.',
    tipTokens: { ETH: { dec: 18, c: null }, HEX: { dec: 8, c: 'HEX' } }, plsx: false, ext: true, actuator: false, fee: true,
    rpcs: ['https://ethereum-rpc.publicnode.com','https://rpc.mevblocker.io','https://eth-mainnet.public.blastapi.io','https://virginia.rpc.blxrbdn.com'] }
};
let NET = NETS.pls; try { if (localStorage.getItem('ladr.net') === 'eth') NET = NETS.eth; } catch (_) {}
const TIP_TOKENS = NET.tipTokens;
const RPCS = NET.rpcs;
const CHAIN_ID = NET.chainHex;
let rpcChainBad = false;   // the selected RPC answered with a chain id that is not NET's: sending is refused until another RPC is picked
/* wallets differ in how they spell a chain id (0x171, 0x0171, '369', 369) and in how they report errors (undefined, a string, {code}, ethers-style). Normalise instead of trusting one shape. */
const chainIsNet = c => { try { return (typeof c === 'string' || typeof c === 'number' || typeof c === 'bigint') && BigInt(c) === BigInt(NET.chainId); } catch (_) { return false; } };
const errMsg = e => { try {
  if (e === undefined || e === null) return 'the wallet gave no reason';
  if (typeof e === 'string') return e.slice(0, 300);
  for (const m of [e.message, e.reason, e.error && e.error.message, e.data && e.data.message, e.shortMessage]) if (typeof m === 'string' && m) return m.slice(0, 300);
  return 'the wallet reported an error' + (e.code !== undefined && /^[-\w]{1,24}$/.test(String(e.code)) ? ' (code ' + e.code + ')' : '');
} catch (_) { return 'unknown error'; } };
const isRejection = e => !!e && (e.code === 4001 || e.code === 'ACTION_REJECTED');
const txHashOf = r => typeof r === 'string' ? r : (r && typeof r === 'object' && typeof r.hash === 'string' ? r.hash : null);
const LAUNCH = Date.UTC(2019, 11, 3);           // HEX day 0 (LAUNCH_TIME 1575331200)
const DEC = { HEX: 8, HDRN: 9, COM: 12 };
const SEL = {
  dailyDataRange:'6a210a0e', currentDay:'5c9302c9', stakeCount:'33060d90', stakeLists:'2607443b', balanceOf:'70a08231',
  stakedCodeak:'7b4296db', endBonusDebt:'3b665f9c', startPayout:'741bf921', endPayout:'ea98ed9a',
  getPayout:'c031e1df', shareList:'d4029727', hsiCount:'b947e629', hsiLists:'f2b29141', globals:'c3124525',
  hdrnStakes:'489a347f', allowance:'dd62ed3e', totalSupply:'18160ddd', gaPayout:'6c03c39c'
};
/* The ONLY state-changing functions this page can ever encode. The single approve is HDRN -> Icosa only, exact amount (guard() enforces spender + size). */
const TXSEL = {
  stakeStart:          { sel:'52a438b8', to:'HEX',  sig:'stakeStart(uint256 newStakedHearts, uint256 newStakedDays)' },
  stakeEnd:            { sel:'343009a2', to:'HEX',  sig:'stakeEnd(uint256 stakeIndex, uint40 stakeId)' },
  mintNative:          { sel:'f812b9a4', to:'HDRN', sig:'mintNative(uint256 stakeIndex, uint40 stakeId)' },
  mintStartBonus:      { sel:'67350ffe', to:'COM',  sig:'mintStartBonus(uint256 stakeIndex, uint256 stakeID, bool applyRestakeBonus, address referrer, uint256 stakeAmount)' },
  mintStartBonusBatch: { sel:'8c58e047', to:'COM',  sig:'mintStartBonusBatch((uint256 stakeIndex, uint256 stakeID, uint256 stakeAmount)[], address referrer)' },
  mintEndBonus:        { sel:'e107625d', to:'COM',  sig:'mintEndBonus(uint256 stakeIndex, uint256 stakeID, address referrer, uint256 stakeAmount)' },
  mintEndBonusBatch:   { sel:'b2d9bf80', to:'COM',  sig:'mintEndBonusBatch((uint256 stakeIndex, uint256 stakeID, uint256 stakeAmount)[], address referrer)' },
  mintStakeBonus:      { sel:'bf607ab8', to:'COM',  sig:'mintStakeBonus()' },
  withdrawStakedCodeak:{ sel:'8efd25c3', to:'COM',  sig:'withdrawStakedCodeak(uint256 withdrawAmount)' },
  mintGoodAccountingBonus:{ sel:'39d6e567', to:'COM', sig:'mintGoodAccountingBonus(address stakeOwner, uint256 stakeIndex, uint256 stakeID)', args: 3 },   // v29: only for the loaded address's own stake (guard pins stakeOwner)
  approve:             { sel:'095ea7b3', to:'HDRN', sig:'approve(address spender, uint256 amount)', args: 2 },
  hdrnStakeStart:      { sel:'056576a8', to:'ICSA', sig:'hdrnStakeStart(uint256 amount)', args: 1 },
  hdrnStakeAddCapital: { sel:'7088b292', to:'ICSA', sig:'hdrnStakeAddCapital(uint256 amount)', args: 1 },
  hdrnStakeEnd:        { sel:'1f498005', to:'ICSA', sig:'hdrnStakeEnd()', args: 0 },
  transfer:            { sel:'a9059cbb', to:'HEX', tos:['HEX', 'PLSX'], sig:'transfer(address to, uint256 amount)', args: 2 }   // tips only: guard() pins the recipient to TIP_ADDR
};
const BUILD = '__BUILD__';   // replaced by build.py with a hash of every inlined source; compared with /version.json so an old open tab can never send
const MAINT = false;   // maintenance switch: true = every write action is disabled and a banner is shown
const TEST = window.__HL_TEST || null;   // only settable by an injected test harness, never from the URL

/* ================= utils ================= */
const $ = id => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => { const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v); }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pad = v => BigInt(v).toString(16).padStart(64, '0');
const padA = a => a.toLowerCase().replace(/^0x/, '').padStart(64, '0');
const words = h => { h = (h || '').replace(/^0x/, ''); const o = []; for (let i = 0; i + 64 <= h.length; i += 64) o.push(BigInt('0x' + h.slice(i, i + 64))); return o; };
const isAddr = a => /^0x[0-9a-fA-F]{40}$/.test(a || '');
const dayDate = d => new Date(LAUNCH + Number(d) * 864e5).toISOString().slice(0, 10);
const short = a => a.slice(0, 6) + '…' + a.slice(-4);
function fmt(v, dec, dp = 2) {
  if (v === null || v === undefined) return '—';
  v = BigInt(v); const neg = v < 0n; if (neg) v = -v;
  const base = 10n ** BigInt(dec); const ip = v / base; const fp = (v % base).toString().padStart(dec, '0').slice(0, dp);
  return (neg ? '-' : '') + ip.toLocaleString('en-US') + (dp ? '.' + fp : '');
}
function fmtC(v, dec) { // compact
  if (v === null || v === undefined) return '—';
  const n = Number(BigInt(v)) / 10 ** dec; const a = Math.abs(n);
  const [d, s] = a >= 1e12 ? [1e12, 'T'] : a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'K'] : [1, ''];
  return (n / d).toLocaleString('en-US', { maximumFractionDigits: 2 }) + s;
}
function parseUnits(str, dec) { // decimal string -> BigInt base units, or null
  str = String(str || '').trim();
  if (str.includes(',')) { if (!/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(str)) return null; str = str.replace(/,/g, ''); }   // a comma is only accepted as a thousands separator (1,000.5): "1000,5" / "1,5" (decimal comma) is refused instead of being read as 10005 / 15
  if (!/^\d*(\.\d*)?$/.test(str) || str === '' || str === '.') return null;
  const [i, f = ''] = str.split('.'); if (f.length > dec) return null;
  return BigInt(i || '0') * 10n ** BigInt(dec) + BigInt((f + '0'.repeat(dec)).slice(0, dec) || '0');
}
const call = (to, sel, args = '') => ({ method: 'eth_call', params: [{ to, data: '0x' + sel + args }] });

/* ================= RPC client: batched, throttled, retry + fallback ================= */
const stats = {};
let rpcDead = {};
function rpcList() {
  const custom = $('rpcCustom').value.trim();
  const first = /^https:\/\/\S+$/.test(custom) ? custom : $('rpcSel').value;
  return [first, ...RPCS.filter(u => u !== first)].filter(u => !rpcDead[u] || Object.keys(rpcDead).length >= RPCS.length);
}
async function post(url, body, ms = 20000) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: ac.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}
const isRevert = e => !!e && (e.code === 3 || /revert/i.test(e.message || ''));
function note(url, ok) {
  const s = stats[url] = stats[url] || { ok: 0, fail: 0, consec: 0 };
  if (ok) { s.ok++; s.consec = 0; delete rpcDead[url]; } else { s.fail++; if (++s.consec >= 3) rpcDead[url] = true; }
}
let blockTag = 'latest';
let queueBusy = 0;   // number of transaction queues currently running
let minBlock = 0;   // newest block in which one of OUR transactions was confirmed: the next dashboard read must be at or after it (the usual read is 2 blocks behind the head, which would hide the stake that was just made)
/** reqs: [{method, params}] -> [{result}|{error}] ; never throws. */
async function readMany(reqs, onProg, opts = {}) {
  const out = new Array(reqs.length);
  let pending = reqs.map((_, i) => i); let doneN = 0;
  const MAXR = 7;
  for (let attempt = 0; attempt < MAXR && pending.length; attempt++) {
    const urls = rpcList(); const url = urls[attempt % urls.length];
    const size = Math.max(5, 40 >> attempt);
    const chunks = []; for (let i = 0; i < pending.length; i += size) chunks.push(pending.slice(i, i + size));
    const fails = []; let ci = 0;
    const worker = async () => {
      while (ci < chunks.length) {
        const ch = chunks[ci++];
        const body = ch.map(i => { const r = reqs[i]; let p = r.params;
          if (r.method === 'eth_call') { p = [p[0], p[1] || opts.tag || blockTag]; if (TEST && TEST.timeOffsetDays) p.push({}, { time: '0x' + (Math.floor(Date.now() / 1000) + TEST.timeOffsetDays * 86400).toString(16) }); }
          return { jsonrpc: '2.0', id: i, method: r.method, params: p }; });
        try {
          const res = await post(url, body);
          if (!Array.isArray(res)) throw new Error((res && res.error && res.error.message) || 'batch not supported');
          const byId = new Map(res.map(r => [r.id, r]));
          let anyOk = false;
          for (const i of ch) { const r = byId.get(i);
            if (r && 'result' in r && r.result !== null) { out[i] = { result: r.result, rpc: url }; anyOk = true; doneN++; }
            else if (r && r.error && isRevert(r.error)) { out[i] = { error: r.error, revert: true, rpc: url }; anyOk = true; doneN++; }
            else if (r && 'result' in r && r.result === null && opts.allowNull) { out[i] = { result: null, rpc: url }; anyOk = true; doneN++; }
            else fails.push(i); }
          note(url, anyOk);
        } catch (e) { note(url, false); fails.push(...ch); }
        if (onProg) onProg(doneN, reqs.length);
      }
    };
    await Promise.all([worker(), worker(), worker()]);   // max 3 requests in flight
    pending = fails;
    if (pending.length && attempt < MAXR - 1) await sleep(300 * 2 ** attempt + Math.random() * 200);
  }
  for (const i of pending) out[i] = { error: { message: 'read failed after retries on all RPCs' }, failed: true };
  showRpcStat();
  return out;
}
async function readOne(req, opts) { return (await readMany([req], null, opts))[0]; }
function showRpcStat() {
  const parts = Object.entries(stats).map(([u, s]) => `${u.replace('https://', '').split('/')[0]}: ${s.ok}✓${s.fail ? ' ' + s.fail + '✗' : ''}`);
  if (probeNote) parts.unshift(probeNote);
  $('rpcStat').textContent = parts.join(' · ');
}
/* ---- one-time speed probe at page load (reads only: eth_blockNumber, no wallet, no address). Picks the starting RPC ONLY when the visitor has not chosen one;
   it never saves anything, never touches rpcDead / retry / fallback, and a failed probe just leaves the default. ---- */
let probeNote = '', rpcUserPick = false;
const STALE_BLOCKS = 30;   // an RPC this many blocks behind the best answer (PulseChain: ~10 s each) is treated as stale and never picked
/** Pure. res: [{url, ms, block}] (block/ms null on failure); dflt: the default URL. Returns {url, ms} of the fastest healthy RPC, or null. Ties go to the default, then list order. */
function pickFastestRpc(res, dflt) {
  const ok = (Array.isArray(res) ? res : []).filter(r => r && typeof r.url === 'string' && RPCS.includes(r.url) && Number.isFinite(r.ms) && r.ms >= 0 && Number.isFinite(r.block) && r.block > 0);
  if (!ok.length) return null;
  const top = Math.max(...ok.map(r => r.block));
  const live = ok.filter(r => top - r.block <= STALE_BLOCKS);
  live.sort((a, b) => a.ms - b.ms || (b.url === dflt) - (a.url === dflt) || RPCS.indexOf(a.url) - RPCS.indexOf(b.url));
  return live.length ? { url: live[0].url, ms: Math.round(live[0].ms) } : null;
}
async function probeRpcs() {
  const now = () => (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
  const res = await Promise.all(RPCS.map(async url => {
    const t0 = now();
    try { const j = await post(url, { jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }, 3000); const b = hexN(j && j.result); return b === null ? { url, ms: null, block: null } : { url, ms: now() - t0, block: b }; }
    catch (_) { return { url, ms: null, block: null }; }
  }));
  if (rpcUserPick) return null;   // the visitor chose an RPC (or typed their own) while we were measuring: theirs wins
  const sel = $('rpcSel'), best = pickFastestRpc(res, sel.value);
  if (!best) return null;
  sel.value = best.url;   // shown in the RPC box; deliberately NOT saved, so the next visit measures again
  probeNote = `fastest now: ${best.url.replace('https://', '').split('/')[0]} (${best.ms} ms)`; showRpcStat();
  return best;
}

/* ================= state ================= */
const S = { addr: null, cur: null, block: null, stakes: [], bal: {}, staked: null, debt: null, nextPayoutDay: null, hsis: [], failed: 0, sims: {} };
const W = () => S.addr;

/* ================= loading ================= */
function setStatus(t, p) { $('status').textContent = t; if (p !== undefined) $('bar').style.width = Math.round(p * 100) + '%'; }
async function freshCore(addr, tag) {
  const r = await readMany([call(C.HEX, SEL.currentDay), call(C.HEX, SEL.stakeCount, padA(addr))], null, { tag: tag || 'latest' });
  return { cur: r[0].result ? Number(words(r[0].result)[0]) : null, n: r[1].result ? Number(words(r[1].result)[0]) : null };
}
async function readStakeList(addr, n, onProg, tag) {
  const r = await readMany(Array.from({ length: n }, (_, i) => call(C.HEX, SEL.stakeLists, padA(addr) + pad(i))), onProg, { tag: tag || blockTag });
  return r.map((x, i) => { if (!x.result) return { index: i, failed: true };
    const w = words(x.result); return { index: i, stakeId: w[0], hearts: w[1], shares: w[2], lockedDay: Number(w[3]), stakedDays: Number(w[4]), unlockedDay: Number(w[5]), isAuto: w[6] !== 0n }; });
}
async function loadAll(addr) {
  resetPortfolioView();
  $('chart').replaceChildren(el('p', { class: 'small', role: 'status', text: 'Loading HEX stake maturities…' }));
  $('txMode').checked = false; $('txMode').dispatchEvent(new Event('change'));
  if (S.addr !== addr) { S.icsaOffer = null; S.icsa = null; S.ext = null; extSeq++; document.body.dataset.urgent = '0'; }
  S.addr = addr; S.failed = 0; S.sims = {};
  $('load').disabled = true; clearBanners();
  try {
    setStatus('Connecting to RPC…', 0.02);
    const bn = await readOne({ method: 'eth_blockNumber', params: [] });
    if (!bn.result) { banner('err', `Could not reach any ${NET.name} RPC. Check your connection or try a custom RPC, then press Load again.`); setStatus('RPC unreachable', 0); return; }
    const cid = await readOne({ method: 'eth_chainId', params: [] });
    rpcChainBad = !!(cid.result && !chainIsNet(cid.result));   // a PulseChain RPC while Ethereum is selected (or the reverse) would show the wrong chain's data for the same HEX address
    if (rpcChainBad) banner('err', `Selected RPC reports chain ${parseInt(cid.result, 16)}, not ${NET.name} (${NET.chainId}). Data may be wrong` + (NET.id === 'eth' ? ', and sending is blocked until you pick an Ethereum RPC.' : '.'));
    let head = Number(BigInt(bn.result));
    for (let t = 0; t < 8 && minBlock > head; t++) {   // our own tx is newer than what this RPC reports: give it a few seconds to catch up
      setStatus(`Waiting for the RPC to reach block ${minBlock.toLocaleString()}…`, 0.03); await sleep(2500);
      const b2 = await readOne({ method: 'eth_blockNumber', params: [] }); if (b2.result) head = Math.max(head, Number(BigInt(b2.result))); }
    S.block = Math.min(head, Math.max(head - 2, minBlock)); blockTag = '0x' + S.block.toString(16);
    setStatus(`Reading account at block ${S.block.toLocaleString()}…`, 0.05);
    const a = padA(addr);
    const g = await readMany([
      call(C.HEX, SEL.currentDay), call(C.HEX, SEL.stakeCount, a), call(C.HEX, SEL.balanceOf, a), call(C.COM, SEL.balanceOf, a), call(C.HDRN, SEL.balanceOf, a),
      call(C.COM, SEL.stakedCodeak, a), call(C.COM, SEL.endBonusDebt, a), call(C.HSIM, SEL.hsiCount, a), call(C.HEX, SEL.globals)]);
    const w0 = i => g[i].result ? words(g[i].result)[0] : null;
    S.cur = w0(0) !== null ? Number(w0(0)) : null; const n = w0(1) !== null ? Number(w0(1)) : null;
    S.bal = { HEX: w0(2), COM: w0(3), HDRN: w0(4) }; S.staked = w0(5);
    if (g[6].result) { const w = words(g[6].result); S.nextPayoutDay = Number(w[0]); S.debt = w[1]; } else { S.nextPayoutDay = null; S.debt = null; }
    const hsiN = w0(7) !== null ? Number(w0(7)) : 0; S.gsr = g[8].result ? words(g[8].result)[2] : null;
    S.hexGlobals = g[8].result ? words(g[8].result) : null; S.hexRecentAll = null;   // v31: recent daily sample, refilled by loadHexInterest
    try { validateLadder(); } catch (e) { /* ladder not built yet */ }
    S.failed += g.filter(x => x.failed).length;
    if (S.cur === null || n === null) { banner('err', 'Could not read HEX currentDay/stakeCount after retries on every RPC. Press Load to retry.'); renderCards(); return; }
    S.stakes = []; renderCards(); show(true);
    setStatus(`Reading ${n} HEX stakes…`, 0.1);
    S.stakes = await readStakeList(addr, n, (d, t) => setStatus(`Reading HEX stakes ${d}/${t}…`, 0.1 + 0.3 * d / t));
    renderAll();
    const ok = S.stakes.filter(s => !s.failed);
    const per = [];
    for (const s of ok) {
      const id = pad(s.stakeId);
      per.push(call(C.COM, SEL.startPayout, id), call(C.COM, SEL.endPayout, id),
        call(C.COM, SEL.getPayout, id + pad(s.hearts) + pad(s.shares) + pad(s.lockedDay) + pad(s.stakedDays) + pad(s.unlockedDay)),
        call(C.HDRN, SEL.shareList, id));
    }
    const pr = await readMany(per, (d, t) => setStatus(`Reading COM + Hedron data ${d}/${t}…`, 0.4 + 0.5 * d / t));
    ok.forEach((s, k) => {
      const [sp, ep, gp, sl] = pr.slice(k * 4, k * 4 + 4);
      s.startPay = sp.result ? words(sp.result)[0] : null; s.endPay = ep.result ? words(ep.result)[0] : null;
      s.maxPay = gp.result ? words(gp.result)[2] : null; s.origRate = gp.result ? words(gp.result)[1] : null;
      if (sl.result) { const w = words(sl.result); s.minted = (w[0] === s.stakeId && w[2] === BigInt(s.lockedDay)) ? Number(w[4]) : 0; } else s.minted = null;
      s.partial = [sp, ep, gp, sl].some(x => x.failed);
    });
    S.failed += S.stakes.filter(s => s.failed || s.partial).length;
    // HSIs (read-only listing)
    S.hsis = [];
    if (hsiN > 0) {
      const hl = await readMany(Array.from({ length: hsiN }, (_, i) => call(C.HSIM, SEL.hsiLists, a + pad(i))));
      const addrs = hl.map(x => x.result ? '0x' + x.result.slice(-40) : null).filter(Boolean);
      const hs = await readMany(addrs.map(h => call(C.HEX, SEL.stakeLists, padA(h) + pad(0))));
      S.hsis = addrs.map((h, i) => { const w = hs[i].result ? words(hs[i].result) : null;
        return w ? { hsi: h, stakeId: w[0], hearts: w[1], shares: w[2], lockedDay: Number(w[3]), stakedDays: Number(w[4]), unlockedDay: Number(w[5]) } : { hsi: h, failed: true }; });
      if (S.hsis.length) { const sl = await readMany(S.hsis.filter(x => !x.failed).map(x => call(C.HDRN, SEL.shareList, pad(x.stakeId))));
        S.hsis.filter(x => !x.failed).forEach((x, i) => { x.minted = sl[i].result ? Number(words(sl[i].result)[4]) : null; }); }
    }
    await loadHexInterest([...S.stakes, ...S.hsis], S.cur, S.hexGlobals);
    try { validateLadder(); } catch (e) { /* v31: refresh builder yields */ }
    try { S.icsa = await icsaRead(); S.icsaErr = null; } catch (e) { S.icsa = null; S.icsaErr = String(e.message || e); }   // optional Icosa panel; never blocks the rest
    renderAll();
    setStatus(`Loaded ${S.stakes.length} stakes for ${short(addr)} · HEX day ${S.cur} (${dayDate(S.cur)}) · block ${S.block.toLocaleString()}` + (S.failed ? ` · ${S.failed} item(s) incomplete` : ''), 1);
    if (S.failed) banner('warn', `${S.failed} stake(s)/value(s) could not be read even after retries on all RPCs. They are marked “⚠” — everything else is shown.`, 'Retry', () => loadAll(addr));
    checkReminder(); offerLadderResume();
    simulateHdrnForSoon();
    if (NET.ext) loadExternal(addr).catch(() => {});   // (PulseChain only: these protocols are not wired on Ethereum) view-only scan of other protocols; runs after, never blocks or changes the native dashboard
  } finally { $('load').disabled = false; }
}

/* Read-only HEX interest. Verified against src/HEX.sol: dailyDataRange (892),
   _calcPayoutRewards (1575), _calcAdoptionBonus (1204), _calcLatePenalty (1781).
   One union of needed intervals, 256 days per call, same snapshot as the stakes.
   Never forecast missing/unserved days and never substitute zero for a failed day. */
const HEX72 = (1n << 72n) - 1n;
function hexInterestRange(s, cur, count) {
  const end = Math.max(s.lockedDay, Math.min(cur, s.unlockedDay || cur, s.lockedDay + s.stakedDays));
  return { begin: s.lockedDay, end, storedEnd: Math.max(s.lockedDay, Math.min(end, count)) };
}
function hexDailyDecode(result, n) {
  const w = words(result);
  if (w.length !== n + 2 || w[0] !== 32n || w[1] !== BigInt(n)) throw new Error('invalid HEX daily data');
  return w.slice(2).map(v => ({ payout: v & HEX72, shares: (v >> 72n) & HEX72 }));
}
function hexInterestCalc(s, cur, globals, daily) {
  if (cur == null) return null;
  // HEX lockedDay=0 denotes a stake made today, awaiting tomorrow's start.
  if (!s.lockedDay || cur <= s.lockedDay) return { interest: 0n, penalty: 0n, total: s.hearts, through: null, lag: 0 };
  if (!globals || globals.length < 8) return null;
  const r = hexInterestRange(s, cur, Number(globals[4])); let interest = 0n;
  for (let day = r.begin; day < r.storedEnd; day++) {
    const d = daily.get(day); if (!d || !d.shares) return null;
    interest += d.payout * s.shares / d.shares; // round EACH day, not the sum
  }
  if (r.begin <= 352 && r.storedEnd > 352) {
    const claim = globals[7], mask = (1n << 51n) - 1n;
    const slice = (claim & mask) * 10000n * s.shares / daily.get(352).shares;
    interest += slice + slice * (claim >> 102n) / 27997742n + slice * ((claim >> 51n) & mask) / 910087996911001n;
  }
  const gross = s.hearts + interest, due = s.lockedDay + s.stakedDays;
  const lateDays = cur >= due ? Math.max(0, (s.unlockedDay || cur) - due - 14) : 0;
  const rawPenalty = gross * BigInt(lateDays) / 700n;
  const penalty = rawPenalty > gross ? gross : rawPenalty;
  return { interest, penalty, total: gross - penalty, through: r.storedEnd > r.begin ? r.storedEnd - 1 : null, lag: r.end - r.storedEnd };
}
async function loadHexInterest(stakes, cur, globals) {
  const valid = stakes.filter(s => !s.failed), ranges = [];
  // Read-only projection sample: latest 30 stored completed days, not a predicted rate.
  const recentEnd = globals && globals.length >= 8 ? Math.min(cur, Number(globals[4])) : 0;
  const recentBegin = Math.max(353, recentEnd - 30);
  if (recentEnd > recentBegin) ranges.push([recentBegin, recentEnd]);
  valid.forEach(s => { s.hexYield = null;
    if (globals && globals.length >= 8 && s.lockedDay && cur > s.lockedDay) {
      const r = hexInterestRange(s, cur, Number(globals[4])); if (r.begin < r.storedEnd) ranges.push([r.begin, r.storedEnd]);
    }
  });
  ranges.sort((a, b) => a[0] - b[0]); const merged = [];
  for (const r of ranges) { const last = merged[merged.length - 1]; if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else merged.push(r.slice()); }
  const chunks = []; for (const [a, b] of merged) for (let d = a; d < b; d += 256) chunks.push([d, Math.min(d + 256, b)]);
  const res = await readMany(chunks.map(([a, b]) => call(C.HEX, SEL.dailyDataRange, pad(a) + pad(b))));
  const daily = new Map();
  res.forEach((x, i) => { const [a, b] = chunks[i]; try { const ds = hexDailyDecode(x.result, b - a); ds.forEach((d, j) => daily.set(a + j, d)); } catch (_) {} });
  const recent = [];
  for (let d = recentBegin; d < recentEnd; d++) { const x = daily.get(d); if (!x || !x.shares) { recent.length = 0; break; } recent.push(x); }
  S.hexRecentAll = recent.length >= 7 && cur - recentEnd <= 2 ? { days: recent.slice(), through: recentEnd - 1, block: S.block, cur } : null;   // v31 builder yield (display only)
  valid.forEach(s => { s.hexYield = hexInterestCalc(s, cur, globals, daily);
    s.hexRecent = recent.length >= 7 && cur - recentEnd <= 2 ? { days: recent, through: recentEnd - 1, block: S.block } : null; });
}
function hexYieldValue(s) {
  if (!s.lockedDay || (S.cur != null && S.cur <= s.lockedDay)) return { interest: 0n, penalty: 0n, total: s.hearts, lag: 0, through: null };
  return s.hexYield || null;
}
/* v20: shared Liquid/Staked/Combined/Estimated totals for the Your stakes hero and Overview (display only; uses hexYieldValue). HSI principal excluded. */
function holdTotals(state) {
  state = state || S;
  const ok = (state.stakes || []).filter(x => !x.failed);
  const staked = ok.reduce((a, x) => a + x.hearts, 0n);
  const liquid = state.bal && state.bal.HEX != null ? BigInt(state.bal.HEX) : null;
  const combined = liquid != null ? liquid + staked : null;
  let interestUnk = 0, lag = 0, yieldSum = 0n;
  for (const s of ok) {
    const y = hexYieldValue(s);
    if (!y) interestUnk++;
    else { yieldSum += y.total; lag = Math.max(lag, y.lag || 0); }
  }
  const estimated = (liquid != null && !interestUnk) ? liquid + yieldSum : null;
  let tipEstimated = 'Combined plus estimated accrued HEX interest so far, minus late penalty where it applies. Future days excluded; not an early-end quote.';
  if (interestUnk) tipEstimated += ` ${interestUnk} estimate(s) unavailable; estimated total withheld. Reload to retry.`;
  if (lag) tipEstimated += ` HEX daily data lags by up to ${lag} completed day(s); those days are excluded.`;
  return { liquid, staked, n: ok.length, combined, estimated, interestUnk, lag,
    tipCombined: 'Liquid + principal currently in these stakes.', tipEstimated };
}
function hexYieldText(s) { const y = hexYieldValue(s); return `${fmt(s.hearts, 8)} + ${y ? '≈' + fmt(y.interest, 8) : '—'} HEX` + (y && y.penalty ? ` − ${fmt(y.penalty, 8)} late` : ''); }
function quietNote(label, text) { return el('div', { class: 'small' }, label, infoTip(text)); }
function infoTip(text) { return el('details', { class: 'lfTip' }, el('summary', { 'aria-label': 'More info', title: 'More info', text: '?' }), el('span', { class: 'lfTipB', text })); }
function hexYieldNote(s) { const y = hexYieldValue(s); return 'Principal + estimated accrued interest; not an early-end quote. Future days excluded. ' + (!y ? 'Interest unavailable: reload to retry the daily data read.' : (y.through == null ? 'No completed payout days yet. ' : `Through HEX day ${y.through}. `) + (y.lag ? `${y.lag} completed day(s) not yet stored by HEX; excluded, not assumed zero. ` : '') + `Estimated total ${fmt(y.total, 8)} HEX after ${fmt(y.penalty, 8)} late penalty. Late penalty uses the good-accounting day if already unlocked.`); }
function hexYieldCell(s) { return el('span', {}, hexYieldText(s), ' ', infoTip(hexYieldNote(s))); }

/* ================= derived per stake ================= */
function derive(s) {
  const cur = S.cur, due = s.lockedDay + s.stakedDays;
  const d = { due, daysLeft: due - cur, endBy: due + 14, penaltyFrom: due + 15, comClose: due + 37 };
  if (s.unlockedDay) d.status = 'unlocked'; else if (cur < s.lockedDay) d.status = 'pending';
  else if (cur < due) d.status = d.daysLeft <= 60 ? 'due ≤60d' : 'active';
  else if (cur <= due + 14) d.status = 'matured'; else d.status = 'late';
  d.matured = cur >= due;
  if (s.stakedDays < 365) d.comWin = 'n/a (<365d)';
  else if (s.shares <= 9999n) d.comWin = 'n/a (<10k shares)';   // COM.sol L1122: the end bonus needs > 9,999 shares
  else if (s.endPay === null || s.endPay === undefined) d.comWin = '⚠';
  else if (s.endPay > 0n) d.comWin = 'claimed';
  else if (cur < due) d.comWin = 'upcoming';
  else if (cur <= due + 37) d.comWin = (due + 37 - cur <= 7) ? 'closing' : 'open';
  else d.comWin = 'missed';
  if (s.stakedDays < 180) d.comStart = 'n/a (<180d)';
  else if (s.startPay === null || s.startPay === undefined) d.comStart = '⚠';
  else if (s.startPay > 0n) d.comStart = 'claimed';
  else if (s.endPay > 0n) d.comStart = 'n/a';
  else if (cur < s.lockedDay) d.comStart = 'tomorrow';
  else d.comStart = s.shares > 9999n ? 'claimable' : 'n/a (<10k shares)';
  const un0 = v => v === 0n || v === null || v === undefined;   // unknown (read failed) = still offered; the step re-reads and skips with a visible reason
  d.gaOk = !s.unlockedDay && s.shares > 9999n && cur > due + 37 && un0(s.endPay);   // COM good-accounting bonus (COM.sol L1179-1194)
  d.startOk = s.stakedDays >= 180 && s.shares > 9999n && un0(s.startPay) && un0(s.endPay) && cur >= s.lockedDay && !s.unlockedDay;
  d.estEnd = (s.stakedDays >= 365 && s.shares > 9999n && s.maxPay != null && s.startPay != null && s.endPay === 0n) ? s.maxPay - s.startPay : 0n;
  d.served = Math.max(0, Math.min(cur - s.lockedDay, s.stakedDays));
  d.unminted = s.minted === null || s.minted === undefined ? null : Math.max(0, d.served - s.minted);
  d.hdrnEst = d.unminted === null ? null : s.shares * BigInt(d.unminted);  // base, HDRN 9 decimals
  return d;
}
const pillCls = t => /claimed|confirmed|✓/.test(t) ? 'p-ok' : /missed|late|failed|rejected|⚠/.test(t) ? 'p-bad' : /closing|matured|due|open|claimable|tomorrow|pending\b/.test(t) ? 'p-warn' : /active|upcoming/.test(t) ? 'p-info' : 'p-mut';
const pill = t => el('span', { class: 'pill ' + pillCls(t), text: t });

/* ================= banners ================= */
function clearBanners() { $('banners').textContent = ''; }
function banner(kind, text, btn, fn) { $('banners').append(el('div', { class: 'banner ' + kind }, text, btn ? el('button', { style: 'margin-left:10px', onclick: fn }, btn) : null)); }
function show(on) { for (const id of ['cardsP', 'actP', 'activeP', 'comP', 'icsaP', 'chartP', 'tblP', 'ladderP', 'extP']) $(id).hidden = !on || (id === 'extP' && !NET.ext); }   // 'Other protocols' is PulseChain-only

/* ================= render ================= */
function renderAll() { renderCards(); renderActions(); renderActive(); renderChart(); renderCom(); renderIcsa(); renderTable(); renderLadder(); renderExt(); }
function card(k, v, s) { return el('div', { class: 'card' }, el('div', { class: 'k', text: k }), el('div', { class: 'v', text: v }), s ? el('div', { class: 's', text: s }) : null); }
function stakeBonusInfo() {
  if (S.debt === null || S.nextPayoutDay === null || S.staked === null) return null;
  if (S.debt === 0n) return { n: 0, amt: 0n, covered: true };
  const n = S.cur >= S.nextPayoutDay ? Math.floor((S.cur - S.nextPayoutDay) / 91) + 1 : 0;
  return { n, amt: S.staked * BigInt(n) / 80n, covered: S.staked >= S.debt };
}
function renderCards() {
  const ok = S.stakes.filter(s => !s.failed);
  const tot = ok.reduce((a, s) => a + s.hearts, 0n), sh = ok.reduce((a, s) => a + s.shares, 0n);
  const D = ok.map(derive);
  const hdrnUn = D.reduce((a, d) => a + (d.hdrnEst || 0n), 0n);
  const sb = stakeBonusInfo();
  let cov = '—', covS = '';
  if (S.debt !== null && S.staked !== null) {
    if (S.debt === 0n) { cov = 'No debt'; covS = 'no end bonus claimed yet'; }
    else { const x = Number(S.staked * 1000n / S.debt) / 1000; cov = (S.staked >= S.debt ? '✓ ' : '✗ ') + x.toLocaleString('en-US', { maximumFractionDigits: 2 }) + '×';
      covS = S.staked >= S.debt ? 'staked COM covers debt' : 'short by ' + fmtC(S.debt - S.staked, 12) + ' COM'; }
  }
  $('asOf').textContent = S.cur !== null ? `· HEX day ${S.cur} (${dayDate(S.cur)}) · block ${S.block ? S.block.toLocaleString() : '?'}` : '';
  const ht = holdTotals();
  $('cards').replaceChildren(
    card('Total staked HEX', fmt(tot, 8, 2), `${ok.length} stakes` + (S.stakes.length !== ok.length ? ` (${S.stakes.length - ok.length} ⚠)` : '')),
    card('T-shares', fmt(sh, 12, 3)),
    card('Liquid HEX', fmt(S.bal.HEX, 8, 2)),
    card('Combined HEX', fmt(ht.combined, 8, 2), 'liquid + stake principal'),
    card('Estimated total HEX', ht.estimated == null ? '—' : fmt(ht.estimated, 8, 2), ht.interestUnk ? ht.interestUnk + ' estimate(s) unavailable' : (ht.lag ? 'accrued so far · lag ' + ht.lag + 'd' : 'accrued so far')),
    card('Liquid COM', fmtC(S.bal.COM, 12), S.bal.COM != null ? fmt(S.bal.COM, 12, 0) : ''),
    card('Liquid HDRN', fmtC(S.bal.HDRN, 9), S.bal.HDRN != null ? fmt(S.bal.HDRN, 9, 2) : ''),
    card('Staked COM', fmtC(S.staked, 12), S.staked != null ? fmt(S.staked, 12, 0) : ''),
    card('COM end-bonus debt', fmtC(S.debt, 12), S.nextPayoutDay ? `next payout day ${S.nextPayoutDay} (${dayDate(S.nextPayoutDay)})` : ''),
    card('Debt coverage', cov, covS),
    card('Staked-COM payouts', sb ? (sb.n ? `${sb.n} claimable` : 'none due') : '—', sb && sb.n ? `≈ ${fmtC(sb.amt, 12)} COM (staked ÷ 80 each)` : ''),
    card('Unminted HDRN (est.)', fmtC(hdrnUn, 9), 'base: shares × unminted days'),
    card('HSIs (Hedron)', String(S.hsis.length), S.hsis.length ? 'see Active view' : 'none'));
}
function actionSteps(s, d, debtBefore, stakedNow) {
  const steps = [];
  const hd = d.unminted === null ? 'HDRN unknown (read failed)' : d.unminted > 0 || !d.matured ? `≈ ${fmtC(d.hdrnEst + (d.matured ? 0n : s.shares * BigInt(Math.max(0, d.due - S.cur))), 9)} HDRN by due day` : 'already fully minted (skip)';
  steps.push(`Hedron mintNative(stakeIndex, ${s.stakeId}) — mint HDRN for all served days (${hd}). Do it on/after the due day, before ending.`);
  if (s.stakedDays >= 365) {
    if (d.comWin === 'claimed') steps.push('COM end bonus: already claimed.');
    else if (d.comWin === 'missed') steps.push('COM end bonus: window missed (closed ' + dayDate(d.comClose) + ').');
    else {
      let need = '';
      if (debtBefore !== null && stakedNow !== null && debtBefore > 0n && stakedNow < debtBefore) need = ` Debt rule: staked COM (${fmtC(stakedNow, 12)}) < debt (${fmtC(debtBefore, 12)}) → set stakeAmount ≥ ${fmtC(debtBefore - stakedNow, 12)} COM.`;
      else need = ' Debt rule: staked COM covers debt → stakeAmount 0.';
      steps.push(`Communis mintEndBonus(stakeIndex, ${s.stakeId}, referrer, stakeAmount) — ≈ ${fmtC(d.estEnd, 12)} COM. Window ${dayDate(d.due)} → ${dayDate(d.comClose)} (only while the HEX stake still exists).` + need);
    }
  } else steps.push('COM end bonus: not available (<365 days).');
  steps.push(`HEX stakeEnd(stakeIndex, ${s.stakeId}) — on/after ${dayDate(d.due)}, no later than ${dayDate(d.endBy)} (late penalty from ${dayDate(d.penaltyFrom)}). Re-check stakeIndex right before sending; it changes when other stakes end.`);
  return steps;
}
/* Urgency model retained for status consumers; Portfolio order is fixed above Build. */
const URGENT_DAYS = 3;
const isDueSoon = d => d.status !== 'pending' && (d.matured || d.daysLeft <= URGENT_DAYS);
function renderActions() {
  // Retired action-box compatibility target: no duplicate per-stake DOM.
  $('acts').replaceChildren();
  document.body.dataset.urgent = String(S.stakes.filter(s => !s.failed).map(derive).filter(isDueSoon).length);
}
/* Portfolio display only. Transaction builders, plans, guard and simulations are unchanged. */
function hexEndEstimate(s, cur) {
  const y = (!s.lockedDay || cur <= s.lockedDay) ? { interest: 0n, penalty: 0n, total: s.hearts, lag: 0 } : s.hexYield;
  const due = (s.lockedDay || cur + 1) + s.stakedDays;
  if (!y || y.lag || !s.shares || s.failed) return null;
  if (s.unlockedDay && s.unlockedDay < due) return null;
  if (cur >= due || s.unlockedDay) return { amount: y.total, future: false, through: y.through, penalty: y.penalty, remaining: 0 };
  const r = s.hexRecent;
  if (!r || r.days.length < 7 || r.days.length > 30 || r.through > cur - 1 || cur - 1 - r.through > 2 || r.days.some(d => !d.shares)) return null;
  // Mean of per-day payouts for THIS stake's actual shares, integer-floor each day as HEX does.
  const remaining = due - Math.max(cur, s.lockedDay || cur + 1);
  const sum = r.days.reduce((a, d) => a + d.payout * s.shares / d.shares, 0n);
  return { amount: s.hearts + y.interest + sum * BigInt(remaining) / BigInt(r.days.length), future: true,
    through: r.through, sample: r.days.length, remaining, penalty: 0n, block: r.block };
}
function hexEndNote(e) {
  return !e ? 'Unavailable: complete accrued payouts and at least 7 recent completed daily records (up to 30) plus actual stake shares are required. Missing days are not guessed.' :
    e.future ? `Principal + accrued HEX + ${e.remaining} remaining days at the mean payout for this stake’s actual shares over ${e.sample} completed days through HEX day ${e.through} (${dayDate(e.through)}).${e.block ? ' Snapshot block ' + e.block + '.' : ''} No compounding. Future payouts vary; not guaranteed and not an early-end quote. Fees excluded.` :
    `Maturity reached: accrued HEX less ${fmt(e.penalty, 8)} late penalty. Through HEX day ${e.through == null ? '—' : e.through}. Late penalty fixed at good-accounting day if unlocked; otherwise grows after the 14-day grace window. Not an early-end quote. Fees excluded.`;
}
let activeDays = 100000; // retained for legacy export range only
let portfolioSort = lsGet('ladr.display.stakeSort', 'maturity');
const portfolioView = { key: '', month: null, year: null, yearChosen: false, revision: 0 };
function stakeMaturityDay(s) {
  if (s.failed || !Number.isInteger(s.lockedDay) || s.lockedDay <= 0 || !Number.isInteger(s.stakedDays) || s.stakedDays < 1 || s.stakedDays > 5555) return null;
  const d = s.lockedDay + s.stakedDays;
  return Number.isSafeInteger(d) && d < 100000 ? d : null;
}
function portfolioMonths(state = S) {
  const months = new Map(); let unknown = 0, pending = 0;
  for (const s of state.stakes || []) {
    const due = stakeMaturityDay(s);
    if (due == null) { unknown++; continue; }
    const key = dayDate(due).slice(0, 7);
    if (!months.has(key)) months.set(key, { key, count: 0, hearts: 0n, overdue: 0, late: 0 });
    const m = months.get(key); m.count++; m.hearts += s.hearts;
    if (!s.unlockedDay && due < state.cur) m.overdue++;
    if (!s.unlockedDay && due + 14 < state.cur) m.late++;
    if (s.lockedDay > state.cur) pending++;
  }
  const currentYear = Number(dayDate(state.cur == null ? Math.floor((Date.now()-LAUNCH)/864e5) : state.cur).slice(0,4));
  const values = [currentYear, ...[...months.keys()].map(k => Number(k.slice(0,4)))];
  const min = Math.min(...values), max = Math.max(...values), years = Array.from({length:max-min+1},(_,i)=>min+i);
  return { months, years, currentYear, unknown, pending };
}
const monthName = key => new Date(key + '-01T00:00:00Z').toLocaleDateString('en-GB', {month:'long',year:'numeric',timeZone:'UTC'});
function resetPortfolioView() {
  portfolioView.key = ''; portfolioView.month = null; portfolioView.year = null; portfolioView.yearChosen = false; portfolioView.revision++;
  const chart=$('chart'); if(chart)chart.replaceChildren(el('p',{class:'small',role:'status',text:'Load a HEX address to view maturities.'}));
  const a=$('active'); if(a) a.replaceChildren();
  const h=$('pfMonthSelection'); if(h) h.hidden=true;
  const tb=$('tbl'); if(tb && tb.tBodies[0])tb.tBodies[0].replaceChildren();
  document.querySelectorAll('.pfMonthBar').forEach(b=>{b.setAttribute('aria-pressed','false');b.setAttribute('aria-expanded','false');});
}
function syncPortfolioView(model) {
  const key = NET.id + ':' + String(S.addr || '').toLowerCase();
  if (portfolioView.key !== key) { portfolioView.key = key; portfolioView.month=null; portfolioView.year=null; portfolioView.yearChosen=false; portfolioView.revision++; }
  if (!portfolioView.yearChosen || !model.years.includes(portfolioView.year)) {
    const populated=[...new Set([...model.months.keys()].map(k=>Number(k.slice(0,4))))].sort((a,b)=>a-b);
    portfolioView.year=populated.includes(model.currentYear)?model.currentYear:(populated.find(y=>y>=model.currentYear)??populated[0]??model.currentYear);
  }
}
function selectPortfolioMonth(month) {
  const model=portfolioMonths(); syncPortfolioView(model);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !model.years.includes(Number(month.slice(0,4)))) return;
  portfolioView.month = portfolioView.month === month ? null : month;
  portfolioView.year=Number(month.slice(0,4));portfolioView.yearChosen=true;
  renderActive();renderChart();renderTable();
  const b=$('pfMonth-'+month);if(b)b.focus({preventScroll:true});
}
function changePortfolioYear(year) {
  const model=portfolioMonths();syncPortfolioView(model);if(!model.years.includes(year))return;
  portfolioView.year=year;portfolioView.yearChosen=true;portfolioView.month=null;renderActive();renderChart();renderTable();
}
function renderActive() {
  const box = $('active'); box.textContent = '';
  const model=portfolioMonths();syncPortfolioView(model);
  const allRows = S.stakes.filter(s => !s.failed).map(s => [s, derive(s)]);
  const rows=portfolioView.month ? allRows.filter(([s])=>{const d=stakeMaturityDay(s);return d!=null && dayDate(d).slice(0,7)===portfolioView.month;}) : [];
  rows.sort((a, b) => { const overdue = x => !x[0].unlockedDay && x[1].daysLeft < 0;
    const priority = Number(overdue(b)) - Number(overdue(a));
    if (priority) return priority;
    if (portfolioSort === 'principal' && a[0].hearts !== b[0].hearts) return a[0].hearts > b[0].hearts ? -1 : 1;
    return a[1].due - b[1].due || a[0].index - b[0].index; });
  const allEst = allRows.map(([s]) => stakeMaturityDay(s)==null ? null : hexEndEstimate(s, S.cur));
  const total = $('portfolioEndTotal');
  if (total) { const complete = !model.unknown && allEst.every(Boolean);
    total.textContent = 'Estimated end-of-stake total: ' + (complete ? '~' + fmt(allEst.reduce((a, e) => a + e.amount, 0n), 8) : '—') + ' HEX';
    total.append(infoTip('Sum of every direct stake at its own maturity (all months, regardless of selection), not a single-date balance. Matured stakes use current net accrued amounts / good accounting; future stakes use recent daily payout averages. Liquid HEX excluded. Future returns are not guaranteed. Unavailable if any stake estimate is incomplete.')); }
  const selection=$('pfMonthSelection');selection.replaceChildren();selection.hidden=!portfolioView.month;
  const readyM=rows.filter(([s,d])=>d.matured&&!(!s.lockedDay||S.cur<s.lockedDay)).map(([s])=>s.stakeId);
  if(portfolioView.month)selection.append(el('h3',{id:'pfMonthTitle',text:monthName(portfolioView.month)+' · '+rows.length+' stake'+(rows.length===1?'':'s')}),el('button',{type:'button',onclick:()=>selectPortfolioMonth(portfolioView.month),text:'Close month'}),...(readyM.length>1?[txOnly(el('button',{type:'button',id:'pfEndMonth',class:'primary',onclick:()=>runEndAndMint(readyM),text:'End & mint all matured ('+readyM.length+')'}))]:[]));
  if(!portfolioView.month) box.append(el('p',{class:'small',text:S.stakes.length?'Tap a month to see its stakes.':'No direct HEX stakes found. Liquid balances are shown above.'}));
  else if(!rows.length)box.append(el('p',{class:'small',text:'No stakes mature in '+monthName(portfolioView.month)+'.'}));
  for (const [s, d] of rows) {
    const y = hexYieldValue(s), e = hexEndEstimate(s, S.cur), pending = !s.lockedDay || S.cur < s.lockedDay;
    const row = el('article', { class: 'pfStake', id: 'pfStake-' + String(s.stakeId), 'data-id': String(s.stakeId) });
    const head = el('div', { class: 'pfStakeHead' }, el('b', { text: 'Stake ' + s.stakeId }), pill(pending ? 'pending' : d.status));
    const when = pending && !s.lockedDay ? S.cur + 1 + s.stakedDays : d.due;
    head.append(el('span', { class: 'small', text: dayDate(when) + (d.daysLeft < 0 && !pending ? ' · ' + -d.daysLeft + 'd past maturity' : '') }));
    const metrics = el('div', { class: 'pfMetrics' });
    const metric = (label, value, note) => el('div', {}, el('span', { class: 'small', text: label }), el('b', {}, value, note ? infoTip(note) : null));
    metrics.append(metric('Principal · HEX', fmt(s.hearts, 8)), metric('Earned so far · HEX', y ? '~' + fmt(y.interest, 8) : '—', hexYieldNote(s)),
      metric('Estimated end-of-stake amount · HEX', e ? '~' + fmt(e.amount, 8) : '—', hexEndNote(e)));
    row.append(head, metrics);
    if (y && y.penalty) row.append(el('p', { class: 'pfWarning', text: 'Late penalty: ' + fmt(y.penalty, 8) + ' HEX' + (s.unlockedDay ? ' · fixed by good accounting.' : ' · grows each day; end promptly.') }));
    else if (d.status === 'late') row.append(el('p', { class: 'pfWarning', text: 'Late-end penalty applies and grows each day. Amount unavailable until payout data loads.' }));
    else if (s.unlockedDay) row.append(el('p', { class: 'small', text: 'Good accounting completed: payout / late penalty fixed at that day; HEX has not been returned yet.' }));
    else if (d.matured && !pending) row.append(el('p', { class: 'pfWarning', text: 'Penalty-free end by ' + dayDate(d.endBy) + ' (HEX day boundary: 00:00 UTC).' }));
    if (d.comWin === 'closing' || d.comWin === 'open') row.append(el('p', { class: 'pfWarning', text: 'COM end-bonus window closes ' + dayDate(d.comClose) + ' (00:00 UTC day boundary). Check the preview before ending.' }));
    const actions = el('div', { class: 'row pfActions' });
    if (d.matured && !pending) actions.append(txOnly(el('button', { class: 'primary pfEnd', onclick: () => runEndAndMint([s.stakeId]) }, 'End & mint')));
    if (pending && s.lockedDay && !s.unlockedDay) actions.append(txOnly(el('button', { class: 'pendEndBtn', onclick: () => runEndPending(s.stakeId) }, 'End pending · full refund')));
    if (d.comStart === 'claimable') actions.append(txOnly(el('button', { onclick: () => runClaimStart([s.stakeId]) }, 'Claim COM start bonus')));
    const det = el('details', { class: 'pfDetails' }, el('summary', { text: 'Details' }),
      el('p', { class: 'small', text: s.stakedDays + ' days · ' + fmt(s.shares, 12, 4) + ' T-shares · COM ' + d.comWin }),
      el('p', { class: 'small', text: y ? 'Accrued principal + interest less late penalty: ~' + fmt(y.total, 8) + ' HEX. Not available now on an active stake without early-end penalties.' : 'Accrued total unavailable.' }),
      el('ol', {}, actionSteps(s, d, S.debt, S.staked).map(t => el('li', { text: t }))));
    actions.append(det); row.append(actions); box.append(row);
  }
  if (S.hsis.length) box.append(el('p', { class: 'small' }, S.hsis.length + ' Hedron HSI(s) held separately · not included in direct HEX totals. ', el('a', { href: '#extP', text: 'Other protocols' })));
}
async function simulateHdrnForSoon() {
  const soon = S.stakes.filter(s => !s.failed).filter(s => { const d = derive(s); return d.daysLeft <= 60 && d.status !== 'pending'; });
  if (!soon.length) return;
  const r = await readMany(soon.map(s => ({ method: 'eth_call', params: [{ from: S.addr, to: C.HDRN, data: '0x' + TXSEL.mintNative.sel + pad(s.index) + pad(s.stakeId) }] })));
  soon.forEach((s, i) => { S.sims[String(s.stakeId)] = r[i].result ? words(r[i].result)[0] : null; });
  renderActive();
}
function renderChart() {
  const model=portfolioMonths();syncPortfolioView(model);const box=$('chart'),previous=box.querySelector('.pfMonthChart');
  const priorScroll=previous&&previous.dataset.revision===String(portfolioView.revision)&&previous.dataset.year===String(portfolioView.year)&&previous.querySelector('.pfMonthBar:not([data-count="0"])')?previous.scrollLeft:null;box.replaceChildren();
  const toolbar=el('div',{class:'pfChartTools'}),year=portfolioView.year;
  const select=el('select',{id:'pfChartYear','aria-label':'Maturity year',onchange:e=>{changePortfolioYear(Number(e.target.value));$('pfChartYear').focus();}},model.years.map(y=>{const n=[...model.months.values()].filter(m=>Number(m.key.slice(0,4))===y).reduce((a,m)=>a+m.count,0);return el('option',{value:y,text:y+' · '+n+' stakes'});}));select.value=String(year);
  toolbar.append(el('button',{type:'button','aria-label':'Previous maturity year',disabled:year===model.years[0],onclick:()=>changePortfolioYear(year-1),text:'←'}),select,el('button',{type:'button','aria-label':'Next maturity year',disabled:year===model.years[model.years.length-1],onclick:()=>changePortfolioYear(year+1),text:'→'}));
  const allCount=[...model.months.values()].reduce((a,m)=>a+m.count,0),yearCount=[...model.months.values()].filter(m=>m.key.startsWith(year+'-')).reduce((a,m)=>a+m.count,0);
  const summary=el('p',{id:'pfChartSummary',class:'small',role:'status',text:allCount?allCount+' stakes · '+yearCount+' mature in '+year+(model.unknown?' '+model.unknown+' records unavailable.':''):(model.unknown?'Maturity dates unavailable for '+model.unknown+' stake records. Retry Load; no dates have been guessed.':'No direct HEX stakes found for this address on '+NET.name+'.')});
  box.append(toolbar,summary);
  if(allCount&&!yearCount){const first=[...model.months.keys()].sort()[0];box.append(el('p',{class:'small',text:'No stakes mature in '+year+'. Other years contain '+allCount+' stakes. '}),el('button',{type:'button',id:'pfFindPopulated',text:'Show a year with maturities',onclick:()=>changePortfolioYear(Number(first.slice(0,4)))}));}
  const bins=Array.from({length:12},(_,i)=>{const key=year+'-'+String(i+1).padStart(2,'0');return model.months.get(key)||{key,count:0,hearts:0n,overdue:0,late:0};});
  const max=Math.max(1,...bins.map(m=>m.count)),grid=el('div',{class:'pfMonthChart',role:'group','data-year':String(year),'data-revision':String(portfolioView.revision),'aria-label':'Monthly maturities for '+year});
  for(const m of bins){const selected=portfolioView.month===m.key,b=el('button',{type:'button',id:'pfMonth-'+m.key,class:'pfMonthBar'+(m.overdue?' overdue':''),'data-month':m.key,'data-count':m.count,'aria-label':monthName(m.key)+': '+m.count+' stakes, '+fmt(m.hearts,8)+' HEX principal'+(m.overdue?', '+m.overdue+' past maturity':''),'aria-pressed':String(selected),'aria-expanded':String(selected),'aria-controls':'active',title:monthName(m.key)+' · '+m.count+' stakes · '+fmt(m.hearts,8)+' HEX principal',onclick:()=>selectPortfolioMonth(m.key)});
    b.style.setProperty('--bar-height',(m.count/max*100).toFixed(2)+'%');b.append(el('span',{class:'pfBarCount',text:m.count}),el('span',{class:'pfBarTrack','aria-hidden':'true'},el('i')),el('span',{class:'pfBarLabel',text:new Date(m.key+'-01T00:00:00Z').toLocaleDateString('en-GB',{month:'short',timeZone:'UTC'})}));grid.append(b);}
  box.append(grid);
  const firstPopulated=bins.find(m=>m.count>0),target=portfolioView.month||firstPopulated&&firstPopulated.key;
  requestAnimationFrame(()=>{if(!grid.isConnected||grid.dataset.revision!==String(portfolioView.revision))return;const bar=target&&grid.querySelector('[data-month="'+target+'"]');grid.scrollLeft=priorScroll!=null?priorScroll:bar?Math.max(0,bar.offsetLeft-grid.offsetLeft):0;});
  const ok=S.stakes.filter(s=>!s.failed&&stakeMaturityDay(s)!=null),matured=ok.filter(s=>stakeMaturityDay(s)<=S.cur),late=matured.filter(s=>!s.unlockedDay&&stakeMaturityDay(s)+14<S.cur),closing=ok.filter(s=>derive(s).comWin==='closing');
  const safety=$('pfMonthSafety');safety.replaceChildren();
  if(matured.length)safety.append(el('span',{text:matured.length+' matured'}));
  if(late.length)safety.append(el('strong',{text:late.length+' late · penalty growing daily'}));
  const grace=matured.filter(s=>!s.unlockedDay&&stakeMaturityDay(s)+14>=S.cur);if(grace.length)safety.append(el('span',{text:grace.length+' in 14-day grace'}));
  if(closing.length)safety.append(el('span',{text:closing.length+' COM windows closing'}));
  const old=ok.filter(s=>stakeMaturityDay(s)<S.cur).sort((a,b)=>stakeMaturityDay(a)-stakeMaturityDay(b))[0];
  if(old){const month=dayDate(stakeMaturityDay(old)).slice(0,7);{const q=$('lfQEndA');if(q){const n=matured.filter(s=>!s.unlockedDay).length;q.hidden=!n;$('lfQReady').textContent=String(n);}}
  safety.append(el('button',{type:'button',text:'Oldest matured →',onclick:()=>{changePortfolioYear(Number(month.slice(0,4)));$('pfMonth-'+month).focus({preventScroll:true});}}));}
  if(model.unknown)safety.append(el('span',{text:model.unknown+' stake record(s) have unavailable maturity dates (unreadable or awaiting start data); reload to retry. Not assigned to a guessed month; totals may be incomplete.'}));
  if(model.pending)safety.append(el('span',{text:model.pending+' pending stake(s) are grouped by their recorded maturity dates.'}));
  safety.hidden=!safety.childElementCount;
}
/* ---- table ---- */
const COLS = [
  ['index', 'Idx', s => s.index, 'l'], ['stakeId', 'Stake ID', s => s.stakeId, 'l mono'],
  ['hex', 'HEX + est. interest', s => s.hearts, '', s => hexYieldCell(s)], ['ts', 'T-shares', s => s.shares, '', s => fmt(s.shares, 12, 4)],
  ['days', 'Length (d)', s => s.stakedDays], ['start', 'Start', s => s.lockedDay, '', s => dayDate(s.lockedDay)],
  ['end', 'End (due)', (s, d) => d.due, '', (s, d) => dayDate(d.due)], ['left', 'Days left', (s, d) => d.daysLeft],
  ['status', 'Status', (s, d) => d.status, '', (s, d) => pill(d.status)],
  ['cstart', 'COM start bonus', (s, d) => d.comStart, '', (s, d) => el('span', {}, pill(d.comStart), s.startPay ? ' ' + fmtC(s.startPay, 12) : '')],
  ['cend', 'COM end bonus', (s, d) => d.comWin, '', (s, d) => pill(d.comWin)],
  ['cwin', 'COM window', (s, d) => d.due, '', (s, d) => s.stakedDays >= 365 ? `${dayDate(d.due)} → ${dayDate(d.comClose)}` : '—'],
  ['cest', 'Est. COM end', (s, d) => d.estEnd, '', (s, d) => d.estEnd ? fmtC(d.estEnd, 12) : '—'],
  ['hdrn', 'Unminted HDRN', (s, d) => d.hdrnEst ?? -1n, '', (s, d) => d.unminted === null ? '⚠' : d.unminted ? `${d.unminted}d ≈${fmtC(d.hdrnEst, 9)}` : '0'],
  ['pen', 'Late penalty from', (s, d) => d.penaltyFrom, '', (s, d) => dayDate(d.penaltyFrom)]];
let sortK = 'end', sortDir = 1;
function renderTable() {
  const thead = $('tbl').tHead; thead.replaceChildren(el('tr', {}, COLS.map(([k, h, , c]) => el('th', { class: (c || '').includes('l') ? 'l' : '', onclick: () => { if (sortK === k) sortDir = -sortDir; else { sortK = k; sortDir = 1; } renderTable(); } }, h + (sortK === k ? (sortDir > 0 ? ' ▲' : ' ▼') : '')))));
  const fs = $('fStatus'), fc = $('fCom');
  const all = S.stakes.filter(s => !s.failed && portfolioView.month && stakeMaturityDay(s)!=null && dayDate(stakeMaturityDay(s)).slice(0,7)===portfolioView.month).map(s => [s, derive(s)]);
  const opts = (sel, vals, label) => { const keep = sel.value; sel.replaceChildren(el('option', { value: '', text: label }), ...[...new Set(vals)].sort().map(v => el('option', { value: v, text: v }))); sel.value = keep; };
  opts(fs, all.map(x => x[1].status), 'All statuses'); opts(fc, all.map(x => x[1].comWin), 'All COM windows');
  const q = $('q').value.trim().toLowerCase();
  const col = COLS.find(c => c[0] === sortK);
  let rows = all.filter(([s, d]) => (!fs.value || d.status === fs.value) && (!fc.value || d.comWin === fc.value) &&
    (!q || [String(s.stakeId), dayDate(s.lockedDay), dayDate(d.due), d.status, d.comWin, String(s.stakedDays)].some(x => x.toLowerCase().includes(q))));
  rows.sort((a, b) => { const x = col[2](...a), y = col[2](...b); return (x < y ? -1 : x > y ? 1 : 0) * sortDir; });
  const tb = $('tbl').tBodies[0]; tb.textContent = '';
  for (const [s, d] of rows) tb.append(el('tr', { 'data-id': String(s.stakeId) }, COLS.map(([k, , g, c, f]) => { const v = f ? f(s, d) : String(g(s, d)); return el('td', { class: c || '' }, v); })));
  $('cnt').textContent = portfolioView.month ? `(${rows.length} in ${monthName(portfolioView.month)})` : '(select a monthly bar)';
}
function exportCsv() {
  const head = ['index', 'stakeId', 'stakedHEX', 'tShares', 'lockedDay', 'stakedDays', 'startDate', 'endDay', 'endDate', 'daysUntilEnd', 'status', 'comStartBonus', 'comStartBonusCOM', 'comEndWindow', 'comWindowCloseDate', 'estEndBonusCOM', 'hdrnUnmintedDays', 'hdrnUnmintedEst', 'latePenaltyFrom'];
  const lines = [head.join(',')];
  for (const s of S.stakes.filter(s => !s.failed)) { const d = derive(s);
    lines.push([s.index, s.stakeId, fmt(s.hearts, 8, 8).replace(/,/g, ''), fmt(s.shares, 12, 12).replace(/,/g, ''), s.lockedDay, s.stakedDays, dayDate(s.lockedDay), d.due, dayDate(d.due), d.daysLeft, d.status, d.comStart,
      s.startPay == null ? '' : fmt(s.startPay, 12, 12).replace(/,/g, ''), d.comWin, s.stakedDays >= 365 ? dayDate(d.comClose) : '', fmt(d.estEnd, 12, 12).replace(/,/g, ''), d.unminted ?? '', d.hdrnEst == null ? '' : fmt(d.hdrnEst, 9, 9).replace(/,/g, ''), dayDate(d.penaltyFrom)].join(',')); }
  const a = el('a', { href: URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })), download: `hex-stakes-${S.addr}.csv` }); document.body.append(a); a.click(); a.remove();
}

/* ================= transactions (opt-in) ================= */
let txMode = false;
const txOnly = node => { node.classList.add('txonly'); node.hidden = !txMode; return node; };
function setTxMode(on) {
  if (MAINT) on = false;
  txMode = on; document.querySelectorAll('.txonly').forEach(n => n.hidden = !on);
  $('roLine').textContent = on ? '⚠ Transaction mode: nothing is sent unless you click, read the preview, and confirm in MetaMask. The only approval it can ever ask for is an exact-amount HDRN approval to Icosa, and only if you choose to stake HDRN.' : '🔒 Read-only: this page never asks you to sign anything.';
  $('roLine').style.color = on ? 'var(--warn)' : ''; $('roLine').style.borderColor = on ? '#6b5a24' : ''; $('roLine').style.background = on ? '#2a2411' : '';
}
function encodeTx(name, args) {
  const f = TXSEL[name]; if (!f) throw new Error('function not allowed');
  let data = '0x' + f.sel;
  if (name === 'mintStartBonusBatch' || name === 'mintEndBonusBatch') {
    const [items, ref] = args; data += pad(64) + padA(ref) + pad(items.length) + items.map(it => pad(it.idx) + pad(it.id) + pad(it.amt)).join('');
  } else data += args.map(a => typeof a === 'string' && a.startsWith('0x') && a.length === 42 ? padA(a) : typeof a === 'boolean' ? pad(a ? 1 : 0) : pad(a)).join('');
  return { to: C[f.to], data, name };
}
const isTipTx = tx => !!tx && (!tx.data || tx.data === '0x' || tx.data.slice(2, 10) === TXSEL.transfer.sel);
function guard(tx) { // hard allow-list, checked right before MetaMask opens
  const value = BigInt(tx.value || 0);
  if (!tx.data || tx.data === '0x') {   // a plain PLS send: only a nonzero tip to the fixed tip address
    if (!isAddr(tx.to) || tx.to.toLowerCase() !== TIP_ADDR.toLowerCase()) throw new Error(`Blocked: plain ${NET.native} sends are only allowed to the LadrHex tip address`);
    if (value <= 0n) throw new Error(`Blocked: a ${NET.native} tip needs an amount`); return; }
  if (value !== 0n) throw new Error(`Blocked: contract calls never send ${NET.native}`);
  const allowedTo = [C.HEX, C.HDRN, C.COM, C.ICSA, ...(NET.plsx ? [C.PLSX] : [])].map(x => x.toLowerCase());   // PLSX (a PulseChain token) is not allowed on Ethereum
  const sel = tx.data.slice(2, 10);
  const f = Object.values(TXSEL).find(x => x.sel === sel);
  if (!f || !(f.tos || [f.to]).some(k => C[k].toLowerCase() === tx.to.toLowerCase()) || !allowedTo.includes(tx.to.toLowerCase())) throw new Error('Blocked: transaction target/function not on the allow-list');
  if (f.args !== undefined && tx.data.length !== 10 + 64 * f.args) throw new Error('Blocked: unexpected calldata length');
  if (sel === TXSEL.approve.sel) { const [sp, amt] = words('0x' + tx.data.slice(10));
    if (sp !== BigInt(C.ICSA)) throw new Error('Blocked: HDRN approval is only allowed to the Icosa contract');
    if (amt >= 2n ** 96n) throw new Error('Blocked: unlimited / oversized approvals are never allowed'); }
  if (sel === TXSEL.transfer.sel) { const [to, amt] = words('0x' + tx.data.slice(10));
    if (to !== BigInt(TIP_ADDR)) throw new Error('Blocked: token transfers are only allowed as a tip to the LadrHex tip address');
    if (amt <= 0n || amt >= 2n ** 128n) throw new Error('Blocked: a token tip needs a sensible nonzero amount'); }
  if (sel === TXSEL.mintGoodAccountingBonus.sel) { const [own] = words('0x' + tx.data.slice(10));
    if (!isAddr(S.addr) || own !== BigInt(S.addr)) throw new Error('Blocked: the good-accounting bonus is only allowed on your own loaded stake'); }
  const refIx = { [TXSEL.mintStartBonus.sel]: 3, [TXSEL.mintEndBonus.sel]: 2, [TXSEL.mintStartBonusBatch.sel]: 1, [TXSEL.mintEndBonusBatch.sel]: 1 }[sel];
  if (refIx !== undefined) { const rf = words('0x' + tx.data.slice(10))[refIx];
    if (rf !== 0n && rf !== BigInt(TIP_ADDR)) throw new Error('Blocked: the COM referrer can only be the LadrHex address or none'); }
}
function revertReason(e) {
  if (!e) return 'unknown error'; let m = e.message || '';
  const d = typeof e.data === 'string' ? e.data : (e.data && e.data.data);
  if (d && d.startsWith('0x08c379a0')) { try { const h = d.slice(10); const len = Number(BigInt('0x' + h.slice(64, 128))); const bytes = h.slice(128, 128 + len * 2).match(/../g) || []; m = new TextDecoder().decode(new Uint8Array(bytes.map(b => parseInt(b, 16)))); } catch (_) {} }
  return m.replace(/^execution reverted:?\s*/i, '') || 'reverted';
}
async function simulate(tx) {
  const q = { from: S.addr, to: tx.to, data: tx.data }; if (tx.value && BigInt(tx.value) > 0n) q.value = tx.value;   // only a PLS tip carries value
  const r = await readOne({ method: 'eth_call', params: [q, 'latest'] }, { allowNull: true });
  if (r.failed) return { ok: false, reason: 'simulation could not reach any RPC' };
  if (r.error) return { ok: false, reason: revertReason(r.error) };
  return { ok: true, result: r.result };
}
/* Ethereum only: gas costs real money there, so show the estimated fee in ETH BEFORE signing. Read-only (eth_estimateGas + eth_gasPrice on the selected RPC); never blocks sending. */
const fmtEth = w => { w = BigInt(w); if (w <= 0n) return '0'; if (w < 10n ** 12n) return '< 0.000001'; return fmt(w, 18, 6).replace(/0+$/, '').replace(/\.$/, ''); };
let gasPriceMemo = null;
async function gasPriceWei() { if (gasPriceMemo && Date.now() - gasPriceMemo.t < 30000) return gasPriceMemo.v; const r = await readOne({ method: 'eth_gasPrice', params: [] }); if (!r.result) return null; const v = BigInt(r.result); gasPriceMemo = { t: Date.now(), v }; return v; }
async function estimateFee(tx) {
  try { const q = { from: S.addr, to: tx.to, data: tx.data && tx.data !== '0x' ? tx.data : undefined }; if (tx.value && BigInt(tx.value) > 0n) q.value = tx.value;
    const [g, gp] = await Promise.all([readOne({ method: 'eth_estimateGas', params: [q] }), gasPriceWei()]);
    if (!g.result || gp === null) return 'Estimated network fee: unavailable (your wallet will show its own estimate).';
    const gas = BigInt(g.result), wei = gas * gp;
    return `Estimated network fee: about ${fmtEth(wei)} ETH (${gas.toLocaleString('en-US')} gas at ${fmt(gp, 9, 2)} gwei). Your wallet shows the final fee. This ${NET.name} fee is paid in ETH, not HEX.`;
  } catch (_) { return 'Estimated network fee: unavailable (your wallet will show its own estimate).'; }
}
/* typical gas of one HEX stakeStart (measured 77k to 97k gas on an Ethereum mainnet fork; 130k leaves headroom); only used for the rough ladder warning, every transaction shows its own exact estimate */
const GAS_STAKE_START = 130000n;
async function ladGasNote(n) {
  const b = $('ladGas'); if (!b) return; if (!NET.fee || !(n > 0)) { b.hidden = true; return; }
  b.hidden = false; const seq = (ladGasNote.seq = (ladGasNote.seq || 0) + 1);
  let gp = null; try { gp = await gasPriceWei(); } catch (_) {}
  if (seq !== ladGasNote.seq) return;
  const per = gp === null ? null : GAS_STAKE_START * gp;
  b.replaceChildren(el('span', { class: 'clGasIc', 'aria-hidden': 'true', text: '⛽' }), ' ', n > 1 ? `${n} rungs = ${n} separate Ethereum transactions, each pays its own gas fee` : 'Ethereum gas fee applies',
    per !== null ? ` (about ${fmtEth(per * BigInt(n))} ETH in total at today's gas price)` : '', '. ',
    el('details', { class: 'lfTip' }, el('summary', { 'aria-label': 'More info', title: 'More info', text: '?' }), el('span', { class: 'lfTipB', text: 'A rough guide: every rung is previewed with its own exact fee estimate before MetaMask opens, and Ethereum gas moves with demand. Fewer, larger rungs cost less gas. Gas is paid in ETH.' })));
}
function preview(tx, plain, sim) {
  return new Promise(res => {
    const dlg = $('dlg'); const native = !tx.data || tx.data === '0x';
    const f = native ? { sel: '', sig: `none: plain ${NET.native} transfer (no contract call)` } : Object.values(TXSEL).find(x => x.sel === tx.data.slice(2, 10));
    const name = native ? 'TIP' : Object.entries(C).find(([, a]) => a.toLowerCase() === tx.to.toLowerCase())[0];
    const isApprove = f.sel === TXSEL.approve.sel; const apAmt = isApprove ? words('0x' + tx.data.slice(10))[1] : 0n;
    const tip = isTipTx(tx); const val = BigInt(tx.value || 0);
    $('dlgBody').replaceChildren(
      el('h2', { text: plain.title }),
      tip ? el('div', { id: 'tipNotice', class: 'banner warn', style: 'margin:6px 0;font-weight:600' }, "This is a voluntary tip to LadrHex, it doesn't affect your stakes.") : '',
      el('ul', {}, plain.lines.map(t => el('li', { text: t }))),
      native ? el('div', { class: 'small' }, 'Recipient (LadrHex tip address, an ordinary wallet): ', el('span', { class: 'mono', text: tx.to }))
        : el('div', { class: 'small' }, `Contract: ${name === 'HDRN' ? 'Hedron (HDRN)' : name === 'COM' ? 'Communis (COM)' : name === 'ICSA' ? 'Icosa (ICSA)' : name === 'PLSX' ? 'PulseX (PLSX) token' : 'HEX'} `, el('span', { class: 'mono', text: tx.to })),
      tip && !native ? el('div', { class: 'small' }, 'Token recipient (LadrHex tip address): ', el('span', { class: 'mono', text: TIP_ADDR })) : '',
      el('div', { class: 'small mono', text: 'Function: ' + f.sig }),
      el('div', { class: 'small', text: 'Value sent: ' + (native ? fmt(val, 18, 18).replace(/\.?0+$/, '') : '0') + ` ${NET.native} · ` + (isApprove ? (apAmt === 0n ? 'Token approval: sets HDRN allowance for Icosa to 0 (revoke)' : `Token approval: exactly ${fmt(apAmt, 9, 9).replace(/\.?0+$/, '')} HDRN to Icosa only (not unlimited)`) : 'No token approval') + ` · Network: ${NET.name} (${NET.chainId})` }),
      NET.fee ? el('div', { class: 'small', id: 'dlgFee', text: 'Estimated network fee: calculating…' }) : '',
      el('div', { class: 'banner ' + (sim.ok ? 'ok' : 'err'), style: 'margin:8px 0' }, sim.ok ? '✓ Simulation (eth_call from your address) succeeded.' + (plain.simNote ? ' ' + plain.simNote(sim) : '') : '✗ Simulation failed: ' + sim.reason + ' — sending is blocked.'),
      el('details', {}, el('summary', { text: 'Raw transaction data' }), el('div', { class: 'mono small', style: 'word-break:break-all', text: native ? `(none: plain ${NET.native} transfer)` : tx.data })));
    if (NET.fee) estimateFee(tx).then(f => { const e = $('dlgFee'); if (e) e.textContent = f; });
    $('dlgOk').disabled = !sim.ok;
    const done = v => { $('dlgOk').onclick = $('dlgNo').onclick = null; dlg.close(); res(v); };
    $('dlgOk').onclick = () => done(true); $('dlgNo').onclick = () => done(false);
    dlg.showModal();
  });
}
async function ensureWallet() {
  const eth = window.ethereum;
  if (!eth) throw new Error('MetaMask not detected (on a local file you may need to allow file access in the extension, or host the page).');
  const acc = await eth.request({ method: 'eth_requestAccounts' }); walletSeen = true;
  if (!acc || typeof acc[0] !== 'string' || !acc[0] || acc[0].toLowerCase() !== S.addr.toLowerCase()) throw new Error(`MetaMask account ${acc && acc[0] ? short(acc[0]) : '?'} is not the loaded address ${short(S.addr)}. Switch account or load that address.`);
  if (rpcChainBad) throw new Error(`The selected RPC is not on ${NET.name} (${NET.chainId}), so nothing can be simulated or sent. Pick another RPC and press Load again.`);
  const cid = await eth.request({ method: 'eth_chainId' });
  if (!chainIsNet(cid)) {
    if (!confirm(`MetaMask is not on ${NET.name} (${NET.chainId}). Ask MetaMask to switch network? (no signature)`)) throw new Error('Wrong network');
    try { await eth.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN_ID }] }); }
    catch (e) { throw new Error(`MetaMask did not switch to ${NET.name} (` + errMsg(e) + '). Switch the network in MetaMask yourself.'); }
    if (!chainIsNet(await eth.request({ method: 'eth_chainId' }))) throw new Error('MetaMask still reports a different network after the switch request.');   // never trust that a switch happened: the same HEX address exists on PulseChain AND Ethereum
  }
  return eth;
}
/* Receipt lookup. A single lagging RPC can answer "null" for a tx that is already confirmed, so a null from the selected RPC is never trusted:
   ask every RPC (in parallel) and the wallet's own provider too. First matching receipt wins (read-only; sends nothing). Every call has a timeout. */
const isTxHash = h => /^0x[0-9a-fA-F]{64}$/.test(h || '');
const withTimeout = (p, ms) => Promise.race([Promise.resolve(p).catch(() => null), sleep(ms).then(() => null)]);
async function rpcRaw(url, method, params, ms = 10000) {
  try { const r = await post(url, { jsonrpc: '2.0', id: 1, method, params }, ms); return r && !r.error && r.result !== undefined ? r.result : null; } catch (e) { return null; }
}
const receiptFrom = (url, hash) => rpcRaw(url, 'eth_getTransactionReceipt', [hash]);
const walletAsk = (method, params) => { const eth = window.ethereum; return (eth && typeof eth.request === 'function') ? withTimeout(Promise.resolve().then(() => eth.request({ method, params })), 10000) : Promise.resolve(null); };
/** all RPCs in parallel; resolves with the first answer accepted by ok(), or null once everyone answered/timed out */
function firstOf(asks, ok) {
  return new Promise(res => { let left = asks.length, done = false; if (!left) return res(null);
    asks.forEach(pr => Promise.resolve(pr).then(r => { if (!done && ok(r)) { done = true; res(r); } else if (--left === 0 && !done) res(null); }, () => { if (--left === 0 && !done) res(null); })); });
}
const receiptOk = (r, hash) => !!r && typeof r === 'object' && String(r.transactionHash || '').toLowerCase() === String(hash).toLowerCase() && /^0x[0-9a-fA-F]+$/.test(r.blockNumber || '') && typeof r.status === 'string';
function findReceipt(hash) {
  const asks = rpcList().map(u => receiptFrom(u, hash)); asks.push(walletAsk('eth_getTransactionReceipt', [hash]));
  return firstOf(asks, r => receiptOk(r, hash));
}
/* ---- replaced transactions: MetaMask "Speed up" / "Cancel" re-sends the same nonce under a NEW hash, so the hash we were given never confirms.
   We remember the tx nonce; once the account's confirmed nonce has moved past it while our hash has no receipt, we find the tx that actually used
   that nonce (binary search on the account nonce by block, then read that block) and compare it with what we sent. ---- */
const hexN = x => (typeof x === 'string' && /^0x[0-9a-fA-F]+$/.test(x)) ? parseInt(x, 16) : null;
async function nonceAt(addr, tag) { const rs = await Promise.all(rpcList().map(u => rpcRaw(u, 'eth_getTransactionCount', [addr, tag], 8000))); const ns = rs.map(hexN).filter(n => n !== null); return ns.length ? Math.max(...ns) : null; }
async function chainPos(addr) {   // taken right before sending: block height + pending nonce (fallback only)
  const bn = await firstOf(rpcList().map(u => rpcRaw(u, 'eth_blockNumber', [], 8000)), r => hexN(r) !== null);
  return { block: hexN(bn), nonce0: await nonceAt(addr, 'pending') };
}
async function txByHash(hash) { return firstOf([...rpcList().map(u => rpcRaw(u, 'eth_getTransactionByHash', [hash], 8000)), walletAsk('eth_getTransactionByHash', [hash])], t => t && typeof t === 'object' && t.nonce !== undefined && String(t.hash || '').toLowerCase() === hash.toLowerCase()); }
async function findReplacement(info, nonce) {
  const addr = info.from.toLowerCase();
  let hi = hexN(await firstOf(rpcList().map(u => rpcRaw(u, 'eth_blockNumber', [], 8000)), r => hexN(r) !== null)); if (hi === null) return null;
  let lo = Math.max(0, (info.block || hi - 2000) - 3);
  const cnt = async b => { const rs = await Promise.all(rpcList().map(u => rpcRaw(u, 'eth_getTransactionCount', [addr, '0x' + b.toString(16)], 8000))); const ns = rs.map(hexN).filter(n => n !== null); return ns.length ? Math.max(...ns) : null; };
  const cHi = await cnt(hi); if (cHi === null || cHi <= nonce) return null;
  for (let k = 0; k < 40 && lo < hi; k++) { const mid = Math.floor((lo + hi) / 2); const c = await cnt(mid); if (c === null) return null; if (c > nonce) hi = mid; else lo = mid + 1; }
  const blk = await firstOf(rpcList().map(u => rpcRaw(u, 'eth_getBlockByNumber', ['0x' + hi.toString(16), true], 15000)), b => b && Array.isArray(b.transactions));
  const t = blk && blk.transactions.find(x => x && String(x.from || '').toLowerCase() === addr && hexN(x.nonce) === nonce); if (!t) return null;
  const receipt = await findReceipt(t.hash); if (!receipt) return null;
  return { hash: t.hash, tx: t, receipt };
}
/** ctl (optional): { now(), stop(), replacedBy } = "Check again now" / "Stop waiting": independent one-shot actions that settle the wait themselves, so they still work if the poll loop
    was throttled or suspended (hidden tab, wallet app switch). info (optional): {from,to,data,nonce,nonce0,block} enables replaced-transaction detection.
    Resolves 'confirmed' | 'failed' | 'replaced' | 'timeout' | 'stopped'; never throws, and the poll loop cannot die (every network call is time-limited, every callback is guarded). */
async function waitReceipt(hash, onTick, ctl, info) {
  if (TEST && TEST.receipt) return TEST.receipt(hash);
  const t0 = Date.now(); let finished = false, wake = null, ext;
  const external = new Promise(res => { ext = res; });
  const finish = v => { if (!finished) { finished = true; ext(v); } };
  const gotBlock = r => { try { if (ctl && r && hexN(r.blockNumber) !== null) ctl.block = hexN(r.blockNumber); } catch (_) {} };
  const settle = r => { gotBlock(r); finish(r.status === '0x1' ? 'confirmed' : 'failed'); };
  const check = () => findReceipt(hash).then(r => { if (r) settle(r); }, () => {});
  const poke = () => { check(); if (wake) wake(); };
  if (ctl) { ctl.now = poke; ctl.stop = () => finish('stopped'); }
  const onVis = () => { if (document.visibilityState === 'visible') poke(); };
  document.addEventListener('visibilitychange', onVis); window.addEventListener('focus', poke); window.addEventListener('online', poke);
  const loop = (async () => {
    let advanced = 0, repTries = 0;
    for (let i = 0; i < 400 && !finished; i++) {
      let r = null; try { r = await findReceipt(hash); } catch (_) {}
      if (finished) return external;
      if (r) { gotBlock(r); return r.status === '0x1' ? 'confirmed' : 'failed'; }
      if (info && info.from) { try {
        if (info.nonce == null) { const t = await txByHash(hash); if (t && hexN(t.nonce) !== null) info.nonce = hexN(t.nonce); }
        const n = info.nonce != null ? info.nonce : (Date.now() - t0 > 45000 ? info.nonce0 : null);   // pending-nonce guess only if the tx never became visible
        if (n !== null && n !== undefined) {
          const latest = await nonceAt(info.from, 'latest');
          if (latest !== null && latest > n) { advanced++;
            if (advanced >= 2 && !finished) { repTries++;
              const rep = await findReplacement(info, n);
              if (rep) { const same = String(rep.tx.to || '').toLowerCase() === String(info.to).toLowerCase() && String(rep.tx.input || rep.tx.data || '0x').toLowerCase() === String(info.data || '0x').toLowerCase();
                if (ctl) ctl.replacedBy = rep.hash; gotBlock(rep.receipt); return same ? (rep.receipt.status === '0x1' ? 'confirmed' : 'failed') : 'replaced'; }
              if (repTries >= 6) { if (ctl) ctl.unknownReplace = true; return 'replaced'; } }
          } else advanced = 0;
        } } catch (_) {} }
      if (finished) return external;
      try { if (onTick) onTick(i, Date.now() - t0); } catch (_) {}
      await Promise.race([sleep(3000), new Promise(res => { wake = res; })]); wake = null;
    }
    return 'timeout';
  })();
  try { return await Promise.race([loop.catch(() => 'timeout'), external]); }
  finally { finished = true; document.removeEventListener('visibilitychange', onVis); window.removeEventListener('focus', poke); window.removeEventListener('online', poke); }
}

/* ---- stale-tab protection: an old tab keeps running old code after a deploy. /version.json (same origin, never cached) says which build is current;
   if it differs, writing is blocked until the page is reloaded. A failed lookup never blocks (the check only ever says "stop"). ---- */
let staleFlag = false;
function showStale() {
  if ($('staleBanner')) return;
  document.body.prepend(el('div', { id: 'staleBanner', role: 'alert', style: 'position:sticky;top:0;z-index:99998;background:#7a5a00;color:#fff;border-bottom:2px solid #ffd166;padding:10px 16px;text-align:center;font-weight:700' },
    'A newer version of LadrHex is available. Sending is blocked on this old page. ', el('button', { style: 'margin-left:8px', onclick: () => location.reload() }, 'Reload now')));
}
async function versionStale() {
  if (staleFlag) return true;
  if (BUILD.startsWith('__') || (!(TEST && TEST.version) && location.protocol !== 'https:')) return false;   // only the real https site is checked (file:// builds and local tests are not)
  try { const r = await withTimeout((TEST && TEST.version ? Promise.resolve().then(TEST.version) : fetch('/version.json?t=' + Date.now(), { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' }).then(x => x.ok ? x.json() : null)), 5000);
    if (r && typeof r.build === 'string' && /^[0-9a-f]{8,64}$/.test(r.build) && r.build !== BUILD) { staleFlag = true; showStale(); } } catch (_) {}
  return staleFlag;
}
const fmtElapsed = ms => { const t = Math.floor(ms / 1000); return t < 60 ? t + 's' : Math.floor(t / 60) + 'm ' + String(t % 60).padStart(2, '0') + 's'; };
/** Queue runner: steps = [{label, kind, build: async()=>({tx,plain}|{skip:reason}), gate?:()=>string|null}] */
function makeQueue(title, steps, onDone, opts = {}) {   // opts.tip: the dedicated single-step tip queue (the only place a tip tx may appear); opts.persist(Q): called after every redraw (ladder progress is saved so a refresh never loses it)
  const box = $('queue'); $('queueP').hidden = false; $('queueP').scrollIntoView({ behavior: 'smooth' });
  const Q = { steps: steps.map(s => ({ ...s, state: (s.init && s.init.state) || 'pending', note: (s.init && s.init.note) || '', hash: s.init && s.init.hash, info: s.init && s.init.info })), running: false, title };
  const tick = s => (i, ms) => { s.elapsed = fmtElapsed(ms); const e = box.querySelector('.waitT'); if (e) e.textContent = s.elapsed; };
  const draw = () => {
    box.replaceChildren(el('h2', { text: title }), el('ol', {}, Q.steps.map((s, i) => el('li', { style: 'margin:4px 0' }, pill(s.state), ' ', s.label, s.note ? el('span', { class: 'small', text: ' — ' + s.note }) : '',
      (s.state === 'sent' && isTxHash(s.hash)) ? el('span', { class: 'small waitx' }, ' · ', el('span', { class: 'waitT', text: s.elapsed || '0s' }), ' · ',
        el('a', { href: NET.scan + '/tx/' + s.hash, target: '_blank', rel: 'noopener noreferrer', text: 'view on ' + NET.scanHost + ' ↗' }), ' · ',
        el('button', { class: 'recheck', style: 'font-size:12px;padding:3px 8px', onclick: () => s.ctl && s.ctl.now && s.ctl.now() }, 'Check again now'), ' ',
        el('button', { class: 'stopwait', style: 'font-size:12px;padding:3px 8px', onclick: () => s.ctl && s.ctl.stop && s.ctl.stop() }, 'Stop waiting')) : '',
      (['rejected', 'failed', 'cancelled', 'blocked'].includes(s.state) && s.skippable) ? el('button', { style: 'margin-left:8px;font-size:12px;padding:3px 8px', onclick: () => {
        if (confirm(`Skip “${s.label}”?\n\nWARNING: if you end the HEX stake without this step, this bonus is LOST PERMANENTLY (it can only be claimed while the stake exists).`)) { s.state = 'skipped by user'; s.note = 'bonus will be lost'; draw(); } } }, 'Skip (lose bonus)') : ''))),
      el('div', { class: 'row' }, el('button', { class: 'primary', disabled: Q.running || Q.steps.every(s => /confirmed|skipped/.test(s.state)), onclick: run }, Q.steps.some(s => s.state !== 'pending') ? 'Resume' : 'Start'),
        el('button', { disabled: Q.running, onclick: () => { $('queueP').hidden = true; } }, 'Close')));
    if (opts.persist) try { opts.persist(Q); } catch (_) {}
  };
  /* waits for one broadcast tx and translates the outcome into the step state. Returns true = confirmed (go on), false = stop the queue. */
  async function waitStep(s) {
    s.state = 'sent'; s.ctl = {}; s.elapsed = '0s'; s.note = 'tx ' + short(s.hash) + ' — waiting for confirmation'; draw();
    const st = await waitReceipt(s.hash, tick(s), s.ctl, s.info);
    const rep = s.ctl.replacedBy;
    if (rep && (st === 'confirmed' || st === 'failed')) { s.hash = rep; s.note = 'tx ' + short(rep) + ' (your wallet replaced the original, e.g. “Speed up”)'; }
    if ((st === 'confirmed' || st === 'failed') && s.ctl.block) minBlock = Math.max(minBlock, s.ctl.block);
    if (st === 'confirmed') { s.state = 'confirmed'; if (!rep) s.note = 'tx ' + short(s.hash); draw(); return true; }
    if (st === 'failed') { s.state = 'failed'; s.note = 'tx ' + short(s.hash) + ' — failed on-chain; press Resume to retry'; s.hash = null; s.info = null; draw(); return false; }
    if (st === 'replaced') { s.state = 'replaced'; s.note = s.ctl.unknownReplace ? 'your wallet replaced tx ' + short(s.hash) + ' and we could not read what replaced it. Nothing is re-sent automatically: press Resume, which re-reads the chain first (a rung that is already staked is detected and skipped)'
      : 'tx ' + short(s.hash) + ' was replaced by a different transaction (cancelled?) so this step did NOT happen. Press Resume to send it again'; s.hash = null; s.info = null; draw(); return false; }
    s.state = 'timeout'; s.note = 'tx ' + short(s.hash) + (st === 'stopped' ? ' — you stopped waiting; press Resume to check again (nothing re-sent)' : ' — not confirmed yet; press Resume to re-check (it will NOT re-send unless you say so)'); draw();
    return st === 'timeout' ? 'timeout' : false;
  }
  async function walletStillOk(s) {
    try { await ensureWallet(); return true; }
    catch (e) { s.state = 'blocked'; s.note = errMsg(e) + ' Nothing was sent; fix it in MetaMask, then press Resume.'; draw(); return false; }
  }
  async function run() {
    if (MAINT) { banner('err', 'Staking is paused for maintenance. Nothing was sent.'); return; }
    Q.running = true; queueBusy++; draw();
    try {
      if (await versionStale()) throw new Error('This page is out of date: a newer version of LadrHex was published. Reload the page (Ctrl+F5) before sending anything. Nothing was sent.');
      const eth = await ensureWallet();
      for (const s of Q.steps) {
        if (/confirmed|skipped/.test(s.state)) continue;
        const g = s.gate ? s.gate(Q) : null;
        if (g) { s.state = 'blocked'; s.note = g; draw(); break; }
        if (s.hash && /^(sent|timeout)$/.test(s.state)) {   // this step already broadcast a tx: never send a second one until its fate is known
          const r = await waitStep(s);
          if (r === true) continue;
          if (r === 'timeout') {
            if (!confirm(`Still no confirmation for tx ${s.hash}.\n\nCheck it on ${NET.scanHost}/tx/${s.hash} and in MetaMask first. It may simply be slow.\n\nOK = I checked: it was dropped or replaced, send this step AGAIN (a second transaction).\nCancel = keep waiting (safe).`)) break;
            s.hash = null; s.info = null; s.state = 'pending';
          } else break;   // failed / replaced / stopped: stop here; pressing Resume re-reads the chain and rebuilds the step (a 'replaced' step has no hash left)
        }
        if (s.state === 'unconfirmed') {   // the wallet gave no usable tx hash last time: the step may or may not have gone through
          if (!confirm('Last time MetaMask gave no transaction hash for this step, so it may have been sent.\n\nCheck MetaMask activity and ' + NET.scanHost + ' first.\n\nOK = I checked: it did NOT go through, rebuild this step (the chain is re-read and duplicates are flagged).\nCancel = stop here (safe).')) break;
          s.state = 'pending';
        }
        if (!(await walletStillOk(s))) break;   // account / network may have been switched in MetaMask since the last step
        s.state = 'preparing'; s.note = 're-reading chain + simulating'; draw();
        let b; try { b = await s.build(); } catch (e) { s.state = 'failed'; s.note = errMsg(e); draw(); break; }
        if (b.skip) { s.state = 'skipped'; s.note = b.skip; draw(); continue; }
        if (isTipTx(b.tx) !== !!opts.tip || (opts.tip && Q.steps.length !== 1)) { s.state = 'blocked'; s.note = 'Blocked: tips are only ever sent on their own from the Support LadrHex box'; draw(); break; }
        guard(b.tx);
        const sim = await simulate(b.tx);
        if (!sim.ok && b.skipIfRevert) { s.state = 'skipped'; s.note = b.skipIfRevert + ' (' + sim.reason + ')'; draw(); continue; }
        const go = await preview(b.tx, b.plain, sim);
        if (!go) { s.state = 'cancelled'; s.note = sim.ok ? 'you cancelled' : 'simulation failed: ' + sim.reason; draw(); break; }
        guard(b.tx);
        if (await versionStale()) { s.state = 'blocked'; s.note = 'page out of date: reload before sending'; draw(); throw new Error('This page is out of date: a newer version of LadrHex was published. Reload the page (Ctrl+F5). Nothing was sent.'); }
        if (!(await walletStillOk(s))) break;   // MetaMask would send on whatever network is selected NOW (HEX has the same address on Ethereum), so re-check right before asking it
        s.state = 'waiting for MetaMask'; s.note = ''; draw();
        let hash;
        const p = { from: S.addr, to: b.tx.to, value: '0x0' }; if (b.tx.data && b.tx.data !== '0x') p.data = b.tx.data;
        if (opts.tip && (!b.tx.data || b.tx.data === '0x')) p.value = '0x' + BigInt(b.tx.value).toString(16);   // value is nonzero only for a PLS tip
        let pos = {}; try { pos = await withTimeout(chainPos(S.addr), 12000) || {}; } catch (_) {}
        { let c2 = null; try { c2 = await eth.request({ method: 'eth_chainId' }); } catch (_) {}   // last look at the wallet's network, immediately before asking it to sign: any doubt = nothing is sent
          if (!chainIsNet(c2)) { s.state = 'blocked'; s.note = `MetaMask is not on ${NET.name} (${NET.chainId}) any more. Nothing was sent: switch the network, then press Resume.`; draw(); break; } }
        try { hash = await eth.request({ method: 'eth_sendTransaction', params: [p] }); }
        catch (e) { s.state = isRejection(e) ? 'rejected' : 'failed'; s.note = isRejection(e) ? 'rejected in MetaMask — press Resume to retry' : errMsg(e); draw(); break; }
        hash = txHashOf(hash);
        if (!isTxHash(hash)) { s.hash = null; s.info = null; s.state = 'unconfirmed'; s.note = 'your wallet did not return a valid transaction hash, so we cannot tell whether it sent. Check MetaMask activity and ' + NET.scanHost + '. Nothing is re-sent automatically; pressing Resume asks you first and re-reads the chain'; draw(); break; }
        s.hash = hash; s.info = { from: S.addr, to: p.to, data: p.data || '0x', nonce: null, nonce0: pos.nonce0 === undefined ? null : pos.nonce0, block: pos.block === undefined ? null : pos.block };
        draw();   // persists the hash right away
        if (!(await waitStep(s) === true)) break;
      }
    } catch (e) { banner('err', errMsg(e)); }
    Q.running = false; queueBusy--; draw();
    if (Q.steps.every(s => /confirmed|skipped/.test(s.state)) && onDone) onDone(Q);
  }
  draw(); return Q;
}
/* ---- fresh reads used right before building any tx ---- */
async function freshStakes() {
  const c = await freshCore(S.addr); if (c.cur === null || c.n === null) throw new Error('could not re-read stakes');
  const list = await readStakeList(S.addr, c.n, null, 'latest'); if (list.some(x => x.failed)) throw new Error('could not re-read every stake index');
  return { cur: c.cur, list };
}
const clockDay = () => Math.floor((Date.now() - LAUNCH) / 864e5);
/** v29: before any stakeEnd. Every RPC is asked independently (currentDay + this stake's record). At least two RPCs must answer, all must agree,
    and the day must be within 1 of this device's clock. Anything else = blocked, nothing sent. */
async function verifiedStake(id) {
  const f = await findStake(id), s = f.s, clock = clockDay();
  const rec = x => [x.stakeId, x.hearts, x.shares, x.lockedDay, x.stakedDays, x.unlockedDay].map(String).join('|');
  const urls = [...new Set(rpcList())], data = '0x' + SEL.stakeLists + padA(S.addr) + pad(s.index);
  const ans = (await Promise.all(urls.map(async u => { const [d, r] = await Promise.all([rpcRaw(u, 'eth_call', [{ to: C.HEX, data: '0x' + SEL.currentDay }, 'latest'], 8000), rpcRaw(u, 'eth_call', [{ to: C.HEX, data }, 'latest'], 8000)]);
    if (typeof d !== 'string' || typeof r !== 'string' || !/^0x[0-9a-fA-F]+$/.test(d) || !/^0x[0-9a-fA-F]*$/.test(r)) return null; const w = words(r); if (w.length < 6) return null;
    return { u, day: Number(words(d)[0]), rec: rec({ stakeId: w[0], hearts: w[1], shares: w[2], lockedDay: Number(w[3]), stakedDays: Number(w[4]), unlockedDay: Number(w[5]) }) }; }))).filter(Boolean);
  const host = u => u.replace('https://', '').split('/')[0];
  if (ans.length < 2) throw new Error('BLOCKED: could not confirm this stake on a second RPC. Nothing was sent; try again later or pick another RPC.');
  const days = [...new Set(ans.map(a => a.day))];
  if (days.length !== 1 || days[0] !== f.cur) throw new Error(`BLOCKED: RPCs disagree on the HEX day (${ans.map(a => host(a.u) + ' ' + a.day).join(', ')}). Nothing was sent.`);
  if (Math.abs(f.cur - clock) > 1) throw new Error(`BLOCKED: the RPC says HEX day ${f.cur} but your device clock says day ${clock}. Nothing was sent. Check your clock or pick another RPC.`);
  if (ans.some(a => a.rec !== rec(s))) throw new Error(`BLOCKED: RPCs disagree on stake ${id}. Nothing was sent.`);
  return f;
}
async function findStake(id) { const f = await freshStakes(); const s = f.list.find(x => x.stakeId === BigInt(id)); if (!s) throw new Error(`stake ${id} no longer in your HEX stake list`); return { ...f, s }; }
async function comPayoutFor(s) {
  const id = pad(s.stakeId);
  const r = await readMany([call(C.COM, SEL.startPayout, id), call(C.COM, SEL.endPayout, id), call(C.COM, SEL.getPayout, id + pad(s.hearts) + pad(s.shares) + pad(s.lockedDay) + pad(s.stakedDays) + pad(s.unlockedDay))], null, { tag: 'latest' });
  if (r.some(x => !x.result)) throw new Error('could not read COM payout');
  return { startPay: words(r[0].result)[0], endPay: words(r[1].result)[0], maxPay: words(r[2].result)[2], origRate: words(r[2].result)[1] };
}
async function comAccount() {
  const a = padA(S.addr); const r = await readMany([call(C.COM, SEL.stakedCodeak, a), call(C.COM, SEL.endBonusDebt, a)], null, { tag: 'latest' });
  if (r.some(x => !x.result)) throw new Error('could not read COM debt'); return { staked: words(r[0].result)[0], debt: words(r[1].result)[1], next: Number(words(r[1].result)[0]) };
}
/* COM referral: ticked (default) = the referrer is the fixed LadrHex wallet (TIP_ADDR); unticked = none (the COM contract then mints the 1% to its creator). Either way it is minted ON TOP by the COM contract and never reduces the staker's own COM (verified in the COM source). The user's own address is never used as referrer. */
const refAddr = () => $('selfRef').checked ? TIP_ADDR : '0x0000000000000000000000000000000000000000';
const refLine = () => $('selfRef').checked ? `COM referrer = LadrHex (${TIP_ADDR}) → the COM contract mints an extra 1% to LadrHex on top; your own COM is unchanged.` : 'COM referrer = none → the COM contract mints the extra 1% to the COM creator on top; your own COM is unchanged.';
/** Debt rule: before each end bonus, staked COM must be ≥ existing debt (after adding stakeAmount); each claim adds 50% of its payout to debt. */
function planEndBonus(items, staked, debt, selfRef, pctBp = 0n) {
  let st = staked, d = debt; const out = [];
  for (const it of items) {
    let payout = it.maxPay - it.startPay;   // the referral 1% is minted on top to the referrer/creator, never to or from the staker
    let floor = 0n; if (d > 0n && st < d) floor = d - st;
    if (floor > payout) throw new Error(`stake ${it.id}: debt rule needs ${fmtC(floor, 12)} COM staked but payout is only ${fmtC(payout, 12)}`);
    const want = payout * BigInt(pctBp) / 10000n;
    const amt = want > floor ? want : floor;            // debt-rule minimum is the floor
    st += amt; out.push({ idx: it.idx, id: it.id, amt, floor, payout }); d += payout / 2n;
  }
  return { items: out, stakedAfter: st, debtAfter: d };
}
/* Exact JS port of Communis getStartBonusPayout() (COM.sol L878-906, applyRestakeBonus = false). */
function startBonusCalc(stakedDays, lockedDay, maxPayout, origRate, cur, gsr) {
  const D = BigInt(stakedDays), E10 = 10n ** 10n; let bp;
  if (D > 364n) { bp = (D - 365n) * E10 / 5190n; bp = (6n * E10) * bp / E10; bp = 10n * E10 - bp; }
  else { bp = (D - 180n) * E10 / 185n; bp = (10n * E10) * bp / E10; bp = 20n * E10 - bp; }
  let p = maxPayout * E10 / bp;
  if (Number(cur) !== Number(lockedDay)) { const pen = origRate * 10n ** 15n / gsr; p = p * pen / 10n ** 15n; }
  return p;
}
/* Start-bonus auto-stake plan. stakeAmount <= payout is required (COM.sol L1054). On the stake's first active day (currentDay == lockedDay)
   the payout is exact; on later days it shrinks if the HEX share rate rises before the tx is mined, so at 100% we keep 0.1% liquid. */
function planStartBonus(items, cur, gsr, selfRef, pctBp) {
  return items.map(it => { let payout = startBonusCalc(it.stakedDays, it.lockedDay, it.maxPay, it.origRate, cur, gsr);
    const exactDay = Number(cur) === Number(it.lockedDay);
    let amt = payout * BigInt(pctBp) / 10000n; let margin = false;
    if (BigInt(pctBp) >= 10000n && !exactDay) { amt = payout - payout / 1000n; margin = true; }
    return { ...it, payout, amt, exactDay, margin }; });
}
const covX = (st, d) => d === 0n ? 'no debt' : (st >= d ? '✓ ' : '✗ ') + (Number(st * 1000n / d) / 1000).toLocaleString('en-US', { maximumFractionDigits: 2 }) + '×';
const beforeAfter = (st0, d0, st1, d1) => `Staked COM ${fmtC(st0, 12)} → ${fmtC(st1, 12)} · debt ${fmtC(d0, 12)} → ${fmtC(d1, 12)} · coverage ${covX(st0, d0)} → ${covX(st1, d1)}`;
function pctBp(id, def) { const v = Number($(id).value); return Math.round((Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : def) * 100); }
async function readGsr() { const r = await readOne(call(C.HEX, SEL.globals), { tag: 'latest' }); if (!r.result) throw new Error('could not read HEX share rate'); return words(r.result)[2]; }
async function comPayoutsFor(list) {
  const r = await readMany(list.flatMap(s => { const id = pad(s.stakeId); return [call(C.COM, SEL.startPayout, id), call(C.COM, SEL.endPayout, id), call(C.COM, SEL.getPayout, id + pad(s.hearts) + pad(s.shares) + pad(s.lockedDay) + pad(s.stakedDays) + pad(s.unlockedDay))]; }), null, { tag: 'latest' });
  if (r.some(x => !x.result)) throw new Error('could not read COM payouts');
  return list.map((s, i) => ({ startPay: words(r[3 * i].result)[0], endPay: words(r[3 * i + 1].result)[0], maxPay: words(r[3 * i + 2].result)[2], origRate: words(r[3 * i + 2].result)[1] }));
}
window.__HL_planEndBonus = planEndBonus;
/* ---- flows ---- */
function startEligible() { return S.stakes.filter(s => !s.failed && derive(s).comStart === 'claimable'); }
function claimAllEligible() {
  const elig = startEligible(); if (!elig.length) { banner('warn', 'No stakes are eligible for the COM start bonus right now.'); return; }
  if (!txMode) { $('txMode').checked = true; setTxMode(true); }
  runClaimStart(elig.map(s => s.stakeId));
}
function runClaimStart(ids) {
  const groups = []; for (let i = 0; i < ids.length; i += 20) groups.push(ids.slice(i, i + 20));
  makeQueue('Claim COM start bonus' + (pctBp('pctStart', 100) ? ` + auto-stake ${pctBp('pctStart', 100) / 100}%` : ''), groups.map((g, gi) => ({ label: `COM start bonus for ${g.length} stake(s)` + (groups.length > 1 ? ` (batch ${gi + 1}/${groups.length})` : ''), kind: 'com',
    build: async () => {
      const f = await freshStakes(); const list = g.map(id => { const s = f.list.find(x => x.stakeId === BigInt(id)); if (!s) throw new Error(`stake ${id} not found`); return s; });
      const [pays, gsr, acc] = await Promise.all([comPayoutsFor(list), readGsr(), comAccount()]);
      const bp = pctBp('pctStart', 100);
      const plan = planStartBonus(list.map((s, i) => ({ idx: s.index, id: s.stakeId, stakedDays: s.stakedDays, lockedDay: s.lockedDay, ...pays[i] })), f.cur, gsr, $('selfRef').checked, bp);
      const items = plan.map(p => ({ idx: p.idx, id: p.id, amt: p.amt }));
      const tx = items.length === 1 ? encodeTx('mintStartBonus', [items[0].idx, items[0].id, false, refAddr(), items[0].amt]) : encodeTx('mintStartBonusBatch', [items, refAddr()]);
      const tot = plan.reduce((a, p) => a + p.payout, 0n), stk = plan.reduce((a, p) => a + p.amt, 0n);
      const sbN = acc.debt > 0n && acc.staked >= acc.debt && acc.next !== null && f.cur >= acc.next ? Math.floor((f.cur - acc.next) / 91) + 1 : 0;
      const lines = [`Mints the Communis start bonus for HEX stake(s) ${items.map(x => x.id).join(', ')} (stake indexes re-read just now: ${items.map(x => x.idx).join(', ')}).`,
        `Bonus ≈ ${fmtC(tot, 12)} COM in total (${fmt(tot, 12, 0)}).`,
        bp ? `Auto-stake ${bp / 100}%: ${fmtC(stk, 12)} COM is added to your staked COM in this same transaction (stakeAmount); ${fmtC(tot - stk, 12)} COM goes to your wallet.` : 'Auto-stake off: all of it goes to your wallet (stakeAmount = 0).',
        ...(plan.some(p => p.margin) ? ['Some stakes are past their first active day, so the bonus can shrink slightly if the HEX share rate rises before mining. 0.1% is kept liquid as a safety margin so the transaction does not revert.'] : []),
        ...(plan.every(p => p.exactDay) ? ['Today is these stakes’ first active day: full bonus, no share-rate reduction.'] : []),
        beforeAfter(acc.staked, acc.debt, acc.staked + stk, acc.debt) + ' (start bonuses add no debt).',
        ...(sbN ? [`The contract also mints your ${sbN} pending staked-COM payout(s) (≈ ${fmtC(acc.staked * BigInt(sbN) / 80n, 12)} COM) to your wallet first.`] : []),
        'Your HEX stakes are not touched or moved.', refLine()];
      return { tx, plain: { title: `Claim Communis start bonus for ${items.length} stake(s)`, lines } };
    } })), () => { clearReminder(); loadAll(S.addr); });
}
function runStakeBonus() {
  makeQueue('Claim staked-COM payout', [{ label: 'Communis mintStakeBonus()', kind: 'com', build: async () => {
    const [acc, c] = await Promise.all([comAccount(), freshCore(S.addr)]);
    const n = acc.debt > 0n && c.cur >= acc.next ? Math.floor((c.cur - acc.next) / 91) + 1 : 0; const amt = acc.staked * BigInt(n) / 80n;
    return { tx: encodeTx('mintStakeBonus', []), plain: { title: 'Claim your staked-COM payout', lines: [
      `Mints ${n} payout(s) of staked ÷ 80 = ≈ ${fmtC(amt, 12)} COM to your wallet.`, `Next payout day ${acc.next} (${dayDate(acc.next)}) → ${acc.next + 91 * n} (${dayDate(acc.next + 91 * n)}).`,
      beforeAfter(acc.staked, acc.debt, acc.staked, acc.debt) + ' (unchanged).',
      'Restake: Communis has no function to stake COM from your wallet (staked COM only grows via stakeAmount on a start/end bonus claim), so this payout is liquid. Raise the auto-stake % on your next bonus claim to grow staked COM.',
      'Your staked COM stays staked: this does not unstake or reduce it.', 'Moves no HEX and no COM out of your wallet.'] } }; } }], () => loadAll(S.addr));
}
const UNSTAKE_WARN = 'Unstaking COM is permanent. Staked COM can only be added through bonus claims, so once unstaked it can never be restaked. You will also lose future payouts on it, and your end-bonus debt coverage drops.';
const unstakeArmed = () => { const c = $('unstakeConfirm'); return !!c && c.value === 'UNSTAKE'; };
function runUnstake(amt) {
  if (!unstakeArmed()) { alert('Unstake is locked: open "Advanced / danger zone" in the COM panel and type UNSTAKE first.'); return; }
  makeQueue('Unstake COM', [{ label: `Communis withdrawStakedCodeak(${fmtC(amt, 12)} COM)`, kind: 'com', build: async () => {
    const acc = await comAccount(); if (amt > acc.staked) throw new Error('amount is more than your staked COM');
    const after = acc.staked - amt; const unsafe = acc.debt > 0n && after < acc.debt;
    return { tx: encodeTx('withdrawStakedCodeak', [amt]), plain: { title: `Unstake ${fmtC(amt, 12)} COM (permanent)`, lines: [
      '⚠ ' + UNSTAKE_WARN,
      `Moves ${fmt(amt, 12, 0)} COM from your staked COM back to your wallet.`, beforeAfter(acc.staked, acc.debt, after, acc.debt),
      ...(unsafe ? ['⚠ After this, staked COM will NOT cover your end-bonus debt: staked-COM payouts stop (mintStakeBonus reverts), and every future COM end-bonus claim must stake enough of that bonus to restore coverage. If a bonus is too small to do that, that end bonus cannot be claimed.'] : ['Staked COM still covers your debt after this, so payouts and end bonuses are unaffected.']),
      'No HEX is touched.'] } }; } }], () => loadAll(S.addr));
}
/** End a stake that has NOT started yet (currentDay < lockedDay): the HEX contract returns the full principal with no penalty. Re-checked at the chain head right before sending; blocked as soon as the stake has started. */
function runEndPending(id) {
  id = BigInt(id);
  makeQueue(`End pending HEX stake ${id} (no penalty)`, [{ label: `HEX stakeEnd for pending stake ${id}`, kind: 'end', stake: id,
    build: async () => { const { s, cur } = await verifiedStake(id);
      if (s.unlockedDay) throw new Error(`stake ${id} is already ended`);
      if (!(cur < s.lockedDay)) throw new Error(`BLOCKED: stake ${id} has already started (day ${s.lockedDay}, ${dayDate(s.lockedDay)}) — ending it now would cost the HEX early-end penalty, so it is not offered`);
      const tx = encodeTx('stakeEnd', [s.index, s.stakeId]);
      return { tx, plain: { title: `End PENDING HEX stake ${id}: no penalty, full refund`, lines: [`Stake ${id} (index ${s.index}, re-read just now) has not started yet: it starts on ${dayDate(s.lockedDay)}, today is ${dayDate(cur)}.`,
        `Ending it now returns all ${fmt(s.hearts, 8, 8)} HEX to your wallet. No penalty: the stake has served 0 days (checked on a fork of the real HEX contract). No yield exists yet, no HDRN or COM bonus applies.`,
        'This is only possible until the stake starts; afterwards ending early costs a penalty.', 'No token approval is needed or requested.'] } }; } }], () => loadAll(S.addr));
}
function runEndAndMint(ids) {
  ids = ids.map(BigInt);
  const steps = [];
  const byId = id => S.stakes.find(s => s.stakeId === id);
  const gateFor = id => Q => { for (const x of Q.steps) if (x.stake === id && x.kind !== 'end' && !/confirmed|skipped/.test(x.state)) return 'waiting for the ' + x.label + ' step (confirm it or explicitly skip it)'; return null; };
  /* v29: per stake, in order: HDRN -> COM start bonus (only if it would otherwise be lost) -> COM end bonus -> COM good-accounting bonus -> stakeEnd.
     One transaction per step; every step is re-read, guarded, simulated and signed on its own. Highest index first (indexes shift as stakes end). */
  const order = [...ids].sort((a, b) => (byId(b)?.index ?? 0) - (byId(a)?.index ?? 0));
  for (const id of order) {
    const s0 = byId(id), d0 = s0 ? derive(s0) : null;
    steps.push({ label: `Hedron mintNative for stake ${id}`, kind: 'hdrn', stake: id, skippable: true,
      build: async () => { const { s } = await findStake(id); const tx = encodeTx('mintNative', [s.index, s.stakeId]);
        const sim = await simulate(tx); if (sim.ok && sim.result && words(sim.result)[0] === 0n) return { skip: 'simulates to 0 HDRN — nothing to mint' };
        return { tx, plain: { title: `Mint HDRN for HEX stake ${id}`, lines: [`Hedron mints HDRN for the served days of stake ${id} (index ${s.index}, re-read just now).`, 'Your HEX stake is not moved or ended.'], simNote: r => r.result ? `Expected ≈ ${fmt(words(r.result)[0], 9, 2)} HDRN.` : '' } }; } });
    const endWin = d0 && s0.stakedDays >= 365 && (d0.comWin === 'open' || d0.comWin === 'closing');
    if (d0 && d0.startOk && !endWin) steps.push({ label: `COM start bonus for stake ${id} (lost if the stake ends first)`, kind: 'comstart', stake: id, skippable: true,
      build: async () => { const { s, cur } = await verifiedStake(id); const p = await comPayoutFor(s);
        if (p.startPay > 0n || p.endPay > 0n) return { skip: 'already claimed' };
        if (s.stakedDays >= 365 && cur <= s.lockedDay + s.stakedDays + 37) return { skip: 'the COM end bonus covers it' };
        const gsr = await readGsr(); const bp = pctBp('pctStart', 100);
        const [pl] = planStartBonus([{ idx: s.index, id: s.stakeId, stakedDays: s.stakedDays, lockedDay: s.lockedDay, ...p }], cur, gsr, $('selfRef').checked, bp);
        const tx = encodeTx('mintStartBonus', [pl.idx, pl.id, false, refAddr(), pl.amt]);
        return { tx, plain: { title: `Claim the unclaimed COM start bonus for stake ${id}`, lines: [`≈ ${fmtC(pl.payout, 12)} COM (${fmt(pl.payout, 12, 0)}). It can only be claimed while the HEX stake exists.`,
          bp ? `Auto-stake ${bp / 100}%: ${fmtC(pl.amt, 12)} COM is staked, the rest goes to your wallet.` : 'All of it goes to your wallet.', 'Your HEX stake is not moved or ended.', refLine()] } }; } });
    if (endWin) steps.push({ label: `Communis end bonus for stake ${id}`, kind: 'com', stake: id, skippable: true,
      build: async () => {
        const { s } = await findStake(id); const acc = await comAccount(); const p = await comPayoutFor(s);
        if (p.endPay > 0n) return { skip: 'already claimed' };
        const plan = planEndBonus([{ idx: s.index, id: s.stakeId, ...p }], acc.staked, acc.debt, $('selfRef').checked, pctBp('pctEnd', 0)); const x = plan.items[0];
        const tx = encodeTx('mintEndBonus', [x.idx, x.id, refAddr(), x.amt]);
        return { tx, plain: { title: `Claim Communis end bonus for stake ${id}`, lines: [
          `Stake ${x.id} (index ${x.idx}): ≈ ${fmtC(x.payout, 12)} COM` + (x.amt ? `, of which ${fmtC(x.amt, 12)} is auto-staked` + (x.floor ? ` (debt-rule minimum ${fmtC(x.floor, 12)})` : '') : ' (none staked)'),
          beforeAfter(acc.staked, acc.debt, plan.stakedAfter, plan.debtAfter) + ' (each end bonus adds 50% of its payout to debt).',
          'Must happen BEFORE stakeEnd (the HEX stake has to exist).', refLine()] } };
      } });
    if (d0 && d0.gaOk) steps.push({ label: `COM good-accounting bonus for stake ${id}`, kind: 'comga', stake: id, skippable: true,
      build: async () => { const { s } = await verifiedStake(id); const p = await comPayoutFor(s);
        if (s.unlockedDay) return { skip: 'stake already good-accounted' };
        if (p.endPay > 0n) return { skip: 'end bonus already claimed' };
        const g = await readOne(call(C.COM, SEL.gaPayout, pad(s.stakeId)), { tag: 'latest' }); if (g.result && words(g.result)[0] > 0n) return { skip: 'already claimed' };
        const tx = encodeTx('mintGoodAccountingBonus', [S.addr, s.index, s.stakeId]);
        return { tx, plain: { title: `Claim the COM good-accounting bonus for stake ${id}`, lines: [`The end-bonus window closed, but Communis still pays ≈ ${fmtC(p.maxPay / 100n, 12)} COM (1%) for running HEX good accounting on this late stake. Anyone can claim it, so claim it first.`,
          'It locks in the late penalty at today’s amount. The HEX you get back when ending today is the same.'] } }; } });
    steps.push({ label: `HEX stakeEnd for stake ${id}`, kind: 'end', stake: id, gate: gateFor(id),
      build: async () => { const { s, cur } = await verifiedStake(id); const due = s.lockedDay + s.stakedDays;
        if (cur < due) throw new Error(`BLOCKED: stake ${id} is not mature until ${dayDate(due)} — ending early incurs the HEX early-end penalty`);
        const tx = encodeTx('stakeEnd', [s.index, s.stakeId]);
        const late = cur > due + 14;
        return { tx, plain: { title: `End HEX stake ${id}`, lines: [`Ends stake ${id} at index ${s.index} (re-read and checked on two RPCs just now) and returns principal + yield to your wallet.`, `Matured ${dayDate(due)}.` + (late ? ' ⚠ LATE: the HEX late-end penalty is already accruing.' : ' No penalty (within the 14-day grace period).'), 'After this, HDRN and COM bonuses for this stake can no longer be claimed.'] } }; } });
  }
  // HDRN balance before the batch, so the optional Icosa offer afterwards uses exactly what this batch minted (balance delta)
  const hdrnBefore = readOne(call(C.HDRN, SEL.balanceOf, padA(S.addr)), { tag: 'latest' }).then(r => r.result ? words(r.result)[0] : null, () => null);
  makeQueue(ids.length > 1 ? `End & mint ${ids.length} stakes` : `End & mint stake ${ids[0]}`, steps, Q => { loadAll(S.addr).then(() => offerIcsa(Q, hdrnBefore)); });
}
/* ---- Icosa: OPTIONAL HDRN staking. Separate opt-in actions; never a step inside the HEX end flow. ---- */
const ICSA_DAY0 = 816;                          // Hedron/Icosa day 0 = HEX day 816 (2022-02-26 00:00 UTC)
const icsaDate = d => dayDate(Number(d) + ICSA_DAY0);
const E18 = 10n ** 18n;
/** Icosa _calcMinStakeLength: share of HDRN totalSupply -> minimum lock (days). */
function icsaMinDays(amount, supply) { const c = BigInt(amount) * E18 / BigInt(supply);
  return c >= E18 / 100n ? 360 : c >= E18 / 1000n ? 270 : c >= E18 / 10000n ? 180 : c >= E18 / 100000n ? 90 : 30; }
/** Icosa _calcStakePenalty: ending before the minimum keeps served/min of the amount (0 served days = everything lost). */
function icsaPenalty(minDays, served, amount) { amount = BigInt(amount); if (served <= 0) return { keep: 0n, lose: amount };
  const keep = amount * E18 / (BigInt(minDays) * E18 / BigInt(served)); return { keep, lose: amount - keep }; }
const ICSA_BANDS = 'Minimum lock = your stake’s share of all HDRN: under 0.001% → 30 days, 0.001% → 90, 0.01% → 180, 0.1% → 270, 1% or more → 360.';
const ICSA_FACTS = ['Rewards are paid in ICSA only (no HDRN or HEX yield).',
  'Ending before the minimum lock keeps only (days served ÷ minimum days) of BOTH your HDRN and your ICSA rewards; the rest is lost for good. Ending on the same day you add HDRN loses all of it.',
  'Icosa is unaudited. It is immutable with no admin keys, so nobody can change it, and nobody can rescue funds either.'];
const hd = v => fmt(v, 9, 2);
async function icsaRead() {
  const a = padA(S.addr);
  const r = await readMany([call(C.ICSA, SEL.hdrnStakes, a), call(C.HDRN, SEL.allowance, a + padA(C.ICSA)), call(C.HDRN, SEL.totalSupply), call(C.HDRN, SEL.currentDay),   // Hedron's live day (Icosa's stored day can lag until its next daily update)
   
    call(C.HDRN, SEL.balanceOf, a), { method: 'eth_getStorageAt', params: [C.ICSA, '0x7', 'latest'] }], null, { tag: 'latest' });
  if (r.some(x => !x.result)) throw new Error('could not read Icosa / HDRN state');
  const w = words(r[0].result);
  const I = { st: { start: Number(w[0]), added: Number(w[1]), active: w[3] !== 0n, amount: w[6], min: Number(w[7]) },
    allowance: words(r[1].result)[0], supply: words(r[2].result)[0], day: Number(words(r[3].result)[0]), bal: words(r[4].result)[0],
    wired: BigInt(r[5].result) === BigInt(C.HDRN) };
  if (I.st.active) {
    I.unlock = I.st.added + I.st.min; I.left = Math.max(0, I.unlock - I.day); I.pending = I.st.start === I.day; I.early = !I.pending && I.day < I.unlock;
    const e = await readOne({ method: 'eth_call', params: [{ from: S.addr, to: C.ICSA, data: '0x' + TXSEL.hdrnStakeEnd.sel }] }, { tag: 'latest' });
    if (e.result) { const x = words(e.result); I.endNow = { icsa: x[0], hdrnLost: x[1], icsaLost: x[2], hdrnBack: I.st.amount - x[1] }; }
  }
  return I;
}
function revealIcsa() { const p = $('icsaP'); if (!p) return; if (window.__UI && window.__UI.reveal) window.__UI.reveal(p); p.scrollIntoView({ behavior: 'smooth' }); }
/** Called only after an End & Mint queue fully finished: offers (never forces) staking exactly what this batch minted. */
async function offerIcsa(Q, beforeP) {
  if (Q && !Q.steps.some(s => s.kind === 'hdrn' && s.state === 'confirmed')) return;
  const before = await beforeP; const r = await readOne(call(C.HDRN, SEL.balanceOf, padA(S.addr)), { tag: 'latest' });
  if (before == null || !r.result) return; const minted = words(r.result)[0] - before; if (minted <= 0n) return;
  if (S.icsa) S.icsa.bal = words(r.result)[0];
  S.icsaOffer = minted; renderIcsa();
  const old = $('icsaMintOffer'); if (old) old.remove();
  const box = el('div', { id: 'icsaMintOffer', class: 'banner ok' });
  const I = S.icsa, add = !!(I && I.st.active), amount = I && (minted > I.bal ? I.bal : minted);
  const ack = el('input', { id: 'icsaOfferAck', type: 'checkbox' });
  const go = el('button', { id: 'icsaOfferGo', class: 'primary', disabled: !I || !I.wired || !amount || add, onclick: () => {
    if (S.icsaOffer !== minted || !amount || (add && !ack.checked)) return;
    if (!txMode) { $('txMode').checked = true; setTxMode(true); go.textContent = 'Stake this HDRN'; return; }
    if (queueBusy) return;
    runIcsaStake(amount, add && ack.checked);
    // This explicit user click starts the EXISTING queue: simulate + readable
    // preview still precede every wallet request. No automatic post-mint send.
    const start = $('queue').querySelector('button.primary'); if (start && !start.disabled) start.click();
    ack.checked = false; if (add) go.disabled = true;
  } }, txMode ? 'Stake this HDRN' : 'Turn on Transaction mode');
  ack.addEventListener('change', () => { go.disabled = !I || !I.wired || !amount || !ack.checked; });
  box.append(el('b', { text: `Stake the HDRN you just minted · ${hd(minted)} HDRN` }),
    el('div', { class: 'small', text: amount ? `${hd(amount)} HDRN → Icosa · separate, optional · preview before signing` : 'Icosa data unavailable. Reload before staking.' }));
  if (add && amount) { const band = icsaMinDays(I.st.amount + amount, I.supply);
    box.append(el('div', { class: 'dangerWarn', text: `⚠ Adding HDRN restarts the lock on your WHOLE stake: ${hd(I.st.amount + amount)} HDRN for ${band} days, until ${icsaDate(I.day + band)}. Ending early costs a penalty.` }),
      el('label', { class: 'small' }, ack, ' I understand my whole stake’s lock restarts'));
  }
  box.append(el('div', { class: 'row' }, go, el('button', { onclick: () => { S.icsaOffer = null; box.remove(); renderIcsa(); } }, 'No thanks')));
  $('txMode').addEventListener('change', () => { if (box.isConnected) go.textContent = txMode ? 'Stake this HDRN' : 'Turn on Transaction mode'; });
  $('banners').append(box);
}
const icsaArmed = () => { const c = $('icsaEndConfirm'); return !!c && c.value === 'END EARLY'; };
function renderIcsa() {
  const box = $('icsa'); if (!box) return;
  const keep = !S.icsaOffer && $('icsaAmt') ? $('icsaAmt').value : null, wasOpen = !!($('icsaDanger') && $('icsaDanger').open); box.textContent = '';
  box.append(infoTip('Optional. Icosa locks HDRN to earn ICSA. It never touches your HEX, and you never need it to end HEX stakes.'));
  const I = S.icsa;
  if (!I) { box.append(el('div', { class: 'small', text: S.icsaErr ? '⚠ Could not read Icosa: ' + S.icsaErr : '—' })); return; }
  if (!I.wired) { box.append(el('div', { class: 'banner err', text: '⚠ Icosa safety check failed: the contract does not point at the real HDRN token. All Icosa actions are disabled.' })); return; }
  const st = I.st;
  box.append(el('div', { class: 'cards' }, card('HDRN in wallet', fmtC(I.bal, 9)), card('HDRN staked in Icosa', st.active ? fmtC(st.amount, 9) : 'none'),
    ...(st.active ? [card('Stake started', icsaDate(st.start), st.added !== st.start ? 'lock restarted ' + icsaDate(st.added) + ' (HDRN added)' : ''),
      card('Minimum lock', st.min + ' days'), card('Unlocks', icsaDate(I.unlock)), card('Days left', String(I.left), I.left ? 'until penalty-free end' : 'penalty-free now')] : []),
    card('HDRN approval to Icosa', I.allowance === 0n ? 'none' : I.allowance >= 2n ** 128n ? 'unlimited' : fmtC(I.allowance, 9))));
  /* stake / add */
  const add = st.active; const def = S.icsaOffer ? (S.icsaOffer > I.bal ? I.bal : S.icsaOffer) : null;
  const amt = el('input', { id: 'icsaAmt', type: 'text', inputmode: 'decimal', placeholder: 'HDRN to stake', style: 'width:200px', value: keep !== null && keep !== '' ? keep : def ? fmt(def, 9, 9).replace(/,/g, '').replace(/\.?0+$/, '') : '' });
  const info = el('div', { id: 'icsaInfo', class: 'small' }); const warn = el('div', { id: 'icsaAddWarn', class: 'dangerWarn', role: 'alert', hidden: true });
  const ack = el('input', { id: 'icsaAck', type: 'checkbox' });
  const go = el('button', { id: 'icsaGo', class: 'primary', disabled: true, onclick: () => { const a = parseUnits(amt.value, 9); if (!a || a <= 0n || a > I.bal) return; if (add && !ack.checked) return; runIcsaStake(a, add ? ack.checked : false); ack.checked = false; upd(); } },
    add ? 'Approve exact amount + add to my Icosa stake' : 'Approve exact amount + stake in Icosa');
  const upd = () => { const a = parseUnits(amt.value, 9); let ok = !!a && a > 0n && a <= I.bal; warn.hidden = true;
    if (!a || a <= 0n) info.textContent = 'Enter an HDRN amount (max ' + hd(I.bal) + ').';
    else if (a > I.bal) info.textContent = '⚠ More than your wallet balance (max ' + hd(I.bal) + ' HDRN).';
    else { const tot = add ? st.amount + a : a, band = icsaMinDays(tot, I.supply);
      info.textContent = (add ? `New total ${hd(tot)} HDRN` : `Stake ${hd(a)} HDRN`) + ` → minimum lock ${band} days, unlocks ${icsaDate(I.day + band)}. ` +
        (I.allowance >= a ? ' Your existing approval already covers this, so only 1 transaction (the stake).' : ' 2 transactions: approve exactly this amount, then stake.');
      if (add) { warn.hidden = false; warn.textContent = `⚠ Adding HDRN restarts the lock on your WHOLE stake: ${hd(tot)} HDRN for ${band} days, until ${icsaDate(I.day + band)}. Ending early loses HDRN and ICSA.`; ok = ok && ack.checked; } }
    const ap = !(a && a > 0n && I.allowance >= a) ? 'Approve exact amount + ' : '';
    go.textContent = ap + (add ? (ap ? 'add to my Icosa stake' : 'Add to my Icosa stake') : (ap ? 'stake in Icosa' : 'Stake in Icosa'));
    go.disabled = !ok; };
  amt.addEventListener('input', upd); ack.addEventListener('change', upd);
  box.append(el('div', { class: 'act' + (S.icsaOffer ? ' offer' : '') }, el('b', { text: S.icsaOffer ? `Stake the HDRN you just minted (${hd(S.icsaOffer)} HDRN)` : add ? 'Add HDRN to your Icosa stake' : 'Stake HDRN in Icosa' }),
    infoTip((add ? 'Adds to your existing Icosa stake. ' : 'Starts a new Icosa stake. ') + 'If an approval is needed, it is for this exact amount only, never unlimited.'),
    infoTip(ICSA_FACTS.join(' ')),
    el('div', { class: 'row', style: 'margin-top:6px' }, txOnly(amt), txOnly(el('button', { onclick: () => { amt.value = fmt(I.bal, 9, 9).replace(/,/g, '').replace(/\.?0+$/, ''); upd(); } }, 'Max (wallet balance)'))),
    info, warn, add ? txOnly(el('label', { class: 'small' }, ack, ' I understand my whole stake’s lock restarts')) : null,
    el('div', { class: 'row', style: 'margin-top:6px' }, txOnly(go), S.icsaOffer ? txOnly(el('button', { onclick: () => { S.icsaOffer = null; const offer = $('icsaMintOffer'); if (offer) offer.remove(); amt.value = ''; renderIcsa(); } }, 'No thanks')) : null)));
  upd();
  /* end */
  if (st.active) {
    const e = I.endNow; const lossTxt = e ? `Ending today: you get back ${hd(e.hdrnBack)} HDRN and lose ${hd(e.hdrnLost)} HDRN, plus ${fmt(e.icsa, 9, 2)} ICSA paid (${fmt(e.icsaLost, 9, 2)} ICSA lost).` : 'Could not simulate ending today.';
    if (I.early) {
      const cf = el('input', { id: 'icsaEndConfirm', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: 'type END EARLY', style: 'width:150px', oninput: () => { eg.disabled = !icsaArmed(); } });
      const eg = el('button', { id: 'icsaEndGo', class: 'dangerBtn', disabled: true, onclick: () => { if (!icsaArmed()) return; runIcsaEnd(); cf.value = ''; eg.disabled = true; } }, e ? `End HDRN stake early (lose ${hd(e.hdrnLost)} HDRN)` : 'End HDRN stake early');
      const dz = el('details', { id: 'icsaDanger', class: 'danger' }, el('summary', { text: 'End HDRN stake early (penalty)' }),
        el('div', { id: 'icsaLoss', class: 'dangerWarn', role: 'alert', text: `⚠ Your minimum lock ends ${icsaDate(I.unlock)} (${I.left} days left). ` + lossTxt + ' Lost HDRN is burned or given to other stakers and cannot be recovered.' }),
        el('div', { class: 'row', style: 'margin-top:8px' }, txOnly(el('label', { class: 'small' }, 'To enable, type END EARLY: ', cf)), txOnly(eg)),
        el('div', { class: 'small', text: 'Read-only mode shows this warning only; the controls appear in transaction mode.' }));
      dz.open = wasOpen; box.append(dz);
    } else box.append(el('div', { class: 'act' }, el('b', { text: 'End HDRN stake' }), el('div', { id: 'icsaLoss', class: 'small', text: (I.pending ? 'Started today: ending today returns all your HDRN (no penalty). ' : 'Minimum lock reached: no penalty. ') + lossTxt }),
      txOnly(el('button', { id: 'icsaEndGo', class: 'primary', style: 'margin-top:6px', onclick: () => runIcsaEnd() }, 'End HDRN stake'))));
  }
  if (I.allowance > 0n) box.append(el('div', { class: 'act' }, el('b', { text: 'HDRN approval' }),
    el('div', { class: 'small', text: `Icosa may currently pull ${I.allowance >= 2n ** 128n ? 'an UNLIMITED amount of' : hd(I.allowance)} HDRN from your wallet. Revoking sets it to 0; it does not affect an existing stake.` }),
    txOnly(el('button', { id: 'icsaRevoke', style: 'margin-top:6px', onclick: runIcsaRevoke }, 'Revoke HDRN approval to Icosa'))));
}
async function icsaFresh() { const I = await icsaRead(); if (!I.wired) throw new Error('Blocked: Icosa does not point at the real HDRN token'); return I; }
function runIcsaStake(amt, ack) {
  amt = BigInt(amt); const wantAdd = !!(S.icsa && S.icsa.st.active);
  if (wantAdd && !ack) { alert('Adding to an existing Icosa stake restarts the lock on the whole stake. Tick the box to confirm you understand.'); return; }
  makeQueue('Stake HDRN in Icosa (optional)', [
    { label: `Hedron approve(Icosa, exactly ${hd(amt)} HDRN)`, kind: 'icsa', build: async () => { const I = await icsaFresh();
      if (amt > I.bal) throw new Error('amount is more than your HDRN balance');
      if (I.allowance >= amt) return { skip: `existing approval (${I.allowance >= 2n ** 128n ? 'unlimited' : hd(I.allowance) + ' HDRN'}) already covers it, so no approval is needed` };
      return { tx: encodeTx('approve', [C.ICSA, amt]), plain: { title: `Allow Icosa to take exactly ${hd(amt)} HDRN`, lines: [
        `Approves exactly ${hd(amt)} HDRN for the Icosa contract, not unlimited. Icosa can only take it when you sign the stake transaction next.`,
        `Approval now ${hd(I.allowance)} HDRN → after ${hd(amt)} HDRN.`, 'Moves no tokens by itself. You can revoke it any time ("Revoke HDRN approval to Icosa").', 'No HEX is touched.'] } }; } },
    { label: `Icosa ${wantAdd ? 'hdrnStakeAddCapital' : 'hdrnStakeStart'}(${hd(amt)} HDRN)`, kind: 'icsa', build: async () => { const I = await icsaFresh(); const st = I.st;
      if (st.active !== wantAdd) throw new Error('your Icosa stake changed since you chose this. Reload and try again');
      if (amt > I.bal) throw new Error('amount is more than your HDRN balance');
      if (I.allowance < amt) throw new Error('the HDRN approval is not in place yet (confirm the approve step first)');
      const tot = wantAdd ? st.amount + amt : amt, band = icsaMinDays(tot, I.supply), until = icsaDate(I.day + band);
      const facts = [ICSA_BANDS, ...ICSA_FACTS, I.allowance >= 2n ** 128n ? 'Note: your HDRN approval to Icosa is unlimited. Consider revoking it afterwards.' : null].filter(Boolean);
      return wantAdd ? { tx: encodeTx('hdrnStakeAddCapital', [amt]), plain: { title: `Add ${hd(amt)} HDRN to your Icosa stake (restarts the lock)`, lines: [
          `⚠ Restarts the lock on your WHOLE stake: all ${hd(tot)} HDRN (${hd(st.amount)} existing + ${hd(amt)} new) locked for ${band} days, until ${until}. Today it ${I.left ? 'unlocks on ' + icsaDate(I.unlock) : 'is already unlocked'}.`,
          `Moves ${hd(amt)} HDRN from your wallet into Icosa (re-read just now: wallet ${hd(I.bal)} HDRN).`, 'ICSA earned so far is kept and stays in the stake.', ...facts, 'No HEX is touched.'] } }
        : { tx: encodeTx('hdrnStakeStart', [amt]), plain: { title: `Stake ${hd(amt)} HDRN in Icosa`, lines: [
          `Moves ${hd(amt)} HDRN from your wallet into a new Icosa stake. Minimum lock ${band} days, until ${until}. Earning starts tomorrow.`, ...facts, 'No HEX is touched.'] } }; } }],
  () => { S.icsaOffer = null; loadAll(S.addr); });
}
function runIcsaEnd() {
  const armed = icsaArmed();
  if (!S.icsa || (S.icsa.early && !armed)) { alert('Ending early is locked: open "End HDRN stake early" in the Icosa panel and type END EARLY first.'); return; }
  makeQueue('End HDRN stake (Icosa)', [{ label: 'Icosa hdrnStakeEnd()', kind: 'icsa', build: async () => { const I = await icsaFresh(); if (!I.st.active) return { skip: 'no Icosa HDRN stake' };
    if (I.early && !armed) throw new Error('BLOCKED: ending before the minimum lock loses HDRN. Open "End HDRN stake early" and type END EARLY first');
    const e = I.endNow; if (!e) throw new Error('could not simulate ending the stake');
    return { tx: encodeTx('hdrnStakeEnd', []), plain: { title: I.early ? `End HDRN stake EARLY (lose ${hd(e.hdrnLost)} HDRN)` : 'End your Icosa HDRN stake', lines: [
      ...(I.early ? [`⚠ Early: minimum lock ends ${icsaDate(I.unlock)} (${I.left} days left). You keep ${I.day - I.st.added} of ${I.st.min} days’ worth.`, `You LOSE ${hd(e.hdrnLost)} HDRN and ${fmt(e.icsaLost, 9, 2)} ICSA. This cannot be undone.`] : ['No penalty: the minimum lock is complete.']),
      `Returns ${hd(e.hdrnBack)} of your ${hd(I.st.amount)} HDRN and pays ${fmt(e.icsa, 9, 2)} ICSA to your wallet.`, 'No HEX is touched.'],
      simNote: r => { const x = words(r.result); return `Exact result: ${fmt(x[0], 9, 2)} ICSA paid, ${hd(x[1])} HDRN lost, ${fmt(x[2], 9, 2)} ICSA lost.`; } } }; } }], () => loadAll(S.addr));
}
function runIcsaRevoke() {
  makeQueue('Revoke HDRN approval to Icosa', [{ label: 'Hedron approve(Icosa, 0)', kind: 'icsa', build: async () => { const I = await icsaFresh(); if (I.allowance === 0n) return { skip: 'approval is already 0' };
    return { tx: encodeTx('approve', [C.ICSA, 0n]), plain: { title: 'Revoke HDRN approval to Icosa', lines: [`Sets the HDRN amount Icosa may take from your wallet from ${I.allowance >= 2n ** 128n ? 'unlimited' : hd(I.allowance) + ' HDRN'} to 0.`, 'Your existing Icosa stake (if any) is not affected.', 'Moves no tokens. No HEX is touched.'] } }; } }], () => loadAll(S.addr));
}
/* ---- optional tip jar (separate from every other flow; nothing defaults to a nonzero tip) ---- */
function tipTx(token, amt) {
  const t = TIP_TOKENS[token]; if (!t) throw new Error('unknown tip token');
  if (typeof amt !== 'bigint' || amt <= 0n) throw new Error('enter a tip amount above 0');
  if (!t.c) return { to: TIP_ADDR, data: '0x', value: '0x' + amt.toString(16), name: 'tipPLS' };   // (the native-coin tip keeps this internal name on both networks; on Ethereum it is ETH)
  return { to: C[t.c], data: '0x' + TXSEL.transfer.sel + padA(TIP_ADDR) + pad(amt), name: 'tip' + token };
}
function runTip(token, amt) {
  if (!txMode) { alert('Turn on transaction mode first (Settings). In read-only mode you can still copy the address or scan the QR code.'); return; }
  if (!S.addr) { alert('Load your address first, so the tip can be simulated from your wallet before MetaMask opens.'); return; }
  const t = TIP_TOKENS[token]; const human = fmt(amt, t.dec, t.dec).replace(/\.?0+$/, '') + ' ' + token;
  makeQueue('Tip LadrHex (optional)', [{ label: `Voluntary tip: ${human} to LadrHex`, kind: 'tip', build: async () => {
    if (!txMode) throw new Error('transaction mode is off');
    return { tx: tipTx(token, amt), plain: { title: `Voluntary tip: ${human} to LadrHex`, lines: [
      `Sends exactly ${human} from your wallet to the LadrHex tip address ${TIP_ADDR} on ${NET.name}.`,
      t.c ? `This is a plain ${token} token transfer: no approval, no other contract, nothing else is touched.` : `This is a plain ${NET.native} transfer: no contract call, no approval, nothing else is touched.`,
      'Your HEX stakes, HDRN, COM and Icosa stakes are not involved. Tips cannot be undone.'] } }; } }], () => banner('ok', 'Thank you for supporting LadrHex! 💛'), { tip: true });
}
function renderTip() {
  const btn = $('tipCopy'); if (!btn || btn.dataset.wired) return; btn.dataset.wired = '1';
  btn.addEventListener('click', async () => { let ok = false;
    try { await navigator.clipboard.writeText(TIP_ADDR); ok = true; } catch (_) {
      try { const r = document.createRange(); r.selectNodeContents($('tipAddr')); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); ok = document.execCommand('copy'); } catch (_) {} }
    $('tipCopied').textContent = ok ? '✓ Copied: ' + TIP_ADDR.slice(0, 6) + '…' + TIP_ADDR.slice(-4) + ' (check it matches when you paste)' : 'Select the address above and copy it manually.'; });
  const amt = el('input', { id: 'tipAmt', type: 'text', inputmode: 'decimal', placeholder: 'amount', value: '', style: 'width:130px', 'aria-label': 'tip amount' });
  const tok = el('select', { id: 'tipTok', 'aria-label': 'tip token' }, Object.keys(TIP_TOKENS).map(k => el('option', { value: k, text: k })));
  const go = el('button', { id: 'tipGo', type: 'button', disabled: true }, 'Send tip…');
  const note = el('span', { class: 'small', id: 'tipNote' });
  const upd = () => { const a = parseUnits(amt.value, TIP_TOKENS[tok.value].dec); go.disabled = !(a && a > 0n); note.textContent = a && a > 0n ? '' : 'No tip is ever added automatically.'; };
  amt.addEventListener('input', upd); tok.addEventListener('change', upd);
  go.addEventListener('click', () => { const a = parseUnits(amt.value, TIP_TOKENS[tok.value].dec); if (!a || a <= 0n) return; runTip(tok.value, a); amt.value = ''; upd(); });
  $('tipSend').replaceChildren(txOnly(el('div', { class: 'row tipform' }, el('b', { class: 'small', text: 'Send a tip:' }), amt, tok, go, note)));
  upd();
}

/* ---- COM staking panel ---- */
function renderCom() {
  const box = $('com'); if (!box) return; box.textContent = '';
  const sb = stakeBonusInfo(); const elig = startEligible(); const tmr = S.stakes.filter(s => !s.failed && derive(s).comStart === 'tomorrow');
  let est = null;
  if (S.gsr && elig.every(s => s.maxPay != null && s.origRate != null)) est = planStartBonus(elig.map(s => ({ ...s, idx: s.index, id: s.stakeId })), S.cur, S.gsr, $('selfRef').checked, 0).reduce((a, p) => a + p.payout, 0n);
  const safe = S.staked != null && S.debt != null ? (S.staked > S.debt ? S.staked - S.debt : 0n) : null;
  box.append(el('div', { class: 'cards' },
    card('Liquid COM', fmtC(S.bal.COM, 12)), card('Staked COM', fmtC(S.staked, 12)), card('End-bonus debt', fmtC(S.debt, 12)),
    card('Coverage', S.staked != null && S.debt != null ? covX(S.staked, S.debt) : '—', safe != null ? 'surplus above debt: ' + fmtC(safe, 12) : ''),
    card('Staked-COM payouts', sb ? String(sb.n) : '—', sb && sb.n ? '≈ ' + fmtC(sb.amt, 12) + ' COM' : (S.nextPayoutDay ? 'next ' + dayDate(S.nextPayoutDay) : '')),
    card('Start bonus claimable', `${elig.length} stake(s)`, est !== null && elig.length ? `≈ ${fmtC(est, 12)} COM now` + (tmr.length ? ` · ${tmr.length} more from tomorrow` : '') : tmr.length ? `${tmr.length} claimable from ${dayDate(S.cur + 1)}` : '')));
  const pS = el('input', { id: 'pctStart', type: 'number', min: 0, max: 100, step: 1, value: lsGet('hl.pctStart', '100'), style: 'width:70px', oninput: e => lsSet('hl.pctStart', e.target.value) });
  const pE = el('input', { id: 'pctEnd', type: 'number', min: 0, max: 100, step: 1, value: lsGet('hl.pctEnd', '0'), style: 'width:70px', oninput: e => lsSet('hl.pctEnd', e.target.value) });
  box.append(el('div', { class: 'act' }, el('b', { text: 'Auto-stake (stake COM)' }),
    el('div', { class: 'row', style: 'margin-top:6px' }, el('label', { class: 'small' }, 'Start bonus: stake ', pS, ' % of the bonus'), el('label', { class: 'small' }, 'End bonus: stake ', pE, ' % (0 = only the debt-rule minimum, which always applies)')),
    quietNote('Auto-stake from bonuses only.', 'Communis has no separate “stake COM” function: staked COM can only be added through the stakeAmount parameter of a start- or end-bonus claim (COM.sol L1053–1061, L1150–1158). These percentages are that stakeAmount. COM already in your wallet cannot be staked.')));
  box.append(el('div', { class: 'act' }, el('b', { text: 'Start bonus' }),
    el('div', { class: 'small', text: elig.length ? `${elig.length} stake(s) eligible. Best on a stake’s first day.` : tmr.length ? `${tmr.length} new stake(s) become claimable on ${dayDate(S.cur + 1)} (HEX day ${S.cur + 1}) — the best day to claim.` : 'No stakes eligible (needs ≥180 days, ≥10,000 shares, not yet claimed).' }),
    txOnly(el('button', { id: 'claimAll', class: 'primary', style: 'margin-top:6px', disabled: !elig.length, onclick: claimAllEligible }, `Claim start bonus for all eligible stakes (${elig.length})`))));
  box.append(el('div', { class: 'act' }, el('b', { text: 'Staked-COM payout' }),
    quietNote('Liquid payout · staked COM stays staked.', 'Payouts (staked ÷ 80 every 91 days) are minted to your wallet as liquid COM. Claiming a payout never unstakes or reduces your staked COM. There is no restake call in Communis, so restaking means raising the auto-stake % on your next bonus claim. A payout is also collected automatically whenever you claim a start/end bonus.'),
    el('div', { class: 'row', style: 'margin-top:6px' },
      txOnly(el('button', { id: 'payoutGo', class: 'primary', disabled: !(sb && sb.n > 0 && sb.covered), onclick: runStakeBonus }, sb && sb.n ? `Claim COM payout (your staked COM stays staked) ≈ ${fmtC(sb.amt, 12)}` : 'Claim COM payout (none due)')),
      txOnly(el('label', { class: 'small', title: 'Not possible: Communis has no function to stake COM from your wallet.' }, el('input', { type: 'checkbox', disabled: true }), ' restake payout (not supported by Communis)')))));
  /* Advanced / danger zone: collapsed by default; unstake only enabled after typing UNSTAKE exactly */
  const prev = $('comDanger'), wasOpen = !!(prev && prev.open), prevAmt = $('unstakeAmt') ? $('unstakeAmt').value : '';
  const ua = el('input', { id: 'unstakeAmt', type: 'text', inputmode: 'decimal', placeholder: 'COM to unstake', style: 'width:180px', value: prevAmt });
  const go = el('button', { id: 'unstakeGo', class: 'dangerBtn', disabled: true, onclick: () => { if (!unstakeArmed()) return; const a = parseUnits(ua.value, 12); if (!a || a <= 0n) { alert('Enter a COM amount.'); return; }
    if (S.debt > 0n && S.staked - a < S.debt && !confirm('This leaves staked COM below your end-bonus debt: payouts stop and future end bonuses must restore coverage. Continue to the preview?')) return; runUnstake(a); cf.value = ''; go.disabled = true; } }, 'Unstake COM (permanent)');
  const cf = el('input', { id: 'unstakeConfirm', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: 'type UNSTAKE', style: 'width:150px', oninput: () => { go.disabled = !unstakeArmed(); } });
  const dz = el('details', { id: 'comDanger', class: 'danger' }, el('summary', { text: 'Advanced / danger zone (unstake COM)' }),
    el('div', { class: 'dangerWarn', role: 'alert', text: '⚠ ' + UNSTAKE_WARN }),
    el('div', { class: 'row', style: 'margin-top:8px' }, txOnly(ua),
      txOnly(el('button', { onclick: () => { if (safe != null) ua.value = fmt(safe, 12, 12).replace(/,/g, '').replace(/\.?0+$/, ''); } }, 'Max safe (keep coverage)'))),
    el('div', { class: 'row', style: 'margin-top:8px' }, txOnly(el('label', { class: 'small' }, 'To enable, type UNSTAKE: ', cf)), txOnly(go)),
    el('div', { class: 'small', text: 'Read-only mode shows this warning only; the controls appear in transaction mode.' }));
  dz.open = wasOpen; box.append(dz);
}
function lsGet(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (_) { return d; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (_) {} }
const remKey = () => 'hl.' + NET.kp + 'rem.' + String(S.addr).toLowerCase();
function setReminder(day) { lsSet(remKey(), String(day)); }
function clearReminder() { try { localStorage.removeItem(remKey()); } catch (_) {} }
function checkReminder() {
  const v = lsGet(remKey(), null); if (v === null || S.cur === null) return; const day = Number(v);
  const elig = startEligible();
  if (S.cur < day) banner('ok', `Ladder created. Reminder: the COM start bonus can be claimed from ${dayDate(day)} (HEX day ${day}) — claiming that day gives the full bonus. Come back then and use the button that will appear here.`, 'Open COM panel', () => $('comP').scrollIntoView({ behavior: 'smooth' }));
  else if (elig.length) banner('warn', `Your ladder from ${dayDate(day)} is active: claim the COM start bonus now` + (S.cur === day ? ' (today = full bonus).' : ' (it shrinks a little as the HEX share rate rises).'), `Claim start bonus for all eligible stakes (${elig.length})`, claimAllEligible);
  else clearReminder();
}
/* ---- ladder builder ---- */
const PRESETS = { desc: [5555, 4444, 3333, 2222, 1111], rungs: null };
let ladDirty = false;   // true once the user typed a rung amount by hand: the total then no longer auto-splits (a notice + the Split button take over)
const amtStr = v => fmt(v, 8, 8).replace(/,/g, '').replace(/\.?0+$/, '');
/* Split the Total evenly: floor to 8 decimals per rung, the remainder goes to the last rung so the rungs add up to the total exactly. */
function splitTotal() {
  const t = parseUnits($('ladTotal').value, 8); const rows = document.querySelectorAll('#ladRows .lrow'); const n = rows.length;
  if (t === null || t <= 0n || !n) return false;
  const each = t / BigInt(n); rows.forEach((r, i) => { r.querySelector('.la').value = amtStr(i === n - 1 ? t - each * BigInt(n - 1) : each); });
  ladDirty = false; return true;
}
const autoSplit = () => { if (!ladDirty && $('ladTotal').value.trim() !== '') splitTotal(); validateLadder(); };
function ladderRows() { return [...document.querySelectorAll('#ladRows .lrow')].map(r => ({ days: Number(r.querySelector('.ld').value), amt: parseUnits(r.querySelector('.la').value, 8) })); }
function renderLadder() {
  if ($('ladRows').childElementCount === 0) setLadderN(5);
  validateLadder();
}
function setLadderN(n) {
  n = Math.max(1, Math.min(20, n | 0)); $('ladN').value = n;
  const box = $('ladRows'); const old = ladderRows();
  box.replaceChildren(...Array.from({ length: n }, (_, i) => {
    const r = el('div', { class: 'lrow row', style: 'margin:4px 0' }, el('span', { class: 'small mono', style: 'width:22px', text: i + 1 }),
      el('input', { class: 'ld', type: 'number', min: 1, max: 5555, step: 1, value: old[i] ? old[i].days : PRESETS.desc[i % 5], style: 'width:96px', 'aria-label': 'days' }), el('span', { class: 'small', text: 'days' }),
      el('input', { class: 'la', type: 'text', inputmode: 'decimal', value: old[i] && old[i].amt !== null ? fmt(old[i].amt, 8, 8).replace(/,/g, '').replace(/\.?0+$/, '') : '1000', style: 'width:140px', 'aria-label': 'HEX amount' }), el('span', { class: 'small', text: 'HEX' }),
      el('span', { class: 'small lend' }), el('span', { class: 'small lyld' }), el('span', { class: 'small lfree' }), el('span', { class: 'lwarn' }));
    r.addEventListener('input', e => { if (e.target.classList.contains('la')) ladDirty = true; validateLadder(); }); return r; }));
  validateLadder();
}
/** rungs that share the same days (flagged harder when the amount is the same too) -> groups of 1-based rung numbers */
function ladDupes(rows) {
  const by = new Map(); rows.forEach((x, i) => { if (Number.isInteger(x.days) && x.days >= 1) { if (!by.has(x.days)) by.set(x.days, []); by.get(x.days).push(i); } });
  return [...by.entries()].filter(([, ix]) => ix.length > 1).map(([days, ix]) => ({ days, idx: ix.map(i => i + 1), amtSame: ix.every(i => rows[i].amt !== null && rows[i].amt === rows[ix[0]].amt) }));
}
const ladDupText = dups => dups.map(g => `Rungs ${g.idx.join(' and ')} both use ${g.days} days` + (g.amtSame ? ' with the same amount (identical stakes)' : '') + '.').join(' ');
/** the pre-send review: every rung, in order, exactly as it will be sent */
function ladReview(rows) {
  const sum = rows.reduce((a, x) => a + x.amt, 0n);
  return `REVIEW YOUR LADDER before anything is sent (${rows.length} stake${rows.length > 1 ? 's' : ''}, ${fmt(sum, 8, 8)} HEX in total):\n\n` + rows.map((x, i) => `  #${i + 1}: ${fmt(x.amt, 8, 8)} HEX for ${x.days} days`).join('\n') + `\n\nOK = continue to the first transaction preview.\nCancel = nothing is sent.`;
}
/* v29: estimated free coins for one rung at today's HEX share rate. COM = start + end bonus (both claimed, no referral), 180-364 d = start bonus on day 1.
   HDRN = shares x days (Hedron base, mint multiplier 0 assumed). Estimates only (the share rate can change before the stake starts). */
function rungCoins(hearts, days, sr) {
  if (sr == null || !(hearts > 0n) || !(days >= 1 && days <= 5555)) return null; sr = BigInt(sr); if (sr <= 0n) return null; const D = BigInt(days);
  const ch = hearts <= 15n * 10n ** 15n ? hearts : 15n * 10n ** 15n, cd = days > 1 ? BigInt(Math.min(days - 1, 3640)) : 0n, B = 273n * 10n ** 18n;
  const bonus = hearts * (cd * 15n * 10n ** 16n + ch * 1820n) / B, shares = (hearts + bonus) * 100000n / sr;
  if (shares <= 0n) return null;
  const hdrn = shares * D; let com = 0n;
  if (days >= 180 && shares > 9999n) { const bonusU = hearts * ((D - 1n) * 15n * 10n ** 16n + ch * 1820n) / B, orig = (hearts + bonus) * 100000n / shares;
    const maxp = (hearts + bonusU) * 10n ** 17n / orig * (D * 10n ** 15n / 5555n) / 10n ** 15n;
    com = days > 364 ? maxp : startBonusCalc(days, 0, maxp, orig, 0, sr); }
  return { com, hdrn, shares };
}
/* v31: estimated HEX at the end of a NEW stake (display only). Same maths as the portfolio's hexEndEstimate: shares at today's share rate
   (length + size bonus, HEX _stakeStart), mean of floor(dayPayout x shares / dayShares) over the recent completed days, x stakedDays. No compounding. */
function rungYield(hearts, days, sr, rec) {
  if (!rec || !rec.days || rec.days.length < 7 || rec.days.length > 30 || rec.days.some(d => !d.shares)) return null;
  const c = rungCoins(hearts, days, sr); if (!c) return null;
  const sum = rec.days.reduce((a, d) => a + d.payout * c.shares / d.shares, 0n), gain = sum * BigInt(days) / BigInt(rec.days.length);
  return { hearts, days, shares: c.shares, gain, out: hearts + gain };
}
/** ladder totals over rungs [{hearts, days}]: null if any rung has no estimate. apr = simple yearly rate in % (gain / HEX-years), not compounding */
function ladYieldSum(list, sr, rec) {
  if (!list.length) return null; let hin = 0n, gain = 0n, hy = 0n;
  for (const x of list) { const y = rungYield(x.hearts, x.days, sr, rec); if (!y) return null; hin += x.hearts; gain += y.gain; hy += x.hearts * BigInt(x.days); }
  return { hin, out: hin + gain, gain, apr: hy > 0n ? Number(gain * 365n * 1000000n / hy) / 10000 : null, n: rec.days.length, through: rec.through };
}
const yHex = h => fmt(h, 8, h >= 10n ** 11n ? 0 : 2);   // >= 1,000 HEX: whole HEX (truncated like HEX), below: 2 decimals
const yApr = a => a == null ? '—' : '~' + a.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 }) + '%';
const yTip = rec => 'Estimate at today’s share rate and the average daily HEX payout' + (rec ? ` of the last ${rec.days.length} days (to HEX day ${rec.through})` : '') + '. Simple yearly rate, no compounding. Not guaranteed; gas not included.';
function ladYieldPaint(rows) {
  const box = $('ladYld'); if (!box) return; const rec = S.hexRecentAll;
  const ok = rows.length && rows.every(x => Number.isInteger(x.days) && x.days >= 1 && x.days <= 5555 && x.amt !== null && x.amt > 0n);
  const t = ok ? ladYieldSum(rows.map(x => ({ hearts: x.amt, days: x.days })), S.gsr, rec) : null;
  const tipEl = el('details', { class: 'lfTip' }, el('summary', { 'aria-label': 'More info', title: 'More info', text: '?' }), el('span', { class: 'lfTipB', text: yTip(rec) }));
  box.replaceChildren(el('span', { class: 'k', text: 'Potential yield' }), ' ',
    el('span', { class: 'ly', text: `${ok ? yHex(rows.reduce((a, x) => a + x.amt, 0n)) : '—'} HEX in → ${t ? '~' + yHex(t.out) : '—'} HEX out` }), ' · ',
    el('b', { class: 'lyG', text: t ? '+~' + yHex(t.gain) + ' HEX' : '—' }), ' · ', el('span', { class: 'lyA', text: t ? yApr(t.apr) + ' APR' : '— APR' }), ' ', tipEl);
}
function validateLadder() {
  const rows = ladderRows(); let tot = 0n, bad = false;
  const lock = S.cur !== null ? S.cur + 1 : null;
  const dups = ladDupes(rows);   // [{days, amtSame, idx:[1-based rungs]}]
  document.querySelectorAll('#ladRows .lrow').forEach((r, i) => { const x = rows[i]; const w = r.querySelector('.lwarn'); w.replaceChildren();
    const okD = Number.isInteger(x.days) && x.days >= 1 && x.days <= 5555; const okA = x.amt !== null && x.amt > 0n;
    r.querySelector('.lend').textContent = okD && lock !== null ? `→ ends ${dayDate(lock + x.days)}` : '';
    { const fc = r.querySelector('.lfree'), c = okD && x.amt !== null ? rungCoins(x.amt, x.days, S.gsr) : null;
      if (fc) { fc.textContent = c ? `~${c.com ? fmtC(c.com, 12) : '0'} COM · ~${fmtC(c.hdrn, 9)} HDRN` : '— COM · — HDRN'; fc.title = 'Estimated free coins at today’s HEX share rate: COM = start + end bonus, HDRN = minted over the full term.'; }
      if (c && x.days >= 300 && x.days <= 364) { const c2 = rungCoins(x.amt, 365, S.gsr); if (c2 && c.com > 0n) w.append(pill('365d ≈ ' + Number(c2.com / c.com) + '× COM')); } }
    { const ye = r.querySelector('.lyld'), y = okD && x.amt !== null && x.amt > 0n ? rungYield(x.amt, x.days, S.gsr, S.hexRecentAll) : null;
      if (ye) { ye.textContent = y ? `~${yHex(y.out)} HEX at end · ${yApr(Number(y.gain * 365n * 1000000n / (x.amt * BigInt(x.days))) / 10000)}/y` : '— HEX at end'; ye.title = 'Estimated HEX back at the end (principal + interest) at today’s rates. No compounding; not guaranteed.'; } }
    if (!okD) { w.append(pill('days must be 1–5555')); bad = true; } else if (x.days < 180) w.append(pill('<180d: no COM at all')); else if (x.days < 365) w.append(pill('<365d: no COM end bonus'));
    if (!okA) { w.append(' ', pill('invalid amount')); bad = true; } else tot += x.amt;
    const dg = dups.find(g => g.idx.includes(i + 1)); if (dg) w.append(' ', pill('⚠ ' + (dg.amtSame ? 'identical to ' : 'same days as ') + 'rung ' + dg.idx.filter(k => k !== i + 1).join(', '))); });
  const bal = S.bal.HEX; const over = bal !== null && bal !== undefined && tot > bal;
  /* HARD GUARD: if a Total HEX is entered, the rungs must add up to it exactly; they must never exceed the liquid balance */
  const tStr = $('ladTotal').value.trim(), want = tStr === '' ? null : parseUnits(tStr, 8);
  const badTotal = tStr !== '' && (want === null || want <= 0n), mismatch = !badTotal && want !== null && !bad && tot !== want;
  const msgs = [];
  if (badTotal) msgs.push('Total HEX is not a valid amount.');
  if (mismatch) msgs.push(`Rungs no longer match total: the rungs add up to ${fmt(tot, 8, 8)} HEX but Total HEX says ${fmt(want, 8, 8)} HEX. Press “Split total evenly” (or fix the amounts).`);
  if (over) msgs.push(`The rungs add up to more than your liquid balance (${fmt(bal, 8, 2)} HEX).`);
  const dupMsg = dups.length ? ladDupText(dups) : '';
  const blocked = bad || over || badTotal || mismatch || !rows.length || bal == null;
  $('ladTot').setAttribute('role', 'status');
  $('ladTot').replaceChildren(el('strong', { text: `Ladder total: ${fmt(tot, 8, 8)} HEX` }), ` · liquid balance: ${fmt(bal, 8, 2)} HEX `, over ? pill('exceeds balance') : mismatch || badTotal ? pill('doesn’t match total') : bal != null ? pill('✓ fits') : '',
    ...(msgs.length ? [el('div', { class: 'ladwarn', style: 'color:#ff8a8a;margin-top:4px;font-weight:600', text: '⛔ Create ladder is disabled. ' + msgs.join(' ') })] : []),
    ...(dupMsg ? [el('div', { class: 'ladwarn ladDup', style: 'color:#ffc457;margin-top:4px;font-weight:600', text: '⚠ ' + dupMsg + ' Check the days column: you will be asked to confirm before anything is sent.' })] : []));
  document.querySelectorAll('[data-preset="split"]').forEach(b => b.classList.toggle('needsplit', mismatch));
  ladGasNote(rows.length); ladYieldPaint(rows);
  $('ladGo').disabled = blocked; $('ladGo').title = blocked && msgs.length ? msgs.join(' ') : '';
  return !blocked;
}
function applyPreset(kind) {
  const rows = document.querySelectorAll('#ladRows .lrow'); const n = rows.length;
  rows.forEach((r, i) => { const d = r.querySelector('.ld');
    if (kind === 'desc') d.value = PRESETS.desc[i % 5];
    if (kind === 'spread') d.value = n === 1 ? 5555 : Math.round(365 + (5555 - 365) * i / (n - 1));
    if (kind === 'same') { const v = $('ladSameD').value; const a = $('ladSameA').value; if (v) d.value = v; if (a) { r.querySelector('.la').value = a; ladDirty = true; } } });
  if (kind === 'split') splitTotal(); else autoSplit();
  validateLadder();
}
/* ---- ladder runs: progress is saved in this browser (localStorage, per address, no secrets) so a refresh / closed tab / rebuilt ladder knows which rungs are done ---- */
const LADKEY = a => 'hl.' + NET.kp + 'ladrun.' + String(a).toLowerCase();
const ladKey = x => amtStr(x.amt) + '|' + x.days;
const TABID = (() => { try { let t = sessionStorage.getItem('hl.tab'); if (!t) { t = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join(''); sessionStorage.setItem('hl.tab', t); } return t; } catch (_) { return String(Math.random()); } })();   // per tab, survives a refresh, not shared between tabs
const LADOTHER = new Set();   // ids of ladder runs that saw, just before saving, a fresh run record of another tab for the same wallet
function ladSave(run, Q) {
  { const o = ladLoad(run.addr); if (o && o.tab && o.tab !== TABID && o.id !== run.id && Date.now() - (o.upd || 0) < 30 * 60e3) LADOTHER.add(run.id); }
  run.tab = TABID;
  run.steps = Q.steps.map(s => ({ state: s.state, note: s.note, hash: s.hash || null, info: s.info || null })); run.upd = Date.now();
  lsSet(LADKEY(run.addr), JSON.stringify(run));
}
function ladLoad(addr) {
  try { const r = JSON.parse(lsGet(LADKEY(addr), 'null')); if (!r || r.v !== 1 || !Array.isArray(r.rows) || !Array.isArray(r.steps) || r.rows.length !== r.steps.length) return null;
    /* the saved record is only trusted if every rung and step is well formed (a corrupted or hand-edited record is dropped, never half-used) */
    if (r.rows.length < 1 || r.rows.length > 200 || !r.rows.every(x => x && typeof x === 'object' && typeof x.amt === 'string' && /^[0-9]{1,30}$/.test(x.amt) && BigInt(x.amt) > 0n && Number.isInteger(x.days) && x.days >= 1 && x.days <= 5555) || !r.steps.every(x => x && typeof x === 'object' && typeof x.state === 'string') || (r.base === null || typeof r.base !== 'object' || Array.isArray(r.base)) || !Number.isFinite(r.cur0) || !Number.isFinite(Number(r.created || r.upd))) { try { localStorage.removeItem(LADKEY(addr)); } catch (_) {} return null; }
    if (Date.now() - (r.upd || r.created || 0) > 3 * 864e5) { try { localStorage.removeItem(LADKEY(addr)); } catch (_) {} return null; }
    return r; } catch (_) { return null; }
}
const ladClear = addr => { try { localStorage.removeItem(LADKEY(addr)); } catch (_) {} };
const ladRowsOf = run => run.rows.map(r => ({ amt: BigInt(r.amt), days: r.days }));
/** counts the stakes of the exact amount+length that the chain already holds from HEX day (run.cur0 - 1) on = created yesterday/today/tomorrow (pending stakes have lockedDay = currentDay + 1) */
const ladRecent = (list, run, x) => list.filter(z => !z.failed && z.hearts === x.amt && z.stakedDays === x.days && z.lockedDay >= run.cur0).length;
function startLadderQueue(run) {
  const rows = ladRowsOf(run); const sum = rows.reduce((a, x) => a + x.amt, 0n); const addr = run.addr;
  const LQ = makeQueue(`Create ladder (${rows.length} stakes · total ${fmt(sum, 8, 8)} HEX)`, rows.map((x, i) => {
    const ps = run.steps && run.steps[i]; const keep = ps && /^(confirmed|skipped|sent|timeout)/.test(ps.state) && !(ps.state === 'sent' && !isTxHash(ps.hash)) ? ps : null;
    return { rung: x, label: `stakeStart #${i + 1}: ${fmt(x.amt, 8, x.amt > 0n && x.amt < 1000000n ? 8 : 2)} HEX for ${x.days} days`, kind: 'start',
      init: keep ? (/^(sent|timeout)/.test(keep.state) ? { state: 'timeout', note: 'restored after a refresh: tx ' + short(keep.hash) + ' was already sent. Press Resume to re-check it (it will NOT be sent again)', hash: keep.hash, info: keep.info || undefined } : { state: keep.state, note: keep.note || '', hash: keep.hash || undefined, info: keep.info || undefined }) : null,
      build: async () => { const c = await freshCore(S.addr); const lock = c.cur + 1;
        if (LADOTHER.has(run.id) && !confirm(`ANOTHER TAB OR WINDOW IS ALSO BUILDING A LADDER FOR THIS WALLET.\n\nThis browser saved progress of a different ladder run for the same wallet a moment ago. If two tabs stake the same rungs you get duplicate stakes.\n\nOK = stake rung #${i + 1} from THIS tab anyway.\nCancel = skip this rung here (recommended if the other tab is doing it).`)) return { skip: 'another tab is building a ladder for this wallet, not staked from here' };   // flagged by ladSave (second-tab check); the chain re-read below stays the final check
        { /* double-stake guard, re-read from the chain right before THIS rung: the chain must hold exactly (stakes that existed when the run began) + (rungs this run really sent) */
          const f = await freshStakes(); const k = ladKey(x);
          const nowN = ladRecent(f.list, run, x);
          const sentEarlier = LQ.steps.slice(0, i).filter(t => t.rung && ladKey(t.rung) === k && t.state === 'confirmed' && t.hash).length;
          const expected = (run.base[k] || 0) + sentEarlier;
          if (nowN > expected) {
            const found = f.list.filter(z => !z.failed && z.hearts === x.amt && z.stakedDays === x.days && z.lockedDay >= run.cur0).map(z => '#' + z.stakeId).join(', ');
            if (!confirm(`This looks like it was ALREADY staked.\n\nYour wallet already has ${nowN} HEX stake${nowN > 1 ? 's' : ''} of exactly ${fmt(x.amt, 8, 8)} HEX for ${x.days} days started recently (stake ${found}), but this ladder run expected only ${expected}. If you refreshed the page, used another tab, or sped up a transaction, rung #${i + 1} probably already went through.\n\nOK = stake it AGAIN (a duplicate).\nCancel = skip this rung (recommended if it is already there).`)) return { skip: 'already on-chain, not staked again' };
            run.base[k] = (run.base[k] || 0) + (nowN - expected); ladSave(run, LQ);   // the user knowingly accepted the extra stake: it is now part of the baseline
          }
        }
        return { tx: encodeTx('stakeStart', [x.amt, BigInt(x.days)]), plain: { title: `Start HEX stake #${i + 1} of ${rows.length}`, lines: [`Stakes ${fmt(x.amt, 8, 8)} HEX from your wallet for ${x.days} days. (Whole ladder: ${rows.length} stakes, ${fmt(sum, 8, 8)} HEX in total.)`, `Stake becomes active on ${dayDate(lock)} and is due ${dayDate(lock + x.days)}. Ending before then costs an early-end penalty.`,
          x.days < 180 ? 'Under 180 days: not eligible for any COM bonus.' : x.days < 365 ? 'Under 365 days: COM start bonus only (no end bonus).' : 'Eligible for COM start bonus (claimable from tomorrow) and end bonus.', 'No token approval is needed or requested.'] } }; } };
  }), () => { { const o = ladLoad(addr); if (!o || o.id === run.id) ladClear(addr); }   /* never wipe the saved progress of another tab's run */ setReminder(S.cur + 1); loadAll(S.addr); }, { persist: Q => ladSave(run, Q) });
  if (LQ.steps.every(t => /^(confirmed|skipped)/.test(t.state))) ladClear(addr);   // nothing left to send: forget the run
  return LQ;
}
async function runLadder() {
  if (!validateLadder()) return;
  const rows = ladderRows(); const btn = $('ladGo'); btn.disabled = true;
  try {
    const f = await freshStakes();   // throws if the stake list cannot be read completely: then nothing starts
    { /* the balance on screen can be minutes old (HEX bought or moved since): re-read it at the chain head; never start a ladder the wallet cannot fund */
      const fb = await readOne(call(C.HEX, SEL.balanceOf, padA(S.addr)), { tag: 'latest' }); if (!fb.result) throw new Error('could not re-read your HEX balance');
      const live = words(fb.result)[0], need = rows.reduce((t, x) => t + x.amt, 0n);
      if (live !== S.bal.HEX) { S.bal.HEX = live; renderCards(); }
      if (need > live) throw new Error(`your liquid HEX balance is ${fmt(live, 8, 2)} right now, less than the ladder total ${fmt(need, 8, 8)}`); }
    const run = { v: 1, id: String(Date.now()), addr: S.addr, created: Date.now(), cur0: f.cur - 1, base: {}, rows: rows.map(r => ({ amt: r.amt.toString(), days: r.days })), steps: [] };
    /* upfront check: rungs whose exact amount+length is already on-chain from the last days (pending stakes included) */
    const used = {}, pre = rows.map(x => { const k = ladKey(x), have = ladRecent(f.list, run, x); used[k] = used[k] || 0; if (used[k] < have) { used[k]++; return true; } return false; });
    rows.forEach(x => { run.base[ladKey(x)] = ladRecent(f.list, run, x); });   // everything already there is acknowledged from now on
    if (pre.some(Boolean)) {
      const lst = rows.map((x, i) => pre[i] ? `  #${i + 1}: ${fmt(x.amt, 8, 8)} HEX for ${x.days} days` : null).filter(Boolean).join('\n');
      if (confirm(`Some rungs of this ladder are ALREADY staked (started in the last couple of days):\n\n${lst}\n\nOK = skip those rungs and stake only the rest (recommended).\nCancel = don't skip anything (next you can still abort).`)) run.steps = pre.map(p => p ? { state: 'skipped', note: 'already on-chain, not staked again' } : { state: 'pending' });
      else if (!confirm('Stake ALL rungs again, creating duplicates of the stakes listed before?\n\nOK = yes, create duplicates.\nCancel = abort, nothing is sent.')) return;
    }
    { /* duplicate rungs + a final review of every rung; cancelling sends nothing */
      const dp = ladDupes(rows);
      if (dp.length && !confirm(`⚠ DUPLICATE RUNGS\n\n${ladDupText(dp)}\n\nIs that what you intended? If you meant different lengths, press Cancel and fix the days column.\n\nOK = yes, stake them as listed.\nCancel = go back, nothing is sent.`)) return;
      const pend = run.steps.length ? rows.filter((_, i) => !(run.steps[i] && run.steps[i].state === 'skipped')) : rows;
      if (!confirm(ladReview(pend))) return;
    }
    if (!run.steps.length) run.steps = rows.map(() => ({ state: 'pending' }));
    startLadderQueue(run);
  } catch (e) { banner('err', 'Could not start the ladder: ' + errMsg(e) + ' (nothing was sent)'); }
  finally { validateLadder(); }
}
/** after loading an address: an unfinished ladder from the last 3 days is offered for resuming (the double-stake guard still re-reads the chain before every rung) */
function offerLadderResume() {
  if (MAINT) return; const run = ladLoad(S.addr); if (!run) return;
  const done = run.steps.filter(s => /^(confirmed|skipped)/.test(s.state)).length; if (done >= run.rows.length) { ladClear(S.addr); return; }
  banner('warn', `Unfinished ladder from ${new Date(run.created).toLocaleString()}: ${done} of ${run.rows.length} rungs done. Resume it to finish the rest (rungs already on-chain are never staked twice).`, 'Resume ladder', () => { if (!txMode) { $('txMode').checked = true; setTxMode(true); } startLadderQueue(run); });
  $('banners').lastChild.append(el('button', { style: 'margin-left:8px', onclick: () => { if (confirm('Forget this unfinished ladder? Stakes already made stay on-chain.')) { ladClear(S.addr); clearBanners(); } } }, 'Discard'));
}

/* ================= refresh after the wallet changed (e.g. HEX was just bought) =================
   Read-only. When the tab becomes visible again (or every 45 s while it is visible) the liquid balances and the stake count are re-read at the chain head.
   A changed balance updates the cards and the ladder check; a changed stake count shows a "Reload" banner. Never runs while a transaction queue is open. */
let softBusy = false, softLast = 0;
async function softRefresh(force) {
  if (!S.addr || softBusy || queueBusy || $('load').disabled || document.visibilityState !== 'visible') return;
  if (!force && Date.now() - softLast < 15000) return;
  softLast = Date.now(); softBusy = true; const addr = S.addr;
  try {
    const a = padA(addr);
    const r = await readMany([call(C.HEX, SEL.balanceOf, a), call(C.COM, SEL.balanceOf, a), call(C.HDRN, SEL.balanceOf, a), call(C.HEX, SEL.stakeCount, a), call(C.HEX, SEL.currentDay)], null, { tag: 'latest' });
    if (S.addr !== addr || queueBusy || $('load').disabled || r.some(x => !x.result)) return;
    const w = r.map(x => words(x.result)[0]);
    if (Number(w[3]) !== S.stakes.length) {
      if (!$('softBanner')) { const b = el('div', { id: 'softBanner', class: 'banner warn' }, `Your stakes changed on-chain (${S.stakes.length} shown, ${w[3]} now). `, el('button', { style: 'margin-left:10px', onclick: () => loadAll(S.addr) }, 'Reload')); $('banners').append(b); }
      return;
    }
    if (S.cur !== null && Number.isSafeInteger(Number(w[4])) && Number(w[4]) > S.cur && !$('softBanner')) {   // the tab was left open across 00:00 UTC: matured / ready / due-today statuses on screen are for the old day
      $('banners').append(el('div', { id: 'softBanner', class: 'banner warn' }, `A new HEX day has started (day ${Number(w[4])}; this page was loaded on day ${S.cur}). Stake statuses on screen may be out of date. `, el('button', { style: 'margin-left:10px', onclick: () => loadAll(S.addr) }, 'Reload'))); return;
    }
    if (S.bal && (w[0] !== S.bal.HEX || w[1] !== S.bal.COM || w[2] !== S.bal.HDRN)) {
      const old = S.bal.HEX; S.bal = { HEX: w[0], COM: w[1], HDRN: w[2] }; renderCards(); validateLadder();
      if (old !== w[0] && !$('softBanner')) $('banners').append(el('div', { id: 'softBanner', class: 'banner ok', role: 'status' }, `Balance updated: liquid HEX ${fmt(old, 8, 2)} → ${fmt(w[0], 8, 2)}.`));
      else if ($('softBanner') && !/changed on-chain|new HEX day/.test($('softBanner').textContent)) $('softBanner').textContent = `Balance updated: liquid HEX ${fmt(old, 8, 2)} → ${fmt(w[0], 8, 2)}.`;
    }
  } catch (_) {} finally { softBusy = false; }
}
/* MetaMask told us the account or network changed: say so (a transaction is re-checked against both right before MetaMask opens, so nothing can be sent to the wrong place) */
let walletSeen = false;
function watchWallet() {
  const eth = window.ethereum; if (!eth || typeof eth.on !== 'function') return;
    $('mm').addEventListener('click', () => { walletSeen = true; });
  const addBanner = (id, kind, text, btn, fn) => { const old = $(id); if (old) old.remove(); if (text) $('banners').append(el('div', { id, class: 'banner ' + kind, role: 'status' }, text, btn ? el('button', { style: 'margin-left:10px', onclick: fn }, btn) : null)); };
  try {
    eth.on('accountsChanged', acc => { if (!(walletSeen || $('txMode').checked) || !S.addr) return; const a = acc && acc[0];
      if (!a) addBanner('walletBanner', 'warn', 'MetaMask is disconnected. Reconnect it (“Use MetaMask address”) before sending anything.');
      else if (a.toLowerCase() !== S.addr.toLowerCase()) addBanner('walletBanner', 'warn', `MetaMask switched to ${short(a)}, but this page shows ${short(S.addr)}. Sending is blocked until they match. `, 'Load ' + short(a),
        () => { if (queueBusy) return; $('addr').value = a; try { history.replaceState(null, '', '#' + a); } catch (_) {} loadAll(a); });
      else addBanner('walletBanner', 'ok', ''); });
    eth.on('chainChanged', cid => { if (!(walletSeen || $('txMode').checked) || !S.addr) return;
      addBanner('chainBanner', chainIsNet(cid) ? 'ok' : 'warn', chainIsNet(cid) ? '' : `MetaMask is not on ${NET.name} (chain ${NET.chainId}) now. Sending is blocked until you switch back.`); });
  } catch (_) {}
}

/* ================= Other protocols: VIEW-ONLY scan of HEX stakes held for this address through other PulseChain protocols =================
   STRICTLY READ-ONLY. Every value here comes from eth_call through readMany(). Nothing in this block encodes, signs or sends a
   transaction, and none of these addresses is in TXSEL or guard(), so LadrHex can never end, move or approve anything on them.
   Addresses are hard-coded and were verified on PulseChain (research.md §12); the protocol wiring is re-checked on every load. */
const XC = {
  HTTM: '0x0d5d61FDDf84feFAB26f98164D8009022d740206',  // Actuator HEXTimeTokenManager (verified source). Must report actuatorAddress() == ACTR.
  ACTR: '0x85DF7cE20A4CE0cF859804b45cB540FFE42074Da',  // Actuator token: only compared against, never called
  POOLS: [  // Maximus DAO pool tokens (8 decimals). Each pool contract holds exactly one HEX stake; your share = your tokens / supply.
    { sym: 'MAXI',  a: '0x0d86EB9f43C57f6FF3BC9E23D8F9d82503f0e84b' },
    { sym: 'DECI',  a: '0x6b32022693210cD2Cfc466b9Ac0085DE8fC34eA6' },
    { sym: 'LUCKY', a: '0x6B0956258fF7bd7645aa35369B55B61b8e6d6140' },
    { sym: 'TRIO',  a: '0xF55cD1e399e1cc3D95303048897a680be3313308' },
    { sym: 'BASE',  a: '0xe9f84d418B008888A992Ff8c6D22389C2C3504e0' }]
};
const XSEL = { shareLists: '6cba5c3d', actuatorAddress: '8e22acb1', hsim: '22bb5e54', tokenOfOwnerByIndex: '2f745c59', hsiToken: '1322e104' };   // view functions only
const XP = {
  actuator: { name: 'Actuator', label: 'Managed on Actuator, view only', url: 'https://app.actuator.finance/', app: 'Actuator' },
  hedron: { name: 'Hedron HSIs', label: 'Managed on Hedron, view only', url: 'https://hedron.pro/', app: 'Hedron' },
  maximus: { name: 'Maximus pools', label: 'Pooled on Maximus DAO, view only. Your share of each pool stake is an estimate (your tokens ÷ supply)', url: 'https://maximusdao.com/', app: 'Maximus DAO' }
};
const XMAX = 1000;   // safety cap on list lengths read per protocol
let extSeq = 0;
const xw = r => r && r.result ? words(r.result) : null;
const xn = r => { const w = xw(r); return w && w.length ? w[0] : null; };
const xaddr = r => r && r.result && r.result.length >= 66 ? '0x' + r.result.slice(-40).toLowerCase() : null;
const xrange = n => Array.from({ length: n }, (_, i) => i);
const xstake = w => ({ stakeId: w[0], hearts: w[1], shares: w[2], lockedDay: Number(w[3]), stakedDays: Number(w[4]), unlockedDay: Number(w[5]), due: Number(w[3]) + Number(w[4]) });
async function loadExternal(addr) {
  const seq = ++extSeq; const a = padA(addr);
  const P = { actuator: { stakes: [] }, hedron: { stakes: [] }, maximus: { stakes: [] } };
  S.ext = { addr, loading: true, p: P }; renderExt();
  try {
    /* round 1: counts, balances and wiring checks */
    const r1 = await readMany([NET.actuator ? call(XC.HTTM, SEL.hsiCount, a) : call(C.HEX, SEL.currentDay), NET.actuator ? call(XC.HTTM, XSEL.actuatorAddress) : call(C.HEX, SEL.currentDay), call(C.HSIM, SEL.hsiCount, a), call(C.HSIM, SEL.balanceOf, a), call(C.HDRN, XSEL.hsim),
      ...XC.POOLS.map(p => call(p.a, SEL.balanceOf, a))]);
    if (seq !== extSeq) return;
    const actN = NET.actuator ? xn(r1[0]) : 0n, hsiN = xn(r1[2]), nftN = xn(r1[3]);
    if (!NET.actuator) { /* Actuator has no contract on this network: not queried at all */ }
    else if (actN === null || !r1[1].result) P.actuator.err = 'read failed';
    else if (xaddr(r1[1]) !== XC.ACTR.toLowerCase()) P.actuator.err = 'contract check failed (HTTM.actuatorAddress mismatch), so nothing is shown';
    if (hsiN === null || nftN === null || !r1[4].result) P.hedron.err = 'read failed';
    else if (xaddr(r1[4]) !== C.HSIM.toLowerCase()) P.hedron.err = 'contract check failed (HDRN.hsim mismatch), so nothing is shown';
    const held = [];
    XC.POOLS.forEach((p, i) => { const b = xn(r1[5 + i]); if (b === null) P.maximus.err = 'read failed (' + p.sym + ')'; else if (b > 0n) held.push({ ...p, bal: b }); });
    /* round 2: list entries */
    const nA = P.actuator.err ? 0 : Math.min(Number(actN), XMAX), nH = P.hedron.err ? 0 : Math.min(Number(hsiN), XMAX), nN = P.hedron.err ? 0 : Math.min(Number(nftN), XMAX);
    if (P.maximus.err) held.length = 0;
    const q2 = [], o2 = {}; const put = (q, o, k, reqs) => { o[k] = q.length; q.push(...reqs); };
    put(q2, o2, 'act', xrange(nA).map(i => call(XC.HTTM, XSEL.shareLists, a + pad(i))));
    put(q2, o2, 'hsi', xrange(nH).map(i => call(C.HSIM, SEL.hsiLists, a + pad(i))));
    put(q2, o2, 'nft', xrange(nN).map(i => call(C.HSIM, XSEL.tokenOfOwnerByIndex, a + pad(i))));
    put(q2, o2, 'pool', held.flatMap(p => [call(p.a, SEL.totalSupply), call(C.HEX, SEL.stakeCount, padA(p.a)), call(C.HEX, SEL.stakeLists, padA(p.a) + pad(0))]));
    const r2 = q2.length ? await readMany(q2) : [];
    if (seq !== extSeq) return;
    const act = xrange(nA).map(i => { const w = xw(r2[o2.act + i]); return w && w.length >= 8 ? { ...xstake([w[0], w[1], w[2], w[3], w[4], 0n]), htt: w[5], maturity: Number(w[6]), hsi: '0x' + w[7].toString(16).padStart(40, '0') } : { failed: true }; });
    const hsiL = xrange(nH).map(i => xaddr(r2[o2.hsi + i]));
    const tok = xrange(nN).map(i => xn(r2[o2.nft + i]));
    held.forEach((p, k) => { const [ts, sc, sl] = r2.slice(o2.pool + 3 * k, o2.pool + 3 * k + 3);
      p.supply = xn(ts); p.count = xn(sc); const w = xw(sl);
      if (p.supply === null || p.count === null || (p.count > 0n && !w)) p.failed = true;
      else if (p.count > 0n) { Object.assign(p, xstake(w)); p.estHearts = p.supply > 0n ? p.hearts * p.bal / p.supply : 0n; p.estShares = p.supply > 0n ? p.shares * p.bal / p.supply : 0n; }
      else p.ended = true; });
    /* round 3: verify Actuator entries against HEX itself, read Hedron HSI stakes, resolve HSI NFTs */
    const actOk = act.filter(x => !x.failed);
    const q3 = [], o3 = {};
    put(q3, o3, 'act', actOk.map(x => call(C.HEX, SEL.stakeLists, padA(x.hsi) + pad(0))));
    put(q3, o3, 'hsi', hsiL.map(h => h ? call(C.HEX, SEL.stakeLists, padA(h) + pad(0)) : call(C.HEX, SEL.currentDay)));
    put(q3, o3, 'nft', tok.map(t => call(C.HSIM, XSEL.hsiToken, pad(t === null ? 0n : t))));
    const r3 = q3.length ? await readMany(q3) : [];
    if (seq !== extSeq) return;
    actOk.forEach((x, i) => { const w = xw(r3[o3.act + i]);
      if (!w || w.length < 6) x.check = r3[o3.act + i].revert ? 'no HEX stake found' : 'unverified';
      else if (w[0] === x.stakeId && w[1] === x.hearts && w[2] === x.shares) { x.check = 'ok'; x.unlockedDay = Number(w[5]); }
      else x.check = 'mismatch'; });
    const nftH = tok.map((t, i) => t === null ? null : xaddr(r3[o3.nft + i]));
    /* round 4: HEX stakes of the HSI NFTs */
    const r4 = nftH.some(Boolean) ? await readMany(nftH.filter(Boolean).map(h => call(C.HEX, SEL.stakeLists, padA(h) + pad(0)))) : [];
    if (seq !== extSeq) return;
    P.actuator.stakes = act.map(x => x.failed ? x : { ...x, failed: x.check !== 'ok' && x.check !== 'unverified', warn: x.check !== 'ok' ? x.check : null });
    const hs = hsiL.map((h, i) => { const w = h && xw(r3[o3.hsi + i]); return w && w.length >= 6 ? { ...xstake(w), hsi: h, via: 'Hedron list' } : { failed: true, hsi: h, via: 'Hedron list' }; });
    let j = 0; nftH.forEach((h, i) => { if (!h) { hs.push({ failed: true, via: 'HSI NFT' }); return; } const w = xw(r4[j++]);
      hs.push(w && w.length >= 6 ? { ...xstake(w), hsi: h, via: 'HSI NFT #' + tok[i] } : { failed: true, hsi: h, via: 'HSI NFT #' + tok[i] }); });
    P.hedron.stakes = hs;
    P.maximus.stakes = held.map(p => p.failed ? { failed: true, pool: p.sym, a: p.a, bal: p.bal } : { ...p, pool: p.sym });
    for (const k of Object.keys(P)) if (!P[k].err && P[k].stakes.length && P[k].stakes.every(x => x.failed && !x.warn)) P[k].err = 'read failed';
  } catch (e) { for (const k of Object.keys(P)) if (!P[k].err) P[k].err = 'unexpected error: ' + String(e && e.message || e).slice(0, 120); }
  if (seq !== extSeq || S.addr !== addr) return;
  S.ext = { addr, loading: false, p: P, block: S.block }; renderExt();
}
function extSum(k, p) {   // totals per protocol, only from verified/readable stakes
  const ok = p.stakes.filter(x => !x.failed && !x.ended);
  const h = k === 'maximus' ? 'estHearts' : 'hearts', s = k === 'maximus' ? 'estShares' : 'shares';
  const live = ok.filter(x => !x.unlockedDay);
  const fut = live.filter(x => x.due >= S.cur), next = (fut.length ? fut : live).reduce((m, x) => m === null || x.due < m ? x.due : m, null);
  return { n: ok.length, bad: p.stakes.length - ok.length, hearts: ok.reduce((a, x) => a + (x[h] || 0n), 0n), shares: ok.reduce((a, x) => a + (x[s] || 0n), 0n), next };
}
function xStatus(x) { if (x.ended) return 'pool stake ended'; if (x.unlockedDay) return 'ended'; if (S.cur < x.lockedDay) return 'pending'; const left = x.due - S.cur;
  return left > 0 ? (left <= 60 ? 'due ≤60d' : 'active') : 'matured'; }
function xTable(cols, rows) {
  return el('div', { class: 'tablewrap xwrap' }, el('table', { class: 'xtbl' }, el('thead', {}, el('tr', {}, cols.map(c => el('th', { text: c })))),
    el('tbody', {}, rows.map(r => el('tr', { class: r.cls || '' }, r.cells.map((v, i) => el('td', { 'data-l': cols[i] }, v)))))));
}
const xlink = (a, t) => el('a', { href: NET.scan + '/address/' + a, target: '_blank', rel: 'noopener noreferrer', class: 'mono', text: t || short(a) });
function xRows(k, p) {
  const st = [...p.stakes].sort((x, y) => (!!x.failed - !!y.failed) || ((x.due || 0) - (y.due || 0)));
  const pct = x => x.supply ? (Number(x.bal * 1000000n / x.supply) / 10000).toFixed(4) + '%' : '—';
  const left = x => x.unlockedDay ? '—' : String(x.due - S.cur);
  if (k === 'actuator') return xTable(['Stake ID', 'HEX', 'T-shares', 'Start', 'End', 'Days left', 'Status', 'HTTs minted', 'HTT redeemable', 'HSI'], st.map(x => x.failed && !x.stakeId ? { cls: 'xbad', cells: ['⚠ unreadable', '—', '—', '—', '—', '—', pill('⚠'), '—', '—', '—'] } :
    { cls: x.failed ? 'xbad' : '', cells: [String(x.stakeId), fmt(x.hearts, 8, 2), fmt(x.shares, 12, 3), dayDate(x.lockedDay), `${dayDate(x.due)} (day ${x.due})`, left(x), x.warn ? pill('⚠ ' + x.warn) : pill(xStatus(x)), fmt(x.htt, 8, 2), dayDate(x.maturity), xlink(x.hsi)] }));
  if (k === 'hedron') return xTable(['Stake ID', 'HEX', 'T-shares', 'Start', 'End', 'Days left', 'Status', 'Held as', 'HSI'], st.map(x => x.failed ? { cls: 'xbad', cells: ['⚠ unreadable', '—', '—', '—', '—', '—', pill('⚠'), x.via, x.hsi ? xlink(x.hsi) : '—'] } :
    { cells: [String(x.stakeId), fmt(x.hearts, 8, 2), fmt(x.shares, 12, 3), dayDate(x.lockedDay), `${dayDate(x.due)} (day ${x.due})`, left(x), pill(xStatus(x)), x.via, xlink(x.hsi)] }));
  return xTable(['Pool', 'Your tokens', 'Share of pool', '≈ Your HEX', '≈ T-shares', 'Pool stake end', 'Days left', 'Status'], st.map(x => x.failed ? { cls: 'xbad', cells: [x.pool, fmt(x.bal, 8, 2), '⚠', '—', '—', '—', '—', pill('⚠')] } :
    x.ended ? { cells: [x.pool, fmt(x.bal, 8, 2), pct(x), '—', '—', '—', '—', pill('pool stake ended, redeem on Maximus')] } :
    { cells: [xlink(x.a, x.pool), fmt(x.bal, 8, 2), pct(x), '≈ ' + fmt(x.estHearts, 8, 2), '≈ ' + fmt(x.estShares, 12, 3), `${dayDate(x.due)} (day ${x.due})`, left(x), pill(xStatus(x))] }));
}
function renderExt() {
  const box = $('ext'); if (!box) return;
  const X = S.ext;
  if (!X || X.addr !== S.addr) { box.replaceChildren(el('p', { class: 'small', text: 'Other protocols are checked after your own stakes have loaded.' })); return; }
  if (X.loading) { box.replaceChildren(el('p', { class: 'small xload', text: 'Checking ' + (NET.actuator ? 'Actuator, Hedron and Maximus' : 'Hedron and Maximus') + ' for HEX stakes held for this address… (read-only)' })); return; }
  const was = {}; box.querySelectorAll('details.xsec').forEach(d => { was[d.dataset.k] = d.open; });
  const secs = [], none = [], errs = []; let tn = 0, th = 0n, ts = 0n, est = false;
  for (const k of Object.keys(XP)) { if (k === 'actuator' && !NET.actuator) continue; const p = X.p[k], m = XP[k];
    if (p.err) { errs.push(el('div', { class: 'xerr', role: 'status' }, `⚠ Couldn't load ${m.name}: ${p.err}. Your own stakes above are not affected. `, el('button', { onclick: () => loadExternal(S.addr) }, 'Retry'))); continue; }
    if (!p.stakes.length) { none.push(m.name); continue; }
    const t = extSum(k, p); tn += t.n; th += t.hearts; ts += t.shares; if (k === 'maximus' && t.n) est = true;
    const pre = k === 'maximus' ? '≈ ' : '';
    const d = el('details', { class: 'xsec', 'data-k': k },
      el('summary', {}, el('span', { class: 'xname', text: m.name }), el('span', { class: 'pill p-mut xro', text: '🔒 view only' }),
        el('span', { class: 'xstats' }, el('span', {}, el('b', { text: String(t.n) }), k === 'maximus' ? (t.n === 1 ? ' pool stake' : ' pool stakes') : (t.n === 1 ? ' stake' : ' stakes')),
          el('span', {}, el('b', { text: pre + fmt(t.hearts, 8, 2) }), ' HEX'), el('span', {}, el('b', { text: pre + fmt(t.shares, 12, 3) }), ' T-shares'),
          el('span', {}, 'next end ', el('b', { text: t.next !== null ? dayDate(t.next) : '—' })), t.bad ? el('span', { class: 'xwarn', text: `${t.bad} ⚠` }) : null)),
      el('div', { class: 'xnote' }, el('b', { text: m.label + '. ' }), `LadrHex can't stake, end or change these; manage them on ${m.app}. `,
        el('a', { href: m.url, target: '_blank', rel: 'noopener noreferrer', text: `Open ${m.app} ↗` })),
      xRows(k, p));
    d.open = !!was[k]; secs.push(d); }
  const ok = S.stakes.filter(s => !s.failed), nh = ok.reduce((a, s) => a + s.hearts, 0n), ns = ok.reduce((a, s) => a + s.shares, 0n);
  const kids = [];
  if (secs.length) kids.push(el('div', { class: 'xtot' },
    el('div', {}, el('span', { text: 'In this wallet (LadrHex can manage)' }), el('b', { text: `${fmt(nh, 8, 2)} HEX` }), el('em', { text: `${ok.length} stakes · ${fmt(ns, 12, 3)} T-shares` })),
    el('div', {}, el('span', { text: 'On other protocols (view only)' }), el('b', { text: `${est ? '≈ ' : ''}${fmt(th, 8, 2)} HEX` }), el('em', { text: `${tn} stakes · ${fmt(ts, 12, 3)} T-shares` })),
    el('div', { class: 'xall' }, el('span', { text: 'All HEX staked, combined' + (est ? ' (incl. Maximus estimate)' : '') }), el('b', { text: `${est ? '≈ ' : ''}${fmt(nh + th, 8, 2)} HEX` }), el('em', { text: `${ok.length + tn} stakes · ${fmt(ns + ts, 12, 3)} T-shares` }))));
  kids.push(...secs, ...errs);
  if (none.length) kids.push(el('p', { class: 'small xnone', text: `Also checked: ${none.join(', ')}. No stakes found.` }));
  if (!secs.length && !errs.length) kids.unshift(el('p', { class: 'small', text: 'No HEX stakes found for this address on the other protocols LadrHex checks.' }));
  kids.push(el('p', { class: 'small xfoot', text: `Read-only: LadrHex only reads these contracts (eth_call) and never sends transactions to them.${X.block ? ' Block ' + X.block.toLocaleString() + '.' : ''}` }));
  box.replaceChildren(...kids);
}

/* ================= init ================= */
/* Network switch: remembered as a plain view setting, applied by reloading (clean state; Transaction mode is OFF again after the reload). Never touches a wallet. */
function setNet(id) {
  if (!NETS[id] || id === NET.id) return true;
  if (queueBusy && !confirm('A transaction queue is running. Switching network reloads the page and stops it (nothing already sent is affected). Switch anyway?')) return false;
  try { localStorage.setItem('ladr.net', id); } catch (_) { alert('Your browser blocks saving the network choice, so the switch cannot be applied.'); return false; }
  location.reload(); return true;
}
/* static page text is written for PulseChain; on Ethereum these hooks swap in the Ethereum wording (data-eth = replacement text, data-eth-ph = placeholder, data-pls-only = hidden on Ethereum) */
function applyNet() {
  document.body.dataset.net = NET.id; if (NET.id === 'pls') return;
  document.querySelectorAll('[data-eth]').forEach(n => { n.textContent = n.dataset.eth; });
  document.querySelectorAll('[data-eth-ph]').forEach(n => { n.placeholder = n.dataset.ethPh; });
  document.querySelectorAll('[data-pls-only]').forEach(n => { n.hidden = true; n.setAttribute('data-net-hidden', '1'); });
  document.title = document.title.replace('PulseChain', NET.name);
}
/* ================= v30: T-share price chart =================
   HEX per T-share = HEX globals().shareRate / 10 (1e12 shares x shareRate / 1e5 hearts / 1e8). History = read-only eth_call of globals() at past
   block heights (needs an archive-capable public RPC from the fixed list; others are skipped). Each sample also reads its block header for the real date.
   Past samples never change, so they are cached on this device (per network). No outside price feeds. */
const TS_RANGES = { '30d': [30, 1], '1y': [365, 7], 'all': [null, 30] };   // [days back, step days]
const TS_ANCHORS = { pls: [9041184, 15537394, 17233000], eth: [9041184, 15537394] };   // HEX launch, the Merge, PulseChain fork: piecewise block-time anchors
const tsMem = { url: null, busy: false, range: null, pts: {}, head: null };
const tsKey = () => 'ladr.ts1.' + NET.id;
function tsCache() { if (tsMem.cacheNet !== NET.id) { tsMem.cacheNet = NET.id; try { tsMem.cache = JSON.parse(localStorage.getItem(tsKey()) || '{}') || {}; } catch (_) { tsMem.cache = {}; } } return tsMem.cache; }
function tsSave() { try { const c = tsCache(), k = Object.keys(c); if (k.length > 600) k.slice(0, k.length - 600).forEach(x => delete c[x]); localStorage.setItem(tsKey(), JSON.stringify(c)); } catch (_) {} }
async function tsBatch(url, reqs) {
  try { const r = await post(url, reqs.map((q, i) => ({ jsonrpc: '2.0', id: i + 1, method: q[0], params: q[1] })), 20000);
    if (!Array.isArray(r)) return null; const by = new Map(r.map(x => [x && x.id, x])); return reqs.map((_, i) => { const x = by.get(i + 1); return x && !x.error && x.result != null ? x.result : null; }); }
  catch (_) { return null; }
}
const tsGlob = b => ['eth_call', [{ to: C.HEX, data: '0x' + SEL.globals }, '0x' + b.toString(16)]];
const tsHead = b => ['eth_getBlockByNumber', ['0x' + b.toString(16), false]];
const tsRate = r => { if (typeof r !== 'string' || !/^0x[0-9a-fA-F]{192,}$/.test(r)) return null; const v = Number(words(r)[2]); return v > 0 ? v : null; };
/** samples [{b, t, r}] for blocks, cached; tries each RPC until one serves historical state */
async function tsRead(blocks) {
  const c = tsCache(), need = blocks.filter(b => !c[b]);
  if (need.length) {
    const urls = [...new Set([tsMem.url, ...rpcList(), ...RPCS].filter(Boolean))];
    for (const u of urls) { let ok = 0, bad = 0;
      for (let i = 0; i < need.length; i += 20) { const part = need.slice(i, i + 20).filter(b => !c[b]); if (!part.length) continue;
        const res = await tsBatch(u, part.flatMap(b => [tsGlob(b), tsHead(b)]));
        if (!res) { bad++; break; }
        part.forEach((b, j) => { const r = tsRate(res[2 * j]), h = res[2 * j + 1]; const t = h && h.timestamp ? Number(BigInt(h.timestamp)) : null; if (r && t) { c[b] = [t, r]; ok++; } else bad++; });
        if (!ok) break; }
      if (ok) { tsMem.url = u; tsSave(); }
      if (need.every(b => c[b])) break; }
  }
  return blocks.filter(b => c[b]).map(b => ({ b, t: c[b][0], r: c[b][1] }));
}
async function tsAnchors() {
  if (tsMem.head && tsMem.head.net === NET.id && Date.now() - tsMem.head.at < 600000) return tsMem.head.a;
  const urls = [...new Set([tsMem.url, ...rpcList(), ...RPCS].filter(Boolean))]; let a = null;
  for (const u of urls) { const ab = TS_ANCHORS[NET.id] || TS_ANCHORS.eth; const r = await tsBatch(u, [['eth_getBlockByNumber', ['latest', false]], ...ab.map(tsHead)]);
    if (!r || !r[0] || r.some(x => !x || !x.timestamp)) continue;
    a = r.map(x => [Number(BigInt(x.number)), Number(BigInt(x.timestamp))]).sort((p, q) => p[0] - q[0]); break; }
  tsMem.head = { net: NET.id, at: Date.now(), a }; return a;
}
const tsBlockAt = (a, t) => { for (let i = 1; i < a.length; i++) if (t <= a[i][1] || i === a.length - 1) { const [b0, t0] = a[i - 1], [b1, t1] = a[i]; return Math.round(b0 + (b1 - b0) * (t - t0) / Math.max(1, t1 - t0)); } return a[0][0]; };
/** points for a range: [{t (unix s), r (shareRate)}], last = latest. null = unavailable */
async function tsSeries(range) {
  const a = await tsAnchors(); if (!a) return null;
  const [back, step] = TS_RANGES[range] || TS_RANGES['1y'], now = a[a.length - 1][1], launch = a[0][1];
  const from = back == null ? launch + 86400 : Math.max(launch + 86400, now - back * 86400), ts = [];
  for (let t = from; t < now - step * 86400 / 2; t += step * 86400) ts.push(t);
  const latest = a[a.length - 1][0];
  const blocks = [...new Set(ts.map(t => Math.min(latest - 64, tsBlockAt(a, t))))];
  const hist = await tsRead(blocks);
  const cur = await readOne(call(C.HEX, SEL.globals), { tag: 'latest' }); const rc = cur && cur.result ? tsRate(cur.result) : null;
  const pts = hist.concat(rc ? [{ b: latest, t: now, r: rc }] : []).sort((p, q) => p.t - q.t);
  return pts.length ? { pts, cur: rc, partial: hist.length < blocks.length } : null;
}
const tsHex = r => r / 10;   // HEX per T-share
const tsFmt = v => v == null ? '—' : Math.round(v).toLocaleString('en-US');
const svgEl = (tag, at = {}) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const k in at) e.setAttribute(k, at[k]); return e; };
function tsDraw(data) {
  const box = $('tsChart'); if (!box) return; box.replaceChildren();
  const pts = data ? data.pts : [];
  if (pts.length < 2) { box.append(el('p', { class: 'small tsNa', text: data ? 'Not enough history from this RPC.' : 'History unavailable from the current RPCs.' })); return; }
  const W = Math.round(Math.max(320, Math.min(640, box.clientWidth || 640))), Hh = W < 480 ? 220 : 200, P = { l: 58, r: 10, t: 12, b: 24 };   // narrow screens: real-size labels
  const xs = pts.map(p => p.t), ys = pts.map(p => tsHex(p.r)), x0 = xs[0], x1 = xs[xs.length - 1];
  let y0 = Math.min(...ys), y1 = Math.max(...ys); const pad = (y1 - y0) * 0.08 || y1 * 0.01 || 1; y0 = Math.max(0, y0 - pad); y1 += pad;
  const X = t => P.l + (W - P.l - P.r) * (t - x0) / Math.max(1, x1 - x0), Y = v => P.t + (Hh - P.t - P.b) * (1 - (v - y0) / (y1 - y0));
  const line = pts.map((p, i) => (i ? 'L' : 'M') + X(p.t).toFixed(1) + ' ' + Y(tsHex(p.r)).toFixed(1)).join(' ');
  const s = svgEl('svg', { viewBox: `0 0 ${W} ${Hh}`, class: 'tsSvg', role: 'img', 'aria-label': `T-share price in HEX, ${new Date(x0 * 1000).toISOString().slice(0, 10)} to ${new Date(x1 * 1000).toISOString().slice(0, 10)}, from ${tsFmt(ys[0])} to ${tsFmt(ys[ys.length - 1])} HEX` });
  const g = svgEl('linearGradient', { id: 'tsG', x1: '0', y1: '0', x2: '0', y2: '1' }); g.append(svgEl('stop', { offset: '0', 'stop-color': '#ff2d87', 'stop-opacity': '.35' }), svgEl('stop', { offset: '1', 'stop-color': '#ff2d87', 'stop-opacity': '0' }));
  const df = svgEl('defs'); df.append(g); s.append(df);
  for (const f of [0, 0.5, 1]) { const v = y0 + (y1 - y0) * f, yy = Y(v); s.append(svgEl('line', { x1: P.l, x2: W - P.r, y1: yy, y2: yy, class: 'tsGrid' })); const tx = svgEl('text', { x: P.l - 6, y: yy + 4, 'text-anchor': 'end', class: 'tsAx' }); tx.textContent = tsFmt(v); s.append(tx); }
  for (const [t, anchor] of [[x0, 'start'], [x1, 'end']]) { const tx = svgEl('text', { x: X(t), y: Hh - 6, 'text-anchor': anchor, class: 'tsAx' }); tx.textContent = new Date(t * 1000).toISOString().slice(0, 10); s.append(tx); }
  s.append(svgEl('path', { d: line + ` L${X(x1).toFixed(1)} ${Hh - P.b} L${X(x0).toFixed(1)} ${Hh - P.b} Z`, fill: 'url(#tsG)' }), svgEl('path', { d: line, class: 'tsLine' }));
  const dot = svgEl('circle', { r: 4, class: 'tsDot', cx: X(x1), cy: Y(ys[ys.length - 1]) }); s.append(dot);
  const read = el('div', { class: 'small tsRead', role: 'status', 'aria-live': 'polite' });
  const show = i => { dot.setAttribute('cx', X(xs[i])); dot.setAttribute('cy', Y(ys[i])); read.textContent = new Date(xs[i] * 1000).toISOString().slice(0, 10) + ' · ' + tsFmt(ys[i]) + ' HEX'; };
  s.addEventListener('pointermove', e => { const r = s.getBoundingClientRect(), t = x0 + (x1 - x0) * ((e.clientX - r.left) * W / r.width - P.l) / (W - P.l - P.r); let i = 0, d = Infinity; xs.forEach((x, j) => { if (Math.abs(x - t) < d) { d = Math.abs(x - t); i = j; } }); show(i); });
  s.addEventListener('pointerleave', () => show(xs.length - 1)); show(xs.length - 1);
  box.append(s, read);
}
function tsHeader(data) {
  const cur = data && data.cur ? tsHex(data.cur) : (S.gsr ? tsHex(Number(S.gsr)) : null);
  $('tsNow').textContent = cur == null ? '—' : tsFmt(cur) + ' HEX';
  const pts = data ? data.pts : []; const chg = pts.length > 1 ? (pts[pts.length - 1].r / pts[0].r - 1) * 100 : null;
  $('tsChg').textContent = chg == null ? '' : (chg >= 0 ? '+' : '') + chg.toFixed(1) + '% ' + ({ '30d': '30D', '1y': '1Y', all: 'all time' }[tsMem.range] || '') + (data && data.partial ? ' (partial)' : '');
  $('tsChg').className = 'small tsChg ' + (chg == null ? '' : chg >= 0 ? 'up' : 'down');
  // longer stakes get bonus shares: a 3641+ day stake gets 3× the shares of a 1-day stake (Longer Pays Better, before Bigger Pays Better)
  $('tsBest').textContent = cur == null ? '' : '~' + tsFmt(cur / 3) + ' HEX with a 3641+ day stake';
}
async function tsShow(range) {
  if (!$('tsP')) return; tsMem.range = TS_RANGES[range] ? range : '1y'; lsSet('ladr.ts.range', tsMem.range);
  document.querySelectorAll('#tsP [data-r]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.r === tsMem.range)));
  const want = tsMem.range, net = NET.id; $('tsP').classList.add('busy');
  let data = null; try { data = await tsSeries(want); } catch (e) { data = null; }
  if (tsMem.range !== want || NET.id !== net) return;
  $('tsP').classList.remove('busy'); tsMem.pts[want] = data; tsHeader(data); tsDraw(data);
}
function tsInit() {
  const p = $('tsP'); if (!p) return;
  p.querySelectorAll('[data-r]').forEach(b => b.addEventListener('click', () => tsShow(b.dataset.r)));
  const start = () => tsShow(lsGet('ladr.ts.range', '1y'));
  if ('IntersectionObserver' in window) { const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); start(); } }, { rootMargin: '200px' }); io.observe(p); } else start();
}
/* v30: one-click jump from the top bar to the oldest month with stakes ready to end */
function openOldestMatured() {
  const ok = S.stakes.filter(s => !s.failed && stakeMaturityDay(s) != null && !s.unlockedDay && stakeMaturityDay(s) <= S.cur).sort((a, b) => stakeMaturityDay(a) - stakeMaturityDay(b));
  if (!ok.length) return; const month = dayDate(stakeMaturityDay(ok[0])).slice(0, 7);
  if (portfolioView.month !== month) { changePortfolioYear(Number(month.slice(0, 4))); selectPortfolioMonth(month); }
  const t = $('pfMonthSelection'); if (t && t.scrollIntoView) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function init() {
  applyNet();
  versionStale(); setInterval(versionStale, 300000); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') versionStale(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') softRefresh(); });
  window.addEventListener('focus', () => softRefresh()); setInterval(() => softRefresh(), 45000); watchWallet();
  if (MAINT) {
    const mb = el('div', { id: 'maintBanner', role: 'alert', style: 'position:sticky;top:0;z-index:99999;background:#7a1f1f;color:#fff;border-bottom:2px solid #ff8a8a;padding:12px 16px;text-align:center;font-weight:700;font-size:16px;line-height:1.4' }, '⚠ Staking is paused for maintenance while we fix a bug. Your existing stakes are safe on-chain. Back soon.');
    document.body.prepend(mb); const t = $('txMode'); t.checked = false; t.disabled = true; setTxMode(false);
  }
  const sel = $('rpcSel'); RPCS.forEach(u => sel.append(el('option', { value: u, text: u.replace('https://', '') })));
  try { const saved = localStorage.getItem('hl.' + NET.kp + 'rpc'); if (saved && RPCS.includes(saved)) { sel.value = saved; rpcUserPick = true; } const c = localStorage.getItem('hl.' + NET.kp + 'rpcCustom'); if (c) { $('rpcCustom').value = c; if (/^https:\/\/\S+$/.test(c.trim())) rpcUserPick = true; } } catch (_) {}
  sel.addEventListener('change', () => { rpcUserPick = true; probeNote = ''; try { localStorage.setItem('hl.' + NET.kp + 'rpc', sel.value); } catch (_) {} rpcDead = {}; });
  $('selfRef').checked = lsGet('hl.comRef', '1') !== '0'; $('selfRef').addEventListener('change', () => lsSet('hl.comRef', $('selfRef').checked ? '1' : '0'));   /*comref*/
  $('rpcCustom').addEventListener('change', () => { if (/^https:\/\/\S+$/.test($('rpcCustom').value.trim())) rpcUserPick = true; try { localStorage.setItem('hl.' + NET.kp + 'rpcCustom', $('rpcCustom').value.trim()); } catch (_) {} rpcDead = {}; });
  $('contracts').replaceChildren(...Object.entries({ 'HEX': C.HEX, 'Hedron (HDRN)': C.HDRN, 'Hedron HSI Manager (read only)': C.HSIM, 'Communis (COM)': C.COM, 'Icosa (ICSA, optional HDRN staking)': C.ICSA, 'LadrHex wallet (optional tips and the optional COM referral bonus; an ordinary wallet, not a contract)': TIP_ADDR }).map(([k, a]) => el('div', {}, el('b', { text: k + ': ' }), el('a', { href: NET.scan + '/address/' + a, target: '_blank', rel: 'noopener noreferrer', text: a }))));
  if (NET.ext) $('contracts').append(el('div', { class: 'xcon' }, el('b', { text: 'Read only, for the "Other protocols" view (never sent a transaction):' })), ...Object.entries({ ...(NET.actuator ? { 'Actuator HEX Time Token Manager': XC.HTTM, 'Actuator token (address check only)': XC.ACTR } : {}), ...Object.fromEntries(XC.POOLS.map(p => ['Maximus ' + p.sym + ' pool', p.a])) }).map(([k, a]) => el('div', {}, el('b', { text: k + ': ' }), el('a', { href: NET.scan + '/address/' + a, target: '_blank', rel: 'noopener noreferrer', text: a }))));
  const go = () => { const a = $('addr').value.trim(); if (!isAddr(a)) { setStatus('That is not a valid 0x address (40 hex characters).'); return; } try { history.replaceState(null, '', '#' + a); } catch (_) {} loadAll(a); };
  $('addr').addEventListener('input', resetPortfolioView); $('mm').addEventListener('click', resetPortfolioView);
  $('load').addEventListener('click', go); $('addr').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  $('mm').addEventListener('click', async () => {
    if (!window.ethereum) { setStatus('MetaMask not detected. Paste your address instead (on a local file, MetaMask needs "Allow access to file URLs", or host the page).'); return; }
    try { const acc = await window.ethereum.request({ method: 'eth_requestAccounts' }); if (acc && acc[0]) { $('addr').value = acc[0]; go(); } } catch (e) { setStatus('MetaMask: ' + errMsg(e)); }
  });
  $('txMode').addEventListener('change', e => setTxMode(e.target.checked));
  ['q', 'fStatus', 'fCom'].forEach(id => $(id).addEventListener('input', renderTable));
  $('csv').addEventListener('click', exportCsv);
  document.querySelectorAll('#chartP .tabs button').forEach(b => b.addEventListener('click', () => { document.querySelectorAll('#chartP .tabs button').forEach(x => x.classList.toggle('on', x === b)); $('chartP').dataset.v = b.dataset.v; renderChart(); }));
  if ($('portfolioSort')) { $('portfolioSort').value = portfolioSort; $('portfolioSort').addEventListener('change', () => { portfolioSort = $('portfolioSort').value === 'principal' ? 'principal' : 'maturity'; lsSet('ladr.display.stakeSort', portfolioSort); renderActive(); }); }
  document.querySelectorAll('#activeTabs button').forEach(b => b.addEventListener('click', () => { document.querySelectorAll('#activeTabs button').forEach(x => x.classList.toggle('on', x === b)); activeDays = Number(b.dataset.d); renderActive(); }));
  $('ladN').addEventListener('change', () => { const n = Math.max(1, Math.min(20, Number($('ladN').value) | 0)); if (n !== $('ladRows').childElementCount) setLadderN(n); else $('ladN').value = n; autoSplit(); });
  $('ladTotal').addEventListener('input', autoSplit);
  document.querySelectorAll('[data-preset]').forEach(b => b.addEventListener('click', () => applyPreset(b.dataset.preset)));
  $('ladGo').addEventListener('click', runLadder);
  document.querySelectorAll('.txonly').forEach(n => n.hidden = true);
  renderTip();
  setTxMode(false);
  let h = ''; try { h = decodeURIComponent(location.hash.slice(1)); } catch (_) { h = ''; }   // v30: a malformed #% link is ignored (was an uncaught URIError)
  if (isAddr(h)) { $('addr').value = h; loadAll(h); }
  tsInit(); { const q = $('lfQEndA'); if (q) q.addEventListener('click', e => { e.preventDefault(); openOldestMatured(); }); }
  if (!rpcUserPick && !MAINT) probeRpcs().catch(() => {});   // starts alongside the first load; never awaited
}
window.__HL = { S, tsSeries, tsShow, tsMem, tsBlockAt, openOldestMatured, rungCoins, rungYield, ladYieldSum, yHex, yApr, yTip, verifiedStake, clockDay, portfolioMonths, stakeMaturityDay, hexInterestCalc, hexDailyDecode, loadHexInterest, hexYieldValue, hexEndEstimate, hexEndNote, holdTotals, pickFastestRpc, probeRpcs, rpcList, derive, encodeTx, runEndPending, planEndBonus, planStartBonus, startBonusCalc, readMany, stats, setTxMode, runEndAndMint, runClaimStart, claimAllEligible, runStakeBonus, runUnstake, runLadder, simulate, setReminder, checkReminder, icsaRead, icsaMinDays, icsaPenalty, runIcsaStake, runIcsaEnd, runIcsaRevoke, offerIcsa, guard, runTip, tipTx, makeQueue, NET, NETS, setNet, chainIsNet, estimateFee, ladGasNote, renderAll, isBusy: () => queueBusy > 0, TIP_ADDR, refAddr, refLine, loadExternal, renderExt, XC };
init();
})();
