// v29 DOM/unit checks (jsdom, no network, fake wallet). Free coins per rung vs the fork-verified table (tests/fixtures/percoin.txt),
// dust stakes get no COM end-bonus offer, GA/start-bonus eligibility, checklist text, ladder shows "~" / "—", 364-vs-365 cliff pill.
const assert = require('assert'), fs = require('fs'), harness = require('./dom-harness-v24');
let pass = 0; async function test(n, f) { try { await f(); pass++; console.log('PASS', n); } catch (e) { console.error('FAIL', n, e.stack); process.exitCode = 1; } }
const FAKE = '0xfa4efa4e00000000000000000000000000000001';
const table = {}; let cur;
for (const l of fs.readFileSync(require('path').join(__dirname, 'fixtures', 'percoin.txt'), 'utf8').split('\n')) {
  const m = l.match(/share rate (\d+)/); if (m) { cur = m[1]; table[cur] = []; continue; }
  const r = l.split('|').map(x => x.trim()); if (/^\d+$/.test(r[0] || '')) table[cur].push({ days: +r[0], com: BigInt(r[2].replace(/,/g, '')), hdrn: BigInt(r[3].replace(/,/g, '')) });
}
(async () => {
  const h = harness('pls'), { w } = h, H = w.__HL, d = w.document;
  await test('startup clean, TX mode OFF', () => { assert.deepEqual(h.errors, []); assert.equal(d.getElementById('txMode').checked, false); });
  await test('rungCoins = fork-verified COM/HDRN for 1M HEX on both share rates (20 rows, whole units)', () => {
    let n = 0; for (const [sr, rows] of Object.entries(table)) for (const r of rows) { const c = H.rungCoins(10n ** 14n, r.days, BigInt(sr));
      const rnd = (v, dp) => (v + 10n ** dp / 2n) / 10n ** dp; assert(c.com / 10n ** 12n - r.com <= 1n && r.com - c.com / 10n ** 12n <= 1n, `COM ${sr} ${r.days}d`); assert.equal(rnd(c.hdrn, 9n), r.hdrn, `HDRN ${sr} ${r.days}d got ${c.hdrn} com ${c.com}`); n++; }
    assert.equal(n, 20); });
  await test('rungCoins unavailable → null (no share rate, zero, bad days, zero share rate)', () => {
    for (const a of [[10n ** 14n, 365, null], [0n, 365, 477781n], [10n ** 14n, 0, 477781n], [10n ** 14n, 5556, 477781n], [10n ** 14n, 365, 0n]]) assert.equal(H.rungCoins(...a), null); });
  await test('dust stake: under 10,000 shares → no COM end-bonus offer, no start, no GA', () => {
    H.S.cur = 2000; const s = { stakeId: 9n, index: 0, hearts: 10n ** 8n, shares: 9999n, lockedDay: 1000, stakedDays: 400, unlockedDay: 0, startPay: 0n, endPay: 0n, maxPay: 5n, origRate: 1n };
    for (const cur of [1405, 1420, 1500]) { H.S.cur = cur; const x = H.derive(s); assert.equal(x.comWin, 'n/a (<10k shares)'); assert.equal(x.estEnd, 0n); assert.equal(x.startOk, false); assert.equal(x.gaOk, false); }
    H.S.cur = 1405; const y = H.derive({ ...s, shares: 10000n }); assert.equal(y.comWin, 'open'); });
  await test('eligibility: start bonus offered while unclaimed; GA only after due+37 and only if end bonus unclaimed', () => {
    const s = { stakeId: 9n, index: 0, hearts: 10n ** 12n, shares: 10n ** 9n, lockedDay: 1000, stakedDays: 200, unlockedDay: 0, startPay: 0n, endPay: 0n };
    H.S.cur = 1201; let x = H.derive(s); assert.equal(x.startOk, true); assert.equal(x.gaOk, false);
    H.S.cur = 1238; assert.equal(H.derive(s).gaOk, true); assert.equal(H.derive({ ...s, startPay: 1n }).startOk, false);
    H.S.cur = 1237; assert.equal(H.derive(s).gaOk, false);
    H.S.cur = 1238; assert.equal(H.derive({ ...s, endPay: 1n }).gaOk, false); assert.equal(H.derive({ ...s, unlockedDay: 1230 }).gaOk, false);
    assert.equal(H.derive({ ...s, startPay: null }).startOk, true, 'unknown read still offered (step re-reads)'); assert.equal(H.derive({ ...s, stakedDays: 179 }).startOk, false); });
  await test('checklist text: 9,999 shares (not T-shares); HDRN any day after start', () => {
    const src = d.documentElement.outerHTML; assert(!/9,999 T-shares/.test(src)); assert(/over 9,999 shares/.test(src)); assert(/Hedron can mint it on any day after a stake starts/.test(src)); assert(!/end one at a time/.test(src)); });
  await test('ladder rows: "—" before a share rate, "~" estimates after, 364d cliff pill', () => {
    H.S.cur = 2000; H.S.gsr = null; H.S.bal = { HEX: 10n ** 16n, COM: 0n, HDRN: 0n };
    const fx = JSON.parse(fs.readFileSync(__dirname + '/fixtures/demo-state.json', 'utf8'), (k, v) => v && typeof v === 'object' && '$b' in v ? BigInt(v.$b) : v);
    Object.assign(H.S, fx, { addr: FAKE, gsr: null }); H.renderAll();
    const rows = [...d.querySelectorAll('#ladRows .lrow')]; assert(rows.length > 0, 'ladder rows');
    const r = rows[0]; r.querySelector('.la').value = '1000000'; r.querySelector('.ld').value = '364'; r.querySelector('.la').dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.match(r.querySelector('.lfree').textContent, /^— COM · — HDRN$/);
    H.S.gsr = 477781n; r.querySelector('.ld').dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.match(r.querySelector('.lfree').textContent, /^~163\.\d+B COM · ~9\.14M HDRN$/, r.querySelector('.lfree').textContent);
    assert.match(r.querySelector('.lwarn').textContent, /365d ≈ 10× COM/);
    r.querySelector('.ld').value = '365'; r.querySelector('.ld').dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.match(r.querySelector('.lfree').textContent, /^~1\.65T COM/); assert(!/365d ≈/.test(r.querySelector('.lwarn').textContent));
    r.querySelector('.ld').value = '100'; r.querySelector('.ld').dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.match(r.querySelector('.lfree').textContent, /^~0 COM · ~/); assert.deepEqual(h.errors, []); });
  await test('month drilldown: "End & mint all matured (N)" only with TX mode on, N = matured unended stakes in that month', () => {
    const fx = JSON.parse(fs.readFileSync(__dirname + '/fixtures/demo-state.json', 'utf8'), (k, v) => v && typeof v === 'object' && '$b' in v ? BigInt(v.$b) : v);
    Object.assign(H.S, fx, { addr: FAKE }); const c = fx.cur; const dd = x => new Date(Date.UTC(2019, 11, 3) + x * 864e5).toISOString().slice(0, 10); let k = 2; while (dd(c - k).slice(0, 7) !== dd(c - k + 1).slice(0, 7)) k++;
    H.S.stakes = [{ ...fx.stakes[0], stakeId: 21n, index: 0, lockedDay: c - 400, stakedDays: 400 - k, unlockedDay: 0 }, { ...fx.stakes[0], stakeId: 22n, index: 1, lockedDay: c - 400, stakedDays: 401 - k, unlockedDay: 0 }, { ...fx.stakes[0], stakeId: 23n, index: 2, lockedDay: c - 400, stakedDays: 600, unlockedDay: 0 }];
    H.renderAll(); const mDay = c - k; const ym = dd(mDay).slice(0, 7); const bar = d.getElementById('pfMonth-' + ym);
    if (!bar) { const y = d.getElementById('pfChartYear'); y.value = ym.slice(0, 4); y.dispatchEvent(new w.Event('change')); }
    d.getElementById('pfMonth-' + ym).click(); const b = d.getElementById('pfEndMonth');
    assert(b, 'button'); assert.equal(b.hidden, true, 'hidden with TX off'); assert.match(b.textContent, /End & mint all matured \(2\)/); H.setTxMode(true); assert.equal(d.getElementById('pfEndMonth').hidden, false); H.setTxMode(false); assert.equal(d.getElementById('pfEndMonth').hidden, true); });
  console.log(pass + ' v29 unit checks passed'); h.close();
})();
