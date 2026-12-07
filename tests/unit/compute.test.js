import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { install, boot, uninstall, work, flex, vac, weekKey, mondayOf } from '../helpers/harness.js';

let flexHandle, t;
beforeEach(async () => { await install(); flexHandle = boot(); t = flexHandle._test; });
afterEach(uninstall);

// Seed a cached week and recompute.
function seed(year, week, entries) {
  t.getCache().weeks[weekKey(year, week)] = t.weekRowFromEntries(entries, year, week);
}
function state() { return t.getState(); }

describe('balance', () => {
  it('surplus = max(0, nonFlex - 37); balance = sum(surplus) - sum(flex)', () => {
    seed(2026, 49, [work(40, mondayOf[2026][49])]);           // surplus 3
    seed(2026, 48, [work(37, mondayOf[2026][48]), flex(7.5, '2026-11-24')]); // surplus 0, flex 7.5
    t.compute();
    expect(state().rows).toHaveLength(2);
    expect(state().stats.banked).toBe(3);
    expect(state().stats.flexUsed).toBe(7.5);
    expect(state().balance).toBe(-4.5);
  });

  it('week of exactly 37h yields zero surplus', () => {
    seed(2026, 49, [work(37, mondayOf[2026][49])]);
    t.compute();
    expect(state().balance).toBe(0);
  });
});

describe('adjusted under-baseline check', () => {
  it('flags a completed vacation-free week below 37h', () => {
    seed(2026, 47, [work(20, mondayOf[2026][47])]);
    t.compute();
    expect(state().problems.map((w) => w.week)).toEqual([47]);
  });

  it('does not flag a FLEX-day week above the lowered bar', () => {
    seed(2026, 47, [work(30, mondayOf[2026][47]), flex(7.5, '2026-11-17')]); // 37.5 registered
    t.compute();
    expect(state().problems).toHaveLength(0);
  });

  it('does not flag a vacation week (credit lowers the target)', () => {
    t.getCache().vacations['2026-11'] = { days: { '2026-11-16': 'FullDay', '2026-11-17': 'FullDay', '2026-11-18': 'FullDay', '2026-11-19': 'FullDay', '2026-11-20': 'FullDay' } };
    seed(2026, 47, [work(20, '2026-11-21')]);
    t.compute();
    expect(state().problems).toHaveLength(0);
  });

  it('does not flag a holiday week (christmas credit)', async () => {
    // travel to 2027 so week 52/2026 counts as a completed week
    await uninstall();
    await install({ now: '2027-01-04T12:00:00Z' });
    flexHandle = boot(); t = flexHandle._test;
    t.getCache().vacations['2026-12'] = { days: { '2026-12-21': 'FullDay', '2026-12-22': 'FullDay', '2026-12-23': 'FullDay' } };
    t.getCache().weeks[weekKey(2026, 52)] = t.weekRowFromEntries([work(22.2, '2026-12-21')], 2026, 52);
    t.compute();
    expect(state().problems).toHaveLength(0); // 22.5 vac + 15 holiday credit covers it
  });

  it('clamps the expected target at 0 for a fully-off week', () => {
    t.getCache().vacations['2026-11'] = { days: { '2026-11-16': 'FullDay', '2026-11-17': 'FullDay', '2026-11-18': 'FullDay', '2026-11-19': 'FullDay', '2026-11-20': 'FullDay' } };
    t.getCache().weeks[weekKey(2026, 47)] = t.weekRowFromEntries([work(0.5, '2026-11-20')], 2026, 47);
    t.compute();
    expect(state().problems).toHaveLength(0);
  });

  it('never flags the current week', () => {
    seed(2026, 50, [work(2, mondayOf[2026][50])]); // today, way under 37
    t.compute();
    expect(state().problems).toHaveLength(0);
  });
});

describe('first-week sanity check', () => {
  it('drops a first week containing ONLY flex hours', () => {
    seed(2025, 40, [flex(7.5, '2025-09-29')]);
    seed(2026, 49, [work(40, mondayOf[2026][49])]);
    t.compute();
    expect(state().rows.map((w) => w.week)).toEqual([49]);
    expect(state().balance).toBe(3);
  });

  it('keeps a mixed first week (work + flex)', () => {
    seed(2025, 40, [work(10, '2025-09-29'), flex(2, '2025-09-30')]);
    t.compute();
    expect(state().rows.map((w) => w.week)).toEqual([40]);
  });
});

describe('future weeks are excluded (W52 regression)', () => {
  it('a partially registered future week in the cache affects nothing', () => {
    seed(2026, 52, [work(22.2, '2026-12-21')]); // future at Dec 7, no vacation credit -> would flag
    seed(2026, 49, [work(40, mondayOf[2026][49])]);
    t.compute();
    const s = state();
    expect(s.rows.map((w) => w.week)).toEqual([49]);
    expect(s.problems).toHaveLength(0);
    expect(s.stats.totalThisYear).toBe(40);
    expect(s.balance).toBe(3);
  });

  it('counts the same week once it has started', async () => {
    seed(2026, 52, [work(22.2, '2026-12-21')]);
    await uninstall();
    await install({ now: '2026-12-21T12:00:00Z' });
    flexHandle = boot(); t = flexHandle._test;
    t.getCache().weeks[weekKey(2026, 52)] = t.weekRowFromEntries([work(22.2, '2026-12-21')], 2026, 52);
    t.compute();
    expect(state().rows.map((w) => w.week)).toEqual([52]);
  });
});

