import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { install, boot, uninstall } from '../helpers/harness.js';

let flex, t;
beforeEach(async () => { await install(); flex = boot(); t = flex._test; });
afterEach(uninstall);

describe('isoWeekOf', () => {
  it.each([
    ['2026-12-07', 2026, 50],
    ['2026-01-01', 2026, 1],      // Thursday -> week 1
    ['2025-12-29', 2026, 1],      // Monday of week 1 belongs to 2026
    ['2025-12-28', 2025, 52],
    ['2026-12-31', 2026, 53],     // 2026 has 53 ISO weeks
    ['2027-01-04', 2027, 1],
    ['2020-12-31', 2020, 53],     // classic 53-week year
    ['2024-12-30', 2025, 1],      // Monday -> week 1 of next year
    ['2026-12-13', 2026, 50],     // Sunday of week 50 stays in week 50
  ])('%s -> %i-W%02i', (date, y, w) => {
    expect(t.__iso().isoWeekOf(new Date(date + 'T12:00:00Z'))).toEqual({ year: y, week: w });
  });
});

describe('isoWeeksInYear', () => {
  it('detects 52- and 53-week years', () => {
    expect(t.__iso().isoWeeksInYear(2026)).toBe(53);
    expect(t.__iso().isoWeeksInYear(2025)).toBe(52);
    expect(t.__iso().isoWeeksInYear(2020)).toBe(53);
  });
});

describe('previousWeek', () => {
  it('decrements within a year', () => {
    expect(t.__iso().previousWeek(2026, 50)).toEqual({ year: 2026, week: 49 });
  });
  it('wraps week 1 to the last week of the previous year (52 and 53 weeks)', () => {
    expect(t.__iso().previousWeek(2026, 1)).toEqual({ year: 2025, week: 52 });
    expect(t.__iso().previousWeek(2027, 1)).toEqual({ year: 2026, week: 53 });
  });
});

describe('mondayOfISOWeek / isoWeekDates', () => {
  it('returns the UTC Monday of the week', () => {
    const m = t.__iso().mondayOfISOWeek(2026, 50);
    expect(m.toISOString().slice(0, 10)).toBe('2026-12-07');
    expect(m.toISOString().slice(11)).toBe('00:00:00.000Z');
  });
  it('returns Mon..Sun as YYYY-MM-DD', () => {
    const days = t.__iso().isoWeekDates(2026, 50);
    expect(days).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']);
  });
  it('handles weeks spanning the year boundary', () => {
    expect(t.__iso().isoWeekDates(2026, 53)[0]).toBe('2026-12-28');
    expect(t.__iso().isoWeekDates(2026, 53)[6]).toBe('2027-01-03');
  });
});

describe('isFutureWeek', () => {
  // fake "now" is Monday 2026-12-07 = week 50
  it('current week is not future', () => expect(t.isFutureWeek(2026, 50)).toBe(false));
  it('past weeks are not future', () => expect(t.isFutureWeek(2026, 49)).toBe(false));
  it('later weeks this year are future', () => expect(t.isFutureWeek(2026, 51)).toBe(true));
  it('week 53 of this year is future', () => expect(t.isFutureWeek(2026, 53)).toBe(true));
  it('week 1 of next year is future', () => expect(t.isFutureWeek(2027, 1)).toBe(true));
  it('earlier years are not future', () => expect(t.isFutureWeek(2025, 52)).toBe(false));
});

describe('isFutureWeek regression (W52 bug)', () => {
  it('week 52 of 2026 is future on Dec 7 2026 and current on Dec 21 2026', async () => {
    expect(t.isFutureWeek(2026, 52)).toBe(true);
    await uninstall();
    await install({ now: '2026-12-21T12:00:00Z' });
    flex = boot(); t = flex._test;
    expect(t.isFutureWeek(2026, 52)).toBe(false);
  });
});
