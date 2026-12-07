import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { vi } from 'vitest';

const CODE = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tt-flex-balance.user.js'),
  'utf8',
);

export const TT_ORIGIN = 'https://timetracker.vertica.dk';
export const VAC_HOST = 'https://app-tt-api-prod.azurewebsites.net';

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_XHR = globalThis.XMLHttpRequest;

// ---------------------------------------------------------------- builders
let idSeq = 1;
export function work(hours, date, desc = '[ABC-1] Work', projectId = 100) {
  return {
    entryLogId: idSeq++,
    entryDate: `${date}T00:00:00`,
    duration: hours,
    description: desc,
    userName: 'Test User',
    project: { projectId, name: 'Customer Project' },
  };
}
export const flex = (hours, date) => ({
  ...work(hours, date, ''),
  project: { projectId: 2023, name: '01. FLEX afvikling' },
});
export const vac = (hours, date) => ({
  ...work(hours, date, ''),
  project: { projectId: 300, name: 'Feriedage', isVacationProject: true },
});
export const sick = (hours, date) => ({
  ...work(hours, date, ''),
  project: { projectId: 400, name: 'Sygedage', isSickRegistrationProject: true },
});
export const weekKey = (year, week) => `${year}-W${String(week).padStart(2, '0')}`;
export const mondayOf = {
  2026: { 47: '2026-11-16', 48: '2026-11-23', 49: '2026-11-30', 50: '2026-12-07', 51: '2026-12-14', 52: '2026-12-21', 53: '2026-12-28' },
  2027: { 1: '2027-01-04', 2: '2027-01-11' },
};

// ---------------------------------------------------------------- fake SPA
export function createSpa(overrides = {}) {
  const db = {
    userId: '545',
    userName: 'Test User',
    token: 'Bearer test-token-abcdef123456',
    weeks: new Map(), // '2026-W50' -> entries[]
    vacations: {},    // '2026-12' -> { '2026-12-21': 'FullDay' }
    failVacations: false,
    ...overrides,
  };
  const calls = [];

  function calendar(days) {
    return {
      owner: { id: db.userId, displayName: db.userName },
      days: Object.entries(days).map(([date, vacationType]) => ({ date: `${date}T00:00:00`, vacationType })),
    };
  }

  async function router(rawUrl, init = {}) {
    const url = new URL(String(rawUrl), TT_ORIGIN);
    const method = (init.method || 'GET').toUpperCase();
    calls.push({ url: url.href, method, headers: init.headers || null });
    const p = url.pathname;

    if (p.includes('/api/whitelist/active')) return json({ users: [] });

    if (p.includes('/api/entries/timeentries')) {
      const week = Number(url.searchParams.get('returnWeek'));
      const year = Number(url.searchParams.get('returnYear'));
      return json({ entries: db.weeks.get(weekKey(year, week)) || [] });
    }

    if (url.host.includes('azurewebsites.net') && p.includes('/api/vacations')) {
      if (db.failVacations) return json({ message: 'expired' }, 401);
      const y = url.searchParams.get('Year');
      const m = Number(url.searchParams.get('Month'));
      const days = db.vacations[`${y}-${String(m).padStart(2, '0')}`] || {};
      // the endpoint returns EVERY employee's calendar; the script must
      // only keep the row matching the logged-in user
      return json({
        year: Number(y), month: m,
        calendars: [
          { owner: { id: '999', displayName: 'Colleague' }, days: [{ date: '2026-12-10T00:00:00', vacationType: 'FullDay' }] },
          calendar(days),
        ],
      });
    }

    return json({ message: 'not found' }, 404);
  }

  const api = {
    db, calls, router,
    fetch: (url, init) => globalThis.fetch(url, init), // goes through the script's wrapper
    xhr: (method, url, headers = {}) =>
      new Promise((resolve, reject) => {
        const x = new globalThis.XMLHttpRequest();
        x.open(method, url);
        for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
        x.addEventListener('load', () => resolve({ status: x.status, text: x.responseText, xhr: x }));
        x.addEventListener('error', reject);
        x.send();
      }),
    addWeek: (year, week, entries) => db.weeks.set(weekKey(year, week), entries),
    setVacations: (map) => { Object.assign(db.vacations, map); },
    vacCalls: () => calls.filter((c) => c.url.includes('azurewebsites.net')),
    ttCalls: (substr = 'timeentries') => calls.filter((c) => c.url.includes(substr)),
  };
  return api;
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
}

