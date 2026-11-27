// Node unit tests for the "Fill The Gap" model (LF.gapPlan etc. in app-src/features.js). No browser, no network, seeded RNG.
const assert = require('assert');
const LF = require('../features.js');
let pass = 0, fail = 0; const t = (n, f) => { try { f(); pass++; console.log('ok  ', n); } catch (e) { fail++; console.log('FAIL', n, '-', e.message.split('\n')[0]); process.exitCode = 1; } };
const CUR = 2522, MAX = 5555, HX = n => BigInt(n) * 100000000n;
const mk = (dues, extra) => dues.map((d, i) => Object.assign({ id: String(900 + i), due: d, hex: 100, hearts: HX(100), status: 'active', src: 'wallet' }, extra || {}));
const plan = (list, o) => LF.gapPlan(list, CUR, Object.assign({ rng: LF.seededRng(42) }, o));
const monthOf = d => LF.iso(d).slice(0, 7);
const checkCommon = (r, list, label) => {
  const used = new Set(list.map(x => x.due)), seen = new Set();
  r.rungs.forEach(x => { assert.ok(x.days >= r.minDays && x.days <= r.maxDays, label + ' days in range ' + x.days); assert.ok(x.days >= 1 && x.days <= MAX, label + ' HEX limits ' + x.days); assert.equal(x.end, CUR + 1 + x.days); assert.ok(!used.has(x.end), label + ' collides with an existing end day ' + x.end); assert.ok(!seen.has(x.end), label + ' duplicate'); seen.add(x.end); });
  for (let i = 1; i < r.rungs.length; i++) assert.ok(r.rungs[i].days > r.rungs[i - 1].days, 'sorted');
};
const sumH = r => r.rungs.reduce((a, x) => a + x.hearts, 0n);
const everyMonth = (from, to) => { const out = []; let d = from; while (d <= to) { out.push(d); d += 28; } return out; };

t('parseHearts: plain / commas / decimals / rejects junk, zero and >8 decimals', () => {
  assert.equal(LF.parseHearts('1000'), HX(1000)); assert.equal(LF.parseHearts('1,234.5'), 123450000000n); assert.equal(LF.parseHearts('.5'), 50000000n); assert.equal(LF.parseHearts('0.00000001'), 1n);
  for (const bad of ['', 'abc', '0', '0.0', '-5', '1e3', '1.123456789', '1..2', null, undefined, ' ']) assert.equal(LF.parseHearts(bad), null, String(bad)); });
t('heartsStr round-trips', () => { for (const h of [1n, 99999999n, HX(7), 123456789012345678n]) assert.equal(LF.parseHearts(LF.heartsStr(h)), h); });
t('seededRng is deterministic and in [0,1)', () => { const a = LF.seededRng(5), b = LF.seededRng(5); for (let i = 0; i < 200; i++) { const x = a(); assert.equal(x, b()); assert.ok(x >= 0 && x < 1); } });

// --- gap detection
t('emptyMonths: a month is empty only if no stake ends anywhere in it (even outside the window)', () => {
  const june = LF.dayOf(2027, 5, 5); const list = mk([june]); const first = LF.dayOf(2027, 5, 20), last = LF.dayOf(2027, 7, 31);
  const m = LF.emptyMonths(list, first, last); assert.equal(m[0].key, '2027-06'); assert.equal(m[0].empty, false); assert.equal(m[0].partial, true); assert.ok(m[1].empty && m[2].empty); assert.equal(m.length, 3); });
t('emptyMonths: counts match calendar monthBuckets for the same full months', () => {
  const list = mk([LF.dayOf(2027, 0, 3), LF.dayOf(2027, 0, 9), LF.dayOf(2027, 3, 30)]); const m = LF.emptyMonths(list, LF.dayOf(2027, 0, 1), LF.dayOf(2027, 11, 31)); const b = LF.monthBuckets(list, LF.dayOf(2027, 0, 1), LF.dayOf(2027, 11, 31), CUR);
  m.forEach((x, i) => { assert.equal(x.n, b[i].n); assert.equal(x.empty, b[i].state === 'gap' || b[i].state === 'past' ? x.empty : false); }); assert.equal(m.filter(x => x.empty).length, 10); });

