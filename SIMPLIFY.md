# Simplicity pass (2026-12)

Code LOC = `git ls-files '*.ts' '*.tsx' | xargs wc -l` (tests included; HTML fixtures, CSS, config `.mjs`, docs
and lockfile excluded). Decision points = sum of (CCN - 1) over all functions from
`lizard $(git ls-files '*.ts' '*.tsx') --csv`. Same commands before and after.

| Metric                       | Before | After         |
| ---------------------------- | ------ | ------------- |
| Code LOC, all                | 8,087  | 4,329 (1.87x) |
| Code LOC, non-test           | 4,049  | 2,441 (1.66x) |
| Code LOC, tests and helper   | 4,038  | 1,888 (2.14x) |
| Files counted                | 51     | 52            |
| Decision points              | 757    | 406 (1.86x)   |
| Functions over CC 10         | 16     | 0             |
| Tests, CI mode (`OMNI_TAB_RUNTIME=playwright`) | 72 passed, 11 skipped | 72 passed, 8 skipped |
| Tests, live Chrome/CDP mode  | 83 passed | 80 passed  |

**Under 2x overall.** The tests halved; the product code shrank 1.66x. What is left is the frozen
`GET /api/agent` contract (its affordance descriptions are kept word for word), three ways to reach a
Chrome (launch, attach, bind) that the README promises, and cross-OS Chrome discovery. Cutting further
means dropping one of those; the choices are listed under Remaining work with their sizes.

The three fewer tests are the "this file does not import Playwright" checks that sat *inside* the
skipped live suites (attach, bind, ensure). Each file's always-run availability test makes the same
assertion, so the check still runs in both modes. The wmic/tasklist parse cases went with their parsers.

## Abstractions questioned

- `core/agent/index.ts` and `runtime/index.ts` barrels: **deleted** (no importers).
- `ids.ts`, `errors.ts`: **merged** into `util.ts` with the small typed readers (`prop`, `str`, `record`)
  that replace `as` casts on CDP and disk JSON.
- Eight `set*ForTests` hooks spread over five modules: **collapsed** into one `runtime/seams.ts` object and
  `resetSeams()`.
- CDP runtime state (`attached` / `bound` / `debugPort` flag soup, read in six places): **collapsed** into a
  `Mode` discriminated union (`launched | attached | bound`) in `runtime/state.ts`. The on-disk
  `runtime.json` shape is unchanged, so tabs saved by older builds still restore.
- `cdpRuntime.ts` (575 lines): **cut to 213**. `LiveSession` lost `title`/`url`/`bodyText` (one
  `PAGE_TEXT_SOURCE` evaluate replaces them); `release()` is one exhaustive switch on `Mode`.
- `ensure.ts` (344 lines): **cut to 107**. Launch bookkeeping is one `EnsuredChrome` record
  (`httpBase`, `profile`, `pid`, `alive()`, `stop()`); two test getters became `__ensuredChrome()`.
- Windows process listing (wmic, tasklist and PowerShell, with a CSV parser): **collapsed** to PowerShell
  only. Still fails closed (409) when the list cannot be read.
- Affordance metadata (13 hand-written objects): **collapsed** into one `SPECS` table keyed by the frozen ids;
  discovery JSON verified identical (sorted-key dump before and after).
- Invoke dispatcher (one 30-branch function): **collapsed** into a `HANDLERS` table over a `Handler` union
  (`tab: false | true`) plus a `PageAct` union (`navigate | click | type`) with `Target` (`ref | selector`).
- Route handlers: repeated guard/parse/try blocks **collapsed** into `http.ts` `handle()`.
- JSON schemas: **compacted** with one `object(required, fields)` helper; `validateAgainstSchema` split into
  type, enum, field and item checks.
- `surfaceLoop.ts` HTML/script builders: **deleted** (only the loop test used them; the test now serves its
  own small page). The shared ids and text constants stay.
- Playwright runtime: **kept**. The README makes it the CI/test adapter, and CI runs it.
- `guard.ts` three layers (loopback Host, Sec-Fetch-Site/Origin, JSON content type): **kept** as named
  predicates with the same messages.
- Tests: fifteen copies of route-calling, leak-checking, fixture-serving and Chrome-spawning code **collapsed**
  into `src/test/agent.ts`. Every assertion was kept; repeated ones became tables (`it.each`, case lists).

## Complexity hotspots (lizard CCN, before -> after)

