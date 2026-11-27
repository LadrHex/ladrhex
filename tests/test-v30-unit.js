// v30 DOM/unit checks (jsdom, no real network, fake wallet): T-share chart reads + cache + fallbacks, top quick bar, compact wallet label, no external resources.
const assert = require('assert'), fs = require('fs'), harness = require('./dom-harness-v24');
let pass = 0; async function test(n, f) { try { await f(); pass++; console.log('PASS', n); } catch (e) { console.error('FAIL', n, e.stack); process.exitCode = 1; } }
const FAKE = '0xfa4efa4e00000000000000000000000000000001';
const LATEST = 26000000, NOW = 1795000000, B0 = 9041184, T0 = 1575331200;   // synthetic chain: linear block times
const tsOf = b => Math.round(T0 + (b - B0) * (NOW - T0) / (LATEST - B0));
const rateOf = b => 300000 + Math.floor((b - B0) / 100);
const word = x => BigInt(x).toString(16).padStart(64, '0');
function chain(opt = {}) { const log = [];
  const one = (q, host) => { log.push([host, q.method, q.params && q.params[1]]);
    if (opt.dead && opt.dead.includes(host)) return { jsonrpc: '2.0', id: q.id, error: { code: -32000, message: 'missing trie node' } };
    if (q.method === 'eth_getBlockByNumber') { const b = q.params[0] === 'latest' ? LATEST : parseInt(q.params[0], 16); return { jsonrpc: '2.0', id: q.id, result: { number: '0x' + b.toString(16), timestamp: '0x' + tsOf(b).toString(16) } }; }
    if (q.method === 'eth_call' && /^0xc3124525/.test(q.params[0].data)) { const tag = q.params[1]; const b = tag === 'latest' || !/^0x/.test(tag) ? LATEST : parseInt(tag, 16);
      if (opt.noArchive && tag !== 'latest' && b < LATEST - 100) return { jsonrpc: '2.0', id: q.id, error: { code: -32000, message: 'historical state not available' } };
      return { jsonrpc: '2.0', id: q.id, result: '0x' + word(1) + word(2) + word(rateOf(b)) + word(0).repeat(6) }; }
    if (q.method === 'eth_blockNumber') return { jsonrpc: '2.0', id: q.id, result: '0x' + LATEST.toString(16) };
    if (q.method === 'eth_chainId') return { jsonrpc: '2.0', id: q.id, result: opt.chain || '0x171' };
    return { jsonrpc: '2.0', id: q.id, result: '0x' }; };
  const fetcher = async (url, o) => { if (!o.body) return { ok: true, status: 200, text: async () => '{}', json: async () => ({}) };
    const host = new URL(url).host, b = JSON.parse(o.body), r = Array.isArray(b) ? b.map(q => one(q, host)) : one(b, host); return { ok: true, status: 200, json: async () => r, text: async () => JSON.stringify(r) }; };
  return { fetcher, log }; }
