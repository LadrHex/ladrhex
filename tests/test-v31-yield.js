// v31 potential yield: projections vs independent HEX shares() (same audited length-bonus formulae) + DOM checks with a FAKE wallet (jsdom, no network, no real wallet).
const assert = require('assert'), fs = require('fs'), cp = require('child_process'), harness = require('./dom-harness-v24');
let pass = 0; async function test(n, f) { try { await f(); pass++; console.log('PASS', n); } catch (e) { console.error('FAIL', n, e.stack); process.exitCode = 1; } }
const FAKE = '0xfa4efa4e00000000000000000000000000000001', T = 10n ** 12n, HX = 10n ** 8n;
const uniform = (perT, n = 30) => ({ days: Array.from({ length: n }, () => ({ payout: BigInt(Math.round(perT * 1e4)) * 10n ** 4n * HX / 10n ** 4n, shares: 10n ** 4n * T })), through: 2530 });   // perT HEX per T-share each day
const hexN = h => Number(h) / 1e8;
(async () => {
  const h = harness('pls'), { w } = h, H = w.__HL, d = w.document;
  // audit_output.txt (7 Nov 2026): shares + interest at avg30 for the audited share rates
  // display truncates (floors) like HEX does; ±0.00005 HEX/T-share = rounding of the printed avg30
  const AUD = [['PLS', 476008n, 1.7609, 10000, 5555, 0.630243, 6164.9], ['PLS', 476008n, 1.7609, 750000, 30, 16.014973, 846.0],
               ['ETH', 481975n, 1.7707, 10000, 5555, 0.622440, 6122.3], ['ETH', 481975n, 1.7707, 750000, 30, 15.816703, 840.2]];
  for (const [c, sr, a30, hex, days, shT, intr] of AUD) await test(`audit ${c} ${hex.toLocaleString()} HEX x ${days}d: shares ${shT} T, interest ~${intr} HEX (audit_output.txt)`, () => {
    const y = H.rungYield(BigInt(hex) * HX, days, sr, uniform(a30)); assert(y);
    assert(Math.abs(Number(y.shares) / 1e12 - shT) < 5e-7, 'shares ' + Number(y.shares) / 1e12); assert(Math.abs(hexN(y.gain) - intr) <= shT * days * 0.00005 + 0.06, 'interest ' + hexN(y.gain) + ' (audit avg30 printed to 4 dp)'); assert.equal(y.out, BigInt(hex) * HX + y.gain); });
  await test('breakeven_output.txt: 10k HEX x 365d at payout7 1.6379254282 HEX/T-share (PLS) = 150.715 HEX', () => {
    const y = H.rungYield(10000n * HX, 365, 476008n, { days: Array.from({ length: 7 }, () => ({ payout: 16379254282118463n * 10n ** 8n, shares: 10n ** 28n })) });   // exactly 1.6379254282118463 HEX per T-share
    assert(Math.abs(hexN(y.gain) - 150.71497) < 0.01, hexN(y.gain)); });
  // Independent cross-check: same HEX length-bonus / bigger-pays-better formulae (public, audited).
  const days = Array.from({ length: 30 }, (_, i) => ({ payout: 6750721300000000n + BigInt(i * 813370001234567 % 900000000000000), shares: 42064678000000000000n - BigInt(i) * 1234567891234567n }));
  const cases = [[1, 1], [100, 30], [5000, 180], [12345, 364], [1000000, 365], [250000000, 3641], [10000, 5555], [77777, 2222]];
  const py = JSON.parse(cp.execFileSync('python3', ['-c', `
import json,sys
LPB=364*100//20; LPB_MAX=LPB*200//100; BPBMAX=150*10**6*10**8; BPB=BPBMAX*100//10
def shares(hex_,days,sr):
  h=hex_*10**8; ext=0 if days<=1 else (days-1 if days<=LPB_MAX else LPB_MAX)
  ch=min(h,BPBMAX); b=h*(ext*BPB+ch*LPB)//(LPB*BPB)
  return (h+b)*10**5//sr, b
D=[(int(p),int(q)) for p,q in json.loads(sys.argv[1])]; out=[]
for H_,dd in json.loads(sys.argv[2]):
  sh,b=shares(H_,dd,${476008})
  ppt=[p*10**12/s/1e8 for p,s in D]
  out.append([str(sh), sh/1e12*sum(ppt)/len(ppt)*dd])
print(json.dumps(out))`, JSON.stringify(days.map(x => [String(x.payout), String(x.shares)])), JSON.stringify(cases)]).toString());
  await test('projection matches independent shares() exactly and interest within 1e-6 relative (8 cases, 1d..5555d, 1..250M HEX)', () => {
    cases.forEach(([hex, dd], i) => { const hearts = BigInt(Math.round(hex * 1e8)); if (Number.isInteger(hex) === false) { /* audit uses int(hex*1e8) too */ }
      const y = H.rungYield(hearts, dd, 476008n, { days }); assert(y, 'case ' + i);
      assert.equal(String(y.shares), py[i][0], `shares ${hex}x${dd}`); const g = hexN(y.gain); assert(Math.abs(g - py[i][1]) <= Math.max(1e-6 * py[i][1], 1e-8 * dd + 1e-7 * 30), `interest ${hex}x${dd}: ${g} vs ${py[i][1]}`); }); });
  await test('ladder sum = sum of rungs; APR = gain / HEX-years (simple, not compounding)', () => {
    const rec = uniform(1.7609), L = [{ hearts: 10000n * HX, days: 5555 }, { hearts: 750000n * HX, days: 30 }], t = H.ladYieldSum(L, 476008n, rec);
    const g = L.map(x => H.rungYield(x.hearts, x.days, 476008n, rec).gain); assert.equal(t.gain, g[0] + g[1]); assert.equal(t.hin, 760000n * HX); assert.equal(t.out, t.hin + t.gain);
    const apr = hexN(t.gain) / (10000 * 5555 / 365 + 750000 * 30 / 365) * 100; assert(Math.abs(t.apr - apr) < 1e-3, t.apr + ' vs ' + apr); });
  await test('no data -> null (shown as —): no sample, <7 days, zero shares, no share rate, 0 HEX', () => {
    assert.equal(H.rungYield(HX, 10, 476008n, null), null); assert.equal(H.rungYield(HX, 10, 476008n, uniform(1.7, 6)), null);
    assert.equal(H.rungYield(HX, 10, 476008n, { days: [...uniform(1.7, 9).days, { payout: 1n, shares: 0n }] }), null); assert.equal(H.rungYield(HX, 10, null, uniform(1.7)), null); assert.equal(H.rungYield(0n, 10, 476008n, uniform(1.7)), null);
    assert.equal(H.ladYieldSum([{ hearts: HX, days: 10 }], 476008n, null), null); });
  // DOM: builder rows + summary
  const fx = JSON.parse(fs.readFileSync(__dirname + '/fixtures/demo-state.json', 'utf8'), (k, v) => v && typeof v === 'object' && '$b' in v ? BigInt(v.$b) : v);
  Object.assign(H.S, fx, { addr: FAKE, gsr: 476008n, hexRecentAll: uniform(1.7609) }); H.S.bal = { ...H.S.bal, HEX: 10n ** 7n * HX }; H.renderAll();
  const rows = () => [...d.querySelectorAll('#ladRows .lrow')], set = (r, a, dd) => { r.querySelector('.la').value = a; r.querySelector('.ld').value = dd; r.querySelector('.la').dispatchEvent(new w.Event('input', { bubbles: true })); };
  await test('builder: each rung shows "~X HEX at end · ~Y%/y" next to free coins; summary HEX in → ~out · +~gain · ~APR + one tip', () => {
    d.getElementById('ladN').value = '2'; d.getElementById('ladN').dispatchEvent(new w.Event('change', { bubbles: true }));
    const rs = rows(); assert(rs.length >= 2, 'rows ' + rs.length);
    rs.forEach((r, i) => set(r, i ? '750000' : '10000', i ? '30' : '5555'));
    const y0 = rs[0].querySelector('.lyld').textContent; assert.match(y0, /^~16,16[45] HEX at end · ~4\.\d\d%\/y$/, y0);
    assert.match(rs[1].querySelector('.lyld').textContent, /^~750,84\d HEX at end · ~1\.37%\/y$/, rs[1].querySelector('.lyld').textContent);
    assert.match(rs[0].querySelector('.lfree').textContent, /^~.* COM · ~.* HDRN$/);
    const s = d.getElementById('ladYld').textContent; console.log('   summary:', s.replace(/\?.*$/, '').trim()); assert.match(s, /^Potential yield 760,000 HEX in → ~767,0\d\d HEX out · \+~7,0\d\d HEX · ~\d\.\d\d% APR/);
    assert.equal(d.querySelectorAll('#ladYld details.lfTip').length, 1); assert.match(d.querySelector('#ladYld .lfTipB').textContent, /no compounding.*Not guaranteed/); });
  await test('updates live when an amount changes; — when data missing or a rung is invalid', () => {
    const r = rows()[0]; set(r, '20000', '5555'); assert.match(r.querySelector('.lyld').textContent, /^~32,3[23]\d HEX at end/);
    assert.match(d.getElementById('ladYld').textContent, /^Potential yield 770,000 HEX in/);
    set(r, '20000', '9999'); assert.equal(r.querySelector('.lyld').textContent, '— HEX at end'); assert.match(d.getElementById('ladYld').textContent, /— HEX in → — HEX out · — · — APR/);
    set(r, '20000', '5555'); H.S.hexRecentAll = null; set(r, '20000', '5555'); assert.equal(r.querySelector('.lyld').textContent, '— HEX at end'); assert.match(d.getElementById('ladYld').textContent, /770,000 HEX in → — HEX out · — · — APR/);
    H.S.hexRecentAll = uniform(1.7609); set(r, '10000', '5555'); });
  await test('TX mode still OFF, Create ladder gating unchanged (no errors)', () => { assert.equal(d.getElementById('txMode').checked, false); assert.deepEqual(h.errors, []); });
  await test('Fill The Gap: each added rung shows → ~X HEX; summary covers only the added rungs', async () => {
    const gd = d.getElementById('lfGapD'); if (gd) gd.open = true; d.getElementById('ladderP').hidden = false; w.__LF.refresh();
    const tot = d.getElementById('lfGapTotal'); tot.value = '120000'; tot.dispatchEvent(new w.Event('input', { bubbles: true })); d.getElementById('lfGapGo').click(); await new Promise(r => setTimeout(r, 50));
    const li = [...d.querySelectorAll('#lfGapOut .lfGRung')]; assert(li.length > 0, 'rungs');
    const S = H.S; let sumIn = 0n; const added = li.map(x => { const days = +x.querySelector('.lfGDays').textContent.split(' ')[0].replace(/,/g, ''), hearts = BigInt(Math.round(Number(x.querySelector('.lfGAmt').textContent.replace(/[ ,HEX]/g, '')) * 1e8)); sumIn += hearts; return { days, hearts, yt: x.querySelector('.lfGYld').textContent }; });
    assert.equal(sumIn, 120000n * HX); added.forEach(a => { const y = H.rungYield(a.hearts, a.days, S.gsr, S.hexRecentAll); assert.equal(a.yt, '→ ~' + H.yHex(y.out) + ' HEX'); });
    const t = H.ladYieldSum(added, S.gsr, S.hexRecentAll), s = d.getElementById('lfGYSum').textContent; console.log('   gap summary:', s.replace(/\?.*$/, '').trim(), `(${added.length} rungs)`);
    assert(s.startsWith(`Potential yield: 120,000 HEX in → ~${H.yHex(t.out)} HEX out · +~${H.yHex(t.gain)} HEX · ${H.yApr(t.apr)} APR`), s); assert.deepEqual(h.errors, []); });
  h.close(); console.log(`${pass} v31 yield checks passed`);
})();