// --- tidy
t('tidy/month: one stake per empty month, on the 15th, no collisions', () => {
  const list = mk([CUR + 40, CUR + 400, CUR + 800]); const r = plan(list, { mode: 'tidy', maxStakes: 20, maxDays: 730 });
  assert.ok(r.ok); checkCommon(r, list, 'tidy'); const months = new Set(); r.rungs.forEach(x => { assert.ok(!months.has(monthOf(x.end)), 'one per month'); months.add(monthOf(x.end)); });
  const full = r.rungs.filter(x => LF.iso(x.end).slice(8) !== '15'); assert.ok(full.length <= 1, 'only the clipped first month may use another day: ' + full.map(x => LF.iso(x.end))); if (full.length) assert.equal(full[0], r.rungs[0]);
  const used = new Set(list.map(x => monthOf(x.due))); r.rungs.forEach(x => assert.ok(!used.has(monthOf(x.end)), 'only empty months')); });
t('tidy/month: is deterministic (same input -> same output, rng not used)', () => { const list = mk([CUR + 40]); const a = plan(list, { mode: 'tidy', maxStakes: 9 }), b = LF.gapPlan(list, CUR, { mode: 'tidy', maxStakes: 9, rng: LF.seededRng(999) }); assert.deepStrictEqual(a.days, b.days); });
t('tidy/month: max stakes < empty months -> evenly spread subset across the whole range', () => {
  const r = plan([], { mode: 'tidy', maxStakes: 5, maxDays: MAX }); assert.equal(r.rungs.length, 5); const gaps = []; for (let i = 1; i < 5; i++) gaps.push(r.rungs[i].days - r.rungs[i - 1].days); assert.ok(Math.max(...gaps) - Math.min(...gaps) < 70, gaps.join()); assert.ok(r.rungs[0].days < 800 && r.rungs[4].days > 4000); });
t('tidy/month: max stakes > empty months -> only as many as there are empty months', () => {
  const r = plan(mk([LF.dayOf(2027, 0, 5), LF.dayOf(2027, 2, 5)]), { mode: 'tidy', maxStakes: 20, minDays: LF.dayOf(2027, 0, 1) - CUR - 1, maxDays: LF.dayOf(2027, 3, 30) - CUR - 1 }); assert.equal(r.rungs.length, 2); assert.deepStrictEqual(r.rungs.map(x => monthOf(x.end)), ['2027-02', '2027-04']); });
t('tidy/month: a clipped first month uses the middle of the in-range part when the 15th is outside', () => {
  const first = LF.dayOf(2027, 5, 20); const r = plan([], { mode: 'tidy', maxStakes: 1, minDays: first - CUR - 1, maxDays: first - CUR - 1 + 5 }); assert.equal(r.rungs.length, 1); assert.ok(r.rungs[0].end >= first && r.rungs[0].end <= first + 5); });
t('tidy/day: fills the biggest holes first (midpoints) and avoids end days', () => {
  const list = mk([CUR + 11, CUR + 21, CUR + 1001]); const r = plan(list, { mode: 'tidy', unit: 'day', maxStakes: 3, maxDays: 1000 }); checkCommon(r, list, 'tidyday'); assert.equal(r.rungs.length, 3);
  assert.ok(r.rungs.some(x => x.days > 400 && x.days < 700), 'biggest hole is between day 21 and 1000: ' + r.days.join()); });
t('tidy/day: even in a month that already has stakes', () => { const list = mk([CUR + 40]); const r = plan(list, { mode: 'tidy', unit: 'day', maxStakes: 20, maxDays: 100 }); checkCommon(r, list, 'td'); assert.ok(r.rungs.length > 3); });

// --- random
t('random/month: inside empty months only, never an existing end day, in range', () => {
  const list = mk(everyMonth(CUR + 30, CUR + 3000).filter((d, i) => i % 3 === 0)); for (let s = 1; s <= 200; s++) { const r = LF.gapPlan(list, CUR, { mode: 'random', maxStakes: 20, maxDays: 3000, rng: LF.seededRng(s) }); checkCommon(r, list, 'rnd' + s);
    const used = new Set(list.map(x => monthOf(x.due))); r.rungs.forEach(x => assert.ok(!used.has(monthOf(x.end)), 'seed ' + s + ' lands in a busy month')); } });
