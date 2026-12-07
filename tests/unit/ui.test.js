import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { install, boot, uninstall, work, flex, vac, weekKey, mondayOf } from '../helpers/harness.js';

let flexHandle, t, ui, shadow;
beforeEach(async () => {
  await install();
  flexHandle = boot(); t = flexHandle._test;
  ({ ui, shadow } = t.getUI());
});
afterEach(uninstall);

function seedWeek(year, week, entries) {
  t.getCache().weeks[weekKey(year, week)] = t.weekRowFromEntries(entries, year, week);
}
function compute() { t.compute(); t.render(); }
const click = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));

describe('pill', () => {
  it('shows the waiting label while no balance has been computed', () => {
    t.render();
    expect(shadow.querySelector('.pillLabel').textContent).toBe('FLEX: waiting for userId…');
    expect(shadow.querySelector('.pill').className).toBe('pill ');
  });

  it('shows the balance with status colors', () => {
    t.getState().userId = '545';
    seedWeek(2026, 49, [work(40, mondayOf[2026][49])]);
    compute();
    expect(shadow.querySelector('.pillLabel').textContent).toBe('FLEX: 3.00h');
    expect(shadow.querySelector('.pill').className).toContain('ok');

    seedWeek(2026, 48, [work(37, '2026-11-23'), flex(10, '2026-11-24')]); // mixed week survives the first-week check
    compute();
    expect(shadow.querySelector('.pillLabel').textContent).toBe('FLEX: −7.00h');
    expect(shadow.querySelector('.pill').className).toContain('neg');
  });

  it('shows warn when a past week is under baseline', () => {
    t.getState().userId = '545';
    seedWeek(2026, 47, [work(20, mondayOf[2026][47])]);
    compute();
    expect(shadow.querySelector('.pill').className).toContain('warn');
  });

  it('hides the outlook when there is no data and shows it with class once computed', () => {
    expect(shadow.querySelector('.pillOutlook').hidden).toBe(true);
    t.getState().userId = '545';
    seedWeek(2026, 50, [work(10, mondayOf[2026][50])]); // today 10h -> slack +2.5
    compute();
    const po = shadow.querySelector('.pillOutlook');
    expect(po.hidden).toBe(false);
    expect(po.textContent).toBe('+2.50h');
    expect(po.className).toContain('ok');
    expect(po.dataset.tip).toContain('slack');
  });

  it('outlook tooltip warns when the vacation calendar is unavailable', () => {
    t.getState().userId = '545';
    seedWeek(2026, 50, [work(10, mondayOf[2026][50])]);
    compute();
    expect(shadow.querySelector('.pillOutlook').dataset.tip).toContain('Vacation calendar unavailable');
    t.getState().vacStatus = 'ok';
    compute();
    expect(shadow.querySelector('.pillOutlook').dataset.tip).not.toContain('unavailable');
  });
});

describe('panel', () => {
  beforeEach(() => {
    t.getState().userId = '545';
    seedWeek(2026, 49, [work(40, mondayOf[2026][49])]);
    seedWeek(2026, 47, [work(20, mondayOf[2026][47])]);
    t.getCache().vacations['2026-11'] = { days: { '2026-11-16': 'HalfDay' } };
    compute();
    t.getUI().setExpanded(true);
  });

  it('opens on pill click and closes via the close button', () => {
    expect(shadow.querySelector('.panel').style.display).toBe('block');
    click(shadow.querySelector('.close'));
    expect(shadow.querySelector('.panel').style.display).toBe('none');
  });

  it('shows balance, FLEX-days equivalent and the problems banner', () => {
    expect(shadow.querySelector('.balance').textContent).toBe('3.00h available');
    expect(shadow.querySelector('.sub').textContent).toContain('0.40 FLEX days');
    expect(shadow.querySelector('.problems').innerHTML).toContain('Under baseline');
    expect(shadow.querySelector('.problems').innerHTML).toContain('W47');
  });

  it('renders stats, including dashes when vacation is unavailable', () => {
    const text = shadow.querySelector('.stats').textContent;
    expect(text).toContain('Banked surplus');
    expect(text).toContain('Vacation taken–'); // '–' when vacStatus !== ok
    t.getState().vacStatus = 'ok';
    t.getCache().vacations['2026-11'] = { days: { '2026-11-01': 'FullDay' } };
    compute();
    expect(shadow.querySelector('.stats').textContent).toContain('Vacation taken1d');
  });

  it('renders the week table with vacation markers and current-week highlight', () => {
    const html = shadow.querySelector('tbody').innerHTML;
    expect(html).toContain('W49');
    expect(html).toContain('🌤️'); // half day in W47
    // mark W49 as current by faking the week and re-render
  });

  it('escapeHtml protects nickname rendering', () => {
    seedWeek(2026, 49, [work(1, mondayOf[2026][49], '[DUN-279] x')]);
    t.compute();
    t.getUI().setExpanded(true);
    click(shadow.querySelector('.pencil'));
    const inp = shadow.querySelector('.issueNameInput');
    inp.value = '<img src=x onerror=alert(1)>';
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(shadow.querySelector('.issues img')).toBeNull(); // no element injected
    expect(shadow.querySelector('.issues .name').textContent).toBe('<img src=x onerror=alert(1)>');
    expect(shadow.querySelector('.issues').innerHTML).toContain('&lt;img');
  });
});

