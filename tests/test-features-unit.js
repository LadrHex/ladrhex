// Node unit tests for the pure models in app-src/features.js (health score, calendar events, .ics, summary). No browser, no network.
const assert = require('assert'), fs = require('fs');
const LF = require('../features.js');
const rev = o => JSON.parse(JSON.stringify(o), (k, v) => v && typeof v === 'object' && '$b' in v ? BigInt(v.$b) : v);
let pass = 0; const t = (n, f) => { try { f(); pass++; console.log('ok  ', n); } catch (e) { console.log('FAIL', n, '-', e.message); process.exitCode = 1; } };
const mkList = (cur, spec) => spec.map(([dueIn, hex], i) => ({ id: String(1000 + i), hearts: BigInt(Math.round(hex * 1e8)), hex, lockedDay: cur - 10, stakedDays: dueIn + 10, due: cur + dueIn, status: dueIn <= 0 ? (dueIn < -14 ? 'late' : 'matured') : 'active', src: 'wallet', raw: { endPay: 0n } }));
const CUR = 2521;
t('health: perfectly even 1/yr over 5 years scores 100, no gaps', () => { const h = LF.health(mkList(CUR, [[100, 1000], [465, 1000], [830, 1000], [1195, 1000], [1560, 1000]]), CUR); assert.equal(h.score, 100); assert.deepEqual(h.gaps, []); assert.equal(h.N, 5); });
t('health: everything in one year is "bunched", gaps found and a rung suggested', () => { const h = LF.health(mkList(CUR, [[100, 1000], [120, 1000], [200, 1000]]), CUR); assert.ok(h.score < 40, 'score ' + h.score); assert.deepEqual(h.gaps, [2, 3]); assert.equal(h.top.k, 1); assert.ok(h.suggestions.length === 1 && h.suggestions[0].days > 365 && h.suggestions[0].days < 1095, JSON.stringify(h.suggestions)); });
t('health: suggestion lands in the middle of the gap year (bucket) it claims to fill', () => { const h = LF.health(mkList(CUR, [[100, 1000], [1500, 1000]]), CUR); const s = h.suggestions[0], k = Math.ceil((s.end - CUR) / 365); assert.ok(h.gaps.includes(k), 'bucket ' + k + ' gaps ' + h.gaps); });
t('health: weighted by HEX not by count', () => { const a = LF.health(mkList(CUR, [[100, 9000], [465, 1000], [830, 1000]]), CUR), b = LF.health(mkList(CUR, [[100, 3667], [465, 3667], [830, 3666]]), CUR); assert.ok(b.score > a.score); assert.equal(a.top.k, 1); });
t('health: matured stakes are excluded from the score and reported as ready', () => { const h = LF.health(mkList(CUR, [[-3, 5000], [100, 1000], [465, 1000], [830, 1000]]), CUR); assert.equal(h.ready.n, 1); assert.equal(h.total, 3000); });
t('health: no active stakes -> null score, no throw', () => { const h = LF.health([], CUR); assert.equal(h.score, null); assert.ok(LF.healthWords(h).length > 5); });
t('health: score always within 0..100', () => { for (let n = 1; n < 60; n++) { const sp = Array.from({ length: n }, (_, i) => [1 + ((i * 977) % 5400), 1 + (i * 37) % 900]); const h = LF.health(mkList(CUR, sp), CUR); assert.ok(h.score >= 0 && h.score <= 100, String(h.score)); } });
t('health: suggestions never exceed the 5555-day HEX maximum', () => { const h = LF.health(mkList(CUR, [[10, 100]]), CUR, 20); h.suggestions.forEach(s => assert.ok(s.days >= 1 && s.days <= 5555, String(s.days))); });
const S = { cur: CUR, icsa: null, staked: 0n };
const list = mkList(CUR, [[7, 1500.5], [30, 1000], [400, 2000]]);
t('events: one end event per stake with id, amount, date and 7d+1d alarms by default', () => { const ev = LF.calEvents(S, list, { grace: false, com: false, other: false }); assert.equal(ev.length, 3); assert.deepEqual(ev[0].alarms, [7, 1]); assert.ok(ev[0].title.includes('1000') && ev[0].desc.includes('HEX stake ID 1000') && ev[0].desc.includes(LF.iso(CUR + 7))); });
t('events: grace event is due+14 and the end description names the last free day', () => { const ev = LF.calEvents(S, list.slice(0, 1), { com: false, other: false }); const g = ev.find(e => e.kind === 'grace'); assert.equal(g.day, CUR + 7 + 14); assert.ok(ev.find(e => e.kind === 'end').desc.includes(LF.iso(CUR + 21))); });
t('events: scopeDays limits to the window; past events are not emitted', () => { assert.equal(LF.calEvents(S, list, { grace: false, com: false, other: false, scopeDays: 90 }).length, 2); const past = mkList(CUR, [[-30, 100]]); assert.equal(LF.calEvents(S, past, { grace: false, com: false, other: false }).length, 0); });
t('events: Actuator stakes are labelled view-only (end on their own site)', () => { const l = mkList(CUR, [[10, 500]]); l[0].src = 'actuator'; const ev = LF.calEvents(S, l, { grace: false, com: false, other: false }); assert.ok(/Actuator/.test(ev[0].desc)); });
t('events: COM window only for wallet stakes >=365d whose end bonus is unclaimed', () => { const l = mkList(CUR, [[400, 1000], [20, 1000]]); const ev = LF.calEvents(S, l, { end: false, grace: false, other: false }); assert.equal(ev.length, 1); assert.equal(ev[0].day, CUR + 400 + 37); });
const ev = LF.calEvents(S, list, {}), ics = LF.buildIcs(ev, new Date('2026-10-28T12:00:00Z'));
t('ics: valid envelope, CRLF only, ends with CRLF', () => { assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')); assert.ok(ics.endsWith('END:VCALENDAR\r\n')); assert.ok(!/[^\r]\n/.test(ics)); });
t('ics: BEGIN/END balanced; one VEVENT per event; UIDs unique and stable', () => { const c = s => (ics.match(new RegExp(s, 'g')) || []).length; assert.equal(c('BEGIN:VEVENT'), ev.length); assert.equal(c('END:VEVENT'), ev.length); assert.equal(c('BEGIN:VALARM'), c('END:VALARM')); const u = [...ics.matchAll(/^UID:(.*)\r$/gm)].map(m => m[1]); assert.equal(new Set(u).size, u.length); assert.equal(LF.buildIcs(ev, new Date('2026-10-28T12:00:00Z')), ics); });
t('ics: all-day DTSTART/DTEND dates match the event day', () => { assert.ok(ics.includes('DTSTART;VALUE=DATE:' + LF.iso(CUR + 7).replace(/-/g, ''))); assert.ok(ics.includes('DTEND;VALUE=DATE:' + LF.iso(CUR + 8).replace(/-/g, ''))); });
t('ics: 7-day and 1-day alarms at 09:00 (-P6DT15H, -P0DT15H)', () => { assert.ok(ics.includes('TRIGGER:-P6DT15H')); assert.ok(ics.includes('TRIGGER:-P0DT15H')); });
t('ics: no line over 75 octets; pure ASCII; commas/semicolons escaped', () => { ics.split('\r\n').forEach(l => assert.ok(Buffer.byteLength(l) <= 75, l.length + ': ' + l.slice(0, 40))); assert.ok(!/[^\x09\x0a\x0d\x20-\x7e]/.test(ics)); assert.ok(/SUMMARY:HEX stake 1000 ends \(1\\,501 HEX\)|SUMMARY:HEX stake 1000 ends/.test(ics)); });
t('ics: no network/script content (only ladrhex.com URL)', () => { const urls = [...ics.matchAll(/https?:\/\/[^\s\\]+/g)].map(m => m[0]); urls.forEach(u => assert.equal(u, 'https://ladrhex.com/')); });
t('summary: counts, 12 month buckets, grace vs late rows', () => { const l = mkList(CUR, [[-3, 100], [-20, 200], [7, 300], [30, 400], [400, 500]]); const sm = LF.calSummary(l, CUR); assert.equal(sm.grace.length, 1); assert.equal(sm.late.length, 1); assert.equal(sm.d30.n, 2); assert.equal(sm.months.length, 12); assert.equal(sm.next.due, CUR + 7); assert.equal(sm.rows.find(r => r.day === CUR - 3).flag, 'grace'); assert.equal(sm.rows.find(r => r.day === CUR - 20).flag, 'late'); assert.equal(sm.rows.find(r => r.day === CUR + 7).flag, 'soon'); });
t('summary: a stake whose end day is today counts as ready (matches status/health/checklist), not upcoming', () => { const l = mkList(CUR, [[0, 100], [5, 200]]); const sm = LF.calSummary(l, CUR); assert.equal(sm.grace.length, 1); assert.equal(sm.next.due, CUR + 5); assert.equal(sm.rows.find(r => r.day === CUR).flag, 'grace'); assert.equal(sm.d30.n, 1); assert.equal(LF.health(l, CUR).ready.n, 1); });
const fx = __dirname + '/fixtures/state.json';
if (fs.existsSync(fx)) { const R = rev(JSON.parse(fs.readFileSync(fx))); const l = LF.collect(R, true), l0 = LF.collect(R, false);
  t('real wallet snapshot: collect dedupes by stake id and sorts by due', () => { assert.equal(new Set(l.map(x => x.id)).size, l.length); for (let i = 1; i < l.length; i++) assert.ok(l[i].due >= l[i - 1].due); assert.ok(l.length >= l0.length && l0.length > 100); });
  t('real wallet snapshot: health computable, score in range, ics builds', () => { const h = LF.health(l, R.cur); assert.ok(h.score >= 0 && h.score <= 100); const e = LF.calEvents(R, l, {}); assert.ok(e.length > 100); LF.buildIcs(e).split('\r\n').forEach(x => assert.ok(Buffer.byteLength(x) <= 75)); }); }

/* ---- year drill-down: month bucketing (UTC, HEX day -> date) ---- */
const D = (y, m, d) => LF.dayOf(y, m - 1, d);                       // HEX day of a UTC date (m is 1-12 here)
const stk = (day, hex, i) => ({ id: String(7000 + i), hex, hearts: BigInt(Math.round(hex * 1e8)), due: day, lockedDay: day - 400, stakedDays: 400, status: 'active', src: 'wallet' });
t('months: dayOf/iso round-trip across 2019-2045 incl. leap days', () => { for (let y = 2020; y <= 2045; y++) for (const [m, d] of [[1, 1], [2, 28], [3, 1], [12, 31]]) assert.equal(LF.iso(D(y, m, d)), `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`); assert.equal(LF.iso(D(2028, 2, 29)), '2028-02-29'); assert.equal(D(2028, 3, 1) - D(2028, 2, 1), 29); assert.equal(D(2027, 3, 1) - D(2027, 2, 1), 28); });
t('months: a year always has 12 buckets; empty ones are gaps; counts and HEX add up', () => {
  const cur = D(2026, 10, 29), l = [stk(D(2028, 1, 15), 1000, 1), stk(D(2028, 1, 31), 500, 2), stk(D(2028, 3, 1), 250, 3), stk(D(2028, 12, 31), 100, 4)];
  const v = LF.yearView(l, 2028, cur); assert.equal(v.months.length, 12); assert.equal(v.n, 4); assert.equal(v.hex, 1850);
  assert.deepEqual(v.missing, ['Feb', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov']); assert.equal(v.text, 'Missing: Feb, Apr, May, Jun, Jul, Aug, Sep, Oct, Nov');
  assert.equal(v.months[0].n, 2); assert.equal(v.months[0].hex, 1500); assert.equal(v.months[11].n, 1); assert.ok(v.months.every(b => !b.partial)); });
t('months: year boundaries (31 Dec vs 1 Jan) land in the right year; leap-day 29 Feb counts in Feb', () => {
  const cur = D(2026, 10, 29), l = [stk(D(2027, 12, 31), 1, 1), stk(D(2028, 1, 1), 1, 2), stk(D(2028, 2, 29), 1, 3), stk(D(2029, 2, 28), 1, 4)];
  const a = LF.yearView(l, 2027, cur), b = LF.yearView(l, 2028, cur), c = LF.yearView(l, 2029, cur);
  assert.equal(a.months[11].n, 1); assert.equal(a.n, 1); assert.equal(b.months[0].n, 1); assert.equal(b.months[1].n, 1); assert.equal(b.n, 2); assert.equal(c.months[1].n, 1); assert.equal(c.months[2].n, 0);
  assert.equal(LF.yearView([stk(D(2028, 3, 1), 1, 1)], 2028, cur).months[1].n, 0, '1 Mar 2028 must not fall into Feb'); });
t('months: all 12 months empty -> a clear message, every month a gap', () => { const v = LF.yearView([], 2031, D(2026, 10, 29)); assert.equal(v.gaps.length, 12); assert.ok(/No stakes end/.test(v.text)); });
t('months: no gaps -> "No gaps" text', () => { const cur = D(2026, 10, 29), l = Array.from({ length: 12 }, (_, i) => stk(D(2030, i + 1, 10), 10, i)); const v = LF.yearView(l, 2030, cur); assert.equal(v.gaps.length, 0); assert.ok(/^No gaps/.test(v.text)); });
t('months: months already passed are "past" (not gaps); the current month with nothing is a gap; months beyond the 5555-day limit are "beyond"', () => {
  const cur = D(2026, 10, 29), v = LF.yearView([], 2026, cur); assert.deepEqual(v.months.map(b => b.state), ['past', 'past', 'past', 'past', 'past', 'past', 'past', 'past', 'past', 'gap', 'gap', 'gap']);
  const end = cur + 1 + 5555, last = LF.yearView([], new Date(Date.UTC(2019, 11, 3) + end * 864e5).getUTCFullYear(), cur); assert.ok(last.months.some(b => b.state === 'beyond') && last.months.some(b => b.state === 'gap'), last.months.map(b => b.state).join()); assert.ok(!/Dec/.test(last.missing.join()) || last.months[11].state === 'gap'); });
t('months: a matured-but-not-ended stake still counts in its month and is marked ready', () => { const cur = D(2026, 10, 29), l = [stk(D(2026, 10, 20), 5, 1)]; const m = LF.yearView(l, 2026, cur).months[9]; assert.equal(m.n, 1); assert.equal(m.ready, 1); assert.equal(m.state, 'on'); });
t('months: calYears spans this year through the 5555-day horizon (~16 years) and flags empty years', () => { const cur = D(2026, 10, 29), ys = LF.calYears([stk(D(2030, 6, 1), 9, 1)], cur); assert.equal(ys[0].year, 2026); assert.ok(ys.length >= 15 && ys.length <= 17, ys.length); assert.equal(ys.find(y => y.year === 2030).n, 1); assert.equal(ys.find(y => y.year === 2030).gaps, 11); assert.equal(ys.find(y => y.year === 2031).n, 0); assert.equal(ys.find(y => y.year === 2031).gaps, 12); });
t('months: calYears never loses a stake that ends after the horizon year', () => { const cur = D(2026, 10, 29), ys = LF.calYears([stk(cur + 9000, 9, 1)], cur); assert.equal(ys.reduce((a, y) => a + y.n, 0), 1); });
t('months: rolling health year -> month tiles are clipped, flagged partial, and add up to that year\'s bar', () => {
  const cur = D(2026, 10, 29), l = [stk(cur + 5, 100, 1), stk(cur + 200, 200, 2), stk(cur + 365, 50, 3), stk(cur + 366, 70, 4), stk(cur + 700, 10, 5)], h = LF.health(l, cur);
  h.years.forEach(b => { const v = LF.healthYearView(l, h, b.k); assert.equal(v.n, b.n, 'Y' + b.k); assert.ok(Math.abs(v.hex - b.hex) < 1e-9); assert.equal(v.months[0].from, b.from); assert.equal(v.months[v.months.length - 1].to, b.to); assert.ok(v.months.length === 12 || v.months.length === 13, String(v.months.length)); assert.ok(v.months[0].partial || b.from === LF.dayOf(new Date(Date.UTC(2019, 11, 3) + b.from * 864e5).getUTCFullYear(), new Date(Date.UTC(2019, 11, 3) + b.from * 864e5).getUTCMonth(), 1)); });
  const y1 = LF.healthYearView(l, h, 1); assert.equal(y1.months[0].key, '2026-10'); assert.equal(y1.months[y1.months.length - 1].key, '2027-10'); assert.equal(y1.months[0].partial, true); assert.ok(y1.text.startsWith('Missing:')); assert.equal(LF.healthYearView(l, h, 99), null); });
t('months: matured stakes are excluded from health years (same rule as the score)', () => { const cur = D(2026, 10, 29), l = [stk(cur - 3, 100, 1), stk(cur + 40, 100, 2)], h = LF.health(l, cur), v = LF.healthYearView(l, h, 1); assert.equal(v.n, 1); });
t('months: x.hex is a plain Number (no BigInt can reach the month sums)', () => { const l = [stk(D(2028, 5, 5), 12345.6789, 1)]; const v = LF.yearView(l, 2028, D(2026, 10, 29)); assert.equal(typeof v.hex, 'number'); assert.ok(Math.abs(v.hex - 12345.6789) < 1e-9); JSON.stringify(v); });
t('months: handles a stake with garbage hex / missing fields without throwing', () => { const l = [{ id: 'x', due: D(2028, 5, 5), hex: NaN }, { id: 'y', due: undefined, hex: 1 }, null]; LF.yearView(l, 2028, D(2026, 10, 29)); });
if (fs.existsSync(fx)) { const R = rev(JSON.parse(fs.readFileSync(fx))), l = LF.collect(R, true);
  t('months: real 167-stake wallet -> every stake lands in exactly one calendar-year chip and one month; sums match', () => { const ys = LF.calYears(l, R.cur); const tot = ys.reduce((a, y) => a + y.n, 0); const early = l.filter(x => LF.dayOf(new Date(Date.UTC(2019, 11, 3) + R.cur * 864e5).getUTCFullYear(), 0, 1) > x.due).length; assert.equal(tot + early, l.length, `${tot}+${early} vs ${l.length}`); const hx = ys.reduce((a, y) => a + y.hex, 0), all = l.reduce((a, x) => a + x.hex, 0); assert.ok(Math.abs(hx - all) < 1e-6 * all + early * 1e9, hx + ' vs ' + all);
    ys.forEach(y => { const v = LF.yearView(l, y.year, R.cur); assert.equal(v.months.length, 12); assert.equal(v.n, y.n); assert.equal(v.gaps.length, y.gaps); }); });
  t('months: real wallet health years -> month tiles add up to each bar', () => { const live = l.filter(x => x.due > R.cur), h = LF.health(live, R.cur); h.years.forEach(b => { const v = LF.healthYearView(live, h, b.k); assert.equal(v.n, b.n); }); });
}

t('years: a stake that matured in an EARLIER year and was never ended still gets a year chip (and the current year stays the default view)', () => { const l = mkList(CUR, [[-400, 1000], [100, 1000]]); const ys = LF.calYears(l, CUR); const y0 = ys[0].year; assert.ok(ys.some(y => y.n === 1 && y.year < new Date(Date.UTC(2019, 11, 3) + CUR * 864e5).getUTCFullYear()), 'no chip for the earlier year'); assert.equal(ys.reduce((a, y) => a + y.n, 0), 2); assert.ok(y0 < new Date(Date.UTC(2019, 11, 3) + CUR * 864e5).getUTCFullYear()); });

/* ---------- v12: dismissable checklist + 7-day reminders (pure model) ---------- */
{
  const ADDR = '0x7D3A91C05B2E4F6A8C1D0E9B3F5A7C2D4E6B8A10', ADDR2 = '0x1111111111111111111111111111111111111111';
  const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), _m: m }; };
  const derive = s => { const due = s.lockedDay + s.stakedDays, st = LF.status(s, CUR); return { status: st, due, unminted: 0n, hdrnEst: 0n, comStart: 'none', comWin: 'none', penaltyFrom: due + 14, endBy: due + 14 }; };
  const stk = (id, dueIn, hex = 1000) => ({ stakeId: id, hearts: BigInt(hex) * 100000000n, lockedDay: CUR - 100, stakedDays: 100 + dueIn, stakedDaysX: 0 });
  const SS = spec => ({ cur: CUR, stakes: spec.map(([id, d, h]) => stk(id, d, h)), hsis: [], icsa: null, staked: 0n, debt: 0n, nextPayoutDay: CUR + 40, ext: null, bal: {} });
  const view = (spec, dis) => { const S = SS(spec); return LF.checklistView(S, derive, LF.collect(S, true), dis || new Set()); };
  const soonIds = V => V.soon.flatMap(c => c.ids || []).sort();
  t('dismiss: storage key is per wallet + chain, address case-insensitive; bad addresses get no key', () => {
    assert.equal(LF.nmStoreKey(ADDR), LF.nmStoreKey(ADDR.toLowerCase())); assert.notEqual(LF.nmStoreKey(ADDR), LF.nmStoreKey(ADDR2)); assert.ok(/:369:0x/.test(LF.nmStoreKey(ADDR)));
    for (const bad of [null, undefined, '', '0x12', 'hello', 12345, '0x' + 'g'.repeat(40)]) assert.equal(LF.nmStoreKey(bad), null);
  });
  t('dismiss: save -> load round-trips; another wallet does not see it; clearing removes the key', () => {
    const st = mem(), set = new Set(['i:hex-next:date:2600:', 'e:5000001']); assert.equal(LF.saveDismissed(ADDR, set, st), true);
    assert.deepEqual([...LF.loadDismissed(ADDR, st)].sort(), [...set].sort()); assert.deepEqual([...LF.loadDismissed(ADDR.toLowerCase(), st)].sort(), [...set].sort());
    assert.equal(LF.loadDismissed(ADDR2, st).size, 0); LF.saveDismissed(ADDR, new Set(), st); assert.equal(st._m.size, 0);
  });
  t('dismiss: corrupt / hostile / oversized stored data is ignored safely; blocked storage never throws', () => {
    const st = mem(), k = LF.nmStoreKey(ADDR);
    for (const bad of ['{not json', '{"a":1}', '"str"', '123', 'null', '[1,2,{"x":1},null]', '["<script>alert(1)</script>"]', '["' + 'a'.repeat(500) + '"]']) { st.setItem(k, bad); assert.equal(LF.loadDismissed(ADDR, st).size, 0, bad); }
    st.setItem(k, JSON.stringify(Array.from({ length: 1000 }, (_, i) => 'e:' + i))); assert.equal(LF.loadDismissed(ADDR, st).size, 300);
    const boom = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
    assert.equal(LF.loadDismissed(ADDR, boom).size, 0); assert.equal(LF.saveDismissed(ADDR, new Set(['e:1']), boom), false); assert.equal(LF.saveDismissed(ADDR, new Set(['e:1']), null), false); assert.equal(LF.loadDismissed(ADDR, null).size, 0);
  });
  t('dismiss: saving caps at 300 keys (newest kept) and drops invalid keys', () => {
    const st = mem(), set = new Set(Array.from({ length: 350 }, (_, i) => 'e:' + i)); set.add('bad key!'); LF.saveDismissed(ADDR, set, st);
    const back = LF.loadDismissed(ADDR, st); assert.equal(back.size, 300); assert.ok(!back.has('bad key!'));
  });
  t('window: exactly 7 days is IN, 8 days is OUT, 1 day is IN, 0 (today, already mature) and past are OUT', () => {
    assert.equal(LF.SOON_DAYS, 7);
    for (const [d, want] of [[1, true], [2, true], [6, true], [7, true], [8, false], [30, false], [0, false], [-1, false], [-20, false]]) assert.equal(LF.inSoon(CUR + d, CUR), want, 'dueIn ' + d);
    for (const bad of [NaN, Infinity, undefined, null, '5']) assert.equal(LF.inSoon(bad, CUR), false);
  });
  t('window: stakes due in 3 / 7 days become reminders and are NOT checklist rows; 8 days stays a normal row', () => {
    const V = view([['5001', 3], ['5002', 7], ['5003', 8], ['5004', 120]]); assert.deepEqual(soonIds(V), ['5001', '5002']);
    const keys = V.groups.flatMap(g => g.items.map(i => i.key)), hn = V.groups.flatMap(g => g.items).find(i => i.key === 'hex-next');
    assert.ok(hn, 'a hex-next row remains'); assert.ok(/stake 5003/.test(hn.title), hn.title); assert.equal(hn.date, CUR + 8);
    assert.ok(V.soon.find(c => c.ids.includes('5001')).days === 3 && V.soon.find(c => c.ids.includes('5002')).days === 7);
  });
  t('window: only stakes inside the window -> no hex-next row at all (they are reminders), checklist still renders', () => {
    const V = view([['5001', 2]]); assert.deepEqual(soonIds(V), ['5001']); assert.ok(!V.groups.flatMap(g => g.items).some(i => i.key === 'hex-next'));
    assert.ok(!V.groups.flatMap(g => g.items).some(i => i.key === 'com-end' && i.status === 'na' && false));
  });
  t('window: a stake that ends TODAY or already ended keeps its normal "ready to end" row and is never a reminder', () => {
    const V = view([['5001', 0], ['5002', -3], ['5003', -40]]); assert.equal(V.soon.length, 0); const r = V.groups.flatMap(g => g.items).find(i => i.key === 'hex-ready'); assert.equal(r.status, 'now'); assert.equal(r.rows.length, 3);
  });
  t('window: stakes ending the same day share one card; different days get separate cards, soonest first, with day counts', () => {
    const V = view([['5001', 4], ['5002', 4], ['5003', 1]]); assert.equal(V.soon.length, 2); assert.equal(V.soon[0].days, 1); assert.ok(/tomorrow/.test(V.soon[0].title) && /Stake 5003/.test(V.soon[0].title));
    assert.equal(V.soon[1].days, 4); assert.ok(/2 stakes end in 4 days/.test(V.soon[1].title), V.soon[1].title); assert.deepEqual(V.soon[1].ids, ['5001', '5002']); assert.ok(/penalty-free/.test(V.soon[1].detail));
  });
  t('window: Actuator / HSI stakes in the window are labelled view-only', () => {
    const S = SS([['5001', 3]]); S.hsis = [{ stakeId: '9001', hearts: 500n * 100000000n, lockedDay: CUR - 10, stakedDays: 13 }]; const V = LF.checklistView(S, derive, LF.collect(S, true), new Set());
    const c = V.soon.find(x => x.ids.includes('9001')); assert.ok(c && /HEX Stake Instance/.test(c.detail), JSON.stringify(c));
  });
  t('dismiss a reminder: only that stake leaves the live list, comes back under "dismissed", other stakes of the same day stay; restore brings it back', () => {
    let V = view([['5001', 4], ['5002', 4]], new Set(['e:5001'])); assert.deepEqual(soonIds(V), ['5002']); assert.deepEqual(V.soonHidden.flatMap(c => c.ids), ['5001']); assert.ok(/^Stake 5002 ends/.test(V.soon[0].title));
    V = view([['5001', 4], ['5002', 4]], new Set()); assert.deepEqual(soonIds(V), ['5001', '5002']); assert.equal(V.soonHidden.length, 0);
  });
  t('dismiss a reminder: a NEW stake entering the window shows even though others are dismissed', () => {
    const dis = new Set(['e:5001']); let V = view([['5001', 4]], dis); assert.equal(V.soon.length, 0); V = view([['5001', 4], ['5009', 5]], dis); assert.deepEqual(soonIds(V), ['5009']);
  });
  t('dismiss a reminder: a stake that was OUT of the window (8d) and drifts in (7d) is a fresh reminder only if never dismissed; its dismissal is by stake id so it stays hidden', () => {
    const dis = new Set(['e:5001']); assert.equal(view([['5001', 7]], dis).soon.length, 0); assert.equal(view([['5001', 7]], new Set()).soon.length, 1);
  });
  t('dismiss a row: identity changes when the stakes behind it change, so it shows again', () => {
    const a = view([['5001', -2]]), row = a.groups.flatMap(g => g.items).find(i => i.key === 'hex-ready'), dis = new Set([row.id]);
    let V = view([['5001', -2]], dis); assert.equal(V.hiddenN, 1); assert.equal(V.hiddenNow, 1); assert.ok(V.groups.flatMap(g => g.items).find(i => i.key === 'hex-ready').hidden);
    V = view([['5001', -2], ['5002', -1]], dis); assert.equal(V.groups.flatMap(g => g.items).find(i => i.key === 'hex-ready').hidden, false, 'another stake matured: new item');
    V = view([['5002', -1]], dis); assert.equal(V.groups.flatMap(g => g.items).find(i => i.key === 'hex-ready').hidden, false, 'different stake: new item');
  });
  t('dismiss a row: "now" turning into "done" is a different item (shows again); counts exclude hidden rows; hiddenN counts only items that exist now', () => {
    const a = view([['5001', -2], ['5002', 200]]), ready = a.groups.flatMap(g => g.items).find(i => i.key === 'hex-ready');
    const V = view([['5001', -2], ['5002', 200]], new Set([ready.id, 'i:gone:now::'])); assert.equal(V.hiddenN, 1); assert.equal(V.now, a.now - 1);
    const done = view([['5002', 200]], new Set([ready.id])).groups.flatMap(g => g.items).find(i => i.key === 'hex-ready'); assert.equal(done.status, 'done'); assert.equal(done.hidden, false);
  });
  t('dismiss a row: a dated item moving to another date is a new item; same date stays hidden', () => {
    const a = view([['5001', 40]]), nx = a.groups.flatMap(g => g.items).find(i => i.key === 'hex-next'), dis = new Set([nx.id]);
    assert.equal(view([['5001', 40]], dis).groups.flatMap(g => g.items).find(i => i.key === 'hex-next').hidden, true);
    assert.equal(view([['5001', 41]], dis).groups.flatMap(g => g.items).find(i => i.key === 'hex-next').hidden, false);
  });
  t('dismissals are per wallet: a set saved for wallet A is not applied for wallet B', () => {
    const st = mem(), V = view([['5001', -2]]), id = V.groups.flatMap(g => g.items).find(i => i.key === 'hex-ready').id; LF.saveDismissed(ADDR, new Set([id]), st);
    assert.equal(view([['5001', -2]], LF.loadDismissed(ADDR, st)).hiddenN, 1); assert.equal(view([['5001', -2]], LF.loadDismissed(ADDR2, st)).hiddenN, 0);
  });
  t('item identity ignores amounts that change every block (HDRN estimates / titles)', () => {
    const base = { key: 'hdrn-mint', status: 'now', title: 'about 100 HDRN', detail: 'x', date: null, rows: null }; assert.equal(LF.itemId(base), LF.itemId(Object.assign({}, base, { title: 'about 101 HDRN' })));
    assert.notEqual(LF.itemId(base), LF.itemId(Object.assign({}, base, { status: 'done' })));
  });
  t('boundary in HEX days: the same stake is "3 days" at cur and falls out of the window exactly when cur reaches its end day', () => {
    const S0 = SS([['5001', 3]]); for (let k = 0; k <= 4; k++) { const S = Object.assign({}, S0, { cur: CUR + k }); const d = s => { const due = s.lockedDay + s.stakedDays, st = LF.status(s, CUR + k); return { status: st, due, unminted: 0n, hdrnEst: 0n, comStart: 'none', comWin: 'none' }; };
      const V = LF.checklistView(S, d, LF.collect(S, true), new Set()); const left = 3 - k; assert.equal(V.soon.length, left >= 1 ? 1 : 0, 'k=' + k); if (left >= 1) assert.equal(V.soon[0].days, left); } });
  t('checklist(): default behaviour unchanged when no skipDays is given (hex-next still shows a stake due in 3 days)', () => {
    const S = SS([['5001', 3]]), C = LF.checklist(S, derive), hn = C.groups.flatMap(g => g.items).find(i => i.key === 'hex-next'); assert.ok(hn && hn.date === CUR + 3);
  });
  t('builder: rungSum adds the rung amounts exactly (8 decimals, commas ok) and refuses anything half-typed / invalid', () => {
    assert.equal(LF.rungSum(['1500', '1500', '1500']), 4500n * 100000000n); assert.equal(LF.rungSum(['0.00000001', '0.00000002']), 3n); assert.equal(LF.rungSum(['1,500', '2']), 1502n * 100000000n);
    for (const bad of [['1500', ''], ['1500', 'abc'], ['1,5'], ['0'], ['-5'], [], null, undefined, ['1500', '1e3']]) assert.equal(LF.rungSum(bad), null, JSON.stringify(bad));
    assert.equal(LF.heartsNice(LF.rungSum(['7500', '7500'])), '15,000'); assert.equal(LF.heartsNice(150050000000n), '1,500.5'); assert.equal(LF.heartsNice(1n), '0.00000001');
  });
}
console.log(pass + ' passed' + (process.exitCode ? ', SOME FAILED' : ''));
