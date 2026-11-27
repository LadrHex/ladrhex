/* LadrHex features layer (UI + pure models). READ-ONLY: it only reads window.__HL.S for display, builds a calendar file in the browser,
   scrolls to / highlights buttons that already exist, and (on request) fills the ladder builder's inputs like a user typing.
   It never builds, signs or sends a transaction and never touches the guard, TXSEL or encodeTx. Network: none. */
(() => {
  'use strict';
  const DAY0 = Date.UTC(2019, 11, 3), MS = 864e5, GRACE = 14, COM_WIN = 37, MAXDAYS = 5555;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const iso = d => new Date(DAY0 + d * MS).toISOString().slice(0, 10);
  const nice = d => { const t = new Date(DAY0 + d * MS); return t.getUTCDate() + ' ' + MON[t.getUTCMonth()] + ' ' + t.getUTCFullYear(); };
  const monthKey = d => iso(d).slice(0, 7);
  const monthName = k => MON[Number(k.slice(5)) - 1] + ' ' + k.slice(0, 4);
  const nf = (x, d = 0) => Number(x).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 });
  const hexNum = h => Number(h / 10000n) / 1e4;                       // hearts (8 decimals) -> HEX as a Number (display / weights only)
  const compact = x => x >= 1e9 ? nf(x / 1e9, 2) + 'B' : x >= 1e6 ? nf(x / 1e6, 2) + 'M' : x >= 1e4 ? nf(x / 1e3, 1) + 'K' : nf(x, x < 100 ? 2 : 0);
  const yrsTxt = days => { const y = Math.round(days / 365 * 2) / 2; return nf(y, 1); };

  /* ---------- stakes: wallet stakes + (optional) stakes held for the wallet through Actuator / Hedron HSI. Pure. ---------- */
  function status(s, cur) {
    if (s.unlockedDay) return 'ended';
    if (cur < s.lockedDay) return 'pending';
    const due = s.lockedDay + s.stakedDays;
    return cur < due ? 'active' : cur <= due + GRACE ? 'matured' : 'late';
  }
  /** One flat list of not-yet-ended HEX stakes. src: wallet | hsi (Hedron list) | actuator | hedron. Deduplicated by HEX stakeId (globally unique). */
  function collect(S, withExt) {
    const out = [], seen = new Set(), cur = S.cur;
    const add = (s, src) => {
      if (!s || s.failed || s.ended || s.stakeId === undefined || s.stakeId === null) return;
      const id = String(s.stakeId); if (seen.has(id)) return;
      const st = status(s, cur); if (st === 'ended') return;
      seen.add(id);
      out.push({ id, hearts: s.hearts, hex: hexNum(s.hearts), lockedDay: s.lockedDay, stakedDays: s.stakedDays, due: s.lockedDay + s.stakedDays, status: st, src, raw: s });
    };
    (S.stakes || []).forEach(s => add(s, 'wallet'));
    if (withExt) {
      (S.hsis || []).forEach(s => add(s, 'hsi'));
      const p = S.ext && S.ext.p;
      if (p) { (p.actuator.stakes || []).forEach(s => add(s, 'actuator')); (p.hedron.stakes || []).forEach(s => add(s, 'hedron')); }
    }
    return out.sort((a, b) => a.due - b.due || (a.id < b.id ? -1 : 1));
  }
  const HLN = () => (typeof window !== 'undefined' && window.__HL && window.__HL.NET) || null;
  const XN = (HLN() && !HLN().actuator) ? 'Hedron' : 'Actuator / Hedron';   /* Actuator only exists on PulseChain */
  const SRC = { wallet: 'your wallet', hsi: 'Hedron HSI', actuator: 'Actuator', hedron: 'Hedron HSI' };

  /* ---------- Feature 3: ladder health. Buckets = rolling years from today (Y1 = ends within the next 365 days). Matured stakes are
     "ready now" and excluded from the score (they are not part of the future ladder). Weighted by HEX. ---------- */
  function health(list, cur, minSpan = 3) {
    const live = list.filter(x => x.due > cur);
    const ready = list.filter(x => x.due <= cur);
    const maxK = live.reduce((m, x) => Math.max(m, Math.ceil((x.due - cur) / 365)), 0);
    const N = Math.max(minSpan, maxK);
    const years = Array.from({ length: N }, (_, i) => ({ k: i + 1, from: cur + 365 * i + 1, to: cur + 365 * (i + 1), hex: 0, n: 0, share: 0 }));
    live.forEach(x => { const b = years[Math.ceil((x.due - cur) / 365) - 1]; b.hex += x.hex; b.n++; });
    const total = years.reduce((a, b) => a + b.hex, 0), readyHex = ready.reduce((a, x) => a + x.hex, 0);
    const res = { cur, N, years, total, count: live.length, ready: { n: ready.length, hex: readyHex }, score: null, coverage: null, evenness: null, gaps: [], gapRuns: [], top: null, label: '', suggestions: [] };
    if (!live.length || total <= 0) return res;
    years.forEach(b => { b.share = b.hex / total; });
    const used = years.filter(b => b.n > 0);
    res.coverage = used.length / N;
    const H = -used.reduce((a, b) => a + (b.share > 0 ? b.share * Math.log(b.share) : 0), 0);
    res.evenness = N > 1 ? Math.max(0, Math.min(1, H / Math.log(N))) : 0;
    res.score = Math.round(100 * (0.4 * res.coverage + 0.6 * res.evenness));
    res.gaps = years.filter(b => b.n === 0).map(b => b.k);
    for (let i = 0; i < res.gaps.length;) { let j = i; while (j + 1 < res.gaps.length && res.gaps[j + 1] === res.gaps[j] + 1) j++; res.gapRuns.push({ from: res.gaps[i], to: res.gaps[j] }); i = j + 1; }
    res.top = used.reduce((m, b) => !m || b.hex > m.hex ? b : m, null);
    res.label = res.score >= 80 ? 'Well spread' : res.score >= 60 ? 'Fairly even' : res.score >= 40 ? 'Uneven' : 'Bunched up';
    /* suggestions: the middle of each empty run of years, longest runs first (ties: sooner first); a rung is only suggested if HEX can hold it (<= 5555 days) */
    const runs = res.gapRuns.map(r => ({ ...r, len: r.to - r.from + 1, mid: (r.from + r.to) / 2 })).sort((a, b) => b.len - a.len || a.from - b.from).slice(0, 4);
    runs.forEach(r => {
      const days = Math.round(365 * (r.mid - 0.5)) - 1;   // a stake created today starts tomorrow, so it ends on cur + 1 + days (the middle of the run)
      if (days < 1 || days > MAXDAYS) return;
      res.suggestions.push({ days, run: r, yrs: yrsTxt(days + 1), end: cur + 1 + days,
        text: `a ~${yrsTxt(days + 1)}-year rung (${nf(days)} days, ends about ${MON[new Date(DAY0 + (cur + 1 + days) * MS).getUTCMonth()]} ${new Date(DAY0 + (cur + 1 + days) * MS).getUTCFullYear()}) would fill ${r.len > 1 ? 'the empty years ' + r.from + '–' + r.to : 'the empty year ' + r.from}` });
    });
    res.suggestions.sort((a, b) => a.days - b.days);
    return res;
  }
  function healthWords(h) {
    if (h.score === null) return 'No active stakes to analyse yet.';
    const parts = [`${nf(h.count)} stakes · ${compact(h.total)} HEX · ${h.years.length - h.gaps.length} of ${h.N} year${h.N > 1 ? 's' : ''} have something ending.`];
    if (h.top) parts.push(`Busiest: Y${h.top.k} (${nf(h.top.share * 100)}%).`);
    parts.push(h.score >= 80 ? 'Well spread.' : h.gaps.length ? 'Fill the empty years for steadier payouts.' : 'Spread it more evenly for steadier payouts.');
    return parts.join(' ');
  }

  /* ---------- Feature 1: calendar events + a client-side .ics file (RFC 5545, all-day events, no network, no account) ---------- */
  const ALARM_DEFAULT = [7, 1];
  /** opts: end (bool), grace (bool), com (bool), other (bool: Icosa unlock + COM payout day), alarms [days before], scopeDays (null = all, else only events within N days) */
  function calEvents(S, list, opts) {
    const o = Object.assign({ end: true, grace: true, com: true, other: true, alarms: ALARM_DEFAULT, scopeDays: null }, opts || {});
    const cur = S.cur, ev = [], lim = o.scopeDays == null ? Infinity : cur + o.scopeDays;
    const push = e => { if (e.day >= cur && e.day <= lim) ev.push(e); };
    const base = x => `HEX stake ID ${x.id}, ${nf(x.hex, 2)} HEX, ${x.stakedDays}-day stake ending HEX day ${x.due} (${iso(x.due)} UTC). HEX days roll over at 00:00 UTC.` + (x.src !== 'wallet' ? ` Held for you through ${SRC[x.src]}: end it on that service's own site.` : '');
    for (const x of list) {
      const hx = nf(x.hex, 0);
      if (o.end) push({ uid: `hex-${x.id}-end@ladrhex.com`, kind: 'end', day: x.due, stakeId: x.id, hex: x.hex, alarms: o.alarms,
        title: `HEX stake ${x.id} ends (${hx} HEX)`, desc: `${base(x)} You can end it penalty-free from this day until ${iso(x.due + GRACE)}; after that HEX charges a late-end penalty. Open ladrhex.com, load your address and use End & Mint.` });
      if (o.grace) push({ uid: `hex-${x.id}-grace@ladrhex.com`, kind: 'grace', day: x.due + GRACE, stakeId: x.id, hex: x.hex, alarms: [1],
        title: `LAST penalty-free day: HEX stake ${x.id} (${hx} HEX)`, desc: `${base(x)} Today is the last day to end it without the late-end penalty.` });
      if (o.com && x.src === 'wallet' && x.stakedDays >= 365 && x.raw.endPay !== undefined && x.raw.endPay !== null && x.raw.endPay === 0n)
        push({ uid: `hex-${x.id}-com@ladrhex.com`, kind: 'com', day: x.due + COM_WIN, stakeId: x.id, hex: x.hex, alarms: [1],
          title: `COM end-bonus window closes: HEX stake ${x.id}`, desc: `${base(x)} The Communis end bonus for this stake can be claimed until this day (the 38 days from maturity). Not claimed yet.` });
    }
    if (o.other) {
      const I = S.icsa;
      if (I && I.wired !== false && I.st && I.st.active && I.left > 0) push({ uid: 'icosa-unlock@ladrhex.com', kind: 'icsa', day: I.unlock + 816, hex: 0, alarms: [1], title: 'Icosa HDRN stake unlocks (penalty-free end)', desc: 'Your Icosa HDRN stake reaches its minimum lock today: from now you can end it without penalty.' });
      if (S.staked && S.staked > 0n && S.nextPayoutDay) push({ uid: `com-payout-${S.nextPayoutDay}@ladrhex.com`, kind: 'payout', day: S.nextPayoutDay, hex: 0, alarms: [1], title: 'Communis staked-COM payout day', desc: 'A staked-COM payout (staked / 80, every 91 days) can be claimed from this HEX day.' });
    }
    return ev.sort((a, b) => a.day - b.day || (a.uid < b.uid ? -1 : 1));
  }
  const icsEsc = t => String(t).replace(/[^\x20-\x7e]/g, '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,');
  const icsDate = d => iso(d).replace(/-/g, '');
  function fold(l) { const o = []; while (l.length > 74) { o.push(l.slice(0, 74)); l = ' ' + l.slice(74); } o.push(l); return o.join('\r\n'); }
  const stamp = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  /** Alarms fire at 09:00 local the given number of days before the all-day event: TRIGGER = -P(n-1)D + 15h before 00:00 of the day. */
  function buildIcs(events, now) {
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//LadrHex//Stake calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:LadrHex stake calendar'];
    const ds = stamp(now || new Date());
    for (const e of events) {
      L.push('BEGIN:VEVENT', 'UID:' + e.uid, 'DTSTAMP:' + ds, 'DTSTART;VALUE=DATE:' + icsDate(e.day), 'DTEND;VALUE=DATE:' + icsDate(e.day + 1),
        'SUMMARY:' + icsEsc(e.title), 'DESCRIPTION:' + icsEsc(e.desc), 'URL:https://ladrhex.com/', 'TRANSP:TRANSPARENT');
      for (const n of [...new Set(e.alarms || [])].filter(n => n >= 1).sort((a, b) => b - a))
        L.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEsc(e.title + (n === 1 ? ' - tomorrow' : ` - in ${n} days`)), `TRIGGER:-P${n - 1}DT15H`, 'END:VALARM');
      L.push('END:VEVENT');
    }
    L.push('END:VCALENDAR');
    return L.map(fold).join('\r\n') + '\r\n';
  }

  function calSummary(list, cur) {
    const up = list.filter(x => x.due > cur), ready = list.filter(x => x.due <= cur);   // a stake whose end day is today can be ended now, same rule as status()
    const within = n => { const a = up.filter(x => x.due - cur <= n); return { n: a.length, hex: a.reduce((s, x) => s + x.hex, 0) }; };
    const grace = ready.filter(x => x.status === 'matured'), late = ready.filter(x => x.status === 'late');
    const m0 = new Date(DAY0 + cur * MS), months = [];
    for (let i = 0; i < 12; i++) { const t = new Date(Date.UTC(m0.getUTCFullYear(), m0.getUTCMonth() + i, 1)); months.push({ key: t.toISOString().slice(0, 7), n: 0, hex: 0 }); }
    const idx = Object.fromEntries(months.map((m, i) => [m.key, i]));
    let later = {};
    up.forEach(x => { const k = monthKey(x.due); if (k in idx) { months[idx[k]].n++; months[idx[k]].hex += x.hex; } else if (k > months[11].key) { const y = k.slice(0, 4); (later[y] = later[y] || { y, n: 0, hex: 0 }); later[y].n++; later[y].hex += x.hex; } });
    const byDay = new Map(); list.forEach(x => { if (!byDay.has(x.due)) byDay.set(x.due, []); byDay.get(x.due).push(x); });
    const rows = [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([day, items]) => ({ day, items, hex: items.reduce((s, x) => s + x.hex, 0),
      flag: day <= cur ? (cur > day + GRACE ? 'late' : 'grace') : day - cur <= 7 ? 'soon' : '', graceLeft: day + GRACE - cur }));
    return { next: up[0] || null, d30: within(30), d90: within(90), d365: within(365), grace, late, months, later: Object.values(later), rows, total: list.length };
  }

  /* ---------- Feature 2: "nothing missed" checklist. Pure read of S + the app's own derive(); no tx logic. status: now | date | done | missed | na ---------- */
  function stakedComInfo(S) {   // same rule as the app's stakeBonusInfo (display only)
    if (S.debt === null || S.debt === undefined || S.nextPayoutDay === null || S.nextPayoutDay === undefined || S.staked === null || S.staked === undefined) return null;
    if (S.debt === 0n) return { n: 0, amt: 0n, covered: true };
    const n = S.cur >= S.nextPayoutDay ? Math.floor((S.cur - S.nextPayoutDay) / 91) + 1 : 0;
    return { n, amt: S.staked * BigInt(n) / 80n, covered: S.staked >= S.debt };
  }
  const unitS = (v, dec, dp = 2) => { v = BigInt(v); const neg = v < 0n; if (neg) v = -v; const s = v.toString().padStart(dec + 1, '0'); const i = s.slice(0, -dec), f = s.slice(-dec, -dec + dp); return (neg ? '-' : '') + nf(Number(i)) + (dp && f.replace(/0+$/, '') ? '.' + f.replace(/0+$/, '') : ''); };
  function checklist(S, derive, opts) {
    const cur = S.cur, G = [], skip = (opts && opts.skipDays) || 0;   /* skipDays: stake-end rows that fall inside the next N days are left out here (the dashboard shows them as a notification instead); default 0 = unchanged */
    const mine = (S.stakes || []).filter(s => !s.failed && !s.unlockedDay).map(s => ({ s, d: derive(s) }));
    const it = (key, status, title, detail, extra) => Object.assign({ key, status, title, detail, date: null, target: null, cta: null, rows: null }, extra || {});
    const row = (s, d, note) => ({ stakeId: String(s.stakeId), label: `Stake ${s.stakeId} · ${nf(hexNum(s.hearts))} HEX`, note });
    /* HEX */
    const hex = [], ready = mine.filter(x => x.d.status === 'matured' || x.d.status === 'late');
    if (ready.length) {
      const late = ready.filter(x => x.d.status === 'late'), tot = ready.reduce((a, x) => a + hexNum(x.s.hearts), 0);
      hex.push(it('hex-ready', 'now', `${ready.length} matured stake${ready.length > 1 ? 's' : ''} ready to end · ${compact(tot)} HEX`,
        late.length ? `${late.length} of them are past the ${GRACE}-day grace window: HEX now charges a late-end penalty that grows each day. End them first.` : `Inside the ${GRACE}-day penalty-free window. Ending them returns your HEX plus its yield.`,
        { target: 'activeP', cta: 'Open End & Mint', rows: ready.map(x => row(x.s, x.d, x.d.status === 'late' ? `late: penalty since ${nice(x.d.penaltyFrom)}` : `penalty-free until ${nice(x.d.endBy)}`)) }));
    } else hex.push(it('hex-ready', 'done', 'No matured stakes waiting to be ended', 'Nothing is past its end day right now.'));
    const fut = mine.filter(x => x.d.status !== 'matured' && x.d.status !== 'late' && x.d.status !== 'pending' && x.d.due - cur > skip).sort((a, b) => a.d.due - b.d.due);
    if (fut.length) { const n0 = fut[0].d.due, same = fut.filter(x => x.d.due === n0); hex.push(it('hex-next', 'date', `Next stake matures: ${same.length > 1 ? same.length + ' stakes' : 'stake ' + same[0].s.stakeId}`, `${compact(same.reduce((a, x) => a + hexNum(x.s.hearts), 0))} HEX · ${n0 - cur} day${n0 - cur === 1 ? '' : 's'} from now`, { date: n0, target: 'activeP', cta: 'Open Portfolio' })); }
    const pend = mine.filter(x => x.d.status === 'pending');
    if (pend.length) hex.push(it('hex-pending', 'date', `${pend.length} stake${pend.length > 1 ? 's' : ''} not started yet`, 'You can still end a not-started stake with a full refund and no penalty.', { date: Math.min(...pend.map(x => x.s.lockedDay)), target: 'activeP', cta: 'Open Portfolio' }));
    const extReady = collect(S, true).filter(x => x.src !== 'wallet' && x.due <= cur);
    if (extReady.length) hex.push(it('hex-ext', 'now', `${extReady.length} stake${extReady.length > 1 ? 's' : ''} held through ${XN} ${extReady.length > 1 ? 'are' : 'is'} mature`, 'LadrHex can only show these. End them on that service\'s own site.', { target: 'extP', cta: 'Open Other protocols' }));
    G.push({ id: 'hex', title: 'HEX stakes', items: hex });
    /* HDRN */
    const hd = [], un = x => x.d.unminted, big = x => x.d.hdrnEst || 0n;
    const rdy = ready.filter(x => un(x) === null || un(x) > 0);
    if (ready.some(x => un(x) === null)) hd.push(it('hdrn-unk', 'na', 'HDRN: some stakes could not be read', 'Reload to retry.'));
    if (rdy.filter(x => un(x) > 0).length) { const t = rdy.reduce((a, x) => a + big(x), 0n); hd.push(it('hdrn-mint', 'now', `HDRN to mint on matured stakes: about ${unitS(t, 9, 0)} HDRN`, 'Minted automatically in the same End & Mint step (mint first, then end).', { target: 'activeP', cta: 'Open End & Mint' })); }
    else if (!hd.length) hd.push(it('hdrn-mint', 'done', 'All HDRN on matured stakes is minted', ready.length ? 'Nothing left to mint before ending.' : 'No matured stakes.'));
    const act = mine.filter(x => x.d.status !== 'matured' && x.d.status !== 'late' && x.d.status !== 'pending' && un(x) > 0);
    if (act.length) { const t = act.reduce((a, x) => a + big(x), 0n); hd.push(it('hdrn-accr', 'date', `About ${unitS(t, 9, 0)} HDRN accrued on ${act.length} active stakes`, 'Hedron can mint it on any day after a stake starts; End & Mint mints the rest before ending.', { date: Math.min(...act.map(x => x.d.due)), target: 'activeP', cta: 'Open Portfolio' })); }
    G.push({ id: 'hdrn', title: 'Hedron · HDRN', items: hd });
    /* COM */
    const cm = [];
    const startC = mine.filter(x => x.d.comStart === 'claimable'), startT = mine.filter(x => x.d.comStart === 'tomorrow'), startD = mine.filter(x => x.d.comStart === 'claimed');
    if (startC.length) cm.push(it('com-start', 'now', `COM start bonus claimable on ${startC.length} stake${startC.length > 1 ? 's' : ''}`, 'Claim soon: it shrinks as the HEX share rate rises.', { target: 'comP', cta: 'Open COM start bonus', rows: startC.map(x => row(x.s, x.d, 'start bonus open')) }));
    if (startT.length) cm.push(it('com-start-t', 'date', `COM start bonus opens for ${startT.length} new stake${startT.length > 1 ? 's' : ''}`, 'Available from each stake\'s first day.', { date: Math.min(...startT.map(x => x.s.lockedDay)), target: 'comP', cta: 'Open COM' }));
    if (!startC.length && !startT.length) cm.push(it('com-start', startD.length ? 'done' : 'na', startD.length ? `COM start bonus claimed on ${startD.length} stake${startD.length > 1 ? 's' : ''}` : 'No stake qualifies for a COM start bonus', startD.length ? 'Nothing left to claim.' : 'It needs a stake of 180 days or more and over 9,999 shares.'));
    const win = mine.filter(x => x.d.comWin === 'open' || x.d.comWin === 'closing'), upcAll = mine.filter(x => x.d.comWin === 'upcoming').sort((a, b) => a.d.due - b.d.due), upc = upcAll.filter(x => x.d.due - cur > skip);
    const miss = mine.filter(x => x.d.comWin === 'missed'), got = mine.filter(x => x.d.comWin === 'claimed');
    if (win.length) { const c = win.reduce((m, x) => Math.min(m, x.d.comClose), 1e9); cm.push(it('com-end', 'now', `COM end bonus open on ${win.length} stake${win.length > 1 ? 's' : ''}`, `The window for the soonest closes ${nice(c)}${win.some(x => x.d.comWin === 'closing') ? ' (closing soon)' : ''}. Claiming is part of End & Mint.`, { date: c, target: 'activeP', cta: 'Open End & Mint', rows: win.map(x => row(x.s, x.d, `closes ${nice(x.d.comClose)}`)) })); }
    if (upc.length) cm.push(it('com-end-up', 'date', `COM end bonus: ${upc.length} stake${upc.length > 1 ? 's' : ''} still to come`, `Next opens when stake ${upc[0].s.stakeId} matures. The window then stays open 38 days.`, { date: upc[0].d.due, target: 'activeP', cta: 'Open Portfolio' }));
    if (miss.length) cm.push(it('com-end-miss', 'missed', `COM end bonus window closed on ${miss.length} stake${miss.length > 1 ? 's' : ''}`, 'The 38-day window is over; it can no longer be claimed.', { target: 'comP', cta: 'Open COM' }));
    if (got.length && !win.length) cm.push(it('com-end-done', 'done', `COM end bonus claimed on ${got.length} stake${got.length > 1 ? 's' : ''}`, 'Nothing more to claim on those.'));
    if (!win.length && !upcAll.length && !miss.length && !got.length) cm.push(it('com-end', 'na', 'No stake qualifies for a COM end bonus', 'It needs a stake of 365 days or more.'));
    const sb = stakedComInfo(S);
    if (sb === null) cm.push(it('com-pay', 'na', 'Staked-COM payout: not readable', 'Reload to retry.'));
    else if (sb.n > 0) cm.push(it('com-pay', 'now', `Staked-COM payout claimable: ${sb.n} × about ${unitS(sb.amt / BigInt(sb.n), 12, 2)} COM`, sb.covered ? 'Paid out as liquid COM; your staked COM stays staked.' : 'Blocked: staked COM does not cover the end-bonus debt.', { target: 'comP', cta: 'Open payout' }));
    else if (S.debt === 0n) cm.push(it('com-pay', 'done', 'No staked-COM payout due', 'No end-bonus debt yet, so there is nothing to pay out.'));
    else cm.push(it('com-pay', 'date', 'Next staked-COM payout', `Payouts come every 91 days (staked ÷ 80).`, { date: S.nextPayoutDay, target: 'comP', cta: 'Open COM' }));
    G.push({ id: 'com', title: 'Communis · COM', items: cm });
    /* Icosa */
    const ic = [], I = S.icsa;
    if (!I) ic.push(it('icsa', 'na', 'Icosa not read', S.icsaErr ? 'Could not read Icosa: ' + S.icsaErr : 'Optional; loads after your stakes.'));
    else if (I.wired === false) ic.push(it('icsa', 'na', 'Icosa disabled', 'The safety check failed, so Icosa is not shown.'));
    else if (!I.st.active) ic.push(it('icsa', 'na', 'No Icosa stake', 'Optional. Icosa locks HDRN to earn ICSA; you never need it for your HEX.'));
    else if (I.left > 0) ic.push(it('icsa', 'date', `Icosa HDRN stake unlocks (${I.left} day${I.left === 1 ? '' : 's'} left)`, `Ending before ${nice(I.unlock + 816)} costs part of your HDRN.`, { date: I.unlock + 816, target: 'icsaP', cta: 'Open Icosa' }));
    else ic.push(it('icsa', 'now', 'Icosa stake is past its minimum lock', I.endNow ? `Ending now pays about ${unitS(I.endNow.icsa, 9, 2)} ICSA and returns your HDRN with no penalty.` : 'You can end it without penalty.', { target: 'icsaP', cta: 'Open Icosa' }));
    G.push({ id: 'icsa', title: 'Icosa · ICSA (optional)', items: ic });
    const all = G.flatMap(g => g.items), c = s => all.filter(x => x.status === s).length;
    return { groups: G, now: c('now'), date: c('date'), done: c('done'), missed: c('missed'), na: c('na') };
  }


  /* ---------- Year drill-down: which MONTHS of a year have a stake ending, and which are empty. Pure; display only.
     A stake lands in the month of its UTC end day (the same HEX day -> date conversion as everywhere else). Only plain Numbers are used
     (x.hex was converted from BigInt hearts by hexNum when the list was built), so no BigInt can leak in here. ---------- */
  const dayOf = (y, m, d) => Math.round((Date.UTC(y, m, d) - DAY0) / MS);          // HEX day of a UTC calendar date (month may overflow: m = 12 is next January)
  const yearOf = d => new Date(DAY0 + d * MS).getUTCFullYear();
  /** Calendar months covering HEX days [from, to], each clipped to that range. Counts stakes (list items with .due and .hex) by end day.
      A month with no stake is state 'gap'; wholly before today it is 'past' and wholly beyond HEX's 5555-day limit it is 'beyond' (neither is a gap you could fill). */
  function monthBuckets(list, from, to, cur) {
    const out = [], a = new Date(DAY0 + from * MS); let y = a.getUTCFullYear(), m = a.getUTCMonth();
    for (let guard = 0; guard < 400; guard++) {
      const ms = dayOf(y, m, 1), me = dayOf(y, m + 1, 1) - 1, lo = Math.max(ms, from), hi = Math.min(me, to);
      if (lo > to) break;
      out.push({ year: y, month: m, key: y + '-' + String(m + 1).padStart(2, '0'), from: lo, to: hi, partial: lo > ms || hi < me, n: 0, hex: 0, ready: 0, ids: [], state: 'gap' });
      if (++m > 11) { m = 0; y++; }
    }
    if (!out.length) return out;
    const y0 = out[0].year, m0 = out[0].month;
    for (const x of list) {
      if (!x || !(x.due >= from && x.due <= to)) continue;
      const t = new Date(DAY0 + x.due * MS), b = out[(t.getUTCFullYear() - y0) * 12 + t.getUTCMonth() - m0]; if (!b) continue;
      b.n++; b.hex += Number(x.hex) || 0; if (x.due <= cur) b.ready++; if (b.ids.length < 8) b.ids.push(x.id);
    }
    for (const b of out) b.state = b.n ? 'on' : b.to < cur ? 'past' : b.from > cur + 1 + MAXDAYS ? 'beyond' : 'gap';
    return out;
  }
  const monLbl = (b, withYear) => MON[b.month] + (withYear ? ' ’' + String(b.year).slice(2) : '') + (b.partial ? ' (part)' : '');
  /** One summary line for a set of month buckets: "Missing: Feb, Jul" / "No gaps ..." */
  function gapText(months, withYear) {
    const gaps = months.filter(b => b.state === 'gap'), real = months.filter(b => b.state !== 'past' && b.state !== 'beyond');
    if (!months.some(b => b.n)) return real.length ? (gaps.length === real.length ? 'No stakes end in any of these months.' : 'Nothing ends here.') : 'Nothing to show for this period.';
    if (!gaps.length) return 'No gaps: something ends in every month' + (real.length < months.length ? ' that is still ahead.' : '.');
    return 'Missing: ' + gaps.map(b => monLbl(b, withYear)).join(', ');
  }
  /** A calendar year (UTC) of stakes: 12 month buckets + totals + the missing months. */
  function yearView(list, year, cur) {
    const months = monthBuckets(list, dayOf(year, 0, 1), dayOf(year + 1, 0, 1) - 1, cur);
    const gaps = months.filter(b => b.state === 'gap');
    return { year, months, gaps, missing: gaps.map(b => MON[b.month]), n: months.reduce((a, b) => a + b.n, 0), hex: months.reduce((a, b) => a + b.hex, 0), text: gapText(months, false) };
  }
  /** Every calendar year from this one through the last year a stake could end (today + 1 + 5555 days) or does end, with its totals and gap count. */
  function calYears(list, cur) {
    let lo = yearOf(cur), hi = yearOf(cur + 1 + MAXDAYS); for (const x of list) if (x.due >= 0) { hi = Math.max(hi, yearOf(x.due)); lo = Math.min(lo, yearOf(x.due)); }   // a stake that matured in an earlier year and was never ended still gets its year chip
    const out = []; for (let y = lo; y <= hi && out.length < 40; y++) { const v = yearView(list, y, cur); out.push({ year: y, n: v.n, hex: v.hex, gaps: v.gaps.length }); }
    return out;
  }
  /** The months inside one of the ladder-health years (Y<k> = the k-th 365 days from today), clipped so the counts add up to that year's bar. list = not-yet-matured stakes. */
  function healthYearView(list, h, k) {
    const b = h.years[k - 1]; if (!b) return null;
    const months = monthBuckets(list.filter(x => x.due > h.cur), b.from, b.to, h.cur), gaps = months.filter(m => m.state === 'gap');
    return { k, from: b.from, to: b.to, months, gaps, n: months.reduce((a, m) => a + m.n, 0), hex: months.reduce((a, m) => a + m.hex, 0), text: gapText(months, true) };
  }

  /* ---------- "Fill The Gap": pure model (no DOM, no network). Proposes new end days in the empty months of the stake calendar. ----------
     A rung of `days` days created today starts tomorrow, so it ends on HEX day cur + 1 + days (the builder's "-> ends" date and the health suggestions use the same rule).
     Every end day of every stake in `list` (wallet + HSI + Actuator) is avoided. Only days inside [minDays, maxDays] (within HEX's 1..5555) are ever used. */
  const GAP_MAXN = 20, GAP_MIN_HEX = 1;   // builder holds at most 20 rungs; each generated rung gets at least 1 HEX
  const clampI = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(v)));
  /** deterministic PRNG for tests (mulberry32): seededRng(7)() -> [0,1) */
  function seededRng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  /** the real source of randomness: crypto.getRandomValues, 53 random bits -> [0,1) */
  function cryptoRng() { const c = (typeof crypto !== 'undefined' && crypto.getRandomValues) ? crypto : require('crypto').webcrypto; return () => { const a = new Uint32Array(2); c.getRandomValues(a); return (a[0] * 2097152 + (a[1] >>> 11)) / 9007199254740992; }; }
  /** "1,234.5" -> hearts (BigInt, 8 decimals); null if it is not a plain positive amount */
  function parseHearts(s) { let t = String(s == null ? '' : s).trim(); if (t.includes(',')) { if (!/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(t)) return null; t = t.replace(/,/g, ''); }   /* same rule as the app's amount fields: a comma is only a thousands separator (1,000.5); "1,5" (decimal comma) is refused, never read as 15 */
    if (!/^(\d{1,15}(\.\d{0,8})?|\.\d{1,8})$/.test(t)) return null; const [w, f = ''] = t.split('.'); const h = BigInt(w || '0') * 100000000n + BigInt((f + '00000000').slice(0, 8)); return h > 0n ? h : null; }
  /** Sum of the builder's rung amount strings (hearts, BigInt), or null if any rung is empty / not a valid positive amount. */
  const rungSum = arr => { let t = 0n; if (!arr || !arr.length) return null; for (const v of arr) { const h = parseHearts(v); if (h === null) return null; t += h; } return t; };
  const heartsNice = h => { const t = heartsStr(h), i = t.indexOf('.'), w = i < 0 ? t : t.slice(0, i); return w.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (i < 0 ? '' : t.slice(i)); };
  const heartsStr = h => { const w = h / 100000000n, f = String(h % 100000000n).padStart(8, '0').replace(/0+$/, ''); return String(w) + (f ? '.' + f : ''); };
  /** Empty calendar months (no stake of `list` ends anywhere in the month) that overlap the end-day window [first, last], clipped to it. */
  function emptyMonths(list, first, last) {
    const cnt = new Map(); for (const x of list) if (x && Number.isFinite(x.due)) { const k = monthKey(x.due); cnt.set(k, (cnt.get(k) || 0) + 1); }
    const out = [], a = new Date(DAY0 + first * MS); let y = a.getUTCFullYear(), m = a.getUTCMonth();
    for (let g = 0; g < 400; g++) {
      const ms = dayOf(y, m, 1), me = dayOf(y, m + 1, 1) - 1, from = Math.max(ms, first), to = Math.min(me, last); if (from > last) break;
      const key = y + '-' + String(m + 1).padStart(2, '0'), n = cnt.get(key) || 0;
      out.push({ key, year: y, month: m, from, to, partial: from > ms || to < me, n, empty: n === 0 });
      if (++m > 11) { m = 0; y++; }
    }
    return out;
  }
  /** evenly spread pick of k out of n indices (k <= n) */
  const spreadIdx = (n, k) => Array.from({ length: k }, (_, i) => Math.floor((i + 0.5) * n / k));
  /**
   * gapPlan(list, cur, o) -> { ok, error, days[], rungs[{days,end,hearts}], first, last, minDays, maxDays, emptyBefore, emptyAfter, ... }
   * o: { mode:'tidy'|'random', unit:'month'|'day', maxStakes (1..20), minDays (>=1, default 1), maxDays (<=5555, default 5555), totalHearts (BigInt|null), rng }
   */
  function gapPlan(list, cur, o) {
    o = o || {}; const mode = o.mode === 'random' ? 'random' : 'tidy', unit = o.unit === 'day' ? 'day' : 'month';
    const res = { ok: false, error: '', mode, unit, days: [], rungs: [], cur, minDays: 1, maxDays: MAXDAYS, first: 0, last: 0, emptyBefore: 0, emptyAfter: 0, poolMonths: 0, total: null };
    if (!Number.isFinite(cur)) { res.error = 'The current HEX day is not known yet.'; return res; }
    const minD = o.minDays == null || o.minDays === '' ? 1 : Number(o.minDays), maxD = o.maxDays == null || o.maxDays === '' ? MAXDAYS : Number(o.maxDays);
    if (!Number.isFinite(minD) || !Number.isFinite(maxD)) { res.error = 'Enter the range as a number.'; return res; }
    res.minDays = clampI(minD, 1, MAXDAYS); res.maxDays = clampI(maxD, 1, MAXDAYS);
    if (res.minDays > res.maxDays) { res.error = '“Not sooner than” is later than “How far out”. Make the range at least one day wide.'; return res; }
    let N = Number(o.maxStakes); if (!Number.isFinite(N) || N < 1) { res.error = 'Max stakes must be at least 1.'; return res; } N = Math.min(GAP_MAXN, Math.floor(N));
    let total = null; if (o.totalHearts !== undefined && o.totalHearts !== null) { if (typeof o.totalHearts !== 'bigint' || o.totalHearts <= 0n) { res.error = 'Total HEX must be a positive amount.'; return res; } total = o.totalHearts; res.total = total;
      const cap = total / (BigInt(GAP_MIN_HEX) * 100000000n); if (cap < 1n) { res.error = 'Total HEX is too small: each stake gets at least 1 HEX.'; return res; } if (cap < BigInt(N)) { N = Number(cap); res.limitedByTotal = true; } }
    const rng = o.rng || cryptoRng(), first = cur + 1 + res.minDays, last = cur + 1 + res.maxDays; res.first = first; res.last = last;
    const used = new Set(); for (const x of list) if (x && Number.isFinite(x.due)) used.add(x.due);
    const months = emptyMonths(list, first, last), empties = months.filter(m => m.empty);
    res.emptyBefore = empties.length; res.poolMonths = months.length;
    let picks = [];   // end days
    if (unit === 'month') {
      const sel = empties.length <= N ? empties : spreadIdx(empties.length, N).map(i => empties[i]);
      picks = sel.map(m => mode === 'tidy' ? ((d15) => d15 >= m.from && d15 <= m.to ? d15 : Math.floor((m.from + m.to) / 2))(dayOf(m.year, m.month, 15)) : m.from + Math.floor(rng() * (m.to - m.from + 1)));
    } else if (mode === 'tidy') {
      const pts = [first - 1, ...[...used].filter(d => d >= first && d <= last).sort((a, b) => a - b), last + 1];
      for (let k = 0; k < N; k++) { let bi = -1, bs = 0; for (let i = 0; i + 1 < pts.length; i++) { const s = pts[i + 1] - pts[i] - 1; if (s > bs) { bs = s; bi = i; } } if (bi < 0) break; const d = Math.floor((pts[bi] + pts[bi + 1]) / 2); picks.push(d); pts.splice(bi + 1, 0, d); }
    } else {
      const pool = []; for (let d = first; d <= last; d++) if (!used.has(d)) pool.push(d);
      const k = Math.min(N, pool.length); for (let i = 0; i < k; i++) { const a = Math.floor(i * pool.length / k), b = Math.floor((i + 1) * pool.length / k); picks.push(pool[a + Math.floor(rng() * (b - a))]); }
    }
    picks = [...new Set(picks)].filter(d => d >= first && d <= last && !used.has(d)).sort((a, b) => a - b);
    res.days = picks.map(d => d - cur - 1);
    const k = picks.length, each = total && k ? total / BigInt(k) : null;
    res.rungs = picks.map((d, i) => ({ days: d - cur - 1, end: d, hearts: total ? (i === k - 1 ? total - each * BigInt(k - 1) : each) : null }));
    const after = list.concat(picks.map((d, i) => ({ id: 'new' + i, due: d, hex: res.rungs[i].hearts ? hexNum(res.rungs[i].hearts) : 0 })));
    res.emptyAfter = emptyMonths(after, first, last).filter(m => m.empty).length;
    res.ok = true; if (!k) res.error = unit === 'month' ? (months.length ? 'No empty months in this range: something already ends in every month. Try “any free day”, or a wider range.' : 'This range holds no months.') : 'Every day in this range already has a stake ending.';
    return res;
  }

  /* ---------- Dismiss + "ending soon" model (pure; the DOM part only paints what these return).
     - A checklist item is hidden by remembering its IDENTITY (key + status + the stake ids / date it is about) per wallet + chain in localStorage.
       If the underlying state turns into something else (another stake becomes ready, a date moves, a "now" item turns "done") the identity
       changes, so it shows again. Nothing is deleted: "Show hidden" lists them and a tick restores them.
     - Anything that happens within the next SOON_DAYS HEX days (stake end days, other dated items) is NOT a checklist row: it becomes a
       compact in-page reminder. No browser Notification API, nothing is sent anywhere.
     - Window = 1..SOON_DAYS days ahead: "exactly 7 days" is IN, 8 is OUT. 0 days (end day is today, i.e. already mature) and the past keep their
       normal "ready to end" row. Days are whole HEX days (UTC, they roll over at 00:00 UTC), never local-time arithmetic. */
  const SOON_DAYS = 7, NM_PFX = 'ladrhex.nm.v1:', NM_CHAIN = (HLN() && HLN().id === 'eth') ? '1' : '369', NM_MAX = 300, NM_KEY_RE = /^[A-Za-z0-9:_.,|-]{1,120}$/, ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
  const h32 = str => { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); };
  const nmStoreKey = addr => (typeof addr === 'string' && ADDR_RE.test(addr)) ? NM_PFX + NM_CHAIN + ':' + addr.toLowerCase() : null;
  function nmStore() { try { return (typeof localStorage !== 'undefined' && localStorage) || null; } catch (e) { return null; } }
  function loadDismissed(addr, store) {
    const out = new Set(), k = nmStoreKey(addr), st = store === undefined ? nmStore() : store; if (!k || !st) return out;
    try { const v = JSON.parse(st.getItem(k) || '[]'); if (Array.isArray(v)) v.slice(-NM_MAX).forEach(x => { if (typeof x === 'string' && NM_KEY_RE.test(x)) out.add(x); }); } catch (e) { /* corrupt or blocked storage: start empty */ }
    return out;
  }
  function saveDismissed(addr, set, store) {
    const k = nmStoreKey(addr), st = store === undefined ? nmStore() : store; if (!k || !st) return false;
    try { const arr = [...set].filter(x => NM_KEY_RE.test(x)).slice(-NM_MAX); if (arr.length) st.setItem(k, JSON.stringify(arr)); else st.removeItem(k); return true; } catch (e) { return false; }
  }
  const itemId = i => 'i:' + i.key + ':' + i.status + ':' + (i.status === 'date' && i.date != null ? i.date : '') + ':' + (i.rows && i.rows.length ? h32(i.rows.map(r => r.stakeId).sort().join(',')) : '');
  const inSoon = (day, cur) => typeof day === 'number' && typeof cur === 'number' && Number.isFinite(day) && Number.isFinite(cur) && day - cur >= 1 && day - cur <= SOON_DAYS;
  const inDays = d => d === 1 ? 'tomorrow' : 'in ' + d + ' days';
  const SRC_NAME = { hsi: 'a HEX Stake Instance (HSI)', actuator: 'Actuator', hedron: 'Hedron' };
  /* stake-end reminders: one card per end day, built from the not-yet-dismissed stakes of that day */
  function soonEnds(list, cur, dismissed) {
    const by = new Map(); (list || []).forEach(x => { if (!inSoon(x.due, cur)) return; if (!by.has(x.due)) by.set(x.due, []); by.get(x.due).push(x); });
    const live = [], hidden = [];
    [...by.keys()].sort((a, b) => a - b).forEach(day => {
      const mem = by.get(day).slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)), dn = day - cur;
      [[mem.filter(x => !dismissed.has('e:' + x.id)), live], [mem.filter(x => dismissed.has('e:' + x.id)), hidden]].forEach(([m, dst]) => {
        if (!m.length) return;
        const tot = m.reduce((a, x) => a + x.hex, 0), ext = m.filter(x => x.src !== 'wallet'), many = m.length > 1;
        dst.push({ kind: 'end', day, days: dn, keys: m.map(x => 'e:' + x.id), ids: m.map(x => x.id),
          title: many ? `${m.length} stakes end ${inDays(dn)}` : `Stake ${m[0].id} ends ${inDays(dn)}`,
          detail: `${nice(day)} (from 00:00 UTC) · ${compact(tot)} HEX. ${many ? 'You can end them' : 'You can end it'} penalty-free from that day until ${nice(day + GRACE)}.` + (ext.length ? ` ${ext.length === m.length ? (many ? 'They are' : 'It is') : ext.length + ' of them are'} held through ${[...new Set(ext.map(x => SRC_NAME[x.src] || x.src))].join(' / ')}: LadrHex can only show ${ext.length > 1 ? 'those' : 'that one'}.` : ''),
          target: 'activeP', cta: 'Open Portfolio' });
      });
    });
    return { live, hidden };
  }
  /* Legacy checklist model: visible rows (with a hidden flag), counts for what is still showing, and the reminders. */
  function checklistView(S, derive, list, dismissed) {
    dismissed = dismissed || new Set(); const cur = S.cur;
    const C = checklist(S, derive, { skipDays: SOON_DAYS }), STAKE_END = { 'hex-next': 1, 'com-end-up': 1 };
    const gen = [], genHid = [];
    const groups = C.groups.map(g => ({ id: g.id, title: g.title, items: g.items.filter(i => {
      if (i.status === 'date' && inSoon(i.date, cur)) {
        if (STAKE_END[i.key]) return false;   /* covered by the per-stake end reminder */
        const id = 'n:' + i.key + ':' + i.date, dn = i.date - cur, card = { kind: 'item', id, keys: [id], days: dn, day: i.date, title: i.title, detail: `${i.detail} (${inDays(dn)}, ${nice(i.date)})`, target: i.target, cta: i.cta };
        (dismissed.has(id) ? genHid : gen).push(card); return false;
      }
      return true;
    }).map(i => { const id = itemId(i); return Object.assign({}, i, { id, hidden: dismissed.has(id) }); }) }));
    const flat = groups.flatMap(g => g.items), vis = flat.filter(i => !i.hidden), c = s => vis.filter(i => i.status === s).length;
    const ends = soonEnds(list, cur, dismissed);
    const soonLive = ends.live.concat(gen).sort((a, b) => a.days - b.days), soonHid = ends.hidden.concat(genHid).sort((a, b) => a.days - b.days);
    return { groups, now: c('now'), date: c('date'), done: c('done'), missed: c('missed'), na: c('na'),
      hiddenN: flat.length - vis.length, hiddenNow: flat.filter(i => i.hidden && i.status === 'now').length, soon: soonLive, soonHidden: soonHid };
  }

  const LF = { gapPlan, emptyMonths, expiringModel, parseHearts, heartsStr, seededRng, GAP_MAXN, GAP_MIN_HEX, MAXDAYS, iso, nice, dayOf, monthBuckets, yearView, calYears, healthYearView, gapText, status, collect, health, healthWords, calEvents, buildIcs, calSummary, checklist, checklistView, rungSum, heartsNice, itemId, soonEnds, inSoon, loadDismissed, saveDismissed, nmStoreKey, SOON_DAYS, stakedComInfo, hexNum, compact, nf, GRACE, COM_WIN, ALARM_DEFAULT };
  if (typeof document === 'undefined' || !document.getElementById('lfCal')) { if (typeof module !== 'undefined' && module.exports) module.exports = LF; return; }
  window.__LF = LF;

  /* =========================== UI (DOM) =========================== */
  const $ = id => document.getElementById(id), H = () => window.__HL;
  /* small '?' tap-to-expand tip: a native <details> (no script, no external anything). The detail text stays in the DOM. */
  const tip = (text, cls) => { const d = mk('details', 'lfTip' + (cls ? ' ' + cls : '')), sm = mk('summary', null, '?', { 'aria-label': 'More info', title: 'More info' }); d.append(sm, mk('span', 'lfTipB', text)); return d; };
  const CRIT = /penalt|blocked|costs|refund|grace|can only show|cannot|never/i;   /* safety-relevant detail lines always stay visible */
  const mk = (t, cls, txt, at) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; if (at) for (const k in at) e.setAttribute(k, at[k]); return e; };
  const NS = 'http://www.w3.org/2000/svg', sv = (t, at, txt) => { const e = document.createElementNS(NS, t); for (const k in at || {}) e.setAttribute(k, at[k]); if (txt != null) e.textContent = txt; return e; };
  const fire = (el, ev) => el.dispatchEvent(new Event(ev, { bubbles: true }));
  const pill = (t, c) => mk('span', 'pill ' + c, t);
  const ST = { now: ['claimable now', 'p-warn'], date: ['available on date', 'p-info'], done: ['done', 'p-ok'], missed: ['window closed', 'p-bad'], na: ['n/a', 'p-mut'] };
  const state = { ext: true, alarms: new Set([7, 1]), kinds: { end: true, grace: false, com: false, other: true }, scope: 'all', agendaAll: false, calYear: null, hYear: 1, openRows: new Set(), sig: {} };

  /* jump to an EXISTING panel / button and highlight it. Never calls a transaction function. */
  const shown = e => !!(e && (e.offsetParent || e.getClientRects().length));
  function jump(target, stakeId, from) {
    let el = null;
    if (stakeId) el = $('pfStake-' + String(stakeId));
    el = el || $(target);
    if (!shown(el)) {   // e.g. view-only address: the action panel is not available, say so instead of doing nothing
      if (from) { const old = from.parentNode.querySelector('.lfHint'); if (old) old.remove(); from.after(mk('span', 'small lfHint', ' This section is not loaded yet. Load the portfolio to view it.', { role: 'status' })); }
      return;
    }
    el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    el.classList.remove('lfFlash'); void el.offsetWidth; el.classList.add('lfFlash'); setTimeout(() => el.classList.remove('lfFlash'), 2400);
  }
  function scopeToggle(onChange) {
    const l = mk('label', 'small lfScope'), c = mk('input', null, null, { type: 'checkbox' }); c.checked = state.ext;
    c.addEventListener('change', () => { state.ext = c.checked; onChange(); }); l.append(c, (HLN() && !HLN().actuator ? ' Include stakes held for you through Hedron HSI' : ' Include stakes held for you through Actuator / Hedron HSI'));
    return l;
  }
  function download(name, text, type) {
    const a = mk('a', null, null, { download: name, href: URL.createObjectURL(new Blob([text], { type })) });
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  const hexLbl = x => nf(x, x < 100 ? 2 : 0) + ' HEX';


  /* ---------------- year drill-down UI (shared by the calendar and ladder health) ---------------- */
  /** 12 (or 13 for a rolling year) month tiles: stake count + HEX ending; empty months are dashed with "No stakes end". */
  function monthGrid(months, opts) {
    const o = Object.assign({ withYear: false, label: 'Months' }, opts || {});
    const wrap = mk('div', 'lfYM'), mx = Math.max(1, ...months.map(b => b.hex));
    const gaps = months.filter(b => b.state === 'gap');
    wrap.append(mk('div', 'lfYMsum ' + (gaps.length ? 'gap' : months.some(b => b.n) ? 'ok' : ''), gapText(months, o.withYear), { role: 'status' }));
    const ul = mk('ul', 'lfYMGrid', null, { 'aria-label': o.label });
    months.forEach(b => {
      const rng = b.partial ? ` · ${b.from === b.to ? nice(b.from) : nice(b.from) + ' – ' + nice(b.to)}` : '';
      const li = mk('li', 'lfYMon ' + b.state, null, { 'aria-label': `${MON[b.month]} ${b.year}${b.partial ? ' (part of the month)' : ''}: ` + (b.n ? `${b.n} stake${b.n === 1 ? '' : 's'} ending, ${hexLbl(b.hex)}` : b.state === 'gap' ? 'no stakes end' : b.state === 'past' ? 'already passed' : 'beyond the 5,555-day HEX limit') });
      li.append(mk('b', 'lfYMn', MON[b.month] + (o.withYear ? ' ’' + String(b.year).slice(2) : '')));
      if (b.n) { const bw = mk('div', 'lfYMBar'), bi = mk('i'); bi.style.width = Math.max(6, Math.round(b.hex / mx * 100)) + '%'; bw.append(bi);
        li.append(mk('span', 'lfYMc', `${b.n} stake${b.n === 1 ? '' : 's'}`), mk('span', 'lfYMh', compact(b.hex) + ' HEX'), bw); if (b.ready) li.append(mk('span', 'small lfYMr', `${b.ready} ready now`)); }
      else li.append(mk('span', 'lfYMc', b.state === 'gap' ? 'No stakes end' : b.state === 'past' ? 'passed' : 'beyond limit'));
      if (b.partial) li.append(mk('span', 'small lfYMp', b.from === b.to ? nice(b.from) : `${new Date(DAY0 + b.from * MS).getUTCDate()}–${nice(b.to)}`));
      ul.append(li);
    });
    wrap.append(ul); return wrap;
  }
  /** Calendar panel: one button per calendar year (up to the 5,555-day horizon). Pick one to see its 12 months and the empty ones. */
  function yearBrowser(S, list) {
    const box = mk('div', 'lfYB'), years = calYears(list, S.cur), mxH = Math.max(1, ...years.map(y => y.hex));
    const hd = mk('div', 'lfH3'); hd.append(mk('h3', 'clH3', 'Browse by year'), tip('Pick a year to see which months have no stake ending.'));
    const row = mk('div', 'lfYears', null, { role: 'group', 'aria-label': 'Pick a year' }), det = mk('div', 'lfYDet', null, { role: 'region', 'aria-live': 'polite', 'aria-label': 'Months of the chosen year' });
    if (!years.some(y => y.year === state.calYear)) state.calYear = (years.find(y => y.year === yearOf(S.cur)) || years[0]).year;
    const btns = years.map(y => {
      const b = mk('button', 'lfYr' + (y.n ? ' on' : ' empty'), null, { type: 'button', 'data-year': String(y.year), 'aria-pressed': 'false',
        'aria-label': `${y.year}: ${y.n ? `${y.n} stake${y.n === 1 ? '' : 's'} ending, ${compact(y.hex)} HEX` : 'no stakes end'}${y.gaps ? `, ${y.gaps} empty month${y.gaps === 1 ? '' : 's'}` : ''}` });
      const bar = mk('span', 'lfYrBar'), bi = mk('i'); bi.style.width = y.n ? Math.max(8, Math.round(y.hex / mxH * 100)) + '%' : '0%'; bar.append(bi);
      b.append(mk('b', 'lfYrY', String(y.year)), mk('span', 'lfYrN', y.n ? `${y.n} stk · ${compact(y.hex)}` : 'none'), bar, mk('span', 'lfYrG', y.gaps ? `${y.gaps} empty mo` : 'every month'));
      b.addEventListener('click', () => { state.calYear = y.year; show(); });
      b.addEventListener('keydown', e => { const i = btns.indexOf(b), j = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? btns.length - 1 : -1; if (j >= 0 && j < btns.length) { e.preventDefault(); btns[j].focus(); } });
      return b;
    });
    row.append(...btns);
    function show() {
      btns.forEach(b => { const on = Number(b.dataset.year) === state.calYear; b.classList.toggle('sel', on); b.setAttribute('aria-pressed', String(on)); });
      const v = yearView(list, state.calYear, S.cur), dh = mk('div', 'lfYDh');
      dh.append(mk('h4', 'lfYDt', `${v.year}: ${v.n} stake${v.n === 1 ? '' : 's'} ending${v.n ? ' · ' + compact(v.hex) + ' HEX' : ''}`));
      det.replaceChildren(dh, monthGrid(v.months, { label: 'Stakes ending in each month of ' + v.year }));
    }
    show(); box.append(hd, row, det); return box;
  }

  /* ---------------- Feature 1: calendar ---------------- */
  function renderCal(S, list) {
    const box = $('lfCal'); const sm = calSummary(list, S.cur); box.textContent = '';
    const stats = mk('div', 'lfStats');
    const stat = (k, v, s, c) => { const d = mk('div', 'lfStat' + (c ? ' ' + c : '')); d.append(mk('div', 'k', k), mk('div', 'v', v), s ? mk('div', 's', s) : ''); return d; };
    stats.append(
      stat('Next end', sm.next ? nice(sm.next.due) : '—', sm.next ? `in ${sm.next.due - S.cur}d · see monthly maturities` : 'nothing upcoming'),
      stat('Next 30 days', String(sm.d30.n), sm.d30.n ? compact(sm.d30.hex) + ' HEX ending' : 'nothing ends', sm.d30.n ? 'hot' : ''),
      stat('Next 12 months', String(sm.d365.n), sm.d365.n ? compact(sm.d365.hex) + ' HEX ending' : 'nothing ends'),
      stat('Penalty-free window now', String(sm.grace.length), sm.grace.length ? `end within ${GRACE} days of maturity` : 'none matured', sm.grace.length ? 'warn' : ''),
      stat('Late (penalty accruing)', String(sm.late.length), sm.late.length ? 'end these first' : 'none', sm.late.length ? 'bad' : ''));
    box.append(stats);
    if (S.ext && S.ext.loading && state.ext) box.append(mk('div', 'small lfNote', XN + ' stakes are still loading; they are added when ready.'));
    box.append(mk('a','pfNotice','View monthly maturities',{href:'#chart'}));
    // One maturity chart in Portfolio; no duplicate calendar agenda / per-stake IDs.
    /* .ics export */
    const ex = mk('div', 'lfExport well'); ex.append(mk('h3', 'clH3', 'Add to your calendar'),
      mk('p', 'small', 'Made in your browser. Nothing is uploaded.'), tip('Open it in Apple Calendar, Google Calendar, Outlook or any calendar app. Re-importing updates the same events instead of duplicating them. No account, no upload.'));
    const opt = (label, ok, onch, cls) => { const l = mk('label', 'small lfOpt ' + (cls || '')), c = mk('input', null, null, { type: 'checkbox' }); c.checked = ok; c.addEventListener('change', () => { onch(c.checked); upd(); }); l.append(c, ' ' + label); return l; };
    const g1 = mk('div', 'lfOpts'); g1.append(mk('b', 'small', 'Reminders'), ...[[30, '30 days before'], [7, '7 days before'], [1, '1 day before']].map(([n, t]) => opt(t, state.alarms.has(n), v => { v ? state.alarms.add(n) : state.alarms.delete(n); })));
    const g2 = mk('div', 'lfOpts'); g2.append(mk('b', 'small', 'Include'),
      opt('stake end date', state.kinds.end, v => { state.kinds.end = v; }), opt(`last penalty-free day (end + ${GRACE}d)`, state.kinds.grace, v => { state.kinds.grace = v; }),
      opt('COM end-bonus window closes', state.kinds.com, v => { state.kinds.com = v; }), opt('Icosa unlock · COM payout day', state.kinds.other, v => { state.kinds.other = v; }));
    const g3 = mk('div', 'lfOpts'), sel = mk('select', null, null, { 'aria-label': 'Which stakes' });
    [['all', 'All stakes'], ['365', 'Only the next 12 months'], ['90', 'Only the next 90 days']].forEach(([v, t]) => { const o = mk('option', null, t, { value: v }); if (v === state.scope) o.selected = true; sel.append(o); });
    sel.addEventListener('change', () => { state.scope = sel.value; upd(); }); g3.append(mk('b', 'small', 'Stakes'), sel);
    const go = mk('button', 'primary', 'Download .ics', { type: 'button', id: 'lfIcsGo' }), cnt = mk('span', 'small', '', { id: 'lfIcsCnt', role: 'status' });
    const evs = () => calEvents(S, list, { ...state.kinds, alarms: [...state.alarms], scopeDays: state.scope === 'all' ? null : Number(state.scope) });
    function upd() { const n = evs().length; cnt.textContent = n ? `${nf(n)} event${n === 1 ? '' : 's'} · reminders ${[...state.alarms].sort((a, b) => b - a).map(a => a + 'd').join(', ') || 'none'} · 09:00 your time` : 'No events with these options.'; go.disabled = !n; }
    go.addEventListener('click', () => { const e = evs(); if (!e.length) return; download(`ladrhex-stakes-${iso(S.cur)}.ics`, buildIcs(e, new Date()), 'text/calendar;charset=utf-8'); cnt.textContent = `Downloaded ${nf(e.length)} events. Open the file to add them.`; });
    upd(); ex.append(g1, g2, g3, mk('div', 'row lfGo').appendChild(go).parentNode); ex.lastChild.append(cnt);
    box.append(ex);
  }

  /* ---------------- Feature 2: checklist ---------------- */
  /* dismiss state: per wallet + chain, in localStorage (validated; if storage is blocked it still works until reload) */
  const nm = { addr: null, set: new Set(), showHid: false, showSoonHid: false, saved: true };
  function nmSync(S) { const a = S && S.addr ? String(S.addr).toLowerCase() : null; if (a !== nm.addr) { nm.addr = a; nm.set = loadDismissed(a); nm.showHid = false; nm.showSoonHid = false; nm.saved = true; } }
  function nmSay(msg) { const e = $('lfNMStatus'); if (e) { e.textContent = ''; setTimeout(() => { e.textContent = msg; }, 30); } }
  function nmToggle(keys, hide, title, scope, idx) {
    keys.forEach(k => { hide ? nm.set.add(k) : nm.set.delete(k); });
    nm.saved = saveDismissed(nm.addr, nm.set);
    const S = H().S; renderMiss(S);
    const sel = scope === 'soon' ? '#lfSoonBar .lfNoteX, #lfSoonBar .lfNoteBack' : '#lfMiss .lfBox', els = [...document.querySelectorAll(sel)];
    const f = els[Math.min(idx, els.length - 1)] || $(scope === 'soon' ? 'lfSoonTgl' : 'lfHidTgl') || $('lfHidTgl'); if (f && f.focus) { try { f.focus({ preventScroll: true }); } catch (e) { f.focus(); } }
    nmSay((hide ? 'Hidden: ' : 'Restored: ') + title + '.' + (nm.saved ? '' : ' Could not save on this device: it stays hidden until you reload.'));
  }
  const daysHex = (n, cls) => { const w = mk('span', 'lfDays' + (cls ? ' ' + cls : ''), null, { 'aria-hidden': 'true' }); w.append(mk('b', null, String(n)), mk('i', null, n === 1 ? 'day' : 'days')); return w; };
  function renderSoon(V) {
    const bar=$('lfSoonBar');if(!bar)return;bar.replaceChildren();const S=H().S;
    const n=S.stakes.filter(s=>!s.failed&&s.lockedDay>0&&s.lockedDay+s.stakedDays>S.cur&&s.lockedDay+s.stakedDays<=S.cur+7).length;
    if(n)bar.append(mk('a','pfNotice',n+' stakes mature within 7 days',{href:'#chart'}));
    const pending=S.stakes.filter(s=>!s.failed&&s.lockedDay>S.cur).length;
    if(pending)bar.append(mk('a','pfNotice',pending+' pending stakes',{href:'#chart'}));
    bar.hidden=!bar.childElementCount;
  }
  /* quick-action tiles: badges only; every tile is a plain in-page link (the Fill The Gap link also opens its card via the click hook below) */
  function paintQuick(V) {
    const flat = (V.groups || []).flatMap(g => g.items), badge = (id, n) => { const e = $(id); if (e) { e.hidden = !(n > 0); e.textContent = n > 0 ? String(n) : ''; } };
    const rd = flat.find(i => i.key === 'hex-ready' && i.status === 'now');
    badge('lfQEnd', rd ? (rd.rows ? rd.rows.length : 1) : 0);
    badge('lfQCom', flat.filter(i => /^com-/.test(i.key) && i.status === 'now').length);
    badge('lfQMiss', V.now || 0);
  }
  /* each tile follows its section: End & mint goes to the action list when it is showing, otherwise to the stakes table; others hide with their section */
  function syncQuick() {
    const q = $('lfQuick'); if (!q) return;
    q.querySelectorAll('a[data-q]').forEach(a => { const k = a.getAttribute('data-q'), tg = a.getAttribute('href').slice(1);
      if (k === 'end') { a.setAttribute('href', '#activeP'); return; }
      if (k === 'build' || k === 'com') { a.hidden = false; return; }   /* always on: un-hidden together with the dashboard */
      const el = $(tg); a.hidden = !el || el.hidden; });
  }
  function renderMiss(S) {
    nmSync(S);
    const box = $('lfMiss'), V = checklistView(S, H().derive, collect(S, true), nm.set); box.textContent = '';
    if (!V.hiddenN) nm.showHid = false;
    renderSoon(V);
    try { paintQuick(V); } catch (e) { console.error('features: ' + (e && e.message)); }
    // Retired checklist DOM intentionally stays empty; aggregate notices above only.

  }

  /* ---------------- Feature 3: ladder health ---------------- */
  function ringSvg(score) {
    const r = 46, c = 2 * Math.PI * r, s = sv('svg', { viewBox: '0 0 120 120', width: 120, height: 120, role: 'img', 'aria-label': `Ladder health score ${score} out of 100`, class: 'lfRing' });
    const df = sv('defs'), g = sv('linearGradient', { id: 'lfG', x1: '0', y1: '0', x2: '1', y2: '1' }); g.append(sv('stop', { offset: '0', 'stop-color': '#ffc400' }), sv('stop', { offset: '.5', 'stop-color': '#ff2d87' }), sv('stop', { offset: '1', 'stop-color': '#e83cf0' })); df.append(g);
    s.append(df, sv('circle', { cx: 60, cy: 60, r, fill: 'none', stroke: 'rgba(255,255,255,.08)', 'stroke-width': 10 }),
      sv('circle', { cx: 60, cy: 60, r, fill: 'none', stroke: 'url(#lfG)', 'stroke-width': 10, 'stroke-linecap': 'round', 'stroke-dasharray': `${c * score / 100} ${c}`, transform: 'rotate(-90 60 60)' }),
      sv('text', { x: 60, y: 64, 'text-anchor': 'middle', 'font-size': 30, 'font-weight': 800, fill: '#fff' }, String(score)), sv('text', { x: 60, y: 84, 'text-anchor': 'middle', 'font-size': 10, fill: '#9a8fa8' }, 'out of 100'));
    return s;
  }
  function chartSvg(h, W, sel, onPick) {
    const RH = 30, top = h.ready.n ? RH : 0, Hh = top + h.N * RH + 6, lw = W < 420 ? 62 : 86, rw = W < 420 ? 74 : 150, bw = Math.max(40, W - lw - rw - 8);
    const s = sv('svg', { viewBox: `0 0 ${W} ${Hh}`, width: W, height: Hh, role: 'group', class: 'lfChart', 'aria-label': 'HEX ending in each year from today. Choose a year to see its months.' });
    const df = sv('defs'), g = sv('linearGradient', { id: 'lfB', x1: '0', y1: '0', x2: '1', y2: '0' }); g.append(sv('stop', { offset: '0', 'stop-color': '#ff7a1a' }), sv('stop', { offset: '1', 'stop-color': '#e83cf0' })); df.append(g); s.append(df);
    const mx = Math.max(...h.years.map(b => b.share), h.ready.hex / ((h.total + h.ready.hex) || 1), 0.0001), t = (x, y, txt, at) => s.append(sv('text', Object.assign({ x, y, 'font-size': 12, fill: '#cfc6d8' }, at), txt));
    let y0 = 0;
    if (h.ready.n) { t(0, 17, 'Ready now', { fill: '#ffc400' }); t(lw + bw + 8, 17, (W < 420 ? `${h.ready.n}× ${compact(h.ready.hex)}` : `${h.ready.n} stake${h.ready.n > 1 ? "s" : ""} · ${compact(h.ready.hex)}`), { fill: '#ffc400' }); s.append(sv('rect', { x: lw, y: 6, width: bw, height: 14, rx: 7, fill: 'none', stroke: '#ffc400', 'stroke-dasharray': '3 3', opacity: .7 })); y0 = RH; }
    h.years.forEach((b, i) => {
      const y = y0 + i * RH, gap = b.n === 0, topY = h.top && h.top.k === b.k, lbl = (W < 420 ? 'Y' + b.k : 'Year ' + b.k) + (W < 420 ? '' : ' · ’' + String(new Date(DAY0 + b.to * MS).getUTCFullYear()).slice(2));
      const isSel = sel === b.k;
      if (onPick) {   // the whole row is one button (mouse, touch, keyboard): shows that year's months underneath
        const g = sv('g', { role: 'button', tabindex: '0', 'aria-pressed': String(isSel), class: 'lfYRow' + (isSel ? ' sel' : ''), 'aria-label': `Year ${b.k}, ${nice(b.from)} to ${nice(b.to)}: ${b.n ? `${b.n} stake${b.n === 1 ? '' : 's'}, ${compact(b.hex)} HEX` : 'nothing ends'}. Show its months.` });
        g.append(sv('rect', { x: 0, y: y + 1, width: W, height: RH - 2, rx: 8, class: 'lfYHit', fill: isSel ? 'rgba(255,122,26,.12)' : 'transparent', stroke: isSel ? '#ff7a1a' : 'none', 'stroke-width': 1.5 }));
        g.addEventListener('click', () => onPick(b.k)); g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(b.k); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { const rows = [...s.querySelectorAll('.lfYRow')], j = rows.indexOf(g) + (e.key === 'ArrowDown' ? 1 : -1); if (rows[j]) { e.preventDefault(); rows[j].focus(); } } });
        s.append(g);
      }
      t(0, y + 17, lbl, { fill: gap ? '#ff8a8a' : '#e9e3ef', 'font-weight': isSel ? 700 : 400, 'pointer-events': 'none' });
      s.append(sv('rect', { x: lw, y: y + 6, width: bw, height: 14, rx: 7, fill: 'rgba(255,255,255,.05)', 'pointer-events': 'none' }));
      if (gap) { s.append(sv('rect', { x: lw, y: y + 6, width: bw, height: 14, rx: 7, fill: 'none', stroke: '#ff5a5a', 'stroke-dasharray': '4 4', opacity: .7, 'pointer-events': 'none' })); t(lw + 10, y + 17, 'nothing ends', { fill: '#ff8a8a', 'font-size': 11, 'pointer-events': 'none' }); }
      else { s.append(sv('rect', { x: lw, y: y + 6, width: Math.max(6, bw * b.share / mx), height: 14, rx: 7, fill: 'url(#lfB)', stroke: topY ? '#fff' : 'none', 'stroke-width': topY ? 1.5 : 0, 'pointer-events': 'none' }));
        t(lw + bw + 8, y + 17, `${nf(b.share * 100, b.share < .1 ? 1 : 0)}%${W < 420 ? '' : ' · ' + b.n + ' stk · ' + compact(b.hex)}`, { fill: topY ? '#fff' : '#cfc6d8', 'font-weight': topY ? 700 : 400, 'pointer-events': 'none' }); }
    });
    return s;
  }
  function renderHealth(S, list) {
    const box = $('lfHealth'); const h = health(list, S.cur); box.textContent = '';
    if (h.score === null) { box.append(mk('div', 'small', 'No active stakes to analyse yet.')); return; }
    const top = mk('div', 'lfHTop'); const ring = mk('div', 'lfScore'); ring.append(ringSvg(h.score), mk('div', 'lfLabel', h.label)); const why = mk('div', 'lfWhy');
    why.append(mk('p', null, healthWords(h)),
      tip(`Score = 60% how evenly your HEX is spread across the years (${nf(h.evenness * 100)}%) + 40% how many years have something ending (${nf(h.coverage * 100)}%). Years are counted from today (Y1 = ends in the next 12 months). Matured stakes are not part of the score. A ladder with deliberately wide rungs scores lower by design.`));
    top.append(ring, why); box.append(top);
    if (!(state.hYear >= 1 && state.hYear <= h.N)) state.hYear = 1;
    box.append(mk('p', 'small lfHint2', 'Tap a year for its months.'));
    const wrap = mk('div', 'lfChartW'), det = mk('div', 'lfYDet', null, { role: 'region', 'aria-live': 'polite', 'aria-label': 'Months of the chosen year' });
    const showYear = () => {
      const v = healthYearView(list, h, state.hYear); if (!v) { det.replaceChildren(); return; }
      det.replaceChildren(mk('h4', 'lfYDt', `Year ${v.k} · ${nice(v.from)} – ${nice(v.to)}: ${v.n} stake${v.n === 1 ? '' : 's'}${v.n ? ' · ' + compact(v.hex) + ' HEX' : ''}`),
        monthGrid(v.months, { withYear: true, label: `Stakes ending in each month of year ${v.k}` }));
    };
    const draw = (refocus) => { const W = Math.max(280, Math.min(760, Math.floor(wrap.clientWidth || 340))); wrap.replaceChildren(chartSvg(h, W, state.hYear, k => { state.hYear = k; draw(true); showYear(); })); if (refocus) { const r = wrap.querySelector('.lfYRow.sel'); if (r) r.focus(); } };
    box.append(wrap, det); draw(); wrap._draw = () => draw(); showYear();
    const f = mk('div', 'lfFacts');
    if (h.gaps.length) f.append(mk('div', 'lfFact gap', 'Gaps: ' + h.gapRuns.map(r => r.from === r.to ? `year ${r.from}` : `years ${r.from}–${r.to}`).join(', ') + (h.gaps.length === 1 ? ' has nothing ending.' : ' have nothing ending.')));
    else f.append(mk('div', 'lfFact ok', 'No gaps: something ends in every year.'));
    if (h.top) f.append(mk('div', 'lfFact', `Largest concentration: year ${h.top.k} (${nice(h.top.from)} – ${nice(h.top.to)}) holds ${nf(h.top.share * 100)}% of your HEX in ${h.top.n} stake${h.top.n > 1 ? 's' : ''}.`));
    box.append(f);
    if (h.suggestions.length) {
      const sg = mk('div', 'lfSug'); sg.append(mk('h3', 'clH3', 'Suggestions'), mk('span', 'small', 'Ideas only.'), tip('Nothing is built or sent. You choose the amounts and confirm every rung yourself in the ladder builder.'));
      const ul = mk('ul'); h.suggestions.forEach(x => ul.append(mk('li', null, x.text.charAt(0).toUpperCase() + x.text.slice(1) + '.'))); sg.append(ul);
      const b = mk('button', 'chip', 'Prefill ladder builder with these rungs', { type: 'button', id: 'lfPrefill' });
      b.addEventListener('click', () => prefill(h.suggestions)); sg.append(b, mk('span', 'small', ' fills days only', { id: 'lfPrefillNote' })); box.append(sg);
    }
  }
  /** Fills the ladder builder's inputs exactly like typing (rung count + days). Leaves amounts alone, never clicks Create. */
  function prefill(sug) {
    const n = $('ladN'), rows = () => [...document.querySelectorAll('#ladRows .lrow')];
    if (!n || !sug.length) return;
    const days = sug.map(s => s.days).sort((a, b) => a - b).slice(0, 20); n.value = String(days.length); fire(n, 'change');
    rows().forEach((r, i) => { const d = r.querySelector('.ld'); if (d && days[i] != null) { d.value = String(days[i]); fire(d, 'input'); } });
    const note = $('lfPrefillNote'); if (note) note.textContent = ` Filled ${days.length} rung${days.length > 1 ? 's' : ''} (${days.map(x => nf(x) + 'd').join(', ')}). Now enter how much HEX each gets.`;
    jump('ladRows');
  }

  /* ---------------- Fill The Gap (UI). Read-only until the user presses "Send to ladder builder", which only fills the builder's inputs. ---------------- */
  const G = { mode: 'tidy', unit: 'month', far: 10, farMode: 'pick', farVal: '', farU: 'years', near: '', nearU: 'years', total: '', n: 12, built: false, res: null, ctx: null, sig: null, note: '', sent: false };
  const FAR_PICKS = [1, 2, 5, 10, 15];
  const toDays = (v, u, zeroOk) => {
    let t = String(v).trim();
    if (t.includes(',')) {   /* a comma is never guessed: days accept only thousands grouping ("1,500"); years accept a decimal comma with 1-2 digits ("1,5"); anything else is refused */
      if (u === 'years' ? /^\d+,\d{1,2}$/.test(t) : /^\d{1,3}(,\d{3})+$/.test(t)) t = u === 'years' ? t.replace(',', '.') : t.replace(/,/g, ''); else return null;
    }
    const x = Number(t); if (!t || !/^\d*\.?\d*$/.test(t) || !Number.isFinite(x) || x < 0 || (x === 0 && !zeroOk)) return null;
    const d = Math.round(u === 'years' ? x * 365 : x); return d === 0 && !zeroOk ? null : d; };
  const fmtH = h => { const f = String(h % 100000000n).padStart(8, '0').replace(/0+$/, ''); return (h / 100000000n).toLocaleString('en-US') + (f ? '.' + f : ''); };
  const farDays = () => G.farMode === 'pick' ? Math.min(MAXDAYS, Math.round(G.far * 365)) : toDays(G.farVal, G.farU);
  function gapOpts(S) {
    const far = farDays(), nearRaw = String(G.near).trim() === '' ? 1 : toDays(G.near, G.nearU, true);
    return { far, near: nearRaw, o: { mode: G.mode, unit: G.unit, maxStakes: G.n, minDays: nearRaw == null ? NaN : Math.max(1, nearRaw), maxDays: far == null ? NaN : Math.min(far, MAXDAYS), totalHearts: String(G.total).trim() === '' ? null : parseHearts(G.total) } };
  }
  function gapProblem(S) {
    const { far, near } = gapOpts(S);
    if (far == null) return 'Enter how far out to go: a number of years or days.';
    if (near == null) return '“Not sooner than” must be a number (or leave it empty).';
    if (String(G.total).trim() !== '' && parseHearts(G.total) === null) return 'Total HEX is not a valid amount (use digits and at most 8 decimals), or leave it empty.';
    const n = Number(G.n); if (!Number.isInteger(n) || n < 1 || n > GAP_MAXN) return `Max stakes must be a whole number from 1 to ${GAP_MAXN}.`;
    return '';
  }
  function gapRun(reroll) {
    const c = G.ctx; if (!c) return; const el = G.el, S = c.S;
    G.sent = false; el.hand.textContent = '';
    const prob = gapProblem(S); if (prob) { G.res = null; G.note = ''; paintGap(); el.msg.textContent = prob; el.msg.className = 'small lfGMsg bad'; return; }
    const r = gapPlan(c.list, S.cur, gapOpts(S).o); G.res = r; G.note = ''; paintGap();
  }
  function paintGap() {
    const el = G.el, c = G.ctx, r = G.res; if (!el || !c) return; const S = c.S;
    const farD = farDays();
    el.farNote.textContent = farD == null ? '' : `Up to ${nf(Math.min(farD, MAXDAYS))} days${farD > MAXDAYS ? ' (HEX allows at most 5,555)' : ''} · stakes end no later than ${nice(S.cur + 1 + Math.min(farD, MAXDAYS))}`;
    const nearD = String(G.near).trim() === '' ? null : toDays(G.near, G.nearU, true);
    el.nearNote.textContent = nearD == null || nearD < 1 ? 'No minimum: from the first possible day.' : `Not before ${nf(Math.min(nearD, MAXDAYS))} days · ${nice(S.cur + 1 + Math.min(nearD, MAXDAYS))}`;
    el.picks.forEach(b => { const on = G.farMode === 'pick' && Number(b.dataset.y) === G.far; b.classList.toggle('sel', on); b.setAttribute('aria-pressed', String(on)); });
    el.modeB.forEach(b => { const on = b.dataset.m === G.mode; b.classList.toggle('sel', on); b.setAttribute('aria-pressed', String(on)); });
    el.reroll.hidden = !(G.mode === 'random' && r && r.ok && r.rungs.length);
    const warn = [];
    if (S.ext && S.ext.loading) warn.push(XN + ' HSI stakes are still loading. Wait for them before generating, so their end days are avoided too.');
    if (S.failed) warn.push(`${S.failed} stake${S.failed === 1 ? '' : 's'} could not be read, so its end day is unknown and could not be avoided.`);
    if ((S.hsis || []).some(h => h.failed)) warn.push('Some Hedron HSIs could not be read, so their end days could not be avoided.');
    el.warn.replaceChildren(...warn.map(w => mk('div', 'lfGWarn', '⚠ ' + w)));
    el.go.disabled = !!(S.ext && S.ext.loading);
    el.msg.className = 'small lfGMsg'; el.msg.textContent = G.note || '';
    el.out.replaceChildren(); if (!r) return;
    if (!r.ok) { el.out.append(mk('div', 'lfHeadline warn', r.error)); return; }
    if (!r.rungs.length) { el.out.append(mk('div', 'lfHeadline warn', r.error)); return; }
    const sum = r.total ? r.rungs.reduce((a, x) => a + x.hearts, 0n) : null;
    const head = mk('div', 'lfHeadline ok', `${r.rungs.length} new stake${r.rungs.length === 1 ? '' : 's'}` + (r.mode === 'random' ? ' · random days' : ' · tidy days') + (sum ? ` · ${fmtH(sum)} HEX in total` : '') + (r.limitedByTotal ? ' · fewer than your maximum, because each stake gets at least 1 HEX' : ''));
    const ul = mk('ul', 'lfGList', null, { 'aria-label': 'Stakes the generator proposes' });
    r.rungs.forEach((x, i) => { const li = mk('li', 'lfGRung'); li.append(mk('span', 'lfGN', '#' + (i + 1)), mk('b', 'lfGD', nice(x.end)), mk('span', 'lfGDays', nf(x.days) + ' days · ~' + yrsTxt(x.days + 1) + ' y'), mk('span', 'lfGAmt', x.hearts ? fmtH(x.hearts) + ' HEX' : 'amount: set in the builder'));
      const HL = window.__HL, y = x.hearts && HL && HL.rungYield ? HL.rungYield(x.hearts, x.days, S.gsr, S.hexRecentAll) : null;
      if (x.hearts) li.classList.add('hasY'), li.append(mk('span', 'lfGYld', y ? '→ ~' + HL.yHex(y.out) + ' HEX' : '→ — HEX')); ul.append(li); });
    const ys = (() => { const HL = window.__HL; if (!HL || !HL.ladYieldSum) return null;
      const t = r.rungs.every(x => x.hearts) ? HL.ladYieldSum(r.rungs.map(x => ({ hearts: x.hearts, days: x.days })), S.gsr, S.hexRecentAll) : null;
      const box = mk('div', 'lfGSum', null, { id: 'lfGYSum', role: 'status' });
      if (!r.rungs.every(x => x.hearts)) { box.append(mk('span', null, 'Potential yield: — (enter a total HEX)')); return box; }
      box.append(mk('span', null, `Potential yield: ${fmtH(r.rungs.reduce((a, x) => a + x.hearts, 0n))} HEX in → ${t ? '~' + HL.yHex(t.out) : '—'} HEX out · `), mk('b', 'lyG', t ? '+~' + HL.yHex(t.gain) + ' HEX' : '—'), mk('span', null, ' · ' + (t ? HL.yApr(t.apr) : '—') + ' APR '), tip(HL.yTip(S.hexRecentAll)));
      return box; })();
    // before / after
    const hb = health(c.list, S.cur), hl = (h) => h.score === null ? 'no score yet' : `${h.score} (${h.label})`;
    const after = c.list.concat(r.rungs.map((x, i) => ({ id: 'gap' + i, due: x.end, hex: x.hearts ? hexNum(x.hearts) : 0, hearts: x.hearts, status: 'pending' })));
    const ha = r.total ? health(after, S.cur) : null;
    const cmp = mk('div', 'lfGCmp');
    cmp.append(mk('div', 'lfFact', `Empty months in this range: ${r.emptyBefore} → ${r.emptyAfter}`),
      mk('div', 'lfFact', ha ? `Ladder health score: ${hl(hb)} → ${hl(ha)}` : 'Enter a total HEX amount to see the ladder-health score after these stakes.'),
      ...(ha && hb && ha.score != null && hb.score != null && ha.score < hb.score ? [mk('div', 'lfGNote', 'The score judges how evenly your HEX is spread over the whole length of your ladder, so reaching further out can lower it. A lower number here is not a risk; try a shorter “How far out” or a bigger total in the nearer months.')] : []));
    // month strip: one cell per month in the range
    const mb = emptyMonths(after, r.first, r.last), added = new Set(r.rungs.map(x => monthKey(x.end))), byY = new Map();
    mb.forEach(m => { if (!byY.has(m.year)) byY.set(m.year, []); byY.get(m.year).push(m); });
    const strip = mk('div', 'lfGStrip', null, { role: 'group', 'aria-label': 'Calendar after these stakes: blue = new stake, orange = existing stake, dashed = still empty' });
    for (const [y, ms] of byY) {
      const row = mk('div', 'lfGSRow'); row.append(mk('b', 'lfGSY', String(y)));
      const cells = mk('span', 'lfGCells'); for (let m = 0; m < 12; m++) { const b = ms.find(z => z.month === m); const cell = mk('i', 'lfGC ' + (!b ? 'off' : added.has(b.key) ? 'new' : b.n ? 'on' : 'gap'), null, b ? { title: `${MON[m]} ${y}: ` + (added.has(b.key) ? 'new stake' : b.n ? 'existing stake' : 'still empty') } : {}); cells.append(cell); }
      row.append(cells); strip.append(row);
    }
    const legend = mk('div', 'small lfGLeg'); legend.append(mk('span', 'lfGK new', 'new'), ' ', mk('span', 'lfGK on', 'already ending'), ' ', mk('span', 'lfGK gap', 'still empty'));
    const send = mk('button', 'primary lfGSend', 'Send to ladder builder', { type: 'button', id: 'lfGapSend', title: 'Fill The Gap: only fills the ladder builder. You still review and sign every stake.' });
    send.addEventListener('click', () => gapSend(r));
    el.out.append(head, ul, ...(ys ? [ys] : []), cmp, strip, legend, mk('div', 'lfGGo'), send, mk('span', 'small', ' Fills the builder only. You sign every stake.'));
  }
  /** Fills the ladder builder like a user typing: rung count, days, total, amounts. Never presses Create, never calls a transaction function. */
  function gapSend(r) {
    const n = $('ladN'), rows = () => [...document.querySelectorAll('#ladRows .lrow')], c = G.ctx;
    if (!n || !r || !r.rungs.length) return;
    if (c && c.S.cur !== r.cur) { G.res = null; G.note = 'The HEX day changed since this was generated, so the end dates moved. Generate again.'; paintGap(); return; }
    n.value = String(r.rungs.length); fire(n, 'change');
    const rs = rows(); if (rs.length !== r.rungs.length) { G.el.hand.textContent = 'Could not fill the ladder builder.'; return; }
    rs.forEach((row, i) => { const d = row.querySelector('.ld'); d.value = String(r.rungs[i].days); fire(d, 'input'); });
    if (r.total) {
      const t = $('ladTotal'); t.value = heartsStr(r.total); fire(t, 'input');
      rs.forEach((row, i) => { const a = row.querySelector('.la'); a.value = heartsStr(r.rungs[i].hearts); fire(a, 'input'); });
    }
    G.sent = true; syncOn(!!r.total);
    G.el.hand.textContent = `Filled ${r.rungs.length} rung${r.rungs.length === 1 ? '' : 's'} in the ladder builder` + (r.total ? ` (${heartsStr(r.total)} HEX in total)` : '. Now enter how much HEX each gets') + '. Check them there, turn on transaction mode, and press Create ladder: each stake is previewed and simulated before MetaMask opens.';
    jump('ladRows');
  }
  function buildGap() {
    const box = $('lfGap'); if (!box) return; box.textContent = '';
    const E = G.el = {};
    box.append(mk('p', 'small lfNote', 'Find months where no stake ends.'), tip('Proposes new stakes for months where none of your stakes end. It counts every stake you have, including those held for you through ' + XN + ' HSI, and never lands on an end day you already use. Nothing is built or sent from here.'));
    const seg = (label, kids) => { const d = mk('div', 'lfGRowC'); d.append(mk('b', 'lfGLbl', label), ...kids); return d; };
    // mode
    E.modeB = [['tidy', 'Tidy', 'One stake per empty month, near the 15th'], ['random', 'Random', 'Random days inside the empty months']].map(([m, t, tt]) => { const b = mk('button', 'chip', t, { type: 'button', 'data-m': m, title: tt, 'aria-pressed': 'false' }); b.addEventListener('click', () => { G.mode = m; G.res = null; paintGap(); }); return b; });
    const modeRow = seg('Mode', [mk('span', 'chips', null, { role: 'group', 'aria-label': 'Mode' })]); modeRow.querySelector('.chips').append(...E.modeB);
    const unit = mk('select', null, null, { id: 'lfGapUnit', 'aria-label': 'What counts as a gap' }); [['month', 'Empty months only'], ['day', 'Any free day']].forEach(([v, t]) => unit.append(mk('option', null, t, { value: v })));
    unit.addEventListener('change', () => { G.unit = unit.value; G.res = null; paintGap(); });
    // how far out
    E.picks = FAR_PICKS.map(y => { const b = mk('button', 'chip', y + (y === 1 ? ' year' : ' years'), { type: 'button', 'data-y': String(y), 'aria-pressed': 'false' }); b.addEventListener('click', () => { G.farMode = 'pick'; G.far = y; E.farIn.value = ''; G.res = null; paintGap(); }); return b; });
    E.farIn = mk('input', null, null, { type: 'text', inputmode: 'decimal', id: 'lfGapFar', placeholder: 'custom', 'aria-label': 'How far out, custom value', autocomplete: 'off' });
    E.farU = mk('select', null, null, { id: 'lfGapFarU', 'aria-label': 'How far out, unit' }); [['years', 'years'], ['days', 'days']].forEach(([v, t]) => E.farU.append(mk('option', null, t, { value: v })));
    const farSync = () => { G.farVal = E.farIn.value; G.farU = E.farU.value; G.farMode = G.farVal.trim() === '' ? 'pick' : 'custom'; G.res = null; paintGap(); };
    E.farIn.addEventListener('input', farSync); E.farU.addEventListener('change', farSync);
    E.farNote = mk('div', 'small lfGHint', null, { id: 'lfGapFarNote', role: 'status' });
    const farRow = seg('How far out', [mk('span', 'chips', null, { role: 'group', 'aria-label': 'How far out, quick picks' }), mk('span', 'lfGCust')]);
    farRow.querySelector('.chips').append(...E.picks); farRow.querySelector('.lfGCust').append(E.farIn, E.farU);
    // not sooner than
    E.nearIn = mk('input', null, null, { type: 'text', inputmode: 'decimal', id: 'lfGapNear', placeholder: 'optional', 'aria-label': 'Not sooner than', autocomplete: 'off' });
    E.nearU = mk('select', null, null, { id: 'lfGapNearU', 'aria-label': 'Not sooner than, unit' }); [['years', 'years'], ['days', 'days']].forEach(([v, t]) => E.nearU.append(mk('option', null, t, { value: v })));
    const nearSync = () => { G.near = E.nearIn.value; G.nearU = E.nearU.value; G.res = null; paintGap(); };
    E.nearIn.addEventListener('input', nearSync); E.nearU.addEventListener('change', nearSync);
    E.nearNote = mk('div', 'small lfGHint', null, { id: 'lfGapNearNote' });
    const nearRow = seg('Not sooner than', [mk('span', 'lfGCust')]); nearRow.querySelector('.lfGCust').append(E.nearIn, E.nearU);
    // amount + count
    E.total = mk('input', null, null, { type: 'text', inputmode: 'decimal', id: 'lfGapTotal', placeholder: 'optional', 'aria-label': 'Total HEX to spread', autocomplete: 'off' });
    E.total.addEventListener('input', () => { G.total = E.total.value; G.res = null; paintGap(); });
    E.useBal = mk('button', 'chip sm', 'Use my liquid HEX', { type: 'button', id: 'lfGapBal' });
    E.useBal.addEventListener('click', () => { const b = G.ctx && G.ctx.S.bal && G.ctx.S.bal.HEX; if (typeof b === 'bigint' && b > 0n) { E.total.value = heartsStr(b); G.total = E.total.value; G.res = null; paintGap(); } });
    E.n = mk('input', null, null, { type: 'number', min: 1, max: GAP_MAXN, step: 1, value: String(G.n), id: 'lfGapN', 'aria-label': 'Max number of stakes' });
    E.n.addEventListener('input', () => { G.n = E.n.value === '' ? NaN : Number(E.n.value); G.res = null; paintGap(); });
    const amtRow = seg('Total HEX', [mk('span', 'lfGCust'), E.useBal]); amtRow.querySelector('.lfGCust').append(E.total);
    const nRow = seg('Max stakes', [mk('span', 'lfGCust'), mk('span', 'small', ` 1–${GAP_MAXN} (the ladder builder holds ${GAP_MAXN})`)]); nRow.querySelector('.lfGCust').append(E.n);
    const uRow = seg('Gaps are', [unit]);
    E.go = mk('button', 'primary', 'Generate', { type: 'button', id: 'lfGapGo', title: 'Fill The Gap: make a proposal. Nothing is built or sent.' }); E.go.addEventListener('click', () => gapRun(false));
    E.reroll = mk('button', 'chip', '🎲 Re-roll', { type: 'button', id: 'lfGapReroll', hidden: '', title: 'Fill The Gap: pick different random days' }); E.reroll.addEventListener('click', () => gapRun(true));
    E.msg = mk('div', 'small lfGMsg', null, { id: 'lfGapMsg', role: 'status', 'aria-live': 'polite' }); E.warn = mk('div', 'lfGWarns'); E.hand = mk('div', 'small lfGHand', null, { id: 'lfGapHand', role: 'status', 'aria-live': 'polite' });
    E.out = mk('div', 'lfGOut', null, { id: 'lfGapOut', role: 'region', 'aria-live': 'polite', 'aria-label': 'Fill The Gap: generated stakes' });
    const act = mk('div', 'lfGo'); act.append(E.go, E.reroll);
    const form = mk('div', 'lfGForm'); form.append(modeRow, uRow, farRow, E.farNote, nearRow, E.nearNote, amtRow, nRow);
    box.append(form, E.warn, act, E.msg, E.out, E.hand);
    G.built = true;
  }
  function updateGap(S, list) {
    if (!$('lfGap')) return; if (!G.built) buildGap();
    const sig = JSON.stringify([S.addr, S.cur, list.map(x => [x.id, x.due]), S.failed || 0]);   /* not the ext 'loading' flag: if late external stakes arrive they change `list`, and if none do the proposal is still valid */
    const had = !!G.res && G.res.ok && G.res.rungs && G.res.rungs.length;
    G.ctx = { S, list };
    if (G.sig !== null && sig !== G.sig && had) { G.res = null; G.note = 'Your stakes or the HEX day changed, so the earlier proposal was cleared. Press Generate to make a new one.'; }
    G.sig = sig; paintGap();
  }


  /* ---------------- total expiring (display only): sums the legacy export range, following its 7d/30d/60d/All tab ---------------- */
  const EXP_ID = 'lfExpTot';
  function expiringModel(S, days, derive) {
    const rows = [];
    (S.stakes || []).filter(s => !s.failed).forEach(s => { const d = derive(s); if ((d.status !== 'pending' && !s.unlockedDay) ? d.daysLeft <= days : d.matured) rows.push([s, d]); });
    let hex = 0n, matured = 0n, nMat = 0, hdrn = 0n, hdrnUnk = 0, com = 0n, interest = 0n, penalty = 0n, interestUnk = 0, lag = 0;
    rows.forEach(([s, d]) => {
      const y = (!s.lockedDay || S.cur <= s.lockedDay) ? { interest: 0n, penalty: 0n, lag: 0 } : s.hexYield;
      if (!y) interestUnk++; else { interest += y.interest; penalty += y.penalty; lag = Math.max(lag, y.lag || 0); }
      hex += s.hearts; if (d.matured) { matured += s.hearts; nMat++; }
      const sim = S.sims && S.sims[String(s.stakeId)];
      const h = sim !== undefined ? sim : d.hdrnEst; if (h === null || h === undefined) hdrnUnk++; else hdrn += BigInt(h);
      if (d.estEnd) com += BigInt(d.estEnd);
    });
    /* Hedron HSIs are listed (read-only) under the table; they follow the same window but are never mixed into the wallet total */
    const hs = (S.hsis || []).filter(h => !h.failed && h.lockedDay <= S.cur && !h.unlockedDay && (h.lockedDay + h.stakedDays - S.cur) <= days);
    const hsiHex = hs.reduce((a, h) => a + BigInt(h.hearts), 0n);
    return { days, n: rows.length, hex, interest, penalty, interestUnk, lag, total: interestUnk ? null : hex + interest - penalty, matured, nMat, hdrn, hdrnUnk, com, nHsi: hs.length, hsiHex };
  }
  const fmtExp = h => { const f = String(h % 100000000n).padStart(8, '0').slice(0, 2).replace(/0+$/, ''); return (h / 100000000n).toLocaleString('en-US') + (f ? '.' + f : ''); };
  function paintExpiring() {
    const P = $('activeP'), Hh = H(), S = Hh && Hh.S; if (!P) return;
    let box = $(EXP_ID); if (!box) { box = mk('div', 'lfExp', null, { id: EXP_ID, role: 'status', 'aria-live': 'polite' }); const act = $('active'); act ? act.before(box) : P.append(box); }
    if (!S || S.cur === null || S.cur === undefined || !Array.isArray(S.stakes)) { box.hidden = true; return; }
    const tab = document.querySelector('#activeTabs button.on'), days = tab ? Number(tab.dataset.d) : 60, all = days >= 100000;
    const m = expiringModel(S, days, Hh.derive), scope = all ? 'all your stakes' : `next ${days} days, matured included`;
    box.hidden = false; box.textContent = '';
    box.append(mk('div', 'lfExpHd', `Total expiring: ${m.total === null ? '—' : fmtExp(m.total)} HEX`), mk('span', 'lfExpSc', `${fmtExp(m.hex)} principal + ${m.interestUnk ? '—' : '≈' + fmtExp(m.interest)} est. interest${m.penalty ? ' − ' + fmtExp(m.penalty) + ' late penalty' : ''} · ${m.n} stakes · ${scope}`));
    const L = [];
    if (!m.n) L.push('Nothing in this range.');
    else {
      if (m.nMat) L.push(`${m.nMat} matured · ${fmtExp(m.matured)} HEX principal.`);
      const extra = []; if (m.hdrn > 0n) extra.push(`≈ ${unitS(m.hdrn, 9, 0)} HDRN mintable${m.hdrnUnk ? ` (+ ${m.hdrnUnk} not readable)` : ''}`); if (m.com > 0n) extra.push(`≈ ${unitS(m.com, 12, 0)} COM end bonus`);
      L.push(extra.length ? `Plus ${extra.join(' and ')} (estimate).` : 'No HDRN / COM estimated.');
    }
    if (m.nHsi) L.push(`Not included above: ${m.nHsi} Hedron HSI stake${m.nHsi === 1 ? '' : 's'} (${fmtExp(m.hsiHex)} HEX), view-only, listed under the table.`);
    L.forEach(t => box.append(mk('div', 'lfExpLn', t))); if (m.n) box.append(tip(`Estimated accrued HEX interest only: future days excluded. Late penalties deducted from total (fixed at good-accounting day if unlocked); not an early-end quote.${m.interestUnk ? ' ' + m.interestUnk + ' stake estimate(s) unavailable; combined total withheld. Reload to retry.' : ''}${m.lag ? ' HEX daily data lags by up to ' + m.lag + ' completed day(s); those days are excluded. Each row shows the last included HEX day.' : ''}`, 'lfTipX'));
  }

  /* ---- "turn on transaction mode to end it": the End / End & mint buttons are tx-mode-only (read-only is the default on every load).
     This hint only appears while a matured stake exists and tx mode is off; its button just ticks the app's own #txMode switch
     (the same click a user would make). It never sends, signs or approves anything. ---- */
  function paintTxHint() {
    const Hh = H(), S = Hh && Hh.S, tm = $('txMode');
    let n = 0; try { n = S && Array.isArray(S.stakes) ? S.stakes.filter(s => !s.failed && Hh.derive(s).matured).length : 0; } catch (e) { n = 0; }
    const want = n > 0 && !!tm && !tm.checked && !!document.querySelector('#active .pfEnd');
    [['lfTxHintA', $('activeP'), '#active']].forEach(([id, P, before]) => {
      if (!P) return; let h = $(id);
      if (!want) { if (h) h.hidden = true; return; }
      if (!h) {
        h = mk('div', 'lfTxHint', null, { id, role: 'status' });
        const b = mk('button', 'primary lfTxBtn', 'Turn on transaction mode', { type: 'button' });
        b.addEventListener('click', () => { const t = $('txMode'); if (t && !t.checked) t.click(); paintTxHint(); });
        h.append(mk('span', 'lfTxMsg', `To end ${n === 1 ? 'your matured stake' : 'your matured stakes'}, turn on transaction mode first.`), b);
        const ref = before ? $(EXP_ID) || P.querySelector(before) : P.querySelector('.clHead'); ref ? (before ? ref.before(h) : ref.after(h)) : P.append(h);
      } else { h.querySelector('.lfTxMsg').textContent = `To end ${n === 1 ? 'your matured stake' : 'your matured stakes'}, turn on transaction mode first.`; }
      h.hidden = false;
    });
  }
  { const tm = $('txMode'); if (tm) tm.addEventListener('change', () => { try { paintTxHint(); } catch (e) { console.error('features: ' + (e && e.message)); } }); }

  /* ---------------- wiring ---------------- */
  function refresh(force) {
    const S = H() && H().S, panels = ['lfCalP', 'lfHealthP'].map($);
    const live = S && S.cur !== null && S.cur !== undefined && S.stakes && (S.stakes.length > 0 || collect(S, state.ext).length > 0); /* HSI-only / Actuator-only wallets have no direct stakes but still have a ladder */
    panels.forEach(p => { p.hidden = !live; });
    try { paintTxHint(); } catch (e) { console.error('features: ' + (e && e.message)); }
    const gp = $('lfGapP'), gapLive = !!(gp && S && S.addr && S.cur !== null && S.cur !== undefined && Array.isArray(S.stakes));   /* a wallet with no stakes at all still gets "Fill The Gap" (the whole calendar is empty) */
    if (gp) { gp.hidden = !gapLive; if (gapLive) updateGap(S, collect(S, true)); }
    try { syncQuick(); } catch (e) { console.error('features: ' + (e && e.message)); }
    if (!live) { const sb = $('lfSoonBar'); if (sb) sb.hidden = true; return; }
    const list = collect(S, state.ext);
    const sig = JSON.stringify([S.addr, S.cur, state.ext, list.map(x => [x.id, x.due, x.status]), S.debt && String(S.debt), S.staked && String(S.staked), S.nextPayoutDay, S.icsa && S.icsa.left,
      S.stakes.map(s => [s.startPay == null ? null : s.startPay > 0n, s.endPay == null ? null : s.endPay > 0n, s.minted]), !!(S.ext && S.ext.loading)], (k, v) => typeof v === 'bigint' ? String(v) : v);
    if (!force && sig === state.sig.all) return; state.sig.all = sig;
    const sc = [...document.querySelectorAll('.lfScope')]; sc.forEach(e => e.remove());
    renderCal(S, list); renderMiss(S); renderHealth(S, list);
    ['lfCalP', 'lfHealthP'].forEach(id => { const hd = $(id).querySelector('.clHead'); hd.after(scopeToggle(() => refresh(true))); });
  }
  let tmr = 0; const sched = () => { clearTimeout(tmr); tmr = setTimeout(() => { try { refresh(); } catch (e) { console.error('features: ' + (e && e.message)); } }, 150); };
  const obs = new MutationObserver(sched);
  ['cards', 'acts', 'com', 'icsa', 'ext'].forEach(id => { const e = $(id); if (e) obs.observe(e, { childList: true }); });
  { let et = 0; const eo = new MutationObserver(() => { clearTimeout(et); et = setTimeout(() => { try { paintTxHint(); } catch (e) { console.error('features: ' + (e && e.message)); } }, 30); }); const a = $('active'); if (a) eo.observe(a, { childList: true }); }
  addEventListener('resize', () => { clearTimeout(refresh.rt); refresh.rt = setTimeout(() => { const w = document.querySelector('.lfChartW'); if (w && w._draw) w._draw(); }, 200); });
  /* ---- builder: keep Total HEX in step with the rung amounts after a Fill The Gap handoff, and a one-tap "Use rung total" in the mismatch message.
     Both only write the Total HEX field and fire the normal input event, so the app's own validateLadder still runs every check
     (rungs = total, never above the liquid balance, valid days/amounts). Nothing here can enable "Create ladder" by itself. ---- */
  const lad = { sync: false };
  function syncOn(on) { lad.sync = !!on; const n = $('lfSyncNote'); if (n) { n.hidden = !lad.sync; n.textContent = lad.sync ? 'Total HEX now follows your rung amounts (set by Fill The Gap). Type a total yourself to turn that off.' : ''; } }
  const rungVals = () => [...document.querySelectorAll('#ladRows .lrow .la')].map(e => e.value);
  const setTotal = h => { const t = $('ladTotal'); t.value = heartsStr(h); fire(t, 'input'); };   /* untrusted input event: app.js re-validates (and its auto-split stays off because the rungs were hand-edited) */
  document.addEventListener('input', e => {
    const t = e.target; if (!t || !t.classList) return;
    if (t.id === 'ladTotal') { if (e.isTrusted && lad.sync) syncOn(false); return; }
    if (!lad.sync || !e.isTrusted || !t.classList.contains('la')) return;
    const sum = rungSum(rungVals()), tot = $('ladTotal'); if (sum === null || !tot || tot.value.trim() === '') return;   /* half-typed / invalid rung: leave the total alone until it is valid again */
    if (parseHearts(tot.value) !== sum) setTotal(sum);
  });
  document.addEventListener('click', e => { const b = e.target && e.target.closest && e.target.closest('[data-preset],#clMinus,#clPlus'); if (b && lad.sync) syncOn(false); });
  const lt = $('ladTot');
  if (lt) {
    const addUse = () => {
      if (lt.querySelector('.lfUseTot')) return;
      const w = lt.querySelector('.ladwarn:not(.ladDup)'); if (!w || !/Rungs no longer match total/.test(w.textContent)) return;
      const sum = rungSum(rungVals()), S = H() && H().S, bal = S && S.bal && S.bal.HEX; if (sum === null) return;
      if (bal !== null && bal !== undefined && sum > bal) return;   /* above the liquid balance the guard stays; the existing balance message explains it */
      const b = mk('button', 'chip lfUseTot', `Use rung total (${heartsNice(sum)} HEX)`, { type: 'button', title: 'Sets Total HEX to what your rungs add up to. All the other checks still apply.' });
      b.addEventListener('click', () => { const again = rungSum(rungVals()); if (again === null) return; setTotal(again); const f = $('ladTotal'); if (f) f.focus({ preventScroll: true }); });
      w.append(' ', b);
    };
    new MutationObserver(() => { try { addUse(); } catch (er) { console.error('features: ' + (er && er.message)); } }).observe(lt, { childList: true });
    try { addUse(); } catch (er) { /* none yet */ }
  }
  /* "Fill The Gap" lives inside the ladder builder as a collapsible card: any link to #lfGapP (the top menu) opens it first */
  const gapOpen = () => { const d = $('lfGapD'); if (d && !d.open) d.open = true; };
  document.addEventListener('click', e => { const a = e.target && e.target.closest && e.target.closest('a[href="#lfGapP"]'); if (a) gapOpen(); });
  addEventListener('hashchange', () => { if (location.hash === '#lfGapP') gapOpen(); });
  document.addEventListener('click', e => { if (e.target && e.target.closest && e.target.closest('#lfQuick')) { try { syncQuick(); } catch (x) {} } }, true);
  LF.gapOpen = gapOpen;
  LF.refresh = () => refresh(true); sched();
})();
