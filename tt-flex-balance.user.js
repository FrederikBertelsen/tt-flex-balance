// ==UserScript==
// @name         TT FLEX Balance
// @namespace    https://timetracker.vertica.dk/
// @version      0.6.4
// @description  Tracks available FLEX hours: surplus over 37h/week on non-FLEX projects, minus FLEX-afvikling hours logged. Shows the week outlook on the badge (over/under the week target if the rest of the week is worked normally; updates live when entries are saved, by riding on the SPA's own refetches), plus hours per issue ([ID] prefix in the description; same-named tickets join into one row). Nothing user-specific is hardcoded.
// @match        https://timetracker.vertica.dk/*
// @run-at       document-start
// @grant        unsafeWindow
// @noframes
// ==/UserScript==

/*
 * HOW IT WORKS
 * ------------
 * 1. Hooks fetch/XHR at document-start:
 *    - userId is learned from the SPA's own API calls (whitelist/active,
 *      timeentries, ... all carry ?userId=). Nothing is hardcoded; until a
 *      userId is seen the badge says "waiting for userId…" and nothing is
 *      fetched. The SPA sends these calls on every load/week-switch/edit,
 *      so the wait is normally zero.
 *    - The Bearer token the SPA sends to app-tt-api-prod.azurewebsites.net
 *      is captured in MEMORY ONLY (never persisted) so this script can read
 *      the vacation calendar, which only exists on that host.
 *    - The SPA's own timeentries GET responses are CLONED and ingested (same
 *      trick as the vacation calendar): the SPA refetches the displayed week
 *      after every entry save and on week switches, so the week row lands in
 *      the cache the moment the SPA has it -- the pill updates with zero
 *      extra requests from this script. Guarded by userId match (an admin
 *      viewing someone else's week is never ingested) and skipped for this
 *      script's own fetches. Covers both fetch AND XHR: XHR timeentries
 *      GETs were invisible before, which is why a saved entry used to
 *      require a full page reload to show up in the numbers.
 * 2. Walks backwards week-by-week through /api/entries/timeentries
 *    (same-origin, cookie auth) until STOP_EMPTY_WEEKS (4) weeks IN A ROW
 *    have 0 entries AND no vacation days (assumed: start of employment --
 *    a single unregistered gap week no longer truncates the walk). Past
 *    weeks are cached in localStorage forever (immutable); current +
 *    previous week are always revalidated.
 * 3. Per week:  surplus = max(0, nonFlexHours - 37)   where nonFlex = all
 *    hours except project 2023 "01. FLEX afvikling".
 *    balance = SUM(surplus) - SUM(flexUsed).
 *    First-week sanity check: if the very first week of history holds ONLY
 *    FLEX-project hours it is dropped entirely (no surplus exists yet to
 *    spend, so it cannot be genuine afvikling -- it is a historical
 *    adjustment, not real usage).
 * 4. Vacation calendar (own data only!): the vacations endpoint returns EVERY
 *    employee's calendar; the response is filtered to owner.id === userId
 *    inside the fetch wrapper before anything is stored. Vacation days
 *    (FullDay/HalfDay) credit hours toward a week's 37h expectation and are
 *    shown as stats/markers. Types observed in the wild: None, FullDay,
 *    HalfDay; unknown types count as full days with a console warning.
 * 5. "Under baseline" error check is ADJUSTED: a past week is only an error
 *    if (nonFlex + flexUsed) < 37 - vacationCredit. Taking a FLEX day or
 *    having vacation legitimately brings worked hours below 37; it is not
 *    a registration mistake. Surplus still requires nonFlex > 37 alone.
 * 6. Week outlook (the signed number on the pill): projected over/under vs the
 *    week target at week's end, assuming every remaining work slot is filled
 *    with normal hours. Per-day target = 7.5h (Mon-Thu) / 7h (Fri) / 0h
 *    weekend, minus that day's vacation credit. Days before today count
 *    actual logged hours (nonFlex + flex) minus their target; today counts
 *    logged - target as soon as ANY hours are logged on it (a logged day is
 *    assumed to be in its final state), and is assumed normal (0) while it
 *    has no entries; days after today contribute 0. Negative = hours still to
 *    work extra to reach the target; positive = slack. Needs no entries yet
 *    this week: an empty week just uses zeros. The number lives on the pill
 *    next to the FLEX balance (visible without opening the panel); a fast
 *    CSS hover tooltip explains it (native title tooltips take ~1s).
 * 7. Hours per issue: each entry's TRIMMED description is matched against
 *    /^\[ID\]/ at the start (e.g. "[DUN-279] Building AI safety sandbox");
 *    the ID is normalized to upper case so dun-279 and DUN-279 group
 *    together. Hours are summed per issue per week (cached with the week,
 *    along with the last date an issue was worked on) and shown as a
 *    "week / total" list sorted by most-recently-worked-on (newest first,
 *    ties by total hours) so active tickets stay on top regardless of how
 *    much time they total; clicking an issue expands its per-week
 *    breakdown (week numbers only, newest first, current week
 *    highlighted). Issues can be renamed inline (pencil icon / + when
 *    unnamed; Enter commits, Esc cancels, empty input clears) -- nicknames
 *    live in their own localStorage key and survive cache clears. Issues
 *    that share a nickname are JOINED into one row even when their Linear
 *    ids differ (e.g. DUN-279 + DUN-301 both named "AI Sandbox"): hours,
 *    last-worked dates and the per-week breakdown are summed across the
 *    member ids, and the pencil renames/clears every member at once
 *    (clearing the name un-joins them again). Each member id keeps its own
 *    🔗 link to Linear. Entries with no ID, FLEX-afvikling entries and
 *    vacation/sick project entries are NOT counted. If entries lack a
 *    description field entirely, a one-time console warning dumps the
 *    entry's keys.
 * 8. Stats semantics:
 *    - Total (12m) / Avg per week (12m): weeks whose MONDAY falls within
 *      the last 365 days -- not calendar-year scoped, so January shows a
 *      full year of data instead of one week. The average skips the
 *      in-progress current week.
 *    - Weeks >= 37h: "x / y (z%)" over ELIGIBLE weeks only -- completed
 *      (current week excluded) and vacation-free. Vacation weeks are not
 *      judged against 37h (partial vacation lowers the target; full
 *      vacation weeks never even reach the week list).
 *    - Vacation status has no dedicated UI: when the calendar is unavailable
 *      (error / no token yet) the outlook tooltip gains a warning sentence
 *      and the vacation stats show "–".
 *
 * OPEN QUESTIONS / NOTES FOR FUTURE-ME (updated 2026-10)
 * ------------------------------------------------------
 * - Vacation is NOT logged in TT; it comes from the calendar endpoint. A
 *   0-entry week with vacation days does not count toward the walk's stop
 *   condition; only STOP_EMPTY_WEEKS consecutive vacation-free 0-entry
 *   weeks do.
 * - Does a vacation day ever EARN surplus (i.e. should credit count toward
 *   the >37 surplus threshold too)? Currently: no — credit only relaxes the
 *   error check and the remaining-hours targets. Flip VACATION_EARNS_SURPLUS
 *   if requirements change.
 * - closingDays on timeentries was always [] when probed; ignored.
 * - The first-week FLEX-only skip is deliberately narrow: only the single
 *   earliest row, only when it has zero non-flex hours. A mixed first week
 *   (real work + historical adjustment) is kept as-is; no cascading
 *   re-check of the next row, no text matching on the entry description.
 * - FLEX entries are matched by projectId 2023, with a /FLEX/ name fallback
 *   (uppercase only, so customer projects merely containing "flex" don't
 *   match) that console-warns.
 * - Issue IDs are only read from the entry's `description` field. If the API
 *   renames that field, the one-time "no description" warning will surface
 *   the entry's keys in the console.
 * - Issue nicknames are matched by exact issue ID. If a project renames its
 *   issue keys (e.g. DUN -> NEW), old nicknames stop matching; re-add them.
 * - Name-joining is exact-match on the nickname ("ai sandbox" and
 *   "AI Sandbox" stay separate rows). Nicknames are matched per stored id,
 *   so a renamed issue key (DUN -> NEW) drops out of its group; re-add it.
 * - If the vacations endpoint shape changes, check fetchVacationMonth first.
 * - Live updates ride on the SPA's own timeentries GET responses (fetch +
 *   XHR). If numbers ever go stale after saving an entry, the SPA probably
 *   stopped refetching after its write -- check its network traffic.
 */