t('random/month: different seeds give different days; same seed repeats; re-roll with the real crypto rng varies', () => {
  const a = plan([], { mode: 'random', maxStakes: 10 }), b = LF.gapPlan([], CUR, { mode: 'random', maxStakes: 10, rng: LF.seededRng(43) }), c = LF.gapPlan([], CUR, { mode: 'random', maxStakes: 10, rng: LF.seededRng(42) });
  assert.notDeepStrictEqual(a.days, b.days); assert.deepStrictEqual(a.days, c.days);
  const seen = new Set(); for (let i = 0; i < 12; i++) seen.add(LF.gapPlan([], CUR, { mode: 'random', maxStakes: 10 }).days.join()); assert.ok(seen.size >= 10, 'crypto rolls differ: ' + seen.size); });
t('random/month: one stake per chosen month, spread over the range (not bunched)', () => {
  for (let s = 1; s <= 50; s++) { const r = LF.gapPlan([], CUR, { mode: 'random', maxStakes: 6, rng: LF.seededRng(s) }); const ms = r.rungs.map(x => monthOf(x.end)); assert.equal(new Set(ms).size, 6); assert.ok(r.rungs[5].days - r.rungs[0].days > 3500, 'spread ' + s); } });
t('random/day: stratified over the free days; avoids used days; bounded', () => {
  const list = mk([CUR + 5, CUR + 6, CUR + 7, CUR + 50]); for (let s = 1; s <= 100; s++) { const r = LF.gapPlan(list, CUR, { mode: 'random', unit: 'day', maxStakes: 8, minDays: 3, maxDays: 60, rng: LF.seededRng(s) }); checkCommon(r, list, 'rd' + s); assert.equal(r.rungs.length, 8); } });
t('random/day: asks for more stakes than free days -> only the free days', () => {
  const list = mk([CUR + 2, CUR + 4]); const r = plan(list, { mode: 'random', unit: 'day', maxStakes: 20, minDays: 1, maxDays: 5 }); checkCommon(r, list, 'few'); assert.deepStrictEqual(r.days, [2, 4, 5]); });

// --- range limits ("How far out" / "Not sooner than")
t('range: How far out 1/2/5/10/15 years -> no stake after that many days, and only gaps inside', () => {
  for (const y of [1, 2, 5, 10, 15]) for (const mode of ['tidy', 'random']) for (const unit of ['month', 'day']) { const far = Math.round(y * 365), list = mk([CUR + 100, CUR + 500]);
    const r = plan(list, { mode, unit, maxStakes: 20, maxDays: far }); assert.equal(r.maxDays, far); assert.ok(r.rungs.length > 0); checkCommon(r, list, `${y}y ${mode}/${unit}`); assert.ok(Math.max(...r.days) <= far, `${y}y max day ${Math.max(...r.days)}`);
    assert.ok(r.rungs.every(x => x.end <= CUR + 1 + far)); } });
t('range: a month that is only partly inside the window is never used beyond the window edge', () => {
  const far = 100, last = CUR + 1 + far; for (let s = 1; s <= 100; s++) { const r = LF.gapPlan([], CUR, { mode: 'random', maxStakes: 20, maxDays: far, rng: LF.seededRng(s) }); r.rungs.forEach(x => assert.ok(x.end <= last)); } });
t('range: custom days value above 5555 is capped to 5555; below 1 raised to 1', () => {
  const r = plan([], { maxStakes: 20, maxDays: 99999 }); assert.equal(r.maxDays, 5555); assert.ok(Math.max(...r.days) <= 5555); assert.equal(plan([], { maxStakes: 3, minDays: -4, maxDays: 100 }).minDays, 1); assert.equal(plan([], { maxStakes: 3, minDays: 0, maxDays: 100 }).minDays, 1); });
t('range: Not sooner than -> no stake before it', () => {
  for (const mode of ['tidy', 'random']) for (const unit of ['month', 'day']) for (const near of [30, 365, 730, 1825]) { const r = plan([], { mode, unit, maxStakes: 20, minDays: near, maxDays: near + 900 }); assert.ok(r.rungs.length); checkCommon(r, [], `${mode}/${unit} near ${near}`); assert.ok(Math.min(...r.days) >= near && Math.max(...r.days) <= near + 900, `${near}: ${r.days}`); } });