function makeFakeXHR(router) {
  class FakeXHR extends EventTarget {
    constructor() {
      super();
      this.readyState = 0; this.status = 0; this.responseType = '';
      this.__headers = {}; this.__flexUrl = undefined;
    }
    open(method, url) { this.method = method; this.__url = String(url); this.readyState = 1; }
    setRequestHeader(k, v) { this.__headers[k] = v; }
    async send() {
      try {
        const res = await router(this.__url, { method: this.method, headers: this.__headers });
        const text = await res.text();
        this.status = res.status;
        this.responseText = text;
        this.response = text;
        this.readyState = 4;
        this.dispatchEvent(new Event('load'));
      } catch (e) {
        this.dispatchEvent(new Event('error'));
      }
    }
    getAllResponseHeaders() { return ''; }
  }
  return FakeXHR;
}

// --------------------------------------------------------- env install/boot
export async function install({ now = '2026-12-07T12:00:00Z' } = {}) {
  vi.useFakeTimers({ now: new Date(now), toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  localStorage.clear();
  document.body.innerHTML = '';
  const spa = createSpa();
  globalThis.fetch = spa.router;
  globalThis.XMLHttpRequest = makeFakeXHR(spa.router);
  return spa;
}

export function boot() {
  new Function(CODE)(); // runs the userscript IIFE against the current env
  return globalThis.__flex;
}

export async function uninstall() {
  vi.useRealTimers();
  globalThis.fetch = ORIGINAL_FETCH;
  globalThis.XMLHttpRequest = ORIGINAL_XHR;
  localStorage.clear();
  document.body.innerHTML = '';
}

// Advance fake time AND yield to the real event loop until the script is
// genuinely quiet: the debounce (1.2s) must have fired, the walk finished,
// and two consecutive rounds with no state change.
export async function settle(flexHandle, { rounds = 60, step = 500, quietRounds = 3, minRounds = 4 } = {}) {
  let last = null, quiet = 0;
  let s = flexHandle.dump().state;
  for (let i = 0; i < rounds; i++) {
    await vi.advanceTimersByTimeAsync(step);
    await flush(3);
    const d = flexHandle.dump();
    s = d.state;
    const snap = JSON.stringify([s.balance, s.lastError, s.collecting, s.vacStatus, Object.keys(d.cache.weeks), Object.keys(d.cache.vacations)]);
    if (snap === last) quiet++; else quiet = 0;
    last = snap;
    if (i + 1 >= minRounds && quiet >= quietRounds && !s.collecting) return s;
  }
  return s;
}

// Simulate the SPA learning + token + displayed-week sequence, then let the walk run.
export async function bootAndSettle(spa, flexHandle) {
  await spa.fetch(`${TT_ORIGIN}/api/whitelist/active?userId=${spa.db.userId}`);
  await spa.fetch(`${VAC_HOST}/api/vacations?Year=2026&Month=12`, { headers: { Authorization: spa.db.token } });
  await flush();
  // the SPA always fetches the displayed week on load; this both triggers
  // refresh() (debounced walk) and pre-seeds the current week
  await spa.fetch(`${TT_ORIGIN}/api/entries/timeentries?returnWeek=50&returnYear=2026&userId=${spa.db.userId}`);
  await flush();
  return settle(flexHandle);
}

// Let fire-and-forget promise chains (response clone -> json -> ingest) finish.
export async function flush(times = 5) {
  for (let i = 0; i < times; i++) {
    await Promise.resolve();
    await new Promise((r) => setImmediate(r));
  }
}

export const warnSpy = () => vi.spyOn(console, 'warn').mockImplementation(() => {});
