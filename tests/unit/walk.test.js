import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { install, boot, uninstall, bootAndSettle, settle, work, flex, weekKey, mondayOf, TT_ORIGIN, VAC_HOST } from '../helpers/harness.js';

let spa, flexHandle, t;
beforeEach(async () => { spa = await install(); flexHandle = boot(); t = flexHandle._test; });
afterEach(uninstall);

describe('history walk', () => {
  it('makes no requests before a userId is known (even after the debounce fires)', async () => {
    await vi.advanceTimersByTimeAsync(3000);
    expect(spa.calls).toHaveLength(0);
    expect(t.getState().balance).toBeNull();
  });

  it('walks back, stops after 4 empty vacation-free weeks, and computes a balance', async () => {
    spa.addWeek(2026, 50, [work(40, mondayOf[2026][50])]);
    spa.addWeek(2026, 49, [work(45, mondayOf[2026][49]), flex(2, '2026-12-01')]);
    // W48 has one vacation day with 0 entries -> must NOT count toward the stop
    spa.setVacations({ '2026-11': { '2026-11-23': 'FullDay' } });
    const s = await bootAndSettle(spa, flexHandle);

    const weeksFetched = [...new Set(spa.ttCalls().map((c) => new URL(c.url).searchParams.get('returnWeek')))];
    expect(weeksFetched.sort()).toEqual(['44', '45', '46', '47', '48', '49', '50']);
    expect(s.balance).toBe(9); // W50 surplus 3 + W49 (surplus 8 - flex 2)
    expect(s.stats.banked).toBe(11);
    expect(s.stats.flexUsed).toBe(2);
    expect(s.lastError).toBeNull();
  });

  it('a single gap week does not truncate the walk', async () => {
    spa.addWeek(2026, 50, [work(40, mondayOf[2026][50])]);
    spa.addWeek(2026, 46, [work(40, mondayOf[2026][46])]); // gap at W49..W47
    const s = await bootAndSettle(spa, flexHandle);
    const weeksFetched = new Set(spa.ttCalls().map((c) => new URL(c.url).searchParams.get('returnWeek')));
    expect(weeksFetched.has('46')).toBe(true); // walk continued past the gap
    expect(s.balance).toBe(6); // two 40h weeks -> 2 x 3 surplus
  });

  it('respects MAX_WEEKS_BACK (200) as a safety stop', async () => {
    // seed 210 consecutive weeks of entries going backwards from W50/2026
    let year = 2026, week = 50;
    for (let i = 0; i < 210; i++) {
      spa.addWeek(year, week, [work(38, '2026-01-05')]); // date content irrelevant to the walk
      ({ year, week } = week === 1 ? { year: year - 1, week: 52 } : { year, week: week - 1 });
    }
    await settle(flexHandle, { rounds: 400 });
    expect(spa.ttCalls().length).toBeLessThanOrEqual(200);
  });

  it('second run only refetches current + previous week (cache policy)', async () => {
    // pre-seed the cache so the walk finds history without fetching it
    const c = t.getCache();
    for (const [y, w, d] of [[2026, 48, '2026-11-23'], [2026, 47, '2026-11-16'], [2026, 46, '2026-11-09'], [2026, 45, '2026-11-02']]) {
      c.weeks[weekKey(y, w)] = t.weekRowFromEntries([], y, w); // cached empty weeks -> walk stops here
    }
    t.saveCache();
    spa.addWeek(2026, 50, [work(40, mondayOf[2026][50])]);
    spa.addWeek(2026, 49, [work(40, '2026-11-30')]);

    const s = await bootAndSettle(spa, flexHandle);
    const weeksFetched = [...new Set(spa.ttCalls().map((x) => new URL(x.url).searchParams.get('returnWeek')))].sort();
    expect(weeksFetched).toEqual(['49', '50']); // current + previous only
    expect(s.balance).toBe(6);
  });

  it('sets lastError when the entries API fails', async () => {
    t.getState().userId = spa.db.userId;
    globalThis.fetch = async () => new Response(JSON.stringify({}), { status: 500 });
    await t.collectHistory();
    expect(t.getState().lastError).toContain('500');
    expect(t.getState().collecting).toBe(false);
  });

  it('a concurrent walk is rejected while one is running', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('timeentries')) await gate;
      return new Response(JSON.stringify({ entries: [] }), { status: 200 });
    };
    t.getState().userId = '545';
    const p1 = t.collectHistory();
    const p2 = t.collectHistory();
    release();
    await Promise.all([p1, p2]);
    // both resolve, but the second was a no-op; no error state
    expect(t.getState().lastError).toBeNull();
  });
});
