import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { install, boot, uninstall, flush, work, flex, weekKey, mondayOf, TT_ORIGIN, VAC_HOST } from '../helpers/harness.js';

let spa, flexHandle, t;
beforeEach(async () => { spa = await install(); flexHandle = boot(); t = flexHandle._test; });
afterEach(uninstall);

const ttUrl = (year, week, userId) =>
  `${TT_ORIGIN}/api/entries/timeentries?returnWeek=${week}&returnYear=${year}&userId=${userId}`;

describe('userId learning', () => {
  it('learns userId from whitelist and timeentries URLs (numeric only)', async () => {
    await spa.fetch(`${TT_ORIGIN}/api/whitelist/active?userId=${spa.db.userId}`);
    expect(t.getState().userId).toBe('545');
    await spa.fetch(ttUrl(2026, 50, 'notanumber'));
    expect(t.getState().userId).toBe('545');
  });

  it('ignores unrelated paths', async () => {
    await spa.fetch(`${TT_ORIGIN}/api/somethingelse?userId=545`);
    expect(t.getState().userId).toBeNull();
  });
});

describe('Bearer token capture', () => {
  it.each([
    ['plain object', (tok) => ({ Authorization: tok })],
    ['Headers instance', (tok) => new Headers({ Authorization: tok })],
    ['array form', (tok) => [['Authorization', tok]]],
  ])('captures from %s', async (_name, makeHeaders) => {
    await spa.fetch(`${VAC_HOST}/api/vacations?Year=2026&Month=1`, { headers: makeHeaders(spa.db.token) });
    expect(t.getState().token).toBe(spa.db.token);
  });

  it('rejects non-Bearer / too-short values and other hosts', async () => {
    await spa.fetch(`${VAC_HOST}/api/vacations?Year=2026&Month=1`, { headers: { Authorization: 'Bearer x' } });
    await spa.fetch(`${TT_ORIGIN}/api/x`, { headers: { Authorization: spa.db.token } });
    expect(t.getState().token).toBeNull();
  });

  it('a new token resets vacFailedForToken', async () => {
    const st = t.getState();
    st.token = 'Bearer old-token-1234567890';
    st.vacFailedForToken = 'Bearer old-token-1234567890';
    await spa.fetch(`${VAC_HOST}/api/vacations?Year=2026&Month=1`, { headers: { Authorization: spa.db.token } });
    expect(st.token).toBe(spa.db.token);
    expect(st.vacFailedForToken).toBeNull();
  });
});

describe('timeentries response piggyback', () => {
  it('ingests the SPA\'s own week GET into the cache', async () => {
    t.getState().userId = '545';
    spa.addWeek(2026, 50, [work(7.5, mondayOf[2026][50])]);
    await spa.fetch(ttUrl(2026, 50, '545'));
    await flush();
    expect(t.getCache().weeks['2026-W50'].totalHours).toBe(7.5);
  });

  it('adopts the last-seen userId and then ingests that week (documented behavior)', async () => {
    // observeUrl adopts whichever userId the SPA last queried. The
    // "admin viewing someone else's week" guard in ingestTimeentriesResponse
    // therefore only protects the previously adopted id; once the SPA itself
    // queries another week with a different userId, the script follows.
    t.getState().userId = '545';
    spa.addWeek(2026, 50, [work(7.5, mondayOf[2026][50])]);
    await spa.fetch(ttUrl(2026, 50, '999'));
    await flush();
    expect(t.getState().userId).toBe('999'); // last seen wins
    expect(t.getCache().weeks['2026-W50']).toBeDefined();
  });

  it('rejects invalid week/year values', async () => {
    t.getState().userId = '545';
    await spa.fetch(ttUrl(2026, 0, '545'));
    await spa.fetch(ttUrl(2026, 54, '545'));
    await spa.fetch(ttUrl(2026, 'abc', '545'));
    expect(Object.keys(t.getCache().weeks)).toHaveLength(0);
  });

  it('never ingests a week that has not started yet (POST-then-refetch regression)', async () => {
    t.getState().userId = '545';
    spa.addWeek(2026, 52, [work(22.2, '2026-12-21')]);
    await spa.fetch(ttUrl(2026, 52, '545')); // like the SPA refetch after a save in a future week
    await flush();
    expect(t.getCache().weeks['2026-W52']).toBeUndefined();
    // once the week is current, the same response IS ingested
    await uninstall();
    spa = await install({ now: '2026-12-21T12:00:00Z' });
    flexHandle = boot(); t = flexHandle._test;
    t.getState().userId = '545';
    await spa.fetch(ttUrl(2026, 52, '545'));
    await flush();
    expect(t.getCache().weeks['2026-W52']).toBeDefined();
  });

  it('does not ingest the script\'s own fetches (selfFetch guard)', async () => {
    t.getState().userId = '545';
    spa.addWeek(2026, 50, [work(7.5, mondayOf[2026][50])]);
    const row = await t.fetchWeek(2026, 50);
    expect(row.totalHours).toBe(7.5);
    // fetchWeek itself does not piggyback-ingest (the walk caches explicitly)
    expect(t.getCache().weeks['2026-W50']).toBeUndefined();
  });
});

describe('vacations piggyback', () => {
  it('pre-seeds the month from the SPA\'s vacations response (clone, body untouched)', async () => {
    t.getState().userId = '545';
    t.getState().token = spa.db.token;
    spa.setVacations({ '2026-12': { '2026-12-21': 'FullDay' } });
    const res = await spa.fetch(`${VAC_HOST}/api/vacations?Year=2026&Month=12`, { headers: { Authorization: spa.db.token } });
    await flush();
    const body = await res.json(); // SPA consumes its own body normally
    expect(body.calendars).toHaveLength(2); // original untouched
    expect(t.getCache().vacations['2026-12'].days).toEqual({ '2026-12-21': 'FullDay' });
  });
});

describe('XHR hook', () => {
  it('learns userId and ingests weeks over XHR', async () => {
    spa.addWeek(2026, 50, [work(7.5, mondayOf[2026][50])]);
    await spa.xhr('GET', ttUrl(2026, 50, '545'));
    await flush();
    expect(t.getState().userId).toBe('545');
    expect(t.getCache().weeks['2026-W50'].totalHours).toBe(7.5);
  });

  it('captures the Authorization header for the vacation host over XHR', async () => {
    await spa.xhr('GET', `${VAC_HOST}/api/vacations?Year=2026&Month=1`, { Authorization: spa.db.token });
    expect(t.getState().token).toBe(spa.db.token);
  });

  it('does not ingest future weeks over XHR', async () => {
    spa.addWeek(2026, 52, [work(22.2, '2026-12-21')]);
    await spa.xhr('GET', ttUrl(2026, 52, '545'));
    await flush();
    expect(t.getCache().weeks['2026-W52']).toBeUndefined();
  });
});

describe('host-app safety', () => {
  it('hooks never throw on garbage URLs and page requests still work', async () => {
    await expect(spa.fetch('not a url at all')).resolves.toBeDefined();
    await expect(spa.fetch('')).resolves.toBeDefined();
    const res = await spa.fetch(`${TT_ORIGIN}/api/anything`);
    expect(res.status).toBe(404);
  });
});