t('range: min = max (a single day) -> that day, or none if it is taken', () => {
  const r = plan([], { mode: 'tidy', unit: 'day', maxStakes: 5, minDays: 400, maxDays: 400 }); assert.deepStrictEqual(r.days, [400]); const r2 = plan(mk([CUR + 401]), { mode: 'tidy', unit: 'day', maxStakes: 5, minDays: 400, maxDays: 400 }); assert.equal(r2.rungs.length, 0); assert.ok(r2.error); });
t('range: min later than max is an error, nothing generated', () => { const r = plan([], { maxStakes: 3, minDays: 500, maxDays: 100 }); assert.equal(r.ok, false); assert.ok(/later/.test(r.error)); assert.equal(r.rungs.length, 0); });
t('range: not-a-number range is an error', () => { assert.equal(plan([], { maxStakes: 3, maxDays: NaN }).ok, false); assert.equal(plan([], { maxStakes: 3, minDays: 'x' }).ok, false); });
t('range: the window is anchored to today + 1 (end = cur + 1 + days), same rule as the builder', () => { const r = plan([], { mode: 'tidy', unit: 'day', maxStakes: 1, minDays: 10, maxDays: 10 }); assert.equal(r.rungs[0].end, CUR + 11); assert.equal(r.first, CUR + 11); assert.equal(r.last, CUR + 11); });

// --- amounts
t('amounts: add up to the total exactly (odd totals, remainder to the last rung)', () => {
  for (const tot of [HX(1000), 1n * 100000000n + 7n, 123456789012345678n, HX(20), 2000000001n * 1n]) for (const n of [1, 3, 7, 20]) { const r = plan([], { maxStakes: n, totalHearts: tot, maxDays: 2000 }); if (!r.rungs.length) continue; assert.equal(sumH(r), tot, `${tot}/${n}`);
    const min = r.rungs.reduce((m, x) => x.hearts < m ? x.hearts : m, tot), mx = r.rungs.reduce((m, x) => x.hearts > m ? x.hearts : m, 0n); assert.ok(mx - min < BigInt(r.rungs.length), 'near-equal'); assert.ok(min >= HX(1)); } });
t('amounts: identical to the builder split (floor each, remainder to the last)', () => { const r = plan([], { maxStakes: 3, totalHearts: 100000001n * 10n, maxDays: 2000 }); const each = (100000001n * 10n) / 3n; assert.equal(r.rungs[0].hearts, each); assert.equal(r.rungs[2].hearts, 100000001n * 10n - each * 2n); });
t('amounts: every stake gets at least 1 HEX -> fewer stakes when the total is small', () => { const r = plan([], { maxStakes: 20, totalHearts: HX(5) + 5n, maxDays: 3000 }); assert.equal(r.rungs.length, 5); assert.ok(r.limitedByTotal); assert.equal(sumH(r), HX(5) + 5n); r.rungs.forEach(x => assert.ok(x.hearts >= HX(1))); });
t('amounts: total below 1 HEX, zero, negative, non-BigInt are errors', () => { for (const bad of [99999999n, 0n, -5n, 12, '5']) { const r = plan([], { maxStakes: 3, totalHearts: bad }); assert.equal(r.ok, false, String(bad)); assert.equal(r.rungs.length, 0); } });
t('amounts: no total -> days only (hearts null)', () => { const r = plan([], { maxStakes: 4 }); assert.ok(r.rungs.every(x => x.hearts === null)); });
t('max stakes: 1..20 honoured, >20 capped at the builder limit, <1 / NaN is an error', () => { assert.equal(plan([], { maxStakes: 7 }).rungs.length, 7); assert.equal(plan([], { maxStakes: 500 }).rungs.length, 20); assert.equal(plan([], { maxStakes: 1 }).rungs.length, 1); assert.equal(plan([], { maxStakes: 0 }).ok, false); assert.equal(plan([], { maxStakes: NaN }).ok, false); assert.equal(plan([], { maxStakes: 7.9 }).rungs.length, 7); });