| Function                     | Before | After                                   |
| ---------------------------- | ------ | --------------------------------------- |
| `validateAgainstSchema`      | 31     | 3 (+ `fieldErrors`, `itemErrors`)       |
| `invokeAffordance`           | 30     | 8 (`HANDLERS` table, `dispatch` 3)      |
| `resolveTabRuntimeKind`      | 16     | 4 (`forced` 4, `fallback` 5)            |
| `fetchList` (CDP pages)      | 16     | `listPages` 2                           |
| `listWindows`                | 15     | 3                                       |
| `killLaunched`               | 14     | `release` 6, `closeLaunched` 3          |
| `findExistingDebugChrome`    | 14     | `findDebuggableChrome` 4                |
| `resolveAttachHttp`          | 13     | 6                                       |
| `parseWmicCsv`               | 12     | deleted                                 |
| act route `POST`             | 11     | 1                                       |
| `guardAgentRequest`          | 11     | 4                                       |
| `applyPageAct`               | 11     | `actTab` 4                              |
| `findChrome`                 | 11     | 4                                       |
| `isEverydayChromeProcess`    | 11     | 7                                       |
| `__stopEnsuredChrome`        | 11     | 4                                       |
| `dirsForKind`                | 11     | `DIRS` table, `kindsFor` 3              |

## Verified

