import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { install, boot, uninstall, warnSpy } from '../helpers/harness.js';

let flexHandle, t, spa;
beforeEach(async () => { spa = await install(); flexHandle = boot(); t = flexHandle._test; });
afterEach(uninstall);

describe('extractOwnVacationDays', () => {
  const cals = (mine, extra = true) => {
    const list = [{ owner: { id: '999', displayName: 'Colleague' }, days: [{ date: '2026-12-10T00:00:00', vacationType: 'FullDay' }] }];
    if (mine) list.push(mine);
    return list;
  };

  it('keeps only the logged-in user by owner.id', () => {
    t.getState().userId = '545';
    const { days, missing } = t.extractOwnVacationDays([
      { owner: { id: '999', displayName: 'Colleague' }, days: [{ date: '2026-12-10T00:00:00', vacationType: 'FullDay' }] },
      { owner: { id: '545', displayName: 'Test User' }, days: [{ date: '2026-12-21T00:00:00', vacationType: 'FullDay' }, { date: '2026-12-22T00:00:00', vacationType: 'None' }] },
    ]);
    expect(missing).toBeUndefined();
    expect(days).toEqual({ '2026-12-21': 'FullDay' }); // None filtered, colleague dropped
  });

  it('coerces numeric owner ids', () => {
    t.getState().userId = '545';
    const { days } = t.extractOwnVacationDays([{ owner: { id: 545 }, days: [{ date: '2026-12-21T00:00:00', vacationType: 'HalfDay' }] }]);
    expect(days).toEqual({ '2026-12-21': 'HalfDay' });
  });

  it('falls back to displayName and warns', () => {
    const spy = warnSpy();
    t.getState().userId = null;
    t.getState().userName = 'Test User';
    const { days } = t.extractOwnVacationDays([{ owner: { id: 'x', displayName: 'Test User' }, days: [{ date: '2026-12-21T00:00:00', vacationType: 'FullDay' }] }]);
    expect(days).toEqual({ '2026-12-21': 'FullDay' });
    expect(spy.mock.calls.some((c) => c.join(' ').includes('displayName fallback'))).toBe(true);
    spy.mockRestore();
  });

  it('reports missing when the own calendar is absent (colleague data never stored)', () => {
    const warn = warnSpy();
    t.getState().userId = '545';
    const { days, missing } = t.extractOwnVacationDays([{ owner: { id: '999' }, days: [{ date: '2026-12-10T00:00:00', vacationType: 'FullDay' }] }]);
    expect(missing).toBe(true);
    expect(days).toEqual({});
    expect(warn.mock.calls.some((c) => c.join(' ').includes('not found'))).toBe(true);
    warn.mockRestore();
  });
});

describe('dayCredit', () => {
  it('FullDay: 7.5 Mon-Thu, 7 on Friday', () => {
    expect(t.dayCredit('2026-12-07', 'FullDay')).toBe(7.5); // Mon
    expect(t.dayCredit('2026-12-10', 'FullDay')).toBe(7.5); // Thu
    expect(t.dayCredit('2026-12-11', 'FullDay')).toBe(7);   // Fri
  });
  it('HalfDay: half of the day target', () => {
    expect(t.dayCredit('2026-12-07', 'HalfDay')).toBe(3.75);
    expect(t.dayCredit('2026-12-11', 'HalfDay')).toBe(3.5);
  });
  it('unknown type counts as a full day with a warning', () => {
    const spy = warnSpy();
    expect(t.dayCredit('2026-12-07', 'MysteryDay')).toBe(7.5);
    expect(spy.mock.calls.some((c) => c.join(' ').includes('unknown vacationType'))).toBe(true);
    spy.mockRestore();
  });
});