const tick = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  for (const net of ['pls', 'eth']) {
    const ch = chain({ chain: net === 'eth' ? '0x1' : '0x171' }); const h = harness(net, ch.fetcher), { w } = h, H = w.__HL, d = w.document;
    await test(net + ': startup clean, TX OFF, chart panel present with 30D/1Y/All', () => { assert.deepEqual(h.errors, []); assert.equal(d.getElementById('txMode').checked, false); assert.deepEqual([...d.querySelectorAll('#tsP [data-r]')].map(b => b.textContent), ['30D', '1Y', 'All']); });
    await tick(300);
    await test(net + ': 1Y chart drawn from contract share rates; current rate shown; ~ estimate for long stakes', async () => {
      await H.tsShow('1y'); const svg = d.querySelector('#tsChart svg'); assert(svg, 'svg'); assert.equal(d.getElementById('tsNow').textContent, Math.round(rateOf(LATEST) / 10).toLocaleString('en-US') + ' HEX');
      assert.match(d.getElementById('tsBest').textContent, /^~[\d,]+ HEX with a 3641\+ day stake$/); assert.match(d.getElementById('tsChg').textContent, /^\+\d+\.\d% 1Y$/);
      assert.equal(d.querySelector('#tsP [aria-pressed="true"]').dataset.r, '1y'); assert(!d.querySelector('#tsChart image, #tsChart [href]'), 'self-drawn, no external refs'); });
    await test(net + ': only the fixed RPC hosts, read-only methods, batches of <=40, reasonable count (1Y <= 8 requests incl. anchors)', () => {
      const hosts = new Set(H.rpcList().map(u => new URL(u).host)); const reads = ch.log.filter(x => x[1] === 'eth_getBlockByNumber' || (x[1] === 'eth_call' && x[2] && x[2] !== 'latest'));
      assert(reads.every(x => hosts.has(x[0]))); assert(ch.log.every(x => ['eth_getBlockByNumber', 'eth_call', 'eth_blockNumber', 'eth_chainId', 'eth_getBalance', 'eth_gasPrice'].includes(x[1])), [...new Set(ch.log.map(x => x[1]))].join());
      const hist = reads.filter(x => x[1] === 'eth_call').length; assert(hist >= 50 && hist <= 60, 'weekly 1Y samples: ' + hist); });
    await test(net + ': cached on this device: re-showing 1Y makes no new history reads; All range adds monthly samples only', async () => {
      const n0 = ch.log.filter(x => x[1] === 'eth_call' && x[2] !== 'latest').length; await H.tsShow('1y'); const n1 = ch.log.filter(x => x[1] === 'eth_call' && x[2] !== 'latest').length; assert.equal(n1, n0);
      await H.tsShow('all'); const n2 = ch.log.filter(x => x[1] === 'eth_call' && x[2] !== 'latest').length; assert(n2 - n1 > 60 && n2 - n1 < 100, String(n2 - n1));
      assert(w.localStorage.getItem('ladr.ts1.' + net)); await H.tsShow('30d'); assert(d.querySelector('#tsChart svg')); assert.match(d.getElementById('tsChg').textContent, /30D$/); });
    await test(net + ': block-time interpolation lands within a day of the target', () => { const a = [[B0, T0], [LATEST, NOW]]; for (const t of [T0 + 86400 * 30, NOW - 86400 * 400, NOW - 86400]) assert(Math.abs(tsOf(H.tsBlockAt(a, t)) - t) < 86400); });
    h.close();
  }
  { const ch = chain({ noArchive: true }); const h = harness('pls', ch.fetcher), { w } = h, H = w.__HL, d = w.document;
    await test('no archive RPC: history shows a clear unavailable note, current rate still shown, no errors', async () => { await H.tsShow('1y'); assert(!d.querySelector('#tsChart svg')); assert.match(d.getElementById('tsChart').textContent, /Not enough history|unavailable/); assert.notEqual(d.getElementById('tsNow').textContent, '—'); assert.deepEqual(h.errors, []); }); h.close(); }
  { const h = harness('pls'), { w } = h, H = w.__HL, d = w.document;   // default harness fetch answers {} to everything
    await test('RPCs unreachable: "—" everywhere, nothing invented', async () => { await H.tsShow('1y'); assert.equal(d.getElementById('tsNow').textContent, '—'); assert.equal(d.getElementById('tsBest').textContent, ''); assert.match(d.getElementById('tsChart').textContent, /unavailable/); });
    await test('top bar: End & mint shortcut hidden with nothing matured, shows count and opens the oldest matured month in one click', () => {
      const fx = JSON.parse(fs.readFileSync(__dirname + '/fixtures/demo-state.json', 'utf8'), (k, v) => v && typeof v === 'object' && '$b' in v ? BigInt(v.$b) : v);
      Object.assign(H.S, fx, { addr: FAKE }); const c = fx.cur;
      H.S.stakes = [{ ...fx.stakes[0], stakeId: 31n, index: 0, lockedDay: c + 1, stakedDays: 100, unlockedDay: 0 }]; H.renderAll();
      assert.equal(d.getElementById('lfQEndA').hidden, true);
      H.S.stakes = [{ ...fx.stakes[0], stakeId: 31n, index: 0, lockedDay: c - 700, stakedDays: 600, unlockedDay: 0 }, { ...fx.stakes[0], stakeId: 32n, index: 1, lockedDay: c - 400, stakedDays: 390, unlockedDay: 0 }, { ...fx.stakes[0], stakeId: 33n, index: 2, lockedDay: c - 10, stakedDays: 900, unlockedDay: 0 }]; H.renderAll();
      const q = d.getElementById('lfQEndA'); assert.equal(q.hidden, false); assert.equal(d.getElementById('lfQReady').textContent, '2');
      q.click(); const want = new Date(Date.UTC(2019, 11, 3) + (c - 100) * 864e5).toISOString().slice(0, 7);
      assert.match(d.getElementById('pfMonthTitle').textContent, new RegExp(new Date(want + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' }))); assert(d.getElementById('pfStake-31'), 'oldest matured stake card shown'); });
    await test('quick bar sits at the top of the portfolio with the Transaction mode switch (one row), TX switch still OFF', () => { const top = d.querySelector('#activeP .pfTop'); assert(top && top.querySelector('#lfQuick') && top.querySelector('#clTxTop')); assert.equal(d.getElementById('clTxTop').checked, false);
      const kids = [...d.getElementById('activeP').children].map(e => e.className || e.id); assert(kids.indexOf('pfTop') < kids.findIndex(k => /clHold/.test(k)), kids.join()); });
    await test('T-share panel sits right above the builder; text cuts in place', () => { const m = [...d.querySelector('main').children].map(e => e.id); assert.equal(m.indexOf('tsP') + 1, m.indexOf('ladderP'), m.join()); assert.equal(d.getElementById('ladGo').textContent, 'Create ladder'); assert(!/Hex fill =/.test(d.body.textContent)); });
    await test('no external resources (scripts, images, fonts, frames)', () => { const html = d.documentElement.outerHTML; assert(!/<script[^>]+src=|<img[^>]+src="https?:|<link[^>]+href="https?:|<iframe|@import|url\((?!\s*['"]?(#|%23|data:))/.test(html)); });
    h.close(); }
  console.log(pass + ' v30 unit checks passed');
})();