describe('stats', () => {
  beforeEach(() => {
    seed(2026, 49, [work(40, mondayOf[2026][49])]);
    seed(2026, 48, [work(44.5, mondayOf[2026][48])]);
    seed(2026, 47, [work(20, mondayOf[2026][47])]);
    seed(2026, 50, [work(10, mondayOf[2026][50]), work(3, '2026-12-12')]); // current week + saturday
    t.compute();
  });

  it('12m total includes all weeks, avg skips the current week, weekend hours counted', () => {
    const s = state().stats;
    expect(s.totalThisYear).toBe(117.5);
    expect(s.avgWeekThisYear).toBe(34.83); // (40+44.5+20)/3, current week skipped
    expect(s.weekendHours).toBe(3);
  });

  it('weeks >= 37h counts eligible weeks only (completed, vacation-free)', () => {
    const s = state().stats;
    expect(s.weeksOver).toBe(2);
    expect(s.weeksOverDenom).toBe(3); // W49, W48, W47 (current excluded)
  });

  it('vacation and holiday weeks are excluded from the eligible denominator', () => {
    t.getCache().vacations['2026-11'] = { days: { '2026-11-23': 'FullDay' } }; // W48
    t.compute();
    const s = state().stats;
    expect(s.weeksOverDenom).toBe(2); // W48 dropped
    expect(s.weeksOver).toBe(1);
  });

  it('splits vacation into taken/upcoming by today', () => {
    t.getCache().vacations['2026-12'] = {
      days: { '2026-12-01': 'FullDay', '2026-12-21': 'FullDay', '2026-12-22': 'HalfDay', '2027-01-04': 'FullDay' },
    };
    t.compute();
    const s = state().stats;
    expect(s.vacationTakenDays).toBe(1);      // Dec 1 is past
    expect(s.vacationUpcomingDays).toBe(2.5); // Dec 21 (full) + Dec 22 (half) + the 2027 date
  });
});

describe('week outlook', () => {
  it('days before today count logged - target; a logged today counts as final; future days 0', async () => {
    await uninstall();
    await install({ now: '2026-12-11T12:00:00Z' }); // Friday of week 50
    flexHandle = boot(); t = flexHandle._test;
    seed(2026, 50, [
      work(5, '2026-12-07'), work(8, '2026-12-08'), work(9, '2026-12-09'),
      work(7.5, '2026-12-10'), work(10, '2026-12-11'), work(3, '2026-12-12'),
    ]);
    t.compute();
    // Mon -2.5, Tue +0.5, Wed +1.5, Thu 0, Fri today 10-7=3 (logged -> final), Sat after today -> 0
    expect(state().weekOutlook.hours).toBe(2.5);
    expect(state().weekOutlook.target).toBe(37);
  });

  it('a partially logged today counts as final (Monday with 7h -> -0.5)', () => {
    // fake "now" is Monday 2026-12-07, so today is the week's first day
    seed(2026, 50, [work(7, mondayOf[2026][50])]);
    t.compute();
    expect(state().weekOutlook.hours).toBe(-0.5); // 7h logged, 0.5h missing so far
    expect(state().weekOutlook.target).toBe(37);
  });

  it('an untouched today is assumed normal (contributes 0)', () => {
    // Monday today, no entries logged today at all
    seed(2026, 50, [work(10, '2026-12-08')]); // Tuesday only
    t.compute();
    expect(state().weekOutlook.hours).toBe(0); // Tue is a future day -> 0
  });

  it('works with an empty week (all zeros)', () => {
    t.compute(); // no entries at all
    expect(state().weekOutlook).toEqual({ hours: 0, target: 37, vacCredit: 0 });
  });

  it('vacation lowers the per-day target of the current week', async () => {
    await uninstall();
    await install({ now: '2026-12-11T12:00:00Z' });
    flexHandle = boot(); t = flexHandle._test;
    t.getCache().vacations['2026-12'] = { days: { '2026-12-07': 'FullDay', '2026-12-11': 'HalfDay' } };
    t.compute();
    const ol = state().weekOutlook;
    expect(ol.vacCredit).toBe(11);   // 7.5 + 3.5
    expect(ol.target).toBe(26);      // 37 - 11
    expect(ol.hours).toBe(-22.5);    // Tue-Thu unfilled at -7.5 each; Mon covered by vacation; Fri (today) max(0, 0-3.5)=0
  });
});

describe('issue aggregation and nickname groups', () => {
  beforeEach(() => {
    seed(2026, 49, [work(2, '2026-11-30', '[DUN-279] a'), work(1, '2026-12-01', '[ABC-1] b')]);
    seed(2026, 50, [work(3, '2026-12-07', '[DUN-279] c')]);
    t.compute();
  });

  it('sums totals and current week per issue, sorts by last worked', () => {
    const ih = state().issueHours;
    expect(ih.ids).toEqual(['id:DUN-279', 'id:ABC-1']); // DUN worked most recently
    expect(ih.total['id:DUN-279']).toBe(5);
    expect(ih.week['id:DUN-279']).toBe(3);
    expect(ih.last['id:DUN-279']).toBe('2026-12-07');
  });

  it('joins same-named issues across ids', () => {
    state().issueNames['DUN-279'] = 'AI Sandbox';
    state().issueNames['ABC-1'] = 'AI Sandbox';
    t.compute();
    const ih = state().issueHours;
    const gk = ih.ids[0];
    expect(gk).toBe('name:AI Sandbox');
    expect(ih.groups[gk].ids.sort()).toEqual(['ABC-1', 'DUN-279']);
    expect(ih.total[gk]).toBe(6);
    expect(ih.week[gk]).toBe(3);
  });
});
