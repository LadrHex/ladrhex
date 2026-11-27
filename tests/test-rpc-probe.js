// RPC latency probe: pure selection logic + mocked-network browser behaviour. No real network.
const { chromium } = require('playwright-core'), assert = require('assert'), path = require('path'), fs = require('fs');
const PAGE = 'file://' + (process.env.FEAT_DIST || path.join(__dirname, '..', 'dist')) + '/index.html';
const HOSTS = ['pulsechain-rpc.publicnode.com', 'rpc.pulsechainrpc.com', 'rpc.pulsechain.com', 'rpc.degenprotocol.io', 'rpc.pulseheartbeat.com'];   // v32: g4mm4 removed (shut down 25 Nov 2026)
let pass = 0, fail = 0; const t = async (n, f) => { try { await f(); pass++; console.log('ok  ', n); } catch (e) { fail++; console.log('FAIL', n, '-', (e.message || e).toString().split('\n')[0]); } };
const H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
/* plan: host -> { ms, block (number) | 'fail' | 'hang' } */
async function open(b, plan, pre) {
  const ctx = await b.newContext({ viewport: { width: 1100, height: 800 } }), p = await ctx.newPage(); p.log = []; p.errs = [];
  p.on('pageerror', e => p.errs.push(e.message));
  await p.route(/^https?:\/\//, async route => { const q = route.request(), u = new URL(q.url());
    if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: H });
    let body = {}; try { body = JSON.parse(q.postData() || '{}'); } catch (_) {}
    const arr = Array.isArray(body) ? body : [body]; p.log.push({ host: u.host, methods: arr.map(x => x.method), proto: u.protocol });
    const c = plan[u.host] || { ms: 5, block: 'fail' }; await new Promise(r => setTimeout(r, c.ms));
    if (c.block === 'hang') return route.abort(); if (c.block === 'fail') return route.fulfill({ status: 503, headers: H, body: '{}' });
    const out = arr.map(x => ({ jsonrpc: '2.0', id: x.id, result: x.method === 'eth_blockNumber' ? '0x' + c.block.toString(16) : '0x' }));
    return route.fulfill({ status: 200, headers: H, body: JSON.stringify(Array.isArray(body) ? out : out[0]) }); });
  if (pre) await p.addInitScript(pre);
  await p.goto(PAGE); await p.waitForFunction(() => window.__HL && window.__HL.probeRpcs); return p;
}
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined), headless: true, args: ['--no-sandbox'] });
  let p = await open(b, {}); const pick = (r, d) => p.evaluate(([r, d]) => window.__HL.pickFastestRpc(r, d), [r, d]); const U = HOSTS.map(h => 'https://' + h + (h === 'rpc.pulsechain.com' ? '' : h.includes('publicnode') ? '' : ''));
  const urls = await p.evaluate(() => [...document.querySelectorAll('#rpcSel option')].map(o => o.value)); const full = h => urls.find(u => u.includes(h));
  await t('selector lists exactly the five allowed RPCs', async () => { assert.equal(urls.length, 5); assert.ok(!urls.some(u => /g4mm4/.test(u))); HOSTS.forEach(h => assert.ok(full(h), h)); });
  await t('pure: fastest healthy RPC wins', async () => { const r = await pick(HOSTS.map((h, i) => ({ url: full(h), ms: [300, 80, 150, 500][i], block: 1000 })), urls[0]); assert.equal(r.url, full(HOSTS[1])); assert.equal(r.ms, 80); });
  await t('pure: failed (null) RPCs are ignored', async () => { const r = await pick([{ url: urls[0], ms: null, block: null }, { url: urls[1], ms: 900, block: 1000 }], urls[0]); assert.equal(r.url, urls[1]); });
  await t('pure: a stale RPC (>30 blocks behind) is never picked even if fastest', async () => { const r = await pick([{ url: urls[0], ms: 10, block: 900 }, { url: urls[1], ms: 400, block: 1000 }, { url: urls[2], ms: 200, block: 975 }], urls[3]); assert.equal(r.url, urls[2]); });
  await t('pure: 30 blocks behind is still ok, 31 is stale', async () => { assert.equal((await pick([{ url: urls[0], ms: 10, block: 970 }, { url: urls[1], ms: 50, block: 1000 }], urls[1])).url, urls[0]); assert.equal((await pick([{ url: urls[0], ms: 10, block: 969 }, { url: urls[1], ms: 50, block: 1000 }], urls[1])).url, urls[1]); });
  await t('pure: ties go to the current default; then to list order', async () => { assert.equal((await pick([{ url: urls[0], ms: 100, block: 5 }, { url: urls[2], ms: 100, block: 5 }], urls[2])).url, urls[2]); assert.equal((await pick([{ url: urls[1], ms: 100, block: 5 }, { url: urls[2], ms: 100, block: 5 }], urls[3])).url, urls[1]); });
  await t('pure: all failed / empty / junk / foreign URLs -> null (default kept)', async () => { for (const r of [[], null, undefined, [{ url: urls[0], ms: null, block: null }], [{ url: 'https://evil.example/rpc', ms: 1, block: 9 }], [{ url: urls[0], ms: NaN, block: 5 }], [{ url: urls[0], ms: -3, block: 5 }], [null, 5, 'x']]) assert.equal(await pick(r, urls[0]), null); });
  await p.context().close();

  const plan = (a, bl, c, d, e) => ({ [HOSTS[0]]: a, [HOSTS[1]]: bl, [HOSTS[2]]: c, [HOSTS[3]]: d, ...(e ? { [HOSTS[4]]: e } : {}) });
  const mk = (ms, block = 5000) => ({ ms, block });
  const sel = q => q.$eval('#rpcSel', e => e.value), stat = q => q.$eval('#rpcStat', e => e.textContent);
  await t('browser: no saved choice -> fastest RPC is selected and shown in rpcStat; nothing is saved', async () => {
    p = await open(b, plan(mk(400), mk(300), mk(40), mk(200))); await p.waitForFunction(() => document.getElementById('rpcStat').textContent.includes('fastest now'), null, { timeout: 5000 });
    assert.equal(await sel(p), full(HOSTS[2])); assert.ok((await stat(p)).includes(HOSTS[2] + ' (')); assert.equal(await p.evaluate(() => localStorage.getItem('hl.rpc')), null); await p.context().close(); });
  await t('browser: the probe only sends eth_blockNumber, only to the five allowed hosts, over https, once each', async () => {
    p = await open(b, plan(mk(30), mk(30), mk(30), mk(30), mk(30))); await p.waitForTimeout(800); const isHub = r => r.methods.join() === 'eth_chainId,eth_blockNumber,eth_call'; /* v32: display-only chain check, separate from the probe */ const all = p.log.filter(x => x.proto !== 'file:'), isTs = r => isHub(r) || r.methods.every(m => m === 'eth_getBlockByNumber' || m === 'eth_call');   // v30: T-share chart reads (read-only) are separate from the probe
    all.forEach(r => { assert.ok(HOSTS.includes(r.host), r.host); assert.equal(r.proto, 'https:'); }); const reqs = all.filter(r => !isTs(r));
    reqs.forEach(r => { assert.ok(HOSTS.includes(r.host), r.host); assert.equal(r.proto, 'https:'); r.methods.forEach(m => assert.equal(m, 'eth_blockNumber')); }); assert.equal(reqs.length, 5); assert.deepEqual(new Set(reqs.map(r => r.host)).size, 5); await p.context().close(); });
  await t('browser: stale and dead RPCs are ignored', async () => {
    p = await open(b, plan(mk(300, 5000), mk(20, 4000), mk(10, 'fail'), mk(30, 'hang'))); await p.waitForFunction(() => document.getElementById('rpcStat').textContent.includes('fastest now'), null, { timeout: 6000 });
    assert.equal(await sel(p), full(HOSTS[0])); await p.context().close(); });
  await t('browser: saved hl.rpc is respected - probe never starts, selection untouched', async () => {
    p = await open(b, plan(mk(400), mk(300), mk(40), mk(200)), `localStorage.setItem('hl.rpc', ${JSON.stringify(full(HOSTS[1]))})`); await p.waitForTimeout(1200);
    assert.equal(await sel(p), full(HOSTS[1])); assert.ok(!(await stat(p)).includes('fastest')); assert.equal(p.log.filter(x => x.proto !== 'file:' && !x.methods.every(m => m === 'eth_getBlockByNumber' || m === 'eth_call') && x.methods.join() !== 'eth_chainId,eth_blockNumber,eth_call').length, 0, 'no probe requests expected'); await p.context().close(); });
  await t('browser: custom RPC saved -> respected, no probe', async () => {
    p = await open(b, plan(mk(400), mk(300), mk(40), mk(200)), `localStorage.setItem('hl.rpcCustom','https://rpc.example.org/x')`); await p.waitForTimeout(1200);
    assert.equal(await p.$eval('#rpcCustom', e => e.value), 'https://rpc.example.org/x'); assert.ok(!(await stat(p)).includes('fastest')); assert.equal(await sel(p), full(HOSTS[0])); await p.context().close(); });
  await t('browser: user changing the select while the probe is running wins', async () => {
    p = await open(b, plan(mk(900), mk(900), mk(900), mk(900))); await p.evaluate(v => { const e = document.getElementById('rpcSel'); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, full(HOSTS[3])); await p.waitForTimeout(1800);
    assert.equal(await sel(p), full(HOSTS[3])); assert.ok(!(await stat(p)).includes('fastest')); assert.equal(await p.evaluate(() => localStorage.getItem('hl.rpc')), full(HOSTS[3])); await p.context().close(); });
  await t('browser: all probes fail -> default untouched, no error banner, page ok', async () => {
    p = await open(b, plan({ ms: 5, block: 'fail' }, { ms: 5, block: 'fail' }, { ms: 5, block: 'hang' }, { ms: 5, block: 'fail' })); const d = await sel(p); await p.waitForTimeout(1200);
    assert.equal(await sel(p), d); assert.ok(!(await stat(p)).includes('fastest')); assert.deepEqual(p.errs, []); assert.equal(await p.$$eval('.banner.err, .banner', e => e.length), 0); await p.context().close(); });
  await t('browser: a hanging RPC cannot block anything (probe ends by ~3 s; page is interactive immediately)', async () => {
    p = await open(b, plan({ ms: 20000, block: 5000 }, { ms: 20000, block: 5000 }, { ms: 20000, block: 5000 }, { ms: 20000, block: 5000 })); const t0 = Date.now(); await p.fill('#addr', '0xaaa0000000000000000000000000000000001001'); assert.ok(Date.now() - t0 < 500); assert.equal(await p.$eval('#load', e => e.disabled), false); await p.context().close(); });
  await t('browser: probe does not touch the transaction path (static)', async () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'); const body = src.slice(src.indexOf('async function probeRpcs'), src.indexOf('/* ================= state'));
    assert.ok(!/eth_send|ethereum|simulate|encodeTx|TXSEL|guard|localStorage/.test(body), 'probe body references something it should not'); });
  await b.close(); console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})();
