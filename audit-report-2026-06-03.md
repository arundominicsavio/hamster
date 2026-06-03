# Hamster PWA — 7-Vector Audit Report
**Date:** 2026-06-03 · **Branch:** sunshine · **Version:** v3.0 Sunshine
**Scope:** index.html (1796 L), app.js (2482 L), service-worker.js (147 L), manifest.json
**Method:** 4 parallel domain audits (Security/Data, SW/Sync/Install, DB/Logic, A11y/UI/Perf/Energy), all critical/high findings re-verified against source by the lead.

---

## Severity summary

| # | Severity | Vector | Finding | Location |
|---|----------|--------|---------|----------|
| C1 | **Critical** | DB / Export | Import silently drops ALL borrows & recurring (round-trip data loss) | app.js:1959, 2082 |
| C2 | **Critical** | Sync / Data | "Wipe DB" leaves borrows & recurring orphaned in IndexedDB | app.js:2112 |
| C3 | **Critical** | DB / Logic | Home balance = this-month cashflow − all-time borrows (incoherent number) | app.js:372 |
| H1 | High | DB / Migration | v4 `.upgrade()` uses non-idempotent `bulkAdd` → ConstraintError bricks startup on retry | app.js:112 |
| H2 | High | DB / Migration | v3 ships no `.upgrade()`; relies on v4 still reading legacy `categories` | app.js:88 |
| H3 | High | Sync / Offline | Top-level `new Dexie()` throws if CDN miss → blank app (Chart.js is guarded, Dexie isn't) | app.js:29 |
| H4 | High | Sync / Offline | CDN/opaque responses never cached (`status===200` fails for opaque) | sw.js:99 |
| H5 | High | DB / Logic | Recurring auto-fill: global per-month guard + only fills current month → skipped months lost | app.js:1260 |
| H6 | High | Logic / UI | Double-submit race: rapid taps create duplicate transactions/borrows | app.js:503 |
| H7 | High | Security | Import accepts any `bucket` string (no enum check) → money vanishes from totals | app.js:1909 |
| H8 | High | A11y | Borrow & recurring drawers have no focus trap and no Esc (only edit-drawer does) | app.js:2311, 2350 |
| M1–M9 | Medium | mixed | see below |
| L1–L8 | Low | mixed | see below |

---

## CRITICAL

### C1 — Import silently discards all borrows & recurring data
**Vector:** DB / Export-Import · **app.js:1959-1964, 2013-2018 vs 2082-2091**
Export writes `borrows` and `recurring` to the JSON (app.js:1862-1863), and the import loop reads `normalized.borrows` / `normalized.recurring` (app.js:2082, 2087). But `normalizeAndValidateBackup()` **never includes those keys** in its return object — both branches return only `{version, transactions, subcategories, settings}`. So `normalized.borrows` is always `undefined`, the loops iterate `(undefined || [])`, and **every borrow and recurring record is dropped on restore**. A user who backs up and restores loses their entire borrow ledger and all recurring definitions, silently, with a "🎉 restored successfully" message.
**Fix:** In both branches of `normalizeAndValidateBackup`, validate and return `borrows` and `recurring` arrays (sanitize `amount`/`date`/`closedAt`/`deleted`, validate `bucket` enum).

### C2 — "Wipe Database" orphans borrows & recurring
**Vector:** Sync / Data integrity · **app.js:2112-2116**
`safetyPreWipeClear` clears only `transactions`, `subcategories`, `settings`. The `borrows` and `recurring` tables are left intact. After a "full wipe + reseed," stale borrows still subtract from the home balance (C3) and old recurring rows keep materializing transactions every month. The wipe is advertised as clearing "all" data.
**Fix:** Add `db.borrows.clear()` and `db.recurring.clear()` to the wipe transaction (and include them in the table list).

### C3 — Home balance mixes monthly cashflow with lifetime debt
**Vector:** DB / Logic · **app.js:372-402**
Balance sums **only the current month's** income/expense (`.where('date').startsWith(yearMonth)`), then subtracts **all open borrows regardless of date**. On the 1st of each month all prior income/expense disappears from the figure while every outstanding borrow still subtracts — producing a large, meaningless negative number. It also can never be reconciled against Reports "Net," which excludes borrows entirely.
**Fix:** Pick one semantic. Either make balance all-time (sum all non-deleted transactions − open borrows) or keep it monthly and only subtract borrows dated in that month. Label the figure to match.

---

## HIGH

### H1 — v4 migration is not idempotent (can brick startup)
**Vector:** DB / Migration · **app.js:101-134**
The upgrade does `subcategories.bulkAdd(...)` using IDs copied from old `categories`. Dexie reruns the whole upgrade if it crashes partway; `bulkAdd` of the same keys then throws `ConstraintError`, and the DB never opens → permanent blank app. Transaction updates aren't guarded by an "already migrated" check either.
**Fix:** Use `bulkPut` instead of `bulkAdd`; guard the tx loop with `if (t.bucket) continue;`.

### H2 — v3 schema has no upgrade function
**Vector:** DB / Migration · **app.js:88-92**
`db.version(3)` renames `categories→subcategories` and `type→bucket` but ships no `.upgrade()`. A user who lands exactly on v3 (between releases) has bucket-less transactions and empty subcategories. It only recovers because v4 still reads the legacy `categories` table — fragile coupling.
**Fix:** Make each version's migration self-contained (move the transform into a `version(3).upgrade()`).

### H3 — Dexie load failure blanks the entire app
**Vector:** Sync / Offline · **app.js:29**
`const db = new Dexie('HamsterDB')` runs at module top level. If the Dexie CDN script isn't cached/available, `Dexie` is undefined and app.js throws at parse time — total blank screen. Chart.js has a graceful `typeof Chart === 'undefined'` guard (app.js:1427); Dexie has none. Combined with H4, a single CDN cache miss takes the whole PWA down instead of degrading.
**Fix:** Guard before instantiation (show offline-error UI), or self-host Dexie alongside app.js.

### H4 — CDN / opaque responses are never cached
**Vector:** Sync / Caching · **service-worker.js:99-106, 26**
The runtime CDN branch caches only when `networkResponse.status === 200`. Cross-origin no-cors responses are opaque (`status === 0`), so they're returned but never stored. The `.woff2` font files from `fonts.gstatic.com` aren't in `CDN_ASSETS` at all. *Mitigant:* index.html loads Dexie/Chart with `crossorigin="anonymous"` + SRI, so the page-initiated requests are real CORS 200s and do cache during normal online use — but any SW-mediated or no-cors path silently won't.
**Fix:** Cache when `status === 200 || status === 0`; add gstatic font URLs or accept runtime-only font caching.

### H5 — Recurring auto-fill misses skipped months
**Vector:** DB / Logic · **app.js:1260-1282, 1224-1230**
`runRecurringAutoFill` early-returns when `lastRecurringFillYearMonth === currentYM` (a single global month flag, not per-recurring) and only ever fills the **current** month. If the app isn't opened for two months, the gap month is never filled. A recurring created later in the same month depends on `saveRecurring`'s immediate-fill branch, which compares the **end** month instead of checking "active this month."
**Fix:** Track `lastFilledYM` per recurring record and backfill the gap range; in `saveRecurring` compare `currentYM <= endYM`.

### H6 — Double-submit race creates duplicates
**Vector:** Logic / UI · **app.js:503-548 (also saveBorrow 1046, saveRecurring 1174)**
State/amount reset happens after `await db.…add()`. Two fast taps (or Enter + tap) both read the amount before either resolves, inserting two records with different UUIDs. No in-flight guard, no button disable.
**Fix:** Set a `state.saving` guard at entry, disable the button, reset in `finally`.

### H7 — Import accepts arbitrary `bucket` values
**Vector:** Security / Data · **app.js:1909, 1936**
`bucket = String(tx.bucket || 'needs').trim()` with no allow-list. A backup with `bucket:"garbage"` is written to the DB; History/Reports only sum the four known buckets, so those amounts silently vanish from every total — money disappears without error.
**Fix:** `const VALID=['income','needs','wants','savings']; bucket = VALID.includes(raw) ? raw : 'needs';`

### H8 — Borrow & recurring drawers: no focus trap, no Esc
**Vector:** Accessibility · **app.js:2311-2318 (Esc), 2350-2370 (trap)**
Both are `role="dialog" aria-modal="true"`, but the global Esc handler and the Tab focus-trap only check `#edit-drawer`. In the borrow/recurring drawers, Tab escapes to the background page and Esc does nothing; neither restores focus to the trigger on close. WCAG 2.1.2 / 2.4.3 fail.
**Fix:** Generalize trap + Esc + focus-return to any `.drawer.active`.

---

## MEDIUM

- **M1 — `monthlyIncome` imported unchecked** (app.js:1953-1956 → 1299, 1322): `"1e309"` → `Infinity`, propagating `₹∞`/NaN into budget bars. Coerce known numeric settings with `Number()` and reject non-finite/negative.
- **M2 — Wipe "backup-first" not verified** (app.js:2109): `exportDataToJSON()` resolves after `link.click()` even if the download is blocked/cancelled, then the DB is cleared → silent total loss. Have export confirm success before wipe.
- **M3 — Unescaped `r.bucket` in recurring list innerHTML** (app.js:1100): `r.name`/`r.subcategory` are escaped but `r.bucket` and the end-date label are interpolated raw. Low exploitability today (bucket is enum-constrained in-app) but becomes live XSS once import accepts arbitrary buckets (H7). Escape both.
- **M4 — No amount magnitude cap on typed/edit inputs** (app.js:916, 1047, 1177): numpad caps at 7 digits but the edit drawer and borrow/recurring number inputs accept `1e30`, risking float-precision drift in totals. Add `Number.isFinite` + upper bound.
- **M5 — `visibilitychange` rebuilds everything on every foreground** (app.js:2373): returning to the app re-queries the DB and destroys+recreates both charts even if nothing changed. CPU/battery cost. Throttle or skip chart rebuild on mere focus.
- **M6 — History renders all rows with per-item listeners** (app.js:606-631, 754-760): all-time view loads every transaction and attaches click+keydown per row; O(n) listeners + full reflow, no delegation/virtualization. Use event delegation on the container.
- **M7 — No dark mode** (index.html :root): no `@media (prefers-color-scheme: dark)`; white cards on Android dark mode are jarring and OLED-costly.
- **M8 — Amber used as text fails contrast** (index.html:739; app.js:1337,1366,1380): `#f39c12` on white ≈ 2.1:1 (AA needs 4.5:1) for the percentage text. Darken to ~`#9a6400`. (Bar-fill use is fine.)
- **M9 — Edit drawer can cross-assign subcategory to wrong bucket** (app.js:914-960): on bucket change, save falls back to `original.subcategory`, which may not exist under the new bucket → phantom subcategory in History.

---

## LOW / MINOR

- **L1** — `formatCurrency(NaN)` renders "₹NaN" for a record missing `amount`; no guard (app.js:270).
- **L2** — Re-importing a legacy backup duplicates everything: ids <20 chars get fresh UUIDs each import, defeating dedupe (app.js:1919).
- **L3** — SW operator-precedence footgun in `isSyncOrGoogleApi` (sw.js:54): unparenthesized `||`/`&&`; currently correct by luck, app has no `/api/`. Add parens.
- **L4** — `cache.addAll(STATIC_ASSETS)` is all-or-nothing (sw.js:24): a single missing local asset fails the whole install → no offline. Verify all 8 exist or wrap non-essentials in `allSettled`.
- **L5** — `cleanPath` dead variable (sw.js:59); `apple-touch-icon` link missing (iOS home-screen icon); manifest `scope` absent (add `"./"`).
- **L6** — `?action=add` shortcut only switches to Home (already default) — no field focus/scroll; underwhelming vs its "quickly log" promise (app.js:2261).
- **L7** — `+ Add` (36px) and CLOSE/EDIT chips (32px) below the 44px touch-target minimum (index.html:1470,1481; app.js:1009,1104).
- **L8** — No loading/skeleton state during async DB reads; lists flash blank on first paint.
- **Flag for confirmation** — Budget split is Needs 50 / **Wants 20 / Savings 30** (app.js:1330-1332), inverting the standard 50/30/20. Internally consistent and labels match, but deviates from the named rule — confirm intentional.

---

## Verified correct / good (no action)
- **CSP + SRI**: restrictive CSP scoped to the two pinned CDN URLs; both CDN scripts carry `integrity` + `crossorigin` (index.html:8,26,28). No `eval`/`new Function`/`insertAdjacentHTML`.
- **escapeHTML** applied at all primary user-data sinks (tx notes, subcategory names, borrow notes, recurring name/subcategory).
- **PWA update flow** is sound: `updatefound`→`statechange`→prompt→`skipWaiting`→single `controllerchange` reload; old caches deleted on activate; CACHE_NAME at v5. Manifest meets Lighthouse installability (name, start_url, standalone, 192/512 + maskable icons, theme/bg colors). Manifest shortcut query params **are** handled (app.js:2261-2266).
- **Chart.js lifecycle leak-free**: destroy-before-recreate + destroy-on-tab-leave + render-id guards; `animation:false` throughout.
- **Energy**: no `setInterval`/polling; the one `requestAnimationFrame` is a one-shot viewport throttle. SWR revalidation gated on `navigator.onLine`.
- **Dates**: `getYearMonthString` and transaction date building use local components (no UTC `toISOString` bug); month nav rolls across year boundaries correctly (`new Date(y, m±1, 1)`).
- **Responsiveness**: `min-width:0` flex children, a `@media (max-width:360px)` reflow, and `env(safe-area-inset-*)` notch handling on container/nav/drawers.
- **Import atomicity**: single Dexie `rw` transaction; `JSON.parse` failure caught.
- Edit drawer has a real focus trap + Esc + focus-return (the model to copy for H8).

---

## Recommended fix order
1. **C1, C2, C3** — data-loss/integrity, affect real users today.
2. **H1, H3, H4** — startup/offline robustness (brick-on-CDN-miss class).
3. **H7 + M3** — import enum validation + escape `r.bucket` (together close the stored-XSS path).
4. **H5, H6, H8** — recurring backfill, double-submit guard, drawer a11y.
5. Medium/Low as polish.