- `npx tsc --noEmit`: pass, with `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
  `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noImplicitOverride`, `useUnknownInCatchVariables`,
  `noUnusedLocals` and `noUnusedParameters` added.
- `npm run lint`: pass with the limits in `eslint.config.mjs` (complexity 8, depth 3, 50-line functions,
  300-line files, 3 params, the type rules and `no-floating-promises`).
- `OMNI_TAB_RUNTIME=playwright npx vitest run` (CI mode): 72 passed, 8 skipped (baseline 72 passed, 11 skipped).
- `npx vitest run` with `/usr/bin/google-chrome` (live CDP: launch, attach, bind, ensure): 80 passed
  (baseline 83 passed; see the note above the table).
- `npm run build`: pass.
- Discovery affordances and product block: byte-identical sorted JSON dump before and after.
- No stray Chrome processes after the runs.

## Behavior notes

- `tabs.create` that fails to open now disposes the half-made tab and answers 502 (it was a raw 500 and left
  a profile directory behind).
- URL errors read `URL must be http(s)` (was `Only http(s) URLs are allowed`); `Invalid URL` is unchanged.
- `runtime.json` no longer stores `pid`, `lastUrl` or `profileDir` (nothing read them back).
- An unknown `OMNI_TAB_RUNTIME` value under Vitest now resolves to Playwright like an unset one.
- `runtime.targets` and `tabs.bind` read the DevTools list once (no retry loop) when already attached.
- The `/surface` client dropped the dead Citadel `/` and Garden `/garden` links and a duplicate Discover link.
- `.claude/` is in `.gitignore`; the vendored skill was added with `git add -f`.

## Remaining work

- Lint ratchet (size limits only): `**/*.test.ts`, `src/test/**/*.ts`.
- Product choices for the owner: all four were made in round 2 (below).

## Round 2 (2026-12-07, owner approved "Everything listed")

| Metric               | Round 2 start | Round 2 end  | vs. original                 |
| -------------------- | ------------- | ------------ | ---------------------------- |
| Code LOC, all        | 4,335         | 4,167 (-168) | 8,087 -> 4,167 (1.94x)       |
| Code LOC, non-test   | 2,447         | 2,301 (-146) | 4,049 -> 2,301 (1.76x)       |
| Decision points      | 407           | 387          | 757 -> 387 (1.96x)           |
| Tests, CI mode       | 72 passed, 8 skipped | 71 passed, 8 skipped |                   |
| Tests, live Chrome   | 80 passed     | 79 passed    |                              |

(Round 2 starts at 4,335, not 4,329: the follow-up commit `7742f22` added 6 lines.)

- **Deleted `scripts/chrome-debug.ts`** (39 lines), the `chrome:debug` npm script, its README section and the
  "Optional companion" sentence in the `runtime.ensure` description; dropped the `tsx` dev dependency it alone used.
- **Deleted the Windows process listing** (`listWindows`, the PowerShell query, `.exe` and quoted-path parsing).
  On Windows `runtime.ensure` now cannot read the process list and fails closed (409) unless a debuggable Chrome
  is already up; the README says to use `runtime.attach` there. The Windows profile path went with it (unreachable).
- **Deleted Edge and Chromium support**: discovery paths, PATH names, process names, and profile-directory kinds.
  Google Chrome is the only browser (Linux and macOS paths, plus `chrome.exe` for `tabs.create` on Windows).
  `userDataDir.ts` is now one `defaultUserDataDir()` instead of a per-OS, per-browser table.
- **Deleted the affordance list on `/surface`**; the page keeps live tabs, the loop control and the
  `GET /api/agent` link.
- Sweep: inlined the one-caller `resolveEnsureProfile`; no other unused exports.
- Contract: affordance ids, schemas and snapshot shape are unchanged. The `runtime.ensure` description text
  changed (no "Chrome/Chromium/Edge", no `npm run chrome:debug`), and the 503 message now reads
  `No local Chrome found`.
- Tests removed with the features: Windows/Edge/Chromium profile-path cases (one test merged away) and the
  Windows/Edge process fixtures (replaced by Linux Chrome fixtures; the fail-closed test still runs).
- Removed URLs: none. Archive: none needed (each cut is a few files' worth; restore by reverting the round-2 commit).
- Verified: `npm run typecheck`, `npm run lint`, `OMNI_TAB_RUNTIME=playwright npx vitest run` (71 passed, 8 skipped),
  `npx vitest run` with `/usr/bin/google-chrome` (79 passed), `npm run build`.
- Known gap (pre-existing, not fixed): on macOS `ps` prints `/Applications/Google Chrome.app/...` unquoted, so the
  parsed name is `Google` and an open everyday Chrome may go unnoticed by `runtime.ensure`.

## Round 3 (2026-12-08, structure only, no feature removal)

Same counting commands as above.

| Metric               | Round 3 start | Round 3 end  | vs. original                 |
| -------------------- | ------------- | ------------ | ---------------------------- |
| Code LOC, all        | 4,167         | 4,040 (-127) | 8,087 -> 4,040 (**2.00x**)   |
| Code LOC, non-test   | 2,301         | 2,252 (-49)  | 4,049 -> 2,252 (1.80x)       |
| Files counted        | 51            | 45           | 51 -> 45                     |
| Decision points      | 387           | 384          | 757 -> 384 (1.97x)           |
| Functions over CC 10 | 0             | 0            |                              |
| Tests, CI mode       | 71 passed, 8 skipped | 69 passed, 8 skipped |                   |
| Tests, live Chrome   | 79 passed     | 77 passed    |                              |

- **Module merges** (one concept per file, not one file per helper): `targets.ts` into `attach.ts`,
  `userDataDir.ts` into `chrome.ts`, `paths.ts` into `state.ts`, `seams.ts` into `types.ts`. `resetSeams()`
  clears the object instead of naming each hook. `resolve.ts` used its own copy of the in-test predicate; it
  now calls `state.inTest(env)`.
- **Classes to functions**: `CdpSession` and `PlaywrightSession` are functions returning a `LiveSession`.
  Three hand-rolled browser-level CDP connect/send/close blocks in `cdpRuntime.ts` are one `withBrowser`
  helper (it also closes the socket when a send in `newTarget` throws; before, that path leaked it).
- **Twin suites merged**: `attach.live` and `bind.live` started the same user Chrome with identical setup;
  they are `userChrome.live.test.ts` with both tests. `loop.test.ts` joined `contract.test.ts` (same
  runtime-agnostic setup and tab cleanup); its import check (no Playwright, no CDP internals, no
  `agent-fixture`) now runs on the merged file. The four per-file "does not import Playwright" checks are
  one `it.each` over the same four files in `userDataDir.test.ts`. The two fewer tests are the two merged
  import/availability checks; every assertion still runs.
- Verified: `npm run typecheck`, `npm run lint`, `OMNI_TAB_RUNTIME=playwright npx vitest run` (69 passed,
  8 skipped), `npx vitest run` with `/usr/bin/google-chrome` (77 passed, no stray Chrome after), `npm run build`.
- The all-code ratio reaches 2x; product code alone is 1.80x. Going further on product code needs a feature
  cut. Candidates, with non-test sizes: the Playwright CI adapter (`playwrightRuntime.ts`, 72 lines, plus
  the `OMNI_TAB_RUNTIME` resolution in `resolve.ts`; CI would then need Chrome), `tabs.bind` and
  `runtime.targets` (about 60 lines across `attach.ts`, `cdpRuntime.ts`, `invoke.ts`, `affordances.ts`; a
  frozen contract change), and the `/surface` human page (`src/app/surface`, 224 lines).
