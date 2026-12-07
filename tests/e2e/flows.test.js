import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  install, boot, uninstall, bootAndSettle, settle, flush, work, flex,
  weekKey, mondayOf, TT_ORIGIN, VAC_HOST,
} from '../helpers/harness.js';

let spa, flexHandle, t;
beforeEach(async () => { spa = await install(); flexHandle = boot(); t = flexHandle._test; });
afterEach(uninstall);

const ttUrl = (year, week, userId) =>
  `${TT_ORIGIN}/api/entries/timeentries?returnWeek=${week}&returnYear=${year}&userId=${userId}`;

describe('E2E: cold start', () => {
  it('goes from empty page to a correct balance with zero script requests before userId', async () => {
    expect(shadow_ready(flexHandle)).toBe(true);
    expect(spa.calls).toHaveLength(0); // nothing fetched before the SPA acts

    spa.addWeek(2026, 50, [work(40, mondayOf[2026][50]), work(2, '2026-12-08', '[DUN-279] x')]);
    spa.addWeek(2026, 49, [work(45, mondayOf[2026][49])]);
    spa.setVacations({ '2026-12': { '2026-12-28': 'FullDay' } });

    const s = await bootAndSettle(spa, flexHandle);
    expect(s.balance).toBe(13); // W50 surplus 5 + W49 surplus 8
    expect(flexHandle.dump().state.issueHours.total['id:DUN-279']).toBe(2);
    // pill shows the balance
    const shadow = flexHandle._test.getUI().shadow;
    expect(shadow.querySelector('.pillLabel').textContent).toBe('FLEX: 13.00h');
  });
});

describe('E2E: save-entry live update', () => {
  it('updating the current week via an SPA refetch updates the pill with no extra script fetches', async () => {
    spa.addWeek(2026, 50, [work(40, mondayOf[2026][50])]);
    await bootAndSettle(spa, flexHandle);
    expect(flexHandle.dump().state.balance).toBe(3);

    const callsBefore = spa.calls.length;
    // user saves an entry: SPA POSTs, then refetches the week
    spa.addWeek(2026, 50, [work(40, mondayOf[2026][50]), flex(7.5, '2026-12-08')]);
    await spa.fetch(ttUrl(2026, 50, spa.db.userId));
    await flush();

    // the pill updated from the cloned SPA response alone: the only new
    // request is the SPA's own refetch (the debounced walk fires later,
    // on fake-timer advance, which this test never does)
    expect(spa.calls.length).toBe(callsBefore + 1);
    expect(flexHandle.dump().state.balance).toBe(-4.5);
    const shadow = flexHandle._test.getUI().shadow;
    expect(shadow.querySelector('.pillLabel').textContent).toBe('FLEX: −4.50h');
  });
});

describe('E2E: future week (W52 regression)', () => {
  it('saving in a future week never pollutes balance or triggers a warning', async () => {
    spa.addWeek(2026, 50, [work(40, mondayOf[2026][50])]);
    await bootAndSettle(spa, flexHandle);
    expect(flexHandle.dump().state.balance).toBe(3);

    spa.addWeek(2026, 52, [work(22.2, '2026-12-21')]);
    await spa.fetch(ttUrl(2026, 52, spa.db.userId)); // SPA refetch after the save
    await spa.xhr('GET', ttUrl(2026, 52, spa.db.userId));
    await flush();

    const s = flexHandle.dump().state;
    expect(s.balance).toBe(3);
    expect(s.problems).toHaveLength(0);
    expect(s.stats.totalThisYear).toBe(40); // future week's 22.2h excluded
  });

  it('the same week is fetched and counted once it becomes current', async () => {
    await uninstall();
    spa = await install({ now: '2026-12-21T12:00:00Z' }); // week 52 is now current
    flexHandle = boot(); t = flexHandle._test;
    spa.addWeek(2026, 52, [work(22.2, '2026-12-21')]);
    spa.setVacations({ '2026-12': { '2026-12-21': 'FullDay', '2026-12-22': 'FullDay', '2026-12-23': 'FullDay' } });
    const s = await bootAndSettle(spa, flexHandle);
    expect(s.rows.some((w) => w.week === 52)).toBe(true);
    expect(s.problems).toHaveLength(0); // vacation + holidays cover the shortfall
  });
});

describe('E2E: error flows', () => {
  it('vacation endpoint failure degrades gracefully', async () => {
    spa.addWeek(2026, 50, [work(40, mondayOf[2026][50])]);
    spa.db.failVacations = true;
    const s = await bootAndSettle(spa, flexHandle);
    expect(s.vacStatus).toBe('error');
    expect(s.balance).toBe(3); // balance still works
    const shadow = flexHandle._test.getUI().shadow;
    shadow.querySelector('.pill').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(shadow.querySelector('.stats').textContent).toContain('Vacation taken–');
    expect(shadow.querySelector('.pillOutlook').dataset.tip).toContain('unavailable');
  });

  it('entries endpoint failure shows the error pill', async () => {
    t.getState().userId = spa.db.userId;
    globalThis.fetch = async () => new Response(JSON.stringify({}), { status: 500 });
    await t.collectHistory();
    expect(t.getState().lastError).toContain('500');
    const shadow = flexHandle._test.getUI().shadow;
    expect(shadow.querySelector('.pillLabel').textContent).toBe('FLEX: error');
  });
});

describe('E2E: mid-session install', () => {
  it('mounts immediately when the body already exists', async () => {
    // boot() ran while body existed -> UI present without any timer advance
    expect(flexHandle._test.getUI().ui.isConnected).toBe(true);
  });
});

function shadow_ready(flexHandle) {
  return flexHandle._test.getUI().ui.isConnected;
}
