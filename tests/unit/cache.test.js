import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { install, boot, uninstall, work, weekKey, mondayOf } from '../helpers/harness.js';

let flexHandle, t;
beforeEach(async () => { await install(); flexHandle = boot(); t = flexHandle._test; });
afterEach(uninstall);

describe('loadCache', () => {
  it('loads a valid cache with matching version', () => {
    const good = { v: t.CONFIG.CACHE_VERSION, weeks: { '2026-W49': { week: 49 } }, vacations: {} };
    localStorage.setItem(t.CONFIG.CACHE_KEY, JSON.stringify(good));
    expect(t.loadCache()).toEqual(good);
  });

  it('rebuilds on version mismatch and corrupted JSON', () => {
    localStorage.setItem(t.CONFIG.CACHE_KEY, JSON.stringify({ v: 1, weeks: { x: 1 } }));
    expect(t.loadCache().v).toBe(t.CONFIG.CACHE_VERSION);
    expect(t.loadCache().weeks).toEqual({});
    localStorage.setItem(t.CONFIG.CACHE_KEY, '{not json');
    expect(t.loadCache().weeks).toEqual({});
  });
});

describe('cache persistence and clear', () => {
  it('saveCache writes and clearCache resets + refetches', async () => {
    const c = t.getCache();
    c.weeks['2026-W49'] = { week: 49, entryCount: 1 };
    t.saveCache();
    expect(JSON.parse(localStorage.getItem(t.CONFIG.CACHE_KEY)).weeks['2026-W49']).toBeDefined();

    const before = Object.keys(t.getCache().weeks).length;
    expect(before).toBeGreaterThan(0);
    t.clearCache();
    expect(t.getCache().weeks).toEqual({});
    expect(localStorage.getItem(t.CONFIG.CACHE_KEY)).toBeNull();
  });

  it('nicknames survive cache clears (separate localStorage key)', () => {
    t.getState().issueNames['DUN-279'] = 'AI Sandbox';
    localStorage.setItem('flexBalanceIssueNames', JSON.stringify(t.getState().issueNames));
    t.clearCache();
    expect(JSON.parse(localStorage.getItem('flexBalanceIssueNames'))).toEqual({ 'DUN-279': 'AI Sandbox' });
  });
});
