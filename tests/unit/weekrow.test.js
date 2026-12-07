import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { install, boot, uninstall, work, flex, vac, sick } from '../helpers/harness.js';

let flexHandle, t;
beforeEach(async () => { await install(); flexHandle = boot(); t = flexHandle._test; });
afterEach(uninstall);

describe('weekRowFromEntries: sums', () => {
  it('computes total, flex and non-flex hours with rounding', () => {
    const row = t.weekRowFromEntries([
      work(7.5, '2026-12-07', '[ABC-1] a'),
      work(0.12345, '2026-12-08', '[ABC-2] b'),
      flex(7.5, '2026-12-09'),
    ], 2026, 50);
    expect(row.totalHours).toBe(15.12); // 15.12345 -> rounded
    expect(row.flexHours).toBe(7.5);
    expect(row.nonFlexHours).toBe(7.62);
    expect(row.entryCount).toBe(3);
  });

  it('skips entries without numeric duration; missing entryDate only affects the per-day split', () => {
    const row = t.weekRowFromEntries([
      { duration: '5', entryDate: '2026-12-07T00:00:00', project: {} }, // non-numeric -> fully skipped
      { duration: 5 },                    // no entryDate -> counted in totals, not in perDay
      work(5, '2026-12-08'),
    ], 2026, 50);
    expect(row.totalHours).toBe(10);
    expect(row.entryCount).toBe(3);
    expect(row.perDay[0]).toBe(0);
    expect(row.perDay[1]).toBe(5);
  });
});

describe('weekRowFromEntries: per-day split', () => {
  it('indexes Mon..Sun correctly from the date string', () => {
    const row = t.weekRowFromEntries([
      work(2, '2026-12-07'), work(1, '2026-12-07'), // Mon
      work(3, '2026-12-13'),                        // Sun
      flex(4, '2026-12-11'),                        // Fri
    ], 2026, 50);
    expect(row.perDay[0]).toBe(3);
    expect(row.perDay[4]).toBe(0);
    expect(row.perDayFlex[4]).toBe(4);
    expect(row.perDay[6]).toBe(3);
  });

  it('does not shift weekdays when dates lack a Z suffix (UTC+ zone regression)', () => {
    const row = t.weekRowFromEntries([work(5, '2026-12-07')], 2026, 50);
    expect(row.perDay[0]).toBe(5); // Monday stays Monday
    expect(row.perDay[1]).toBe(0);
  });
});

describe('weekRowFromEntries: issue extraction', () => {
  it('extracts and normalizes [ID] prefixes, sums per id, tracks last date', () => {
    const row = t.weekRowFromEntries([
      work(2, '2026-12-07', '  [dun-279] thing '),
      work(1, '2026-12-08', '[DUN-279] more'),
      work(4, '2026-12-09', '[ABC-1] other'),
    ], 2026, 50);
    expect(row.issues).toEqual({ 'DUN-279': 3, 'ABC-1': 4 });
    expect(row.issueLast['DUN-279']).toBe('2026-12-08');
    expect(row.issueLast['ABC-1']).toBe('2026-12-09');
  });

  it('ignores descriptions without a leading [ID]', () => {
    const row = t.weekRowFromEntries([
      work(1, '2026-12-07', 'meeting'),
      work(1, '2026-12-07', 'mid [ABC-1] not at start'),
      work(1, '2026-12-07', '[ABC] no number'),
      work(1, '2026-12-07', '[ABC-1A] bad suffix'),
    ], 2026, 50);
    expect(row.issues).toEqual({});
  });

  it('excludes flex, vacation and sick entries from issue hours', () => {
    const row = t.weekRowFromEntries([
      flex(2, '2026-12-07'),
      vac(2, '2026-12-08'),
      sick(2, '2026-12-09'),
      work(2, '2026-12-10', '[ABC-1] real'),
    ], 2026, 50);
    expect(row.issues).toEqual({ 'ABC-1': 2 });
  });

  it('ignores zero-duration entries for issues', () => {
    const e = work(0, '2026-12-07', '[ABC-1] zero');
    const row = t.weekRowFromEntries([e], 2026, 50);
    expect(row.issues).toEqual({});
  });

  it('warns once when entries lack a description field', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const noDesc = (h, d) => ({ entryLogId: 1, entryDate: `${d}T00:00:00`, duration: h, project: {} });
    t.weekRowFromEntries([noDesc(1, '2026-12-07')], 2026, 50);
    t.weekRowFromEntries([noDesc(1, '2026-12-07')], 2026, 50);
    const hits = spy.mock.calls.filter((c) => c.join(' ').includes('no "description" field'));
    expect(hits).toHaveLength(1);
    expect(hits[0].join(' ')).toContain('entryLogId'); // dumps entry keys
    spy.mockRestore();
  });
});

describe('flex detection', () => {
  it('projectId 2023 matches; the /FLEX/ name fallback is uppercase-only', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const byId = t.isFlexEntry({ project: { projectId: 2023, name: 'x' } });
    const byName = t.isFlexEntry({ project: { projectId: 7, name: 'Something FLEXy' } });
    const customer = t.isFlexEntry({ project: { projectId: 7, name: 'Flextronics customer' } });
    const customerLower = t.isFlexEntry({ project: { projectId: 7, name: 'flexible customer' } });
    expect(byId).toBe(true);
    expect(byName).toBe(true);
    expect(customer).toBe(false); // 'Flex' is not 'FLEX': customer projects don't match
    expect(customerLower).toBe(false);
    expect(spy.mock.calls.some((c) => c.join(' ').includes('name-fallback'))).toBe(true);
    spy.mockRestore();
  });
});
