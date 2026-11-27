// PulseChain tx-bytes identity. Golden file = produced by the pre-Ethereum (v15, bf30a7aa741f31a9) build. Mode: `node test-pls-bytes.js` compares; `GEN=1 node ... <html>` writes golden.
const { chromium } = require('playwright-core'); const fs = require('fs'); const path = require('path');
const FILE = process.env.APP || path.join(__dirname, '..', 'dist', 'index.html'), GOLD = path.join(__dirname, 'fixtures', 'pls-bytes-golden.json');
const A1 = '0xaaa0000000000000000000000000000000001001', A2 = '0x7d3a000000000000000000000000000000008a10';
const CASES = [['stakeStart', [123456789012n, 5555n]], ['stakeStart', [1n, 1n]], ['stakeEnd', [0n, 1234567n]], ['stakeEnd', [17n, 99n]], ['mintNative', [3n, 2222n]],
  ['mintStartBonus', [1n, 2n, true, A1, 3n]], ['mintStartBonus', [1n, 2n, false, A2, 3n]], ['mintEndBonus', [4n, 5n, A1, 6n]],
  ['mintStartBonusBatch', [[{ idx: 1n, id: 2n, amt: 3n }, { idx: 4n, id: 5n, amt: 6n }], A1]], ['mintEndBonusBatch', [[{ idx: 9n, id: 8n, amt: 7n }], A2]],
  ['mintStakeBonus', []], ['withdrawStakedCodeak', [10n ** 18n]], ['approve', ['0xfc4913214444aF5c715cc9F7b52655e788A569ed', 123n]], ['approve', ['0xfc4913214444aF5c715cc9F7b52655e788A569ed', 0n]],
  ['hdrnStakeStart', [5n * 10n ** 9n]], ['hdrnStakeAddCapital', [77n]], ['hdrnStakeEnd', []]];
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined), headless: true, args: ['--no-sandbox'] }); const p = await b.newPage();
  await p.route('**/*', r => /^file:/.test(r.request().url()) ? r.continue() : r.fulfill({ status: 200, body: '{}', contentType: 'application/json' }));
  await p.goto('file://' + FILE);
  const out = await p.evaluate(({ CASES, A1 }) => { const H = window.__HL, o = { enc: [], tip: [], guard: [] };
    for (const [n, a] of CASES) o.enc.push([n, JSON.stringify(H.encodeTx(n, a))]);
    for (const [t, v] of [['PLS', 10n ** 18n], ['HEX', 12345678n], ['PLSX', 10n ** 20n]]) o.tip.push([t, JSON.stringify(H.tipTx(t, v))]);
    const T = H.TIP_ADDR; const tries = [{ to: T, data: '0x', value: '0x1' }, { to: T, data: '0x', value: '0x0' }, { to: A1, data: '0x', value: '0x1' }, H.encodeTx('stakeStart', [1n, 1n]), { ...H.encodeTx('stakeStart', [1n, 1n]), value: '0x1' },
      { to: '0x95B303987A60C71504D99Aa1b13B4DA07b0790ab', data: '0xa9059cbb' + T.slice(2).toLowerCase().padStart(64, '0') + '01'.padStart(64, '0') }, { to: '0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39', data: '0xa9059cbb' + A1.slice(2).padStart(64, '0') + '01'.padStart(64, '0') },
      { to: A1, data: '0x12345678' }];
    for (const t of tries) { let r; try { H.guard(t); r = 'ok'; } catch (e) { r = String(e.message); } o.guard.push([JSON.stringify(t), r]); }
    return o; }, { CASES, A1 });
  await b.close();
  if (process.env.GEN) { fs.mkdirSync(__dirname + '/fixtures', { recursive: true }); fs.writeFileSync(GOLD, JSON.stringify(out, null, 1)); console.log('golden written', out.enc.length, out.tip.length, out.guard.length); return; }
  const g = JSON.parse(fs.readFileSync(GOLD)); let f = 0, n = 0; const ok = (k, c) => { n++; if (!c) { f++; console.log('FAIL', k); } };
  for (const s of ['enc', 'tip', 'guard']) { ok(s + ' count', g[s].length === out[s].length); g[s].forEach((x, i) => ok(s + '#' + i + ' ' + x[0].slice(0, 40), JSON.stringify(x) === JSON.stringify(out[s][i]))); }
  console.log(`${n - f} passed, ${f} failed`); process.exit(f ? 1 : 0);
})();
