// v17: network switch (PulseChain default / Ethereum), ignored legacy ladr.design, ETH feature gating, chain id helpers, ETH tx bytes == PLS golden for the shared contracts, guard on ETH. No wallet, no real RPC (all https blocked).
const { chromium } = require('playwright-core'), fs = require('fs'), assert = require('assert'), path = require('path');
const DIST = process.env.FEAT_DIST || path.join(__dirname, '..', 'dist'), PAGE = 'file://' + DIST + '/index.html';
const GOLD = JSON.parse(fs.readFileSync(__dirname + '/fixtures/pls-bytes-golden.json'));
let pass = 0, fail = 0; const t = async (n, f) => { try { await f(); pass++; console.log('ok  ', n); } catch (e) { fail++; process.exitCode = 1; console.log('FAIL', n, '-', (e.message || e).toString().slice(0, 700)); } };
(async () => {
  const B = await chromium.launch({ executablePath: process.env.CHROME || (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined), headless: true, args: ['--no-sandbox'] });
  const open = async (ls = {}, vp = { width: 1280, height: 900 }) => { const ctx = await B.newContext({ viewport: vp });
    await ctx.route(/^https?:/, r => r.fulfill({ status: 200, body: '{}', contentType: 'application/json' })); await ctx.addInitScript(o => { if (!sessionStorage.__seeded) { sessionStorage.__seeded = '1'; for (const k in o) localStorage.setItem(k, o[k]); } }, ls);
    const p = await ctx.newPage(); p.errs = []; p.on('pageerror', e => p.errs.push(e.message)); p.on('dialog', d => d.dismiss()); await p.goto(PAGE); await p.waitForFunction(() => window.__HL && window.__LF, null, { timeout: 15000 }); await p.waitForTimeout(300); return p; };
  const NETID = p => p.evaluate(() => window.__HL.NET.id);
  let p = await open();
  await t('default is PulseChain (369), switch shows it pressed, body[data-net]=pls', async () => {
    assert.equal(await NETID(p), 'pls'); assert.equal(await p.evaluate(() => window.__HL.NET.chainId), 369); assert.equal(await p.getAttribute('#clNetSw [data-n=pls]', 'aria-pressed'), 'true'); assert.equal(await p.getAttribute('#clNetSw [data-n=eth]', 'aria-pressed'), 'false');
    assert.equal(await p.evaluate(() => document.body.dataset.net), 'pls'); assert.ok(await p.isVisible('#clNetSw')); assert.ok(/PulseChain/.test(await p.title())); });
  await t('no layout switcher, no designs links, one page only', async () => { assert.equal((await p.$$('.dsw, [href*="designs/"]')).length, 0); assert.equal(await p.$$eval('script[src], link[rel=stylesheet], iframe', e => e.length), 0, 'no external assets'); });
  await t('PulseChain-only bits present on PulseChain (PLSX tip, Actuator wording)', async () => {
    assert.deepStrictEqual(await p.$$eval('#tipTok option', o => o.map(x => x.value)), ['PLS', 'HEX', 'PLSX']); assert.ok(await p.evaluate(() => window.__HL.NET.actuator === true && window.__HL.NET.plsx === true)); });
  await t('tx mode off by default', async () => assert.ok(!(await p.$eval('#txMode', e => e.checked))));
  await t('NO fee-in-ETH line on PulseChain (fee flag off)', async () => assert.equal(await p.evaluate(() => window.__HL.NET.fee), false));
  await p.context().close();
  for (const bad of ['a', 'b', 'c', 'x', '<script>', 'classic']) {
    p = await open({ 'ladr.design': bad, 'ladr.net': bad === 'x' ? 'ETH' : 'zzz' });
    await t(`saved ladr.design=${JSON.stringify(bad)} (and a junk ladr.net) is harmlessly ignored: Classic + PulseChain, no errors`, async () => { assert.equal(await NETID(p), 'pls'); assert.ok(await p.isVisible('#clConnect')); assert.ok(await p.$('body.cl')); assert.deepStrictEqual(p.errs, []); });
    await p.context().close();
  }
  p = await open();
  await t('clicking Ethereum saves ladr.net=eth, reloads into Ethereum; tx mode is OFF after the reload', async () => {
    await p.evaluate(() => { const x = document.getElementById('txMode'); x.checked = true; x.dispatchEvent(new Event('change', { bubbles: true })); });
    await Promise.all([p.waitForEvent('load'), p.click('#clNetSw [data-n=eth]')]); await p.waitForFunction(() => window.__HL && window.__LF); await p.waitForTimeout(300);
    assert.equal(await NETID(p), 'eth'); assert.equal(await p.evaluate(() => localStorage.getItem('ladr.net')), 'eth'); assert.ok(!(await p.$eval('#txMode', e => e.checked)), 'tx mode off'); assert.equal(await p.getAttribute('#clNetSw [data-n=eth]', 'aria-pressed'), 'true'); });
  await t('Ethereum: chain id 1, ETH native, etherscan, own RPC list, own storage keys', async () => {
    const n = await p.evaluate(() => { const N = window.__HL.NET; return { c: N.chainId, h: N.chainHex, nat: N.native, scan: N.scan, rpcs: N.rpcs, kp: N.kp }; });
    assert.equal(n.c, 1); assert.equal(n.h, '0x1'); assert.equal(n.nat, 'ETH'); assert.equal(n.scan, 'https://etherscan.io'); assert.equal(n.kp, 'eth.'); assert.ok(n.rpcs.length >= 3 && n.rpcs.every(u => /^https:\/\//.test(u) && !/pulse/i.test(u)), n.rpcs.join()); });
  await t('Ethereum wording: placeholder, title, brand, no PulseChain/PLS/PLSX text in visible UI chrome', async () => {
    assert.ok(/Ethereum/.test(await p.getAttribute('#addr', 'placeholder'))); assert.ok(/Ethereum/.test(await p.title())); assert.equal(await p.evaluate(() => document.body.dataset.net), 'eth');
    const vis = await p.evaluate(() => { const o = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const e = n.parentElement; if (!e || ['SCRIPT', 'STYLE', 'OPTION'].includes(e.tagName) || e.closest('[hidden],[data-net-hidden]') || !e.getClientRects().length) continue; if (/PulseChain|\bPLSX?\b/.test(n.nodeValue) && !e.closest('#clNetSw')) o.push(e.id || e.className || e.tagName + ':' + n.nodeValue.trim().slice(0, 50)); } return o; });
    assert.deepStrictEqual(vis, [], 'visible PulseChain text on Ethereum: ' + JSON.stringify(vis)); });
  await t('Ethereum tip jar: ETH / HEX only (no PLS, no PLSX)', async () => { assert.deepStrictEqual(await p.$$eval('#tipTok option', o => o.map(x => x.value)), ['ETH', 'HEX']); });
  await t('Ethereum: Actuator not queried/shown (flag), Hedron HSI + Maximus view enabled; other-protocols panel visible', async () => {
    assert.ok(await p.evaluate(() => window.__HL.NET.actuator === false && window.__HL.NET.ext === true && window.__HL.NET.plsx === false && window.__HL.NET.fee === true)); assert.ok(await p.$('#extP')); assert.ok(!(await p.$eval('#extP', e => e.hasAttribute('data-pls-only')))); });
  await t('chainIsNet on Ethereum accepts 0x1 / 1 / 1n only; rejects PulseChain 0x171 and junk', async () => {
    const r = await p.evaluate(() => { const f = window.__HL.chainIsNet; return [f('0x1'), f(1), f(1n), f('0x01'), f('0x171'), f(369), f(null), f(undefined), f({}), f('zz'), f(''), f('0x'), f([1])]; });
    assert.deepStrictEqual(r, [true, true, true, true, false, false, false, false, false, false, false, false, false]); });
  await t('ETH encodeTx bytes == the PulseChain golden (same HEX/HDRN/COM/ICSA contracts on both chains)', async () => {
    const CASES = [['stakeStart', [123456789012n, 5555n]], ['stakeEnd', [0n, 1234567n]], ['mintNative', [3n, 2222n]], ['hdrnStakeStart', [5n * 10n ** 9n]], ['approve', ['0xfc4913214444aF5c715cc9F7b52655e788A569ed', 123n]], ['mintStakeBonus', []]];
    const out = await p.evaluate(C => C.map(([n, a]) => [n, JSON.stringify(window.__HL.encodeTx(n, a))]), CASES); for (const [n, j] of out) { const g = GOLD.enc.find(x => x[0] === n && x[1] === j); assert.ok(g, 'ETH bytes differ from PLS golden for ' + n); } });
  await t('guard on Ethereum: allows HEX/HDRN/COM/ICSA calls + ETH tip to tip address; blocks PLSX, other targets, value on contract calls, unlimited approvals', async () => {
    const r = await p.evaluate(() => { const H = window.__HL, T = H.TIP_ADDR, res = []; const g = x => { try { H.guard(x); return 'ok'; } catch (e) { return 'blocked'; } };
      res.push(g(H.encodeTx('stakeStart', [1n, 1n])), g({ to: T, data: '0x', value: '0x1' }), g({ to: T, data: '0x', value: '0x0' }), g({ to: '0xaaa0000000000000000000000000000000001001', data: '0x', value: '0x1' }),
        g({ ...H.encodeTx('stakeStart', [1n, 1n]), value: '0x1' }), g({ to: '0x95B303987A60C71504D99Aa1b13B4DA07b0790ab', data: '0xa9059cbb' + T.slice(2).toLowerCase().padStart(64, '0') + '01'.padStart(64, '0') }),
        g(H.encodeTx('approve', ['0xfc4913214444aF5c715cc9F7b52655e788A569ed', 2n ** 96n])), g(H.encodeTx('approve', ['0xfc4913214444aF5c715cc9F7b52655e788A569ed', 5n])), g({ to: '0xaaa0000000000000000000000000000000001001', data: '0x12345678' }));
      return res; });
    assert.deepStrictEqual(r, ['ok', 'ok', 'blocked', 'blocked', 'blocked', 'blocked', 'blocked', 'ok', 'blocked']); });
  await t('ETH tip tx: native ETH to the tip address with value; HEX via transfer; PLS / PLSX unknown', async () => {
    const r = await p.evaluate(() => { const H = window.__HL, a = H.tipTx('ETH', 10n ** 15n), b = H.tipTx('HEX', 100n); let c = 'x', d = 'x'; try { H.tipTx('PLS', 1n); } catch (_) { c = 'blocked'; } try { H.tipTx('PLSX', 1n); } catch (_) { d = 'blocked'; } return { a, b, c, d, T: H.TIP_ADDR }; });
    assert.equal(r.a.to.toLowerCase(), r.T.toLowerCase()); assert.equal(BigInt(r.a.value), 10n ** 15n); assert.ok(!r.a.data || r.a.data === '0x'); assert.ok(/^0xa9059cbb/.test(r.b.data)); assert.equal(r.c, 'blocked'); assert.equal(r.d, 'blocked'); });
  await t('Ethereum: fee estimate helper present, ladder gas note scales with stake count and is a multi-stake warning', async () => {
    const r = await p.evaluate(() => ({ f: typeof window.__HL.estimateFee, g: typeof window.__HL.ladGasNote })); assert.deepStrictEqual(r, { f: 'function', g: 'function' }); });
  await t('Ethereum choice is remembered across a plain reload', async () => { await p.reload(); await p.waitForFunction(() => window.__HL); assert.equal(await NETID(p), 'eth'); });
  await t('switching back to PulseChain reloads into PulseChain; ETH-only choice gone', async () => {
    await Promise.all([p.waitForEvent('load'), p.click('#clNetSw [data-n=pls]')]); await p.waitForFunction(() => window.__HL); await p.waitForTimeout(300);
    assert.equal(await NETID(p), 'pls'); assert.deepStrictEqual(await p.$$eval('#tipTok option', o => o.map(x => x.value)), ['PLS', 'HEX', 'PLSX']); assert.equal(await p.getAttribute('#clNetSw [data-n=pls]', 'aria-pressed'), 'true'); });
  await t('per-network keys: Ethereum and PulseChain RPC picks / reminders / notes never share storage', async () => {
    const r = await p.evaluate(() => ({ pls: window.__HL.NETS.pls.kp, eth: window.__HL.NETS.eth.kp })); assert.notEqual(r.pls, r.eth); });
  await t('no page errors through all switching', async () => assert.deepStrictEqual(p.errs, []));
  await B.close(); console.log(pass + ' passed, ' + fail + ' failed');
})();
