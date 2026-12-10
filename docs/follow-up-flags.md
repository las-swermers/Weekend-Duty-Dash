# Follow-up flags

Small signals layered on top of the Live and Warnings views. None of them
write to Orah.

| Flag | Where | Rule |
|---|---|---|
| Was in HC | Live → Health, 16:30–midnight | In HC / on a rest pass during the 08:00–16:30 school day, since left. |
| Now off campus | Live → Health | Was in HC during today's school day and the current Orah location is off grounds. Sorted first. |
| Expiring unserved | Live → Today's / Weekend Infractions, Dorm | Watchlist flag whose `watchlist_expiry` is within 48 hours. Sorted first. Only appears if staff set an expiry in Orah. |
| Off campus after 22:00 | Live, strip under the masthead | From `OFF_CAMPUS_LATE_AFTER` (default 22:00) to 05:00: students whose current location is off grounds (not "home"). Orah has no leave list, so approved overnight leaves appear too. |
| Health Center follow-up | Live → Warnings (current week) | 3+ school days in the last 14 with at least 30 minutes of the school day in HC or on a rest pass. "Days in a row" when 3+ are consecutive school days. Same access rule as Warnings (`WARNINGS_ALLOWED_EMAILS`). |

Thresholds live in `src/lib/hc-patterns.ts` and `src/lib/dates.ts`.

## Roll misses (not built yet)

The planned flag is "missed or late to roll 3+ times in 14 days". The
dashboard has never read roll data, so the shape is unknown. Open
`/api/orah/probe-rolls` while signed in: it returns field names, types and the
distinct values of status-like fields for the last 14 days of rolls, with no
student names, ids or notes. That output decides how the flag is built.