describe('vacInfoForDates', () => {
  beforeEach(() => {
    t.getCache().vacations['2026-12'] = { days: { '2026-12-15': 'FullDay', '2026-12-16': 'HalfDay' } };
  });

  it('aggregates calendar days across the week', () => {
    const info = t.vacInfoForDates(['2026-12-14', '2026-12-15', '2026-12-16']);
    expect(info).toEqual({ full: 1, half: 1, credit: 11.25 });
  });

  it('credits CONFIG.HOLIDAYS like vacation days (Jan 1 2027 is a Friday -> 7h)', () => {
    const info = t.vacInfoForDates(['2027-01-01', '2026-12-24']);
    expect(info.credit).toBe(14.5); // 7 (Fri) + 7.5 (Thu)
    expect(info.full).toBe(2);
  });

  it('stacks holiday and vacation credit in one week', () => {
    t.getCache().vacations['2026-12'] = { days: { '2026-12-21': 'FullDay', '2026-12-22': 'FullDay', '2026-12-23': 'FullDay' } };
    const info = t.vacInfoForDates(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25']);
    expect(info.credit).toBe(37); // 22.5 vacation (Mon-Wed) + 7.5 holiday (Thu) + 7 holiday (Fri)
    expect(info.full).toBe(5);
  });

  it('counts unknown dates as zero', () => {
    expect(t.vacInfoForDates(['2030-01-01'])).toEqual({ full: 0, half: 0, credit: 0 });
  });
});

describe('HOLIDAYS data integrity', () => {
  it('every holiday is a valid ISO date falling Mon-Fri', () => {
    for (const [ds, val] of Object.entries(t.CONFIG.HOLIDAYS)) {
      expect(ds).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      const dow = new Date(`${ds}T00:00:00Z`).getUTCDay();
      expect(dow, `${ds} must be a weekday`).toBeGreaterThan(0);
      expect(dow).toBeLessThan(6);
      expect([0.5, 1]).toContain(val);
    }
  });
});

describe('seedVacationMonth', () => {
  it('pre-seeds one month from an SPA response, filtered to own data', () => {
    t.getState().userId = '545';
    t.seedVacationMonth({ year: 2026, month: 12, calendars: [
      { owner: { id: '999' }, days: [{ date: '2026-12-10T00:00:00', vacationType: 'FullDay' }] },
      { owner: { id: '545' }, days: [{ date: '2026-12-21T00:00:00', vacationType: 'FullDay' }] },
    ] });
    expect(t.getCache().vacations['2026-12']).toEqual({ days: { '2026-12-21': 'FullDay' } });
  });

  it('does not overwrite an existing month and skips when own calendar missing', () => {
    t.getState().userId = '545';
    t.getCache().vacations['2026-12'] = { days: { '2026-12-01': 'FullDay' } };
    t.seedVacationMonth({ year: 2026, month: 12, calendars: [{ owner: { id: '545' }, days: [{ date: '2026-12-21T00:00:00', vacationType: 'FullDay' }] }] });
    expect(t.getCache().vacations['2026-12'].days).toEqual({ '2026-12-01': 'FullDay' });
    t.seedVacationMonth({ year: 2026, month: 11, calendars: [{ owner: { id: '999' }, days: [] }] });
    expect(t.getCache().vacations['2026-11']).toBeUndefined();
  });
});

describe('ensureVacationYear', () => {
  it('fetches all 12 months and reports ok', async () => {
    t.getState().userId = '545';
    t.getState().token = spa.db.token;
    await t.ensureVacationYear(2026);
    expect(spa.vacCalls()).toHaveLength(12);
    expect(t.getState().vacStatus).toBe('ok');
  });

  it('skips cached months and retries error months', async () => {
    t.getState().userId = '545';
    t.getState().token = spa.db.token;
    t.getCache().vacations['2026-03'] = { days: { '2026-03-20': 'FullDay' } };
    t.getCache().vacations['2026-04'] = { days: {}, error: true };
    await t.ensureVacationYear(2026);
    const months = spa.vacCalls().map((c) => new URL(c.url).searchParams.get('Month'));
    expect(months).not.toContain('3');
    expect(months).toContain('4');
    expect(months).toHaveLength(11);
  });

  it('marks the token failed after failures and does not re-fail until a new token', async () => {
    t.getState().userId = '545';
    t.getState().token = spa.db.token;
    spa.db.failVacations = true;
    await t.ensureVacationYear(2026);
    expect(t.getState().vacStatus).toBe('error');
    expect(t.getState().vacFailedForToken).toBe(spa.db.token);

    const before = spa.vacCalls().length;
    await t.ensureVacationYear(2026); // must early-return, no new calls
    expect(spa.vacCalls().length).toBe(before);

    spa.db.failVacations = false;
    t.getState().token = 'Bearer brand-new-token-987654';
    await t.ensureVacationYear(2026);
    expect(t.getState().vacStatus).toBe('ok');
  });
});