// --- edge cases
t('edge: wallet with 0 stakes -> a full ladder across the empty calendar', () => { const r = plan([], { mode: 'tidy', maxStakes: 12, totalHearts: HX(12000) }); assert.ok(r.ok); assert.equal(r.rungs.length, 12); assert.equal(sumH(r), HX(12000)); assert.ok(r.emptyBefore >= 180); assert.equal(r.emptyBefore - r.emptyAfter, 12); });
t('edge: fully filled calendar -> ok with zero stakes and a clear message (month mode); day mode still finds free days', () => {
  const dues = []; for (let d = CUR + 1; d <= CUR + 1 + MAX + 40; d += 20) dues.push(d); const list = mk(dues); const r = plan(list, { mode: 'tidy', maxStakes: 10 }); assert.ok(r.ok); assert.equal(r.rungs.length, 0); assert.equal(r.emptyBefore, 0); assert.ok(/No empty months/.test(r.error));
  const r2 = plan(list, { mode: 'tidy', unit: 'day', maxStakes: 10 }); assert.equal(r2.rungs.length, 10); checkCommon(r2, list, 'filled/day'); const r3 = plan(list, { mode: 'random', maxStakes: 10 }); assert.equal(r3.rungs.length, 0); });
t('edge: every single day taken -> nothing, no throw (day mode)', () => { const dues = []; for (let d = CUR + 1; d <= CUR + 1 + 60; d++) dues.push(d); const r = plan(mk(dues), { mode: 'random', unit: 'day', maxStakes: 5, maxDays: 60 }); assert.equal(r.rungs.length, 0); assert.ok(r.error); const r2 = plan(mk(dues), { mode: 'tidy', unit: 'day', maxStakes: 5, maxDays: 60 }); assert.equal(r2.rungs.length, 0); });
t('edge: HSI-only wallet (stakes held through Hedron / Actuator) is treated like any other list', () => {
  const S = { cur: CUR, stakes: [], hsis: [{ stakeId: 7001n, hearts: HX(500), lockedDay: CUR - 100, stakedDays: 400, unlockedDay: 0 }, { stakeId: 7002n, hearts: HX(500), lockedDay: CUR - 50, stakedDays: 900, unlockedDay: 0 }], ext: { p: { actuator: { stakes: [{ stakeId: 7003n, hearts: HX(500), lockedDay: CUR - 5, stakedDays: 1500, unlockedDay: 0 }] }, hedron: { stakes: [] } } } };
  const list = LF.collect(S, true); assert.equal(list.length, 3); const r = plan(list, { mode: 'random', maxStakes: 20, totalHearts: HX(2000) }); checkCommon(r, list, 'hsi'); const busy = new Set(list.map(x => monthOf(x.due))); r.rungs.forEach(x => assert.ok(!busy.has(monthOf(x.end)))); assert.ok(r.rungs.length >= 15);
  const wOnly = LF.collect(S, false); assert.equal(wOnly.length, 0); });
t('edge: a stake already matured (due <= today) does not block anything in the future window', () => { const list = mk([CUR - 30, CUR - 200]); const r = plan(list, { mode: 'tidy', maxStakes: 3 }); checkCommon(r, list, 'matured'); });
t('edge: huge wallet (3000 stakes, 100+ stakes per month somewhere) is fast and correct', () => {
  const dues = []; for (let i = 0; i < 3000; i++) dues.push(CUR + 1 + ((i * 7919) % 5000)); const list = mk(dues); const t0 = Date.now(); const r = plan(list, { mode: 'random', unit: 'day', maxStakes: 20, totalHearts: HX(1e9), maxDays: 5555 }); checkCommon(r, list, 'huge'); assert.equal(r.rungs.length, 20); assert.equal(sumH(r), HX(1e9)); assert.ok(Date.now() - t0 < 1500, 'slow: ' + (Date.now() - t0));
  const r2 = plan(list, { mode: 'tidy', unit: 'month', maxStakes: 20 }); assert.ok(r2.ok); checkCommon(r2, list, 'huge-m'); });