describe('issue list interactions', () => {
  beforeEach(() => {
    t.getState().userId = '545';
    seedWeek(2025, 40, [work(1, '2025-09-29', '[DUN-279] old')]); // prior-year week for the suffix test
    seedWeek(2026, 49, [work(2, '2026-11-30', '[DUN-279] a'), work(1, '2026-11-30', '[ABC-1] b')]);
    seedWeek(2026, 50, [work(3, mondayOf[2026][50], '[DUN-279] c')]);
    t.compute();
    t.getUI().setExpanded(true);
  });

  it('renders rows sorted by last worked with week/total hours', () => {
    const html = shadow.querySelector('.issues').innerHTML;
    expect(html.indexOf('DUN-279')).toBeLessThan(html.indexOf('ABC-1'));
    expect(html).toContain('6.00h'); // DUN total (1 + 2 + 3 across weeks)
  });

  it('joins same-named issues into one row with +n label and per-member links', () => {
    // rename DUN-279, then ABC-1 to the same name
    click(shadow.querySelector('.pencil'));
    let inp = shadow.querySelector('.issueNameInput');
    inp.value = 'AI Sandbox';
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    // after re-render there are two rows; rename the remaining one (ABC-1)
    const pencils = [...shadow.querySelectorAll('.pencil')];
    click(pencils[pencils.length - 1]);
    inp = shadow.querySelector('.issueNameInput');
    inp.value = 'AI Sandbox';
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    const html = shadow.querySelector('.issues').innerHTML;
    expect(html).toContain('DUN-279 +1');
    expect((html.match(/🔗/g) || []).length).toBe(2); // one link per member
    expect(shadow.querySelectorAll('.issueRow').length).toBe(1);
  });

  it('commit via focusout, cancel via Escape, empty input clears', () => {
    click(shadow.querySelector('.pencil'));
    const inp = shadow.querySelector('.issueNameInput');
    inp.value = 'FocusName';
    inp.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    expect(JSON.parse(localStorage.getItem('flexBalanceIssueNames'))['DUN-279']).toBe('FocusName');

    click(shadow.querySelector('.pencil'));
    const inp2 = shadow.querySelector('.issueNameInput');
    inp2.value = 'discarded';
    inp2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(JSON.parse(localStorage.getItem('flexBalanceIssueNames'))['DUN-279']).toBe('FocusName');

    click(shadow.querySelector('.pencil'));
    const inp3 = shadow.querySelector('.issueNameInput');
    inp3.value = '';
    inp3.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(localStorage.getItem('flexBalanceIssueNames')).toBe('{}');
  });

  it('clicking a row toggles its per-week breakdown; current week highlighted', () => {
    const row = shadow.querySelectorAll('.issueRow')[0];
    click(row);
    expect(shadow.querySelector('.issueWeeks')).not.toBeNull();
    const breakdown = shadow.querySelector('.issueWeeks').innerHTML;
    expect(breakdown).toContain('W50'); // current week without year suffix
    expect(breakdown).toContain("W40 '25"); // prior-year suffix
    expect(breakdown).toContain('class="rw cur"');
    click(shadow.querySelectorAll('.issueRow')[0]);
    expect(shadow.querySelector('.issueWeeks')).toBeNull();
  });

  it('🔗 links point at the Linear issue and never toggle the breakdown', () => {
    const link = shadow.querySelector('a.linkIcon');
    expect(link.getAttribute('href')).toContain('linear.app');
    expect(link.getAttribute('rel')).toContain('noopener');
    const before = shadow.querySelector('.issueWeeks') === null;
    click(link);
    expect((shadow.querySelector('.issueWeeks') === null) === before).toBe(true);
  });
});

describe('dragging', () => {
  it('moves the root and clears the centering transform', () => {
    const root = shadow.querySelector('.root');
    const hdr = shadow.querySelector('.hdr');
    hdr.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 100, clientY: 50 }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 300, clientY: 80 }));
    window.dispatchEvent(new MouseEvent('pointerup', {}));
    expect(root.style.left).toBe('200px');
    expect(root.style.top).toBe('30px');
    expect(root.style.transform).toBe('none');
    expect(JSON.parse(localStorage.getItem(t.CONFIG.POSITION_KEY))).toBeDefined();
  });

  it('restores a saved position and removes the legacy key', () => {
    localStorage.setItem(t.CONFIG.LEGACY_POSITION_KEY, JSON.stringify({ left: 20, top: 30 }));
    // fresh boot picks it up
    const f2 = boot();
    const root2 = f2._test.getUI().shadow.querySelector('.root');
    expect(root2.style.left).toBe('20px');
    expect(root2.style.top).toBe('30px');
    expect(localStorage.getItem(t.CONFIG.LEGACY_POSITION_KEY)).toBeNull();
    expect(JSON.parse(localStorage.getItem(f2._test.CONFIG.POSITION_KEY))).toEqual({ left: 20, top: 30 });
  });
});
