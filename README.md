# tt-flex-balance

A userscript that shows your available FLEX hours as a small pill on top of the company timetracker.

## What it does

- **FLEX balance**: surplus over the 37h weekly baseline on non-FLEX projects, minus FLEX-afvikling hours you've logged. Shown on a pill (with a dot: green = positive, red = negative, yellow = a past week looks under-registered).
- **Week outlook**: a second number on the pill, projected over/under vs. this week's target if you work normal hours (7.5h Mon–Thu, 7h Fri) for the rest of the week. Days that already have logged hours count as final; an untouched today is assumed normal. Vacation lowers the target. Hover it for details.
- **Hours per issue**: entries whose description starts with `[ID]` (e.g. `[ABC-123] Fix thing`) are summed per issue (week / total). Click a row for the per-week breakdown, 🔗 opens the ticket. Give two tickets the same nickname (✎ / +) and they join into one row.
- **Stats & history**: per-week table, 12-month totals/average, "weeks ≥ 37h", vacation days taken/upcoming, weekend hours.
- **Live updates**: after you save an entry in the timetracker, the pill updates on its own; no reload needed.

## Install

1. Install a userscript manager: [Tampermonkey](https://www.tampermonkey.net/) (Chrome/Edge/Safari), [Violentmonkey](https://violentmonkey.github.io/) (Firefox), or [ScriptCat](https://scriptcat.org/) (Chrome/Edge/Firefox).
2. Install the script by opening [this link](https://github.com/FrederikBertelsen/tt-flex-balance/raw/refs/heads/main/tt-flex-balance.user.js). The userscript manager detects the `.user.js` file and offers to install it. Installing this way also gives you easy updates later.
3. Open the timetracker. A pill appears at the top; the first run walks your history week by week, which takes a few seconds.

Nothing is configured per user; the script learns your user id from the timetracker's own requests.

## Usage

- Click the pill to open/close the panel.
- Drag the panel header to move it (position is remembered). ↻ clears the cache and refetches everything; × collapses.
- Issue nicknames survive cache clears. Clearing a nickname un-joins a group again.

## Privacy & data

- The vacation API token is **kept in memory only**: never written to storage or logged.
- Vacation data is filtered to **your own calendar** before anything is stored; colleague data is discarded and never saved or logged.
- Week data is cached in your browser's `localStorage` only. Nothing leaves your machine except the timetracker's and vacation API's own requests, which the script only reads.

## Notes

- Vacation is read from the vacation calendar, not from timetracker registrations. If the calendar is unavailable, vacation stats show "–" and the outlook tooltip says so.
- Weeks that have not started yet are never counted (viewing or saving in a future week can't pollute the balance or trigger a false "under baseline" warning).
- Public holidays (see `HOLIDAYS` in the script config) are credited like vacation, so holiday weeks aren't judged against the full 37h target.
- A past week is flagged as an error only if registered hours (plus vacation credit) fall below 37h. Taking a FLEX day or vacation doesn't count as a mistake.
- Cache is versioned; bumping the script version may trigger a one-time history refetch.