t('edge: huge amounts (whole supply scale) stay exact in BigInt', () => { const tot = HX(1) * 600000000000n; const r = plan([], { maxStakes: 7, totalHearts: tot, maxDays: 3000 }); assert.equal(sumH(r), tot); });
t('edge: list entries with no/NaN due are ignored, not thrown on', () => { const r = plan([{ id: 'x', hex: 1 }, { id: 'y', due: NaN, hex: 1 }, null, { id: 'z', due: CUR + 50, hex: 1 }].filter(Boolean), { maxStakes: 4 }); assert.ok(r.ok); assert.equal(r.rungs.length, 4); });
t('edge: unknown cur -> error not crash', () => { assert.equal(LF.gapPlan([], null, { maxStakes: 3 }).ok, false); assert.equal(LF.gapPlan([], undefined, { maxStakes: 3 }).ok, false); });
t('edge: unit/mode default sanely for junk input', () => { const r = plan([], { mode: 'bogus', unit: 'bogus', maxStakes: 3 }); assert.equal(r.mode, 'tidy'); assert.equal(r.unit, 'month'); assert.equal(r.rungs.length, 3); });
t('edge: month rollovers (31-day / Feb / leap) are handled; every day maps back to the month it was meant for', () => {
  const r = plan([], { mode: 'random', maxStakes: 20, minDays: LF.dayOf(2028, 1, 1) - CUR - 1, maxDays: LF.dayOf(2028, 2, 31) - CUR - 1, rng: LF.seededRng(3) }); assert.deepStrictEqual(r.rungs.map(x => monthOf(x.end)).sort(), ['2028-02', '2028-03']); r.rungs.forEach(x => assert.ok(LF.iso(x.end) >= '2028-02-01' && LF.iso(x.end) <= '2028-03-31')); });
t('after: emptyAfter = emptyBefore - new months (month mode); health after >= before for a bunched ladder', () => {
  const list = LF.collect({ cur: CUR, stakes: mk([CUR + 30, CUR + 60, CUR + 90].map(d => d), {}).map((x, i) => ({ stakeId: BigInt(i + 1), hearts: HX(1000), lockedDay: CUR - 5, stakedDays: x.due - CUR + 5, unlockedDay: 0 })) }, false);
  const r = plan(list, { mode: 'tidy', maxStakes: 10, totalHearts: HX(3000), maxDays: 3650 }); assert.equal(r.emptyBefore - r.emptyAfter, r.rungs.length);
  const after = list.concat(r.rungs.map((x, i) => ({ id: 'n' + i, due: x.end, hex: Number(x.hearts / 100000000n), hearts: x.hearts, status: 'pending' }))); const b = LF.health(list, CUR), a = LF.health(after, CUR); assert.ok(a.score > b.score, `${b.score} -> ${a.score}`); });
t('fuzz: 4000 random wallets/options never collide, leave the range, exceed 20 rungs or mis-sum the total', () => {
  const g = LF.seededRng(2026); let nonEmpty = 0;
  for (let i = 0; i < 4000; i++) { const nS = Math.floor(g() * 60), dues = Array.from({ length: nS }, () => CUR - 20 + Math.floor(g() * 5600)), list = mk(dues);
    const maxD = 1 + Math.floor(g() * 6000), minD = g() < .5 ? 1 : 1 + Math.floor(g() * 3000), tot = g() < .6 ? BigInt(1 + Math.floor(g() * 1e6)) * 1234567n : null;
    const o = { mode: g() < .5 ? 'tidy' : 'random', unit: g() < .5 ? 'month' : 'day', maxStakes: 1 + Math.floor(g() * 30), minDays: minD, maxDays: maxD, totalHearts: tot, rng: LF.seededRng(i) }; const r = LF.gapPlan(list, CUR, o);
    if (r.error && !r.ok) continue; assert.ok(r.rungs.length <= 20); checkCommon(r, list, 'fuzz' + i); if (tot && r.rungs.length) assert.equal(sumH(r), tot); if (r.rungs.length) nonEmpty++;
    if (o.unit === 'month') { const busy = new Set(list.map(x => monthOf(x.due))); r.rungs.forEach(x => assert.ok(!busy.has(monthOf(x.end)), 'busy month ' + i)); } }
  assert.ok(nonEmpty > 2500, 'non-empty ' + nonEmpty); });
t('parseHearts: a comma is accepted only as thousands grouping (round 6) - never read as a decimal comma', () => {
  for (const v of ['1,5', '1000,5', '1,23', '1,23,4', ',5', '5,', '1,2345', '1,,000', '1.000,5', '1,234,5']) assert.equal(LF.parseHearts(v), null, v);
  assert.equal(LF.parseHearts('1,000'), HX(1000)); assert.equal(LF.parseHearts('12,345,678.12345678'), 1234567812345678n); assert.equal(LF.parseHearts('999,999.5'), 99999950000000n); assert.equal(LF.parseHearts(' 1,234 '), HX(1234)); });
console.log(`\n${pass} passed, ${fail} failed`);
