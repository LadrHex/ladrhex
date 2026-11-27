// v29 golden: COM mintGoodAccountingBonus encode + guard (fake wallets only). Original 31 vectors stay in test-pls-bytes.js unchanged.
// `GEN=1 node test-pls-bytes-v29.js` writes fixtures/pls-bytes-golden-v29.json; expected calldata is ALSO checked against `cast calldata` (independent encoder).
const { chromium } = require('playwright-core'); const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process');
const FILE = process.env.APP || path.join(__dirname, '..', 'dist', 'index.html'), GOLD = path.join(__dirname, 'fixtures', 'pls-bytes-golden-v29.json');
const F1 = '0xfa4efa4e00000000000000000000000000000001', F2 = '0xfa4efa4e00000000000000000000000000000002', COM = '0x5A9780Bfe63f3ec57f01b087cD65BD656C9034A8';
const CASES = [[F1, 0n, 1n], [F1, 17n, 1234567n], [F1, 2n ** 40n - 1n, 2n ** 40n - 1n]];
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME || (fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined), headless: true, args: ['--no-sandbox'] }); const p = await b.newPage();
  await p.route('**/*', r => /^file:/.test(r.request().url()) ? r.continue() : r.fulfill({ status: 200, body: '{}', contentType: 'application/json' }));
  await p.goto('file://' + FILE);
  const out = await p.evaluate(({ CASES, F1, F2, COM }) => { const H = window.__HL, o = { enc: [], guard: [] };
    const g = t => { try { H.guard(t); return 'ok'; } catch (e) { return String(e.message); } };
    H.S.addr = ''; o.guard.push(['no address loaded', g(H.encodeTx('mintGoodAccountingBonus', CASES[0]))]);
    H.S.addr = F1;
    for (const a of CASES) { const t = H.encodeTx('mintGoodAccountingBonus', a); o.enc.push([a.map(String).join(','), JSON.stringify(t)]); o.guard.push(['own ' + a.map(String).join(','), g(t)]); }
    const t0 = H.encodeTx('mintGoodAccountingBonus', CASES[1]);
    o.guard.push(['other owner', g(H.encodeTx('mintGoodAccountingBonus', [F2, 1n, 2n]))]);
    o.guard.push(['value>0', g({ ...t0, value: '0x1' })]);
    o.guard.push(['wrong contract', g({ ...t0, to: '0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39' })]);
    o.guard.push(['short data', g({ ...t0, data: t0.data.slice(0, -64) })]);
    o.guard.push(['extra data', g({ ...t0, data: t0.data + '00'.repeat(32) })]);
    o.guard.push(['to COM ok', String(t0.to.toLowerCase() === COM.toLowerCase())]);
    return o; }, { CASES: CASES.map(c => c), F1, F2, COM });
  await b.close();
  let f = 0, n = 0; const ok = (k, c) => { n++; if (!c) { f++; console.log('FAIL', k); } };
  // independent check against foundry's encoder
  CASES.forEach((c, i) => { const CAST = process.env.CAST || (fs.existsSync('/workspace/foundry/cast') ? '/workspace/foundry/cast' : 'cast');
    const exp = execFileSync(CAST, ['calldata', 'mintGoodAccountingBonus(address,uint256,uint256)', ...c.map(String)]).toString().trim();
    ok('cast calldata #' + i, JSON.parse(out.enc[i][1]).data.toLowerCase() === exp.toLowerCase()); });
  ok('guard: own stake ok', out.guard.filter(x => x[0].startsWith('own ')).every(x => x[1] === 'ok'));
  ok('guard: blocked without address', /Blocked/.test(out.guard[0][1]));
  for (const k of ['other owner', 'value>0', 'wrong contract', 'short data', 'extra data']) ok('guard blocks ' + k, out.guard.find(x => x[0] === k)[1] !== 'ok');
  if (process.env.GEN) { fs.writeFileSync(GOLD, JSON.stringify(out, null, 1)); console.log('golden v29 written'); }
  const gd = JSON.parse(fs.readFileSync(GOLD));
  for (const s of ['enc', 'guard']) { ok(s + ' count', gd[s].length === out[s].length); gd[s].forEach((x, i) => ok(s + '#' + i + ' ' + x[0], JSON.stringify(x) === JSON.stringify(out[s][i]))); }
  console.log(`${n - f} passed, ${f} failed`); console.log(JSON.stringify(out.guard)); process.exit(f ? 1 : 0);
})();