(function () {
  'use strict';

  // ------------------------------------------------------------------ config
  const CONFIG = {
    BASELINE: 37,             // required hours per week (4 x 7.5 + 7)
    WORKDAY_HOURS: 7.5,       // Mon-Thu
    FRIDAY_HOURS: 7,          // Fri
    FLEX_DAY_HOURS: 7.5,      // used only for the "≈ X FLEX days" stat
    VACATION_EARNS_SURPLUS: false, // see notes above
    FLEX_PROJECT_ID: 2023,    // "01. FLEX afvikling"
    FLEX_NAME_FALLBACK: /FLEX/, // uppercase only -- customer projects merely containing "flex" must not match
    ISSUE_ID_RE: /^\[\s*([A-Z][A-Z0-9_]*-[0-9]+)\s*\]/i, // "[DUN-279] ..." at the start of a trimmed description
    ISSUE_NAMES_KEY: 'flexBalanceIssueNames', // user-assigned display names per issue id
    LINEAR_ISSUE_URL: 'https://linear.app/vertica/issue/', // issue ids link here + ID (workspace slug)
    STATS_WINDOW_DAYS: 365,   // trailing window for the Total/Avg stats ("12m")
    VACATION_API: 'https://app-tt-api-prod.azurewebsites.net/api/vacations',
    VACATION_HOST_MARKER: 'app-tt-api-prod.azurewebsites.net',
    CACHE_KEY: 'flexBalanceCache',
    CACHE_VERSION: 4,         // v4: per-issue last-worked dates added -> one-time history refetch
    POSITION_KEY: 'flexBalancePos2',      // v2: default moved to top center; invalidates the old saved top-left spot
    LEGACY_POSITION_KEY: 'flexBalancePos',
    MAX_WEEKS_BACK: 200,      // safety stop for the history walk
    STOP_EMPTY_WEEKS: 4,      // stop the walk after this many consecutive 0-entry, vacation-free weeks
    EPS: 0.005,
    REFRESH_DEBOUNCE_MS: 1200,
    DEBUG: false,
    // Public holidays: days off that are neither logged hours nor vacation.
    // Credited like vacation (value: 1 = full day, 0.5 = half day) so
    // holiday weeks don't false-flag the baseline check or the outlook.
    // Only days falling Mon-Fri are listed -- a weekend holiday would
    // wrongly credit hours toward a day that has no target anyway.
    // (Store bededag is a normal working day again since 2024.)
    HOLIDAYS: {
      '2026-12-24': 1, '2026-12-25': 1,              // Christmas Eve / Day
      '2027-01-01': 1,                               // New Year's Day (Fri)
      '2027-03-25': 1, '2027-03-26': 1,              // Maundy Thursday / Good Friday
      '2027-03-29': 1,                               // Easter Monday
      '2027-05-06': 1,                               // Ascension Day (Thu)
      '2027-05-17': 1,                               // Whit Monday
      '2027-12-24': 1,                               // Christmas Eve (Fri; Dec 25-27 fall on the weekend)
    },
  };

  // ------------------------------------------------------------------- state
  const state = {
    userId: null,        // learned from intercepted SPA calls -- never hardcoded
    userName: null,      // fallback matcher for the vacation calendar
    token: null,         // Bearer token, MEMORY ONLY, captured from the SPA
    vacFailedForToken: null, // if every month failed for this token, wait for a new one
    vacStatus: 'no-token', // 'no-token' | 'ok' | 'error'
    collecting: false,
    selfFetch: false,    // true while THIS script fetches (hook ignores it)
    lastError: null,
    problems: [],        // past weeks that fail the adjusted baseline check
    rows: [],            // per-week breakdown (entryCount > 0)
    weekVac: {},         // weekKey -> {full, half, credit}
    issueHours: { total: {}, last: {}, week: {}, ids: [], groups: {} }, // per-issue totals/last-dates/this week + name-joined groups
    issueNames: {},      // issue id -> user-assigned display name (localStorage)
    issueEditing: null,  // issue group currently being renamed inline (group key)
    issueExpanded: null, // issue group whose per-week breakdown is open in the panel (group key)
    stats: {},
    weekOutlook: null,   // {hours, target, vacCredit} -- projected over/under vs the week target (header §6)
    balance: null,
    weekCount: 0,
    lastUpdated: null,
  };

  let warnedNoDesc = false; // one-time console warning when entries have no description field

  state.issueNames = loadIssueNames(); // populated before first render

  const targetWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const log = (...a) => CONFIG.DEBUG && console.log('%c[FLEX]', 'color:#10b981;font-weight:bold', ...a);
  const warn = (...a) => console.warn('%c[FLEX]', 'color:#f59e0b;font-weight:bold', ...a);
  const round2 = (x) => Math.round(x * 100) / 100;
  const pad2 = (n) => String(n).padStart(2, '0');
  const weekKey = (y, w) => `${y}-W${pad2(w)}`;

  // ------------------------------------------------------------- ISO weeks
  // All arithmetic in UTC so DST can't shift a week boundary.
  function isoWeekOf(date) {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const dayNum = d.getUTCDay() || 7; // Sun -> 7
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    return { year: d.getUTCFullYear(), week: Math.ceil(((d - yearStart) / 86400000 + 1) / 7) };
  }
  function isoWeeksInYear(year) {
    return isoWeekOf(new Date(Date.UTC(year, 11, 28))).week;
  }
  function previousWeek(year, week) {
    if (week > 1) return { year, week: week - 1 };
    return { year: year - 1, week: isoWeeksInYear(year - 1) };
  }
  // UTC midnight of the Monday that starts ISO week `week` of `year`
  function mondayOfISOWeek(year, week) {
    const jan4 = new Date(Date.UTC(year, 0, 4));
    const dayNum = jan4.getUTCDay() || 7;
    const mondayW1 = new Date(jan4);
    mondayW1.setUTCDate(jan4.getUTCDate() - (dayNum - 1));
    const monday = new Date(mondayW1);
    monday.setUTCDate(mondayW1.getUTCDate() + (week - 1) * 7);
    return monday;
  }
  // A week is "future" if it has not started yet (its ISO week is after the
  // current one). Future weeks must never be ingested from SPA responses or
  // counted: they are partially registered and will still change.
  function isFutureWeek(year, week) {
    const cur = isoWeekOf(new Date());
    return year > cur.year || (year === cur.year && week > cur.week);
  }
  function isoWeekDates(year, week) {
    const monday = mondayOfISOWeek(year, week);
    const out = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(monday);
      d.setUTCDate(monday.getUTCDate() + i);
      out.push(d.toISOString().slice(0, 10));
    }
    return out; // [Mon..Sun] as YYYY-MM-DD
  }

  // ------------------------------------------------------------------ cache
  function loadCache() {
    try {
      const c = JSON.parse(localStorage.getItem(CONFIG.CACHE_KEY));
      if (c && c.v === CONFIG.CACHE_VERSION && c.weeks) return c;
    } catch (e) { /* corrupted -> rebuild */ }
    return { v: CONFIG.CACHE_VERSION, weeks: {}, vacations: {} };
  }
  let cache = loadCache();
  if (!cache.vacations) cache.vacations = {};
  const saveCache = () => { try { localStorage.setItem(CONFIG.CACHE_KEY, JSON.stringify(cache)); } catch (e) { warn('cache save failed', e); } };

  function clearCache() {
    cache = { v: CONFIG.CACHE_VERSION, weeks: {}, vacations: {} };
    try { localStorage.removeItem(CONFIG.CACHE_KEY); } catch (e) { /* ignore */ }
    log('cache cleared');
    refresh();
  }

  // ------------------------------------------------------- issue nicknames
  // User-assigned display names per issue id, e.g. DUN-279 -> "AI Sandbox".
  // Stored separately from the week cache (survives ↻ cache clears).
  // Issues sharing a nickname are joined into one row at render time --
  // regardless of their (different) Linear issue ids.
  function loadIssueNames() {
    try {
      const n = JSON.parse(localStorage.getItem(CONFIG.ISSUE_NAMES_KEY));
      if (n && typeof n === 'object' && !Array.isArray(n)) return n;
    } catch (e) { /* corrupted -> ignore */ }
    return {};
  }
  function saveIssueNames() {
    try { localStorage.setItem(CONFIG.ISSUE_NAMES_KEY, JSON.stringify(state.issueNames)); } catch (e) { warn('issue names save failed', e); }
  }
  // Rename (or clear) a whole issue GROUP in one go. The group key is
  // `id:<ID>` for an unnamed issue or `name:<nickname>` for a joined group.
  // Setting a name applies it to every member id (which is also what joins
  // same-named tickets); clearing it removes the nickname from every member
  // (which un-joins the group back into individual ids).
  function setGroupName(groupKey, value) {
    const g = state.issueHours && state.issueHours.groups ? state.issueHours.groups[groupKey] : null;
    const ids = g ? g.ids : [groupKey.replace(/^id:/, '')];
    for (const id of ids) {
      if (value) state.issueNames[id] = value;
      else delete state.issueNames[id];
    }
    saveIssueNames();
  }
  // Commit an inline rename: names/grouping live in state.issueHours, which
  // is (re)built by compute() -- a bare render() would keep showing the stale
  // groups until the next refresh. compute() is cheap (folds cached weeks),
  // so run it here; the open per-week breakdown survives the group-key
  // change (id:<ID> <-> name:<nickname>) by re-resolving the member ids.
  function commitRename(groupKey, value) {
    const members = state.issueHours && state.issueHours.groups && state.issueHours.groups[groupKey]
      ? state.issueHours.groups[groupKey].ids
      : [];
    const wasExpanded = state.issueExpanded === groupKey;
    setGroupName(groupKey, value);
    compute();
    state.issueEditing = null;
    if (wasExpanded && members.length && state.issueHours.groups) {
      const gk2 = Object.keys(state.issueHours.groups)
        .find((k) => state.issueHours.groups[k].ids.includes(members[0]));
      if (gk2) state.issueExpanded = gk2;
    } else if (wasExpanded) {
      state.issueExpanded = null;
    }
    render();
  }

  // ---------------------------------------------------------------- entries
  function isFlexEntry(e) {
    const p = e.project || {};
    if (p.projectId === CONFIG.FLEX_PROJECT_ID) return true;
    if (CONFIG.FLEX_NAME_FALLBACK.test(String(p.name || ''))) {
      warn('flex name-fallback matched entry', e.entryLogId, p.name);
      return true;
    }
    return false;
  }
  const sumBy = (entries, pred) => round2(entries.filter(pred).reduce((s, e) => s + (typeof e.duration === 'number' ? e.duration : 0), 0));

  // Pure week-row builder shared by fetchWeek (this script's own calls) and
  // the SPA response piggyback (ingestTimeentriesResponse).
  function weekRowFromEntries(entries, year, week) {
    const flex = sumBy(entries, isFlexEntry);
    const total = sumBy(entries, () => true);
    // per-weekday (Mon..Sun) non-flex / flex split; powers the week outlook + weekend stats
    const perDay = [0, 0, 0, 0, 0, 0, 0];
    const perDayFlex = [0, 0, 0, 0, 0, 0, 0];
    // hours per issue: "[DUN-279] ..." at the start of a trimmed description
    const issues = {};
    const issueLast = {}; // issue id -> last entryDate (YYYY-MM-DD) worked on
    for (const e of entries) {
      if (typeof e.duration !== 'number' || !e.entryDate) continue;
      // weekday/date from the date string itself (Z-suffixed) --
      // new Date("...T00:00:00") without Z would parse as local time and
      // shift the weekday in UTC+ zones
      const day = String(e.entryDate).slice(0, 10);
      const idx = (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7;
      const flexEntry = isFlexEntry(e);
      if (flexEntry) perDayFlex[idx] += e.duration;
      else perDay[idx] += e.duration;

      // issue extraction (FLEX afvikling is not issue work; neither are vacation/sick projects)
      if (typeof e.duration !== 'number' || !(e.duration > 0)) continue;
      if (flexEntry) continue;
      if (e.project && (e.project.isVacationProject || e.project.isSickRegistrationProject)) continue;
      const desc = typeof e.description === 'string' ? e.description.trim() : '';
      const m = desc.match(CONFIG.ISSUE_ID_RE);
      if (!m) {
        if (!warnedNoDesc && typeof e.description !== 'string') {
          warnedNoDesc = true;
          warn('time entry has no "description" field -- per-issue hours will be incomplete. Entry keys:', Object.keys(e).join(', '));
        }
        continue;
      }
      const id = m[1].toUpperCase(); // dun-279 and DUN-279 group together
      issues[id] = (issues[id] || 0) + e.duration;
      if (day > (issueLast[id] || '')) issueLast[id] = day; // ISO dates order as strings
    }
    for (let i = 0; i < 7; i++) { perDay[i] = round2(perDay[i]); perDayFlex[i] = round2(perDayFlex[i]); }
    for (const id of Object.keys(issues)) issues[id] = round2(issues[id]);
    return {
      year, week,
      entryCount: entries.length,
      totalHours: total,
      flexHours: flex,
      nonFlexHours: round2(total - flex),
      perDay,
      perDayFlex,
      issues,
      issueLast,
      // collected for possible future use (project-flag based)
      vacationHours: sumBy(entries, (e) => e.project && e.project.isVacationProject && !isFlexEntry(e)),
      sickHours: sumBy(entries, (e) => e.project && e.project.isSickRegistrationProject),
      fetchedAt: Date.now(),
    };
  }

  async function fetchWeek(year, week) {
    if (!state.userId) throw new Error('userId unknown yet');
    const url = `/api/entries/timeentries?returnWeek=${week}&returnYear=${year}&userId=${state.userId}`;
    state.selfFetch = true;
    try {
      const res = await fetch(url, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${weekKey(year, week)}`);
      const json = await res.json();
      const entries = json.entries || [];
      if (!state.userName && entries[0] && entries[0].userName) state.userName = entries[0].userName;
      return weekRowFromEntries(entries, year, week);
    } finally {
      state.selfFetch = false;
    }
  }

  // --------------------------------------- SPA timeentries response piggyback
  // The SPA refetches the displayed week itself (after every entry save and
  // on week switches). Those responses are cloned and ingested: the week row
  // lands in the cache the moment the SPA has it, with zero extra requests
  // from this script -- that is what makes the pill update right after a
  // save. Same trick as seedVacationMonth for the vacation calendar.
  function ingestTimeentriesResponse(json, url) {
    try {
      if (!json || !Array.isArray(json.entries) || !state.userId || state.selfFetch) return;
      const u = new URL(url, location.origin);
      // only the logged-in user's own weeks -- an admin viewing someone
      // else's week must never leak into this cache
      if (String(u.searchParams.get('userId') || '') !== String(state.userId)) return;
      const week = Number(u.searchParams.get('returnWeek'));
      const year = Number(u.searchParams.get('returnYear'));
      if (!Number.isInteger(year) || !Number.isInteger(week) || week < 1 || week > 53) return;
      // A week that has not started yet must never be ingested: it is
      // partially registered and will still change (whether the SPA refetched
      // it after a save in a future week or because it is being viewed).
      // The walk fetches it itself once it becomes current.
      if (isFutureWeek(year, week)) return;
      if (!state.userName && json.entries[0] && json.entries[0].userName) state.userName = json.entries[0].userName;
      cache.weeks[weekKey(year, week)] = weekRowFromEntries(json.entries, year, week);
      saveCache();
      log('ingested SPA timeentries response:', weekKey(year, week));
      if (!state.collecting) { compute(); render(); } // during a walk, its final compute() picks the row up
    } catch (e) { /* never break the host app */ }
  }

  // --------------------------------------------------------------- vacation
  // NOTE: the vacations endpoint returns EVERY employee's calendar. The
  // filter below keeps ONLY the logged-in user's calendar; colleague data is
  // discarded here and never stored or logged.
  // Shared extraction: keep ONLY the logged-in user's days. Colleague
  // calendars are discarded here and never stored or logged.
  function extractOwnVacationDays(cals) {
    let mine = cals.filter((c) => c && c.owner && String(c.owner.id) === String(state.userId));
    if (!mine.length && state.userName) {
      mine = cals.filter((c) => c && c.owner && c.owner.displayName === state.userName);
      if (mine.length) warn('vacation calendar matched by displayName fallback');
    }
    if (!mine.length) { warn('own vacation calendar not found in response'); return { days: {}, missing: true }; }
    const days = {};
    for (const d of mine[0].days || []) {
      const t = d.vacationType;
      if (t && t !== 'None') days[String(d.date).slice(0, 10)] = t;
    }
    return { days };
  }

  async function fetchVacationMonth(year, month) {
    if (!state.token || !state.userId) throw new Error('token/userId missing');
    const url = `${CONFIG.VACATION_API}?Year=${year}&Month=${month}`;
    state.selfFetch = true;
    try {
      const res = await fetch(url, { credentials: 'omit', headers: { Authorization: state.token } });
      if (!res.ok) throw new Error(`HTTP ${res.status} for vacations ${year}-${pad2(month)}`);
      const json = await res.json();
      return extractOwnVacationDays(json.calendars || json.calenders || []);
    } finally {
      state.selfFetch = false;
    }
  }

  // Pre-seed one month of vacation data from the SPA's own vacations response
  // (cloned; the original body is untouched). Saves one request and gives
  // vacation context even before the history walk starts.
  function seedVacationMonth(json) {
    try {
      if (!json || !state.userId) return;
      const { days, missing } = extractOwnVacationDays(json.calendars || json.calenders || []);
      if (missing) return;
      const ym = `${json.year}-${pad2(json.month)}`;
      if (!ym.includes('undefined') && !cache.vacations[ym]) {
        cache.vacations[ym] = { days };
        saveCache();
        log('vacation month pre-seeded from SPA response:', ym);
        if (!state.collecting) { compute(); render(); }
      }
    } catch (e) { /* ignore */ }
  }

  async function ensureVacationYear(year) {
    if (!state.token || !state.userId) return;
    // If every month failed for this token (likely expired), wait for a new
    // token instead of re-failing 12 requests on every refresh.
    if (state.vacFailedForToken === state.token) return;
    let failures = 0;
    for (let m = 1; m <= 12; m++) {
      const key = `${year}-${pad2(m)}`;
      // months with error:true are retried (e.g. token was stale earlier)
      if (cache.vacations[key] && !cache.vacations[key].error) continue;
      try {
        cache.vacations[key] = await fetchVacationMonth(year, m);
      } catch (e) {
        warn('vacation fetch failed', key, e);
        cache.vacations[key] = { days: {}, error: true };
        failures++;
      }
      saveCache();
    }
    if (failures) state.vacFailedForToken = state.token;
    state.vacStatus = failures ? 'error' : 'ok';
  }

  function dayCredit(dateStr, type) {
    const weekday = (new Date(dateStr + 'T00:00:00Z').getUTCDay() + 6) % 7; // 0=Mon..6=Sun (4=Fri)
    const full = weekday === 4 ? CONFIG.FRIDAY_HOURS : CONFIG.WORKDAY_HOURS;
    if (type === 'FullDay') return full;
    if (type === 'HalfDay') return round2(full / 2);
    warn('unknown vacationType, counting as full day:', type, dateStr);
    return full;
  }

  // Aggregated vacation info for the dates of one ISO week (or a single date).
  // Public holidays (CONFIG.HOLIDAYS) are credited here too, like vacation
  // days, so every consumer (baseline check, outlook, hasVac) handles them.
  function vacInfoForDates(dateStrs) {
    const info = { full: 0, half: 0, credit: 0 };
    for (const ds of dateStrs) {
      const holiday = CONFIG.HOLIDAYS[ds];
      if (holiday) {
        info.credit = round2(info.credit + dayCredit(ds, holiday >= 1 ? 'FullDay' : 'HalfDay'));
        if (holiday >= 1) info.full++; else info.half++;
        continue;
      }
      const month = cache.vacations[ds.slice(0, 7)];
      const type = month && month.days && month.days[ds];
      if (!type) continue;
      info.credit = round2(info.credit + dayCredit(ds, type));
      if (type === 'HalfDay') info.half++;
      else info.full++;
    }
    return info;
  }

  // ---------------------------------------------------------------- compute
  function compute() {
    const cur = isoWeekOf(new Date());
    const curKey = weekKey(cur.year, cur.week);
    const rows = Object.values(cache.weeks)
      .filter((w) => w.entryCount > 0 && !isFutureWeek(w.year, w.week))
      .sort((a, b) => (a.year - b.year) || (a.week - b.week));

    // First-week sanity check: if the very first week of history contains
    // ONLY FLEX-project hours it cannot be genuine afvikling (no surplus
    // exists yet to spend) -- it is a historical adjustment, not real
    // usage. Drop it entirely, like a full vacation week: it would
    // otherwise permanently subtract from the balance and pollute the
    // stats. Only the single earliest row is checked, and only when it has
    // no non-flex hours.
    if (rows.length && rows[0].flexHours > CONFIG.EPS && rows[0].nonFlexHours < CONFIG.EPS) {
      log('dropping first FLEX-only week', weekKey(rows[0].year, rows[0].week), 'flex:', rows[0].flexHours);
      rows.shift();
    }

    // vacation per week + adjusted error check
    const weekVac = {};
    const problems = [];
    let balance = 0;
    for (const w of rows) {
      const key = weekKey(w.year, w.week);
      const vi = vacInfoForDates(isoWeekDates(w.year, w.week));
      weekVac[key] = vi;
      w._surplus = Math.max(0, round2(w.nonFlexHours - CONFIG.BASELINE));
      if (CONFIG.VACATION_EARNS_SURPLUS) w._surplus = Math.max(0, round2(w.nonFlexHours + vi.credit - CONFIG.BASELINE));
      w._isCurrent = key === curKey;
      const registered = round2(w.nonFlexHours + w.flexHours);
      const expected = Math.max(0, round2(CONFIG.BASELINE - vi.credit));
      if (!w._isCurrent && registered < expected - CONFIG.EPS) problems.push(w);
      balance += w._surplus - w.flexHours;
    }

    // stats (12-month window where marked); the average skips the current
    // week since it's still in progress and would drag the number down
    const nowMs = Date.now();
    const windowStartMs = nowMs - CONFIG.STATS_WINDOW_DAYS * 86400000;
    const weekStartMs = (w) => mondayOfISOWeek(w.year, w.week).getTime();
    const inWindow = (w) => weekStartMs(w) >= windowStartMs;
    const thisYearRows = rows.filter(inWindow); // weeks whose Monday is within the last 365 days
    const totalThisYear = round2(thisYearRows.reduce((s, w) => s + w.totalHours, 0));
    const avgRows = thisYearRows.filter((w) => !w._isCurrent);
    const avgSum = round2(avgRows.reduce((s, w) => s + w.totalHours, 0));
    // "Weeks >= 37h" counts only COMPLETED (current week excluded) weeks that
    // have logged hours, no vacation days and pass the unadjusted 37h check.
    // Partial-vacation weeks have a lowered target, and full vacation weeks
    // never reach `rows` at all (0 entries) -- both would make a raw 37h
    // rule meaningless here.
    const hasVac = (w) => (weekVac[weekKey(w.year, w.week)].full + weekVac[weekKey(w.year, w.week)].half) > 0;
    // lifetime fraction over ELIGIBLE weeks only: completed (current week
    // excluded) and vacation-free. Vacation weeks are not judged against 37h
    // (their target is lowered / they are absent from `rows` entirely).
    const eligibleWeeks = rows.filter((w) => !w._isCurrent && !hasVac(w));
    const weeksOver = eligibleWeeks.filter((w) => w.nonFlexHours + w.flexHours > CONFIG.BASELINE + CONFIG.EPS).length;
    const weeksOverDenom = eligibleWeeks.length;
    const weekendHours = round2(rows.reduce((s, w) => s + (w.perDay ? w.perDay[5] + w.perDay[6] : 0), 0));
    const vacTaken = { full: 0, half: 0 };
    const vacUpcoming = { full: 0, half: 0 };
    const todayStr = localTodayStr();
    for (const mk of Object.keys(cache.vacations)) {
      const month = cache.vacations[mk];
      for (const [ds, type] of Object.entries(month.days || {})) {
        if (mk.slice(0, 4) !== String(cur.year)) continue;
        const bucket = ds < todayStr ? vacTaken : vacUpcoming;
        if (type === 'HalfDay') bucket.half++;
        else bucket.full++;
      }
    }
    const vacDays = (b) => round2(b.full + b.half * 0.5);

    state.rows = rows;
    state.weekVac = weekVac;
    state.problems = problems;
    state.balance = round2(balance);
    state.weekCount = rows.length;
    state.stats = {
      banked: round2(rows.reduce((s, w) => s + w._surplus, 0)),
      flexUsed: round2(rows.reduce((s, w) => s + w.flexHours, 0)),
      weekendHours,
      weeksOver,
      weeksOverDenom,
      totalThisYear,
      avgWeekThisYear: avgRows.length ? round2(avgSum / avgRows.length) : 0,
      vacationTakenDays: vacDays(vacTaken),
      vacationUpcomingDays: vacDays(vacUpcoming),
    };

    // week outlook (the big number): projected over/under vs the week target
    // at week's end, assuming every remaining work slot is filled with normal
    // hours. Days before today count actual logged - target; today counts
    // logged - target as soon as ANY hours are logged on it (a logged day is
    // assumed final), and contributes 0 while it has no entries; days after
    // today contribute 0. Works without any entries this week (logged is
    // just 0 everywhere).
    const curRow = rows.find((w) => w._isCurrent);
    const todayIdx = localTodayIdx();
    const weekDates = isoWeekDates(cur.year, cur.week);
    let outlook = 0, vacCredit = 0, weekTarget = 0;
    for (let d = 0; d < 7; d++) {
      const base = d === 4 ? CONFIG.FRIDAY_HOURS : d < 5 ? CONFIG.WORKDAY_HOURS : 0;
      const credit = vacInfoForDates([weekDates[d]]).credit;
      vacCredit = round2(vacCredit + credit);
      const target = Math.max(0, base - credit);
      weekTarget = round2(weekTarget + target);
      const logged = curRow && curRow.perDay
        ? (curRow.perDay[d] || 0) + (curRow.perDayFlex ? curRow.perDayFlex[d] || 0 : 0)
        : 0;
      if (d < todayIdx) outlook += logged - target;
      else if (d === todayIdx) outlook += logged > CONFIG.EPS ? logged - target : 0; // logged today = final state
    }
    state.weekOutlook = { hours: round2(outlook), target: weekTarget, vacCredit };

    // hours per issue: totals across all cached weeks + this week only,
    // plus the most recent date each issue was worked on
    const issueTotal = {};
    const issueLast = {};
    for (const w of rows) {
      for (const [id, h] of Object.entries(w.issues || {})) {
        issueTotal[id] = round2((issueTotal[id] || 0) + h);
      }
      for (const [id, d] of Object.entries(w.issueLast || {})) {
        if (d > (issueLast[id] || '')) issueLast[id] = d; // ISO dates order as strings
      }
    }
    // Name-joining: issues that share a user-assigned nickname are ONE row
    // even when their Linear ids differ (e.g. DUN-279 + DUN-301 both named
    // "AI Sandbox"). The grouping happens at render time (issueNames live in
    // their own localStorage key, outside the week cache); here the per-id
    // numbers are folded into per-group numbers: hours and last-worked dates
    // are summed/max'ed across the member ids. Unnamed issues stay as their
    // own row keyed `id:<ID>`; named groups are keyed `name:<nickname>`.
    const groups = {}; // groupKey -> { ids: [], name: nickname|null }
    for (const id of Object.keys(issueTotal)) {
      const nick = state.issueNames[id];
      const gk = nick ? `name:${nick}` : `id:${id}`;
      if (!groups[gk]) groups[gk] = { ids: [], name: nick || null };
      groups[gk].ids.push(id);
    }
    const curIssues = (curRow && curRow.issues) || {};
    const groupTotal = {}, groupLast = {}, groupWeek = {};
    for (const [gk, g] of Object.entries(groups)) {
      let t = 0, last = '', wk = 0;
      for (const id of g.ids) {
        t += issueTotal[id] || 0;
        if ((issueLast[id] || '') > last) last = issueLast[id] || ''; // ISO dates order as strings
        wk += curIssues[id] || 0;
      }
      groupTotal[gk] = round2(t);
      groupLast[gk] = last;
      groupWeek[gk] = round2(wk);
    }
    // list order: by when the issue/group was LAST worked on (newest first),
    // so recently active tickets stay on top no matter how much time they
    // total; ties fall back to total hours, then key
    const groupKeys = Object.keys(groups)
      .sort((a, b) => (groupLast[b] || '').localeCompare(groupLast[a] || '')
        || (groupTotal[b] - groupTotal[a])
        || a.localeCompare(b));
    state.issueHours = {
      total: groupTotal,
      last: groupLast,
      week: groupWeek,
      ids: groupKeys, // group keys, not raw issue ids
      groups,
    };
    state.lastUpdated = Date.now();
  }

  function localTodayIdx() {
    const d = new Date();
    return (d.getDay() + 6) % 7; // 0=Mon..6=Sun, local time
  }
  function localTodayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  // --------------------------------------------------------- history walk
  async function collectHistory() {
    if (state.collecting || !state.userId) return;
    state.collecting = true;
    state.lastError = null;
    try {
      const cur = isoWeekOf(new Date());
      const prev = previousWeek(cur.year, cur.week);
      let { year, week } = cur;
      let visited = 0;
      let minYear = cur.year;
      let emptyRun = 0; // consecutive 0-entry, vacation-free weeks

      while (visited++ < CONFIG.MAX_WEEKS_BACK) {
        const key = weekKey(year, week);
        const isCurrent = year === cur.year && week === cur.week;
        const isPrevious = year === prev.year && week === prev.week;
        // current + previous week always refetched (still editable); older weeks cached forever
        if (isCurrent || isPrevious || !(key in cache.weeks)) {
          cache.weeks[key] = await fetchWeek(year, week);
          saveCache();
        }
        const wk = cache.weeks[key];
        if (wk.entryCount === 0) {
          // A 0-entry week could be a vacation week -- it only counts toward
          // the stop when it is vacation-free. Requires the vacation calendar
          // for that year. STOP_EMPTY_WEEKS in a row = start of history (a
          // single unregistered gap week no longer truncates the walk).
          await ensureVacationYear(year);
          const vi = vacInfoForDates(isoWeekDates(year, week));
          if (vi.full + vi.half === 0) {
            emptyRun++;
            if (emptyRun >= CONFIG.STOP_EMPTY_WEEKS) break; // start of history
          } else {
            emptyRun = 0;
          }
        } else {
          emptyRun = 0;
        }
        minYear = Math.min(minYear, year);
        ({ year, week } = previousWeek(year, week));
      }

      // vacation months for stats/upcoming + any year the walk touched
      for (let y = minYear; y <= cur.year; y++) await ensureVacationYear(y);

      compute();
      render();
    } catch (e) {
      state.lastError = String((e && e.message) || e);
      warn('collect failed:', e);
      render();
    } finally {
      state.collecting = false;
    }
  }

  // ------------------------------------------------------------ interceptor
  function observeUrl(url, headers) {
    if (typeof url !== 'string' || state.selfFetch) return;
    try {
      const u = new URL(url, location.origin);

      // userId from the SPA's own calls
      if (u.pathname.includes('/api/whitelist/active') || u.pathname.includes('/api/entries/timeentries')) {
        const id = u.searchParams.get('userId');
        if (id && /^\d+$/.test(id)) {
          if (state.userId !== id) { state.userId = id; log('userId:', id); }
          if (u.pathname.includes('/api/entries/timeentries')) refresh(); // SPA just (re)fetched entries (e.g. after an edit)
        }
        return;
      }

      // Bearer token for the azurewebsites API (memory only) -- powers vacations
      if (url.includes(CONFIG.VACATION_HOST_MARKER) && headers) {
        const auth = extractAuthHeader(headers);
        if (auth && /^Bearer .{10,}/.test(auth) && auth !== state.token) {
          state.token = auth;
          state.vacFailedForToken = null; // new token -> retry vacation months
          log('vacation token captured (memory only)');
          refresh();
        }
      }
    } catch (e) { /* never break the host app */ }
  }
  function extractAuthHeader(h) {
    try {
      if (!h) return null;
      if (typeof h.get === 'function') return h.get('Authorization') || h.get('authorization');
      if (Array.isArray(h)) {
        const hit = h.find(([k]) => String(k).toLowerCase() === 'authorization');
        return hit ? hit[1] : null;
      }
      return h['Authorization'] || h['authorization'] || null;
    } catch (e) { return null; }
  }

  const origFetch = targetWindow.fetch;
  targetWindow.fetch = function (...args) {
    let url = '';
    try {
      const r = args[0];
      url = typeof r === 'string' ? r : r instanceof Request ? r.url : '';
      const init = args[1];
      observeUrl(url, (init && init.headers) || (r instanceof Request ? r.headers : null));
    } catch (e) { /* never break the host app */ }
    const resPromise = origFetch.apply(this, args);
    // Piggy-back on the SPA's own vacations response (clone; body untouched)
    // to pre-seed the month cache without an extra request.
    try {
      if (url.includes('/api/vacations') && url.includes(CONFIG.VACATION_HOST_MARKER)) {
        resPromise.then((res) => {
          try { res.clone().json().then(seedVacationMonth).catch(() => {}); } catch (e) { /* ignore */ }
        }).catch(() => {});
      }
      // Same piggy-back for the SPA's own timeentries GETs (after a save, on
      // week switches): ingest the week they carry. returnWeek= in the query
      // distinguishes week GETs from other calls to the same path; this
      // script's own fetchWeek responses are skipped via selfFetch.
      if (!state.selfFetch && url.includes('/api/entries/timeentries') && url.includes('returnWeek=')) {
        resPromise.then((res) => {
          try { res.clone().json().then((json) => ingestTimeentriesResponse(json, url)).catch(() => {}); } catch (e) { /* ignore */ }
        }).catch(() => {});
      }
    } catch (e) { /* ignore */ }
    return resPromise;
  };
  const origOpen = targetWindow.XMLHttpRequest.prototype.open;
  const origSetHeader = targetWindow.XMLHttpRequest.prototype.setRequestHeader;
  targetWindow.XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    try {
      this.__flexUrl = String(url);
      // XHR calls were invisible to observeUrl before (only azure-host
      // Authorization headers were watched) -- userId learning and the
      // refresh trigger now cover XHR timeentries/whitelist calls too.
      observeUrl(this.__flexUrl);
      // Response piggyback: if the SPA fetches a week over XHR (e.g. right
      // after an entry save), ingest its JSON the moment it arrives.
      if (String(method || 'GET').toUpperCase() === 'GET'
        && this.__flexUrl.includes('/api/entries/timeentries')
        && this.__flexUrl.includes('returnWeek=')) {
        this.addEventListener('load', function () {
          try {
            if (state.selfFetch) return;
            const body = this.responseType === '' || this.responseType === 'text' ? this.responseText : this.response;
            ingestTimeentriesResponse(typeof body === 'string' ? JSON.parse(body) : body, this.__flexUrl);
          } catch (e) { /* ignore */ }
        });
      }
    } catch (e) { /* never break the host app */ }
    return origOpen.apply(this, [method, url, ...rest]);
  };
  targetWindow.XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    try {
      if (this.__flexUrl && this.__flexUrl.includes(CONFIG.VACATION_HOST_MARKER) && String(name).toLowerCase() === 'authorization') {
        observeUrl(this.__flexUrl, { Authorization: value });
      }
    } catch (e) { /* ignore */ }
    return origSetHeader.apply(this, [name, value]);
  };

  let refreshTimer = null;
  function refresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(collectHistory, CONFIG.REFRESH_DEBOUNCE_MS);
  }

  // ------------------------------------------------------------------- UI
  let ui = null, shadow = null, expanded = false;

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: -apple-system, "Segoe UI", Roboto, sans-serif; }
    .root {
      position: fixed; z-index: 2147483646; left: 50%; transform: translateX(-50%); top: 12px;
      display: flex; flex-direction: column; align-items: center; /* pill stays centered over the panel */
    }
    .pill {
      display: inline-flex; align-items: center; gap: 8px;
      background: #111827; color: #f9fafb; border-radius: 999px;
      padding: 8px 14px; font-size: 13px; cursor: pointer; user-select: none;
      box-shadow: 0 4px 14px rgba(0,0,0,.35); border: 1px solid #374151;
    }
    .pill .dot { width: 8px; height: 8px; border-radius: 50%; background: #6b7280; }
    .pill.ok .dot { background: #10b981; } .pill.neg .dot { background: #ef4444; } .pill.warn .dot { background: #f59e0b; }
    .pill b { font-variant-numeric: tabular-nums; }
    .panel {
      margin-top: 8px; background: #111827; color: #e5e7eb; border: 1px solid #374151;
      border-radius: 10px; padding: 10px 12px; width: 440px; font-size: 12.5px;
      box-shadow: 0 8px 24px rgba(0,0,0,.45);
    }
    .hdr { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; cursor: move; }
    .hdr .t { font-weight: 700; flex: 1; }
    .hdr button { all: unset; cursor: pointer; color: #9ca3af; padding: 0 4px; font-size: 14px; line-height: 1; }
    .hdr button:hover { color: #f9fafb; }
    .balance { font-size: 22px; font-weight: 800; font-variant-numeric: tabular-nums; margin: 2px 0 2px; }
    .balance.ok { color: #34d399; } .balance.neg { color: #f87171; }
    .sub { color: #9ca3af; margin-bottom: 10px; }
    /* the label/value boxes only need room for their widest row -- sizing them
       to content (instead of the full 440px panel) keeps the left/right
       columns visually next to each other instead of pushed to the edges */
    .box { background: #1f2937; border-radius: 8px; padding: 8px 10px; width: fit-content; min-width: 280px; margin: 0 auto 10px; }
    /* the issue list needs the full panel width -- content-sized rows would
       otherwise overflow and grow a horizontal scrollbar. Long ids/nicknames
       squeeze the ellipsis'ed name instead of scrolling. */
    .box.issuesBox { width: auto; min-width: 0; margin: 0 0 10px; }
    .box .row { display: flex; justify-content: space-between; padding: 2px 0; font-variant-numeric: tabular-nums; }
    .box .row .lab { color: #9ca3af; }
    .box .row .val b { color: #f9fafb; }
    .box .row .val.over { color: #34d399; }
    /* week outlook lives on the pill, next to the balance. Its explanation is
       a CSS-only hover tooltip -- native title tooltips take ~1s to appear. */
    .pillOutlook { position: relative; font-weight: 700; font-variant-numeric: tabular-nums; }
    .pillOutlook::before { content: "·"; margin-right: 2px; color: #9ca3af; font-weight: 400; }
    .pillOutlook.ok { color: #34d399; }
    .pillOutlook.neg { color: #f87171; }
    .pillOutlook::after {
      content: attr(data-tip);
      position: absolute; top: calc(100% + 10px); left: 50%; transform: translateX(-50%);
      background: #1f2937; color: #e5e7eb; border: 1px solid #374151; border-radius: 6px;
      padding: 6px 9px; font-size: 11.5px; font-weight: 400; line-height: 1.45; text-align: left;
      width: max-content; max-width: 320px; white-space: normal;
      box-shadow: 0 8px 24px rgba(0,0,0,.45);
      opacity: 0; visibility: hidden; pointer-events: none; transition: opacity .08s linear;
      z-index: 2147483647;
    }
    .pillOutlook:hover::after { opacity: 1; visibility: visible; }
    .issueList { overflow-y: auto; overflow-x: hidden; max-height: 260px; }
    .box .row.issueRow {
      display: flex; align-items: baseline; gap: 4px; justify-content: flex-start;
      cursor: pointer; border-radius: 4px; padding-left: 3px; padding-right: 3px; margin: 0 -3px;
    }
    .issueRow:hover, .issueRow.open { background: rgba(255,255,255,.07); }
    .issueRow .id { color: #9ca3af; white-space: nowrap; }
    .issueRow .name { color: #e5e7eb; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 0 1 auto; min-width: 24px; }
    .issueRow .pencil { all: unset; cursor: pointer; color: #6b7280; font-size: 11px; padding: 0 2px; visibility: hidden; }
    .issueRow:hover .pencil, .issueRow.open .pencil { visibility: visible; }
    .issueRow .hours { margin-left: auto; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .issueRow .hours b { color: #f9fafb; }
    .issueWeeks { margin: 1px 0 4px; padding: 2px 0 2px 10px; border-left: 1px solid #374151; }
    .issueWeeks .rw { display: flex; justify-content: space-between; padding: 1px 0; font-size: 11.5px; color: #9ca3af; font-variant-numeric: tabular-nums; }
    .issueWeeks .rw.cur { color: #fbbf24; }
    .issueRow .linkIcon { flex: 0 0 auto; color: #6b7280; font-size: 11px; text-decoration: none; cursor: pointer; }
    .issueRow .linkIcon:hover { color: #f9fafb; }
    .issueNameInput {
      all: unset; background: #111827; border: 1px solid #4b5563; border-radius: 4px;
      color: #e5e7eb; font-size: 12px; padding: 1px 6px; width: 110px; flex: 0 0 auto;
    }
    .issueNameInput:focus { border-color: #10b981; }
    .stats { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; margin-bottom: 10px; }
    .stats .s { display: flex; justify-content: space-between; font-variant-numeric: tabular-nums; }
    .stats .s .k { color: #9ca3af; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; color: #9ca3af; font-weight: 600; padding: 3px 4px; border-bottom: 1px solid #374151; }
    td { padding: 3px 4px; border-bottom: 1px solid #1f2937; font-variant-numeric: tabular-nums; }
    td.num, th.num { text-align: right; }
    tr.cur td { color: #fbbf24; }
    .err { background: #7f1d1d; border: 1px solid #b91c1c; color: #fecaca; border-radius: 6px; padding: 6px 8px; margin-bottom: 8px; }
    .foot { margin-top: 8px; color: #6b7280; font-size: 11px; display: flex; justify-content: space-between; }
  `;

  function fmtHours(h) { return (Math.round(h * 100) / 100).toFixed(2); }
  function fmtTime(ts) { return ts ? new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '–'; }
  function fmtSigned(h) { return `${h < 0 ? '−' : ''}${fmtHours(Math.abs(h))}`; }
  function fmtSignedPlus(h) { return `${h > 0 ? '+' : h < 0 ? '−' : ''}${fmtHours(Math.abs(h))}`; } // outlook: always shows the sign
  function escapeHtml(str) { return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  // Full explanation for the week outlook number, shown in the pill's CSS
  // hover tooltip. Carries the vacation-unavailable warning when relevant --
  // the panel has no dedicated vacation status line anymore.
  function outlookTip(ol) {
    const tipTarget = ol.vacCredit > 0
      ? `${fmtHours(ol.target)}h (${fmtHours(CONFIG.BASELINE)}h − ${fmtHours(ol.vacCredit)}h vacation)`
      : `${fmtHours(CONFIG.BASELINE)}h`;
    let tip = 'Projected over/under for this week if you work normal hours '
      + '(7.5h Mon–Thu, 7h Fri) for the rest of it; a day with logged hours '
      + 'counts as final, an untouched today is assumed normal. '
      + (Math.abs(ol.hours) < CONFIG.EPS
        ? `On track to hit ${tipTarget}.`
        : ol.hours < 0
          ? `Work ${fmtHours(-ol.hours)}h extra to reach ${tipTarget}.`
          : `${fmtHours(ol.hours)}h slack against ${tipTarget}.`);
    if (state.vacStatus !== 'ok') tip += ' ⚠ Vacation calendar unavailable — targets not lowered for vacation.';
    return tip;
  }

  function render() {
    if (!ui) return;
    const b = state.balance;
    let status = '';
    if (state.lastError) status = 'err';
    else if (b === null) status = '';
    else if (state.problems.length) status = 'warn';
    else if (b < 0) status = 'neg';
    else status = 'ok';

    let pillLabel = 'FLEX: waiting for userId…';
    if (state.lastError) pillLabel = 'FLEX: error';
    else if (b !== null) pillLabel = `FLEX: ${fmtSigned(b)}h`;
    shadow.querySelector('.pill').className = `pill ${status === 'err' ? '' : status}`;
    shadow.querySelector('.pillLabel').textContent = pillLabel;

    // week outlook on the pill (header §6): visible without opening the
    // panel; the explanation is a fast CSS hover tooltip, not a native title
    const po = shadow.querySelector('.pillOutlook');
    if (state.weekOutlook && status !== 'err') {
      const ol = state.weekOutlook;
      const onTrack = Math.abs(ol.hours) < CONFIG.EPS;
      po.textContent = onTrack ? `${fmtHours(0)}h` : `${fmtSignedPlus(ol.hours)}h`;
      po.className = `pillOutlook ${onTrack || ol.hours > 0 ? 'ok' : 'neg'}`;
      po.dataset.tip = outlookTip(ol);
      po.hidden = false;
    } else {
      po.hidden = true;
    }

    shadow.querySelector('.panel').style.display = expanded ? 'block' : 'none';
    if (!expanded) return;

    // balance + days-of-leave equivalent
    shadow.querySelector('.balance').className = `balance ${b < 0 ? 'neg' : 'ok'}`;
    shadow.querySelector('.balance').textContent = b === null ? '…' : `${fmtSigned(b)}h available`;
    shadow.querySelector('.sub').textContent = b === null
      ? 'collecting…'
      : `≈ ${fmtSigned(Math.round((b / CONFIG.FLEX_DAY_HOURS) * 10) / 10)} FLEX days (${CONFIG.FLEX_DAY_HOURS}h/day)`;

    // problems banner (adjusted baseline check)
    shadow.querySelector('.problems').innerHTML = state.problems.length
      ? `<div class="err">⚠ Under baseline: ${state.problems.map((w) => `W${w.week} (${fmtHours(round2(w.nonFlexHours + w.flexHours))}h reg.)`).join(', ')} — fix in TT</div>`
      : '';

    // hours per issue (week / total; click a row for the per-week breakdown).
    // Rows are GROUPS: issues sharing a nickname are joined into one row
    // (summed across their ids) even when their Linear ids differ.
    const ih = state.issueHours;
    let issuesHtml = '';
    if (ih && ih.ids.length) {
      const curIsoYear = isoWeekOf(new Date()).year;
      issuesHtml = '<div class="box issuesBox"><div class="row"><span class="lab">Hours per issue</span><span class="lab">wk / total</span></div><div class="issueList">';
      for (const gk of ih.ids) {
        const g = ih.groups[gk];
        const tot = ih.total[gk] || 0;
        const wkH = ih.week[gk] || 0;
        const open = state.issueExpanded === gk;
        const editing = state.issueEditing === gk;
        const nick = g.name;
        // id column: one id as-is; a joined group shows the first id + a
        // count, with every member id listed in the hover tooltip. Each
        // member keeps its own 🔗 -- these are the only things that open
        // Linear, everything else toggles the breakdown.
        const idLabel = g.ids.length === 1 ? g.ids[0] : `${g.ids[0]} +${g.ids.length - 1}`;
        const idTitle = g.ids.length === 1 ? '' : ` title="${escapeHtml(g.ids.join(', '))}"`;
        const linksHtml = g.ids
          .map((id) => `<a class="linkIcon" href="${CONFIG.LINEAR_ISSUE_URL}${encodeURIComponent(id)}" target="_blank" rel="noopener noreferrer" title="Open ${escapeHtml(id)} in Linear">🔗</a>`)
          .join('');
        const nameHtml = editing
          ? `<input class="issueNameInput" data-group="${escapeHtml(gk)}" value="${nick ? escapeHtml(nick) : ''}" placeholder="name…">`
          : (nick ? `<span class="name" title="${escapeHtml(nick)}">${escapeHtml(nick)}</span>` : '')
          + `<button class="pencil" data-group="${escapeHtml(gk)}" title="Rename">${nick ? '✎' : '+'}</button>`;
        issuesHtml += `<div class="row issueRow${open ? ' open' : ''}" data-group="${escapeHtml(gk)}">`
          + `<span class="lab">${open ? '▾' : '▸'}</span><span class="id"${idTitle}>${escapeHtml(idLabel)}</span>${linksHtml}${nameHtml}`
          + `<span class="hours"><b>${wkH > CONFIG.EPS ? fmtHours(wkH) : '·'}</b> / ${fmtHours(tot)}h</span></div>`;
        if (open) {
          // per-week breakdown summed across every member id of the group
          const perWeek = [];
          for (const w of state.rows) {
            let h = 0;
            for (const id of g.ids) h += w.issues ? (w.issues[id] || 0) : 0;
            if (h > CONFIG.EPS) perWeek.push([w, round2(h)]);
          }
          perWeek.reverse(); // newest first
          issuesHtml += '<div class="issueWeeks">';
          if (!perWeek.length) issuesHtml += '<div class="rw"><span>no weeks with hours</span></div>';
          for (const [w, h] of perWeek) {
            // week numbers only; a tiny year suffix disambiguates prior-year weeks
            const label = w.year === curIsoYear ? `W${pad2(w.week)}` : `W${pad2(w.week)} '${String(w.year).slice(2)}`;
            issuesHtml += `<div class="rw${w._isCurrent ? ' cur' : ''}"><span>${label}</span><span>${fmtHours(h)}h</span></div>`;
          }
          issuesHtml += '</div>';
        }
      }
      issuesHtml += '</div></div>';
    }
    shadow.querySelector('.issues').innerHTML = issuesHtml;

    // stats grid
    const s = state.stats;
    const wo = s.weeksOver, wod = s.weeksOverDenom;
    const weeksOverLabel = wod ? `${wo} / ${wod} (${Math.round((wo / wod) * 100)}%)` : '–';
    const statRows = s ? [
      ['Banked surplus', `${fmtHours(s.banked)}h`],
      ['Flex used', `${fmtHours(s.flexUsed)}h`],
      ['Weeks ≥ 37h', weeksOverLabel],
      ['Avg/week (12m)', `${fmtHours(s.avgWeekThisYear)}h`],
      ['Total (12m)', `${fmtHours(s.totalThisYear)}h`],
      ['Weekend hrs', `${fmtHours(s.weekendHours)}h`],
      ['Vacation taken', state.vacStatus === 'ok' ? `${s.vacationTakenDays}d` : '–'],
      ['Vacation upcoming', state.vacStatus === 'ok' ? `${s.vacationUpcomingDays}d` : '–'],
    ] : [];
    shadow.querySelector('.stats').innerHTML = statRows.map(([k, v]) => `<div class="s"><span class="k">${k}</span><span>${v}</span></div>`).join('');

    // per-week table
    const rowsHtml = state.rows.map((w) => {
      const vi = state.weekVac[weekKey(w.year, w.week)];
      const vacMarker = vi.half ? '🌤️' : vi.full ? '☀️' : '·';
      return `<tr class="${w._isCurrent ? 'cur' : ''}">
        <td>W${pad2(w.week)}</td>
        <td class="num">${fmtHours(w.nonFlexHours)}</td>
        <td class="num">${w.flexHours ? fmtHours(w.flexHours) : '·'}</td>
        <td class="num">${vacMarker}</td>
        <td class="num">${fmtHours(w._surplus)}</td>
      </tr>`;
    }).join('');
    shadow.querySelector('tbody').innerHTML = rowsHtml || '<tr><td colspan="5" style="color:#6b7280">No history yet</td></tr>';

    shadow.querySelector('.meta').textContent = `${state.weekCount} week${state.weekCount === 1 ? '' : 's'} · updated ${fmtTime(state.lastUpdated)}`;
    shadow.querySelector('.errState').textContent = state.lastError ? `Error: ${state.lastError}` : '';
  }

  function mountUI() {
    ui = document.createElement('div');
    ui.id = 'tt-flex-balance';
    shadow = ui.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `
      <style>${CSS}</style>
      <div class="root">
        <div class="pill"><span class="dot"></span><span class="pillLabel">FLEX: …</span><span class="pillOutlook" hidden></span></div>
        <div class="panel" style="display:none">
          <div class="hdr">
            <span class="t">FLEX balance</span>
            <button class="refresh" title="Clear cache &amp; refetch everything">↻</button>
            <button class="close" title="Collapse">×</button>
          </div>
          <div class="balance ok">…</div>
          <div class="sub"></div>
          <div class="problems"></div>
          <div class="issues"></div>
          <div class="stats"></div>
          <table>
            <thead><tr><th>Week</th><th class="num">Worked</th><th class="num">Flex</th><th class="num">Vac</th><th class="num">Surplus</th></tr></thead>
            <tbody></tbody>
          </table>
          <div class="foot"><span class="meta"></span><span class="errState"></span></div>
        </div>
      </div>`;

    const root = shadow.querySelector('.root');
    const pill = shadow.querySelector('.pill');
    pill.addEventListener('click', () => { expanded = !expanded; render(); });
    shadow.querySelector('.close').addEventListener('click', (e) => { e.stopPropagation(); expanded = false; render(); });
    shadow.querySelector('.refresh').addEventListener('click', (e) => { e.stopPropagation(); clearCache(); });

    // issue rows: click anywhere toggles the per-week breakdown (one open at
    // a time). Each 🔗 icon is a normal link the browser opens in a new tab
    // (a joined group has one per member id); its click never reaches the
    // toggle. The pencil (+ when unnamed) renames the WHOLE group: same
    // names join tickets, an empty name un-joins them.
    const issuesEl = shadow.querySelector('.issues');
    issuesEl.addEventListener('click', (e) => {
      const t = e.target;
      if (t && t.classList && t.classList.contains('pencil')) {
        e.stopPropagation();
        state.issueEditing = t.getAttribute('data-group');
        render();
        const inp = issuesEl.querySelector('.issueNameInput');
        if (inp) { inp.focus(); inp.select(); }
        return;
      }
      if (t && t.closest && t.closest('a.linkIcon')) return; // browser opens Linear
      if (t && t.classList && t.classList.contains('issueNameInput')) return; // typing, not toggling
      const row = t && t.closest ? t.closest('.issueRow') : null;
      if (!row) return;
      const gk = row.getAttribute('data-group');
      state.issueExpanded = state.issueExpanded === gk ? null : gk;
      render();
    });
    issuesEl.addEventListener('keydown', (e) => {
      const inp = e.target;
      if (!inp.classList || !inp.classList.contains('issueNameInput')) return;
      const gk = inp.getAttribute('data-group');
      if (e.key === 'Enter') {
        commitRename(gk, inp.value.trim()); // empty input clears/un-joins
      } else if (e.key === 'Escape') {
        state.issueEditing = null;
        render();
      }
    });
    issuesEl.addEventListener('focusout', (e) => {
      // commit when focus leaves the input (click elsewhere); Escape handled above
      if (e.target.classList && e.target.classList.contains('issueNameInput')) {
        const gk = e.target.getAttribute('data-group');
        if (state.issueEditing === gk) {
          commitRename(gk, e.target.value.trim());
        }
      }
    });

    // draggable (position persisted)
    // NOTE: the default position is top-center via left:50% + translateX(-50%).
    // A dragged/saved position sets an explicit left, so the transform is
    // cleared to avoid a half-width offset.
    const readPos = (k) => { try { const p = JSON.parse(localStorage.getItem(k)); return p && typeof p.left === 'number' && typeof p.top === 'number' ? p : null; } catch (e) { return null; } };
    const saved = readPos(CONFIG.POSITION_KEY) || readPos(CONFIG.LEGACY_POSITION_KEY);
    if (saved) {
      const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
      const left = clamp(saved.left, 4, window.innerWidth - 80);
      const top = clamp(saved.top, 4, window.innerHeight - 40);
      root.style.left = left + 'px'; root.style.top = top + 'px';
      root.style.right = 'auto'; root.style.bottom = 'auto';
      root.style.transform = 'none';
      try { localStorage.setItem(CONFIG.POSITION_KEY, JSON.stringify({ left, top })); } catch (e) { /* ignore */ }
      try { localStorage.removeItem(CONFIG.LEGACY_POSITION_KEY); } catch (e) { /* ignore */ }
    }
    const hdr = shadow.querySelector('.hdr');
    hdr.addEventListener('pointerdown', (e) => {
      if (e.target.tagName === 'BUTTON') return;
      const rect = root.getBoundingClientRect();
      const ox = e.clientX - rect.left, oy = e.clientY - rect.top;
      const move = (ev) => {
        const left = Math.max(4, Math.min(window.innerWidth - 80, ev.clientX - ox));
        const top = Math.max(4, Math.min(window.innerHeight - 40, ev.clientY - oy));
        root.style.left = left + 'px'; root.style.top = top + 'px';
        root.style.right = 'auto'; root.style.bottom = 'auto';
        root.style.transform = 'none';
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        const r = root.getBoundingClientRect();
        localStorage.setItem(CONFIG.POSITION_KEY, JSON.stringify({ left: Math.round(r.left), top: Math.round(r.top) }));
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });

    (document.body || document.documentElement).appendChild(ui);
    render();
  }

  // Mount as soon as <body> exists (we run at document-start).
  const mountWhenReady = () => {
    try {
      if (document && document.body) { mountUI(); refresh(); } // safety net: also covers mid-session installs
      else setTimeout(mountWhenReady, 50);
    } catch (e) {
      log('UI unavailable:', e && e.message); // e.g. DOM-less environment (tests)
    }
  };
  mountWhenReady();

  // ------------------------------------------------- debug / control handle
  targetWindow.__flex = {
    refresh: () => collectHistory(),
    clearCache,
    dump: () => ({ state, cache }),
    config: CONFIG,
    iso: { isoWeekOf, previousWeek, isoWeeksInYear, mondayOfISOWeek, isoWeekDates },
  };
  log('userscript loaded');

  // ------------------------------------------------- test-only export
  // Attached ONLY when running under the test runner (process.env.VITEST is
  // never set in a browser). Gives the unit suite access to internals that
  // are otherwise closured; the production script is unaffected.
  if (typeof process !== 'undefined' && process.env && process.env.VITEST) {
    targetWindow.__flex._test = {
      weekRowFromEntries, isFlexEntry, dayCredit, vacInfoForDates,
      extractOwnVacationDays, fetchVacationMonth, seedVacationMonth,
      ensureVacationYear, ingestTimeentriesResponse, isFutureWeek,
      fetchWeek, collectHistory, compute, render,
      loadCache, saveCache, clearCache,
      getState: () => state,
      getCache: () => cache,
      __iso: () => ({ isoWeekOf, previousWeek, isoWeeksInYear, mondayOfISOWeek, isoWeekDates }),
      getUI: () => ({ ui, shadow, setExpanded: (v) => { expanded = v; render(); } }),
      CONFIG,
    };
  }
})();
