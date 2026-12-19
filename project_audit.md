# Project audit

## Open Issues

| Priority | Affected files | Problem | Proposed fix | Status |
| --- | --- | --- | --- | --- |
| Low | Regional Kindle notebook parsing | Real regional notebook markup has not been supplied. | Verify the shared single and batch parser against redacted examples from supported regions. | Open. Synthetic German, English and Portuguese cases do not establish live regional coverage. |
| Medium | Notion export recovery | Separate browser installations can still race on the same remote database. Old partial writes may already contain detached notes or duplicate pages. | Validate cross-client reconciliation on a test database before changing existing user pages. | Open. Single-worker writes and ordinary interrupted append retries are covered locally. |
| Low | `docs/tsconfig.json` | Type checking includes generated assets and can fail while Vite replaces them. | Exclude `dist` from TypeScript inputs. | Open. Reproduced TS6053 during concurrent checks. |

## Deferred Issues

- Blog newsletter signup — owner plans to connect both existing forms later. Excluded from active UI work until a subscription service is selected.

- The original brand guide calls for animated ambient shapes and allows glass panels. The current design brief calls for solid surfaces and restrained motion. The canonical guide records both decisions. A product-wide change to the shipped effects is deferred for owner review.

- **Credential-storage isolation** — Following the completed message-authorization checks, the owner requested moving on and returning to the remaining credential/configuration work later on 2026-12-03. Details and compatibility constraints remain in the ignored security report.
- **OAuth callback deferral (historical)** — Deferred on 2026-12-03; superseded by the owner-authorized retirement on 2026-12-05. Application retirement is deployed; provider registration cleanup is pending sign-in.
- **Landing page dark mode** was reverted after a layout regression. The project records that decision and the need for layout testing in `tasks/todo.md` and `tasks/lessons.md`.

## Resolved Issues

### 2026-12-12 — Chrome Web Store deployment workflow

Added `.github/workflows/deploy-chrome-web-store.yml` and `docs/CHROME_WEB_STORE_DEPLOYMENT.md`. Semver tag pushes package `source/chrome`, require a tag matching the Chrome manifest version, exchange the configured Google refresh token for an access token, upload the ZIP, and publish it. Manual runs can upload without publishing. The workflow requires four documented repository secrets and never prints their values.

Validation: workflow YAML parsed successfully, root lint passed, all 73 Jest tests passed, and `git diff --check` passed. A live Web Store upload was not attempted because publisher credentials and the extension ID are repository secrets.

### 2026-12-07 — Chrome extension interface refactor

Replaced the Chrome popup and five-step onboarding styles. The popup groups notebook destinations beneath the export action, places connection status after the active panel and presents review excerpts in a reading layout. Onboarding uses a numbered progress track and moves keyboard focus to the new step heading. Changes are in the Chrome popup and onboarding HTML, CSS and presentation JavaScript.

Chromium rendered the shipped pages with simulated extension APIs. Verified tab switching at 320, 380 and 1280 px and forward/back navigation through the first three setup steps. Review preview uses sample data. Root lint and 73 extension tests passed. Native toolbar sizing, live OAuth and live Notion export remain unverified for this redesign. Cross-browser adoption awaits owner review.

Cleanup removed the unused tour overlay and tooltip, empty spinner graphic and obsolete review animation hooks. The loading overlay still displays progress text, and review actions retain their in-flight guard. Popup tabs and step indicators now use their accessibility attributes for selected styling. After cleanup, root lint and all 73 tests passed. Chromium repeated the three-width panel and onboarding navigation checks.


### 2026-12-07 — Chrome popup fits a narrow viewport

The fixed 380 px body clipped Export actions and the Settings tab at 320 px. A maximum width in `source/chrome/popup.css` lets the existing layout reflow. Chromium checks with simulated extension APIs switched through Export, Review and Settings at 320, 380 and 1280 px. At 320 px all three panels end at 304 px, preserving the 16 px gutter. At wider sizes the body measures 380 px. Root lint and all 73 tests passed. Native toolbar sizing and translated layouts were not exercised. Edge and Firefox rollout awaits owner review.


### 2026-12-07 — Keep alternate highlight markup in batch exports

The batch parser recognized fewer highlight and note selectors than single-book export. A mixed notebook could silently omit passages. Updated `source/{chrome,edge,mozilla}/batchExport.js` to recognize the alternate wrappers, text nodes and colors while preserving direct sibling notes. Added a mixed-layout regression to `tests/authorExtraction.test.js`. The parser reads both layouts in document order and attaches a note only to the immediately preceding highlight. The regression tests share one setup that loads the shipped scripts in manifest order. After cleanup, all 73 extension tests, root lint and the whitespace check passed.


### Approved export, review and bookmark changes

All three packages serialize exports in their background worker. New pages store the validated Amazon product URL in the title text link. Within the exact-title lookup a stored ASIN takes priority, and a legacy page requires a matching known author. Ambiguous titles still stop before a page write. Retries reread stored blocks, keep quotes and notes together in each write, compare existing bookmarks, and revisit the count summary. A manual title change in Notion can still prevent the title lookup from finding the page.

The background owns engagement mutations and serializes claims from popup and alarm. Vault mutations, including daily queue generation and clearing, share a separate queue. Batch export uses the single-book annotation helpers on its fetched document and accepts bookmark-only books. Chapter groups can contain bookmarks without highlights.

Validation used simulated extension and Notion APIs. Worker tests exercise conflicting authors and ASINs, interrupted creation and retry, simultaneous reminder claims and overlapping vault writes. A DOM regression covers a fetched German bookmark. No production data was used.


### 2026-12-06 — Onboarding synchronization and highlight locations

The four onboarding inputs were byte-identical in Chrome, Edge and Firefox. The synchronization script now reads the shipped Chrome files and copies them to the other two packages. The design plan records that choice. Running the script copied all eight destinations successfully.

Removed the document-wide reader position fallback in all three content scripts. A regression check verifies that an annotation retains its own position and that an annotation without location metadata stays blank even when the reader displays a page number. Root lint, all 67 Jest tests and the whitespace check passed. Regional parsing and batch bookmark coverage remain open.

### 2026-12-06 — Stop exports with ambiguous Notion titles

Chrome, Edge and Firefox now query for up to two matching pages and stop the affected book before any page or block write when multiple matches are present. The single-export popup displays the localized reason. Batch export names the skipped book in its toast and continues. Changed the three background handlers, batch popup controllers, locale catalogs and the shared background regression suite.

All 67 root tests and extension lint passed. Mock Notion responses covered two matching pages and a paginated result in each distribution. Both cases made only the lookup request. Live Notion writes and visual toast checks were not performed.

### 2026-12-06 — Export counts follow confirmed outcomes

The background export handler now returns a boolean success flag alongside its existing status message. The batch relay reports a missing reply as a failure. Batch counts and single-export engagement use the flag across Chrome, Edge and Firefox. An already up-to-date book remains a successful check. Updated background.js, contentScript.js, batchExport.js, batchExportUI.js and popup.js in each package, plus the existing export privacy and background tests.

Root lint and all 67 tests passed. Chromium rendered one success and one failure at 390 and 1280 px using the popup markup, styles, batch controller and simulated German replies. Live Notion writes were outside this check.
### 2026-12-06 — Manual onboarding describes the local save

The former Test Connection button simulated a network check with a timer. Each browser package now reuses the localized Save Settings label, writes the validated settings and completion flag together, and opens the popup after success. A failed write shows a localized retry message and keeps the fields editable. Changed onboarding HTML, JavaScript, locale dictionaries and tests/popupBehavior.test.js. Root lint and all 58 tests passed, including simulated write failure and retry in each distribution. The focused English button was inspected in Chromium at 320 and 1280 px.

### 2026-12-06 — Readable popup status indicators

The former color-only indicators now describe the active Kindle notebook and locally saved Notion configuration. Updated popup.html, popup.js and eight locale dictionaries in each browser package. Chromium checks at 390 and 1280 px verified the inactive and active English labels with simulated tab and storage data. All 58 tests and root lint passed.

### 2026-12-06 — Distinguish empty Kindle libraries from failed scans

The batch popup previously reported an empty library after messaging failures. Each browser package now checks the scan response before inspecting the book count. Its existing status region gives a localized retry instruction on failure and an empty result only after a successful scan. Updated batchExportUI.js and the eight locale dictionaries in each package.

Chromium checks at 390 and 1280 px verified empty, missing and malformed responses and restored export controls with simulated extension APIs. Root lint and all 58 tests passed.

### 2026-12-06 — Shareable site navigation

The footer previously changed React state independently of the URL. App.tsx now resolves pages from the URL and uses native links. The shared pagePaths.ts map also drives static HTML entries in vite.config.ts for GitHub Pages. Chromium verified all eight footer destinations, reload, Back, Forward and Home at 390 and 1280 px against the locally served production build under its repository prefix. Docs TypeScript and build checks passed.

### 2026-12-06 — Orange action button contrast

Changed the foreground utility in App.tsx, WelcomePage.tsx and BlogPage.tsx to Jet Black. Solid Kindle Orange button labels now measure 8.13:1 (previously 2.14:1). Chromium confirmed the rendered install colors at 390 and 1280 px in default, hover and focused states. The docs type check and production build passed with the previously recorded Vite warnings.


### 2026-12-05 — Onboarding fits a narrow viewport

At 320 CSS px, the five-step guide kept a 360 px body even after its narrow-screen padding and button rules applied. Chromium showed clipped welcome copy, primary and secondary actions extending past the edge, and a document width of 360 px. Added `max-width: 100%` to the existing body rule in `source/{chrome,edge,mozilla}/onboarding.css`. The guide now fits the available space with 16 px side padding at 320 px and retains its centered 360 px column on desktop. **Status:** resolved in local browser layout checks.

Design documentation for this review is in [the canonical brand guide](knowledge-base/07-design-system/BRAND_GUIDELINES.md) and [the implementation plan](knowledge-base/07-design-system/PLAN.md). Both requested paths were missing. The original `assets/BRAND_GUIDELINES.md` now links to the current guide and retains its historical content.

### 2026-12-05 — Paginated Notion database discovery

`searchNotionDatabases` previously returned only the first `/v1/search` page. It now follows `next_cursor` while `has_more` is true, combines the database results, and reports an invalid paging response if Notion says more results exist but supplies no cursor. Applied consistently to Chrome, Edge and Firefox without changing the consumer response shape.

Validation: added a production-worker integration case that simulates two Notion pages and checks both databases and the second request cursor. `node --test tests/exportBackgroundPrivacy.mjs` passed 612/612 tests across all three browser builds. `npm test -- --runInBand` passed 58/58 tests; `npm run lint` passed with zero warnings/errors. **Status:** locally validated; the response-body deadline was resolved below.

### 2026-12-05 — Bounded Notion response body reads

Notion requests previously returned from `fetchWithTimeout` after headers arrived, leaving later `.json()` and `.text()` reads outside the abort deadline. Added `fetchNotionWithTimeout` in `source/{chrome,edge,mozilla}/background.js`, using the existing timeout callback to consume each response body before the timer is cleared. All Notion API calls now use it; the returned response keeps the existing `ok`, `status`, `text()` and `json()` interface. Added a production-worker regression case that stalls a Notion search body after headers and confirms the request aborts and returns a timeout failure in all three browser builds.

**Validation:** `node --test tests/exportBackgroundPrivacy.mjs` passed 615/615; `npm test -- --runInBand` passed 58/58; `npm run lint` passed with zero warnings/errors; all three background files are identical; `git diff --check` passed. **Status:** resolved and locally validated. Notion network behavior was simulated; no live Notion request was performed.

### 2026-12-05 — Prevented false success from onboarding page sync

`scripts/sync-pages.js` previously warned about missing source/target paths, skipped those operations and still printed “Synchronization complete.” It now checks all four required inputs and all three destination directories before writing anything, aborts with a nonzero exit code when preflight fails, and lets filesystem write errors fail the process. The canonical source remains unresolved: the four same-named onboarding files exist in each browser source but not in `docs/`, so no direction of synchronization was inferred and no files were copied.

Validation: ran `node scripts/sync-pages.js`; it reported all four missing inputs, printed that synchronization was aborted without copying, and exited 1 as expected. No dedicated test was added for this small command-line behavior. **Status:** false-success behavior resolved; canonical path choice remains open above.

### 2026-12-05 — Review of all warning-bearing extension files

Scope: read and compared `background.js`, `batchExportUI.js`, `contentScript.js`, `engagement.js`, `i18n.js`, `onboarding.js`, and `popup.js` across Chrome, Edge and Firefox; traced their manifest/HTML loading and relevant message/storage helpers. Preserved the earlier uncommitted changelog, runtime-metadata and count-locale fixes. No dependencies, commits, pushes or deployment were added during this review.

| Files (all three browser copies) | Verified change and reason |
| --- | --- |
| `background.js` | Count existing notes plus notes in genuinely new highlights. Update the summary only after all existing-page append requests succeed, preventing an immediate failed append from inflating totals. Cache successfully appended highlights in the existing SRS vault. Remove unused imports, a catch binding and an unused bookmark destructuring field. |
| `popup.js` | Clear stale manual-token input after a successful OAuth login and omit an empty token from OAuth settings writes, preserving the worker's credential. Accept canonical hyphenated database UUIDs, reject empty property names, hide stale database choices on disconnect, register the database change listener once, and recognize Brazil's `ler.amazon.com.br`. Prevent repeated review clicks and advance only on a successful background response; keep the card available after failure. Remove unused DOM/state variables. |
| `contentScript.js` | Apply the already-shipped Chrome author selection to Edge and Firefox, which still captured "Your Kindle Notes For:". Remove the unused HTML chapter parser after confirming it had no runtime caller; active DOM chapter/bookmark extraction remains exercised. |
| `i18n.js` | Resolve named Chrome placeholders through the dictionary metadata, retain positional placeholder support, and insert substitution values literally (including `$&`). Remove an unused catch binding. |
| `onboarding.js` | Reject empty/whitespace-only manual credentials and property names before storage writes. Remove unreferenced tooltip/container bindings and the write-only completion flag. The real stored `onboardingCompleted` flag remains in use. |
| `engagement.js`, `eslint.config.mjs` | Preserve the six functions used by the popup. Mark their intended classic-script exports and scope the imported globals to `popup.js`, eliminating false unused warnings without disabling the rule. |
| `batchExportUI.js` | Remove the unused `exportPanel` lookup. Record the cross-file response-contract and cancellation/lifetime concerns for review rather than guessing success from more translated words. |

Tests: converted `tests/authorExtraction.test.js` and `tests/i18n.test.js` from copied implementations to the actual browser scripts. Added `tests/popupBehavior.test.js` for real popup/engagement/onboarding scripts and HTML, covering OAuth credential preservation, manual entry, UUID/property validation, disconnect, Brazil, review failures/double clicks, engagement function availability and onboarding validation. Extended `tests/exportBackgroundPrivacy.mjs` to verify note totals, append-before-summary ordering, rejection behavior and SRS caching. Removed the test solely exercising the deleted, unreachable parser; live DOM export tests remain.

**Validation:** `npm test -- --runInBand`: 58/58 tests in four suites passed, including the production-worker child suite. `npm run lint`: zero errors and zero warnings (previously 75 unused-variable warnings). `npm --prefix oauth-proxy-server test`: 55/55 passed. Docs `lint` (TypeScript) and production `build`: passed; existing Vite warnings about future native config loading and a >500 kB JS chunk remain. `git diff --check`: passed. Real installed-browser OAuth/Notion exports were not performed; regression tests use actual scripts with mocked platform/network boundaries.

**Status:** locally validated. The remaining review items are listed above; deferred security decisions remain in the ignored `docs/security.md`. No claim that this review proves the codebase free of all defects.

### 2026-12-05 — Recognized localized Notion count blocks during updates

The update path in `source/{chrome,edge,mozilla}/background.js` looked only for `Destaque`, while new count blocks use the active extension locale. A later append in another locale could leave the displayed count stale. Replaced that check with an anchored match for the count labels used by the eight shipped locales, and removed the obsolete language-neutral comment. `tests/exportBackgroundPrivacy.mjs` now loads each shipped locale's real count message and verifies that an existing page receives a count-block PATCH in all three browser builds. The production-worker suite passes 603/603 tests, including 24 locale cases. **Status:** validated locally; not deployed. Existing count arithmetic outside this recognition issue was not changed.

### 2026-12-05 — Repaired changelog page and proxy runtime metadata

`docs/src/components/ChangelogPage.tsx` declared `text` twice in one block, stopping TypeScript and the site build; its section split also missed every release heading in `CHANGELOG.md`. Removed the duplicate declaration and split at actual release headings. The real parser now returns all six releases, from v1.9.3 through v1.7.0. Docs lint and build pass. `oauth-proxy-server/package.json`, `package-lock.json`, and `README.md` now state Node >=18, matching the installed Express 5 engine requirement and native fetch usage. Proxy tests pass 55/55; root tests pass 23/23; root lint has 0 errors and 75 existing warnings. Root, docs, and proxy npm audits each report zero vulnerabilities. **Status:** validated locally; not deployed.

### 2026-12-05 — Unified the patched minimatch override

Dependabot reported a vulnerable Jest transitive `minimatch` on the default branch. The open PR already pinned Jest's path to 11.0.10, but a fresh audit found two ESLint copies at 11.0.8 affected by a separate low-severity advisory. Replaced the narrow `test-exclude` override with a root `minimatch: 11.0.10` override in `package.json` and regenerated `package-lock.json`. All installed copies now resolve to 11.0.10; Jest remains 30.5.2. Root `npm audit` reports zero vulnerabilities, 23 tests pass, and lint reports zero errors and 75 existing warnings. **Status:** validated locally; PR checks and default-branch Dependabot status depend on publishing and merging this commit.

### 2026-12-05 — Added a process-level OAuth token rate limit

CodeQL flagged the token exchange because the existing Vercel Firewall rate limit is invisible to source analysis. With the owner's dependency approval, `oauth-proxy-server/server.js` now applies `express-rate-limit` before JSON parsing on POST `/oauth/token`, allowing 100 requests per IP per minute per process. `oauth-proxy-server/package.json` and `package-lock.json` add the dependency; `health-check.js` covers HTTP 429, spoofed forwarding headers, health and preflight; `README.md` explains the two layers and serverless limitation. Proxy tests passed 55/55, root tests 23/23, proxy npm audit found zero vulnerabilities, and `git diff --check` passed. **Status:** local fix validated; CodeQL and production deployment have not yet been rerun. The existing Vercel Firewall rule remains the shared ingress control.

### 2026-12-05 — Retired unused OAuth callback in production

Replaced dynamic code forwarding with a fixed plain-text HTTP 410 response and removed the callback URL from the token-exchange allowlist. Removed unused callback-only escaping helpers and updated existing tests/setup documentation. Deployment `dpl_5f2YD4obga1MTNXPf8UHWa5fESUA` is READY on the existing production domain. All 54 proxy and 23 extension tests passed; ten live retirement/compatibility checks passed. Lint retains 75 existing warnings; docs build/types retain the existing duplicate declaration failure. Notion registration cleanup is pending account sign-in; real extension login was not exercised. No commits or pushes.

### 2026-12-05 — Exact OAuth redirect validation (local)

The proxy now requires an exact match to one of the three redirects confirmed by the owner, before contacting Notion. Reused the existing request validation and generic error response. Updated the proxy source, existing endpoint suite and README. The three accepted URLs round-trip unchanged; twelve unregistered/altered variants are rejected. Manual linking and callback delivery behavior are unchanged. No dependencies, commits, pushes or deployment were introduced. The broader login-binding issue remains open; details are in the ignored security report.

### 2026-12-04 — Deployed validated proxy fixes

Deployed the isolated, tested proxy source to the existing Vercel production project, using its Express/Node 24 configuration. Deployment `dpl_4Aj1zapP37etX4SgJW5ZRv3vmtVC` is READY on the existing domain. All 44 local proxy tests passed; eight public smoke requests verified health, validation, callback errors and cache headers. Malformed JSON now returns 400 rather than 500. No extension source, edge controls or manual linking changed. Real grant exchange/timeout and historical logs remain unverified; deferred security work remains open. No commits or pushes. Details and onboarding limitations are in the ignored report.

### 2026-12-04 — Published OAuth cache protection

With explicit owner approval, published the scoped Vercel response-header rule. Seven live OAuth response cases now carry no-store/no-cache headers; health and preflight access are preserved. No runtime code, dependency, manual linking or authentication interface changed. The prepared eight-request production check passed; existing local test results above/below remain applicable. Successful real-token responses and deployed logs were not inspected. The remaining proxy deployment differences are still open. Details and baseline evidence remain in the ignored security report.

### 2026-12-04 — Published and verified OAuth rate limiting

Published the owner-approved Vercel Firewall rule for token exchanges: 20 POST attempts per IP per 60-second fixed window, with HTTP 429 after the limit. Both token-path forms share the same IP allowance. This deployment control adds no dependencies and changes no extension, manual database-linking or proxy runtime code. The proxy README now describes the published rule and actual verification limits.

Production checks observed the first denial on request 21, denied all tested path/case/query variants and spoofed client headers, preserved health/preflight access and restored access after the window reset. **Status:** the selected rate-limit control is resolved for the tested Vercel production endpoint. This does not resolve OAuth client binding or deferred security findings. Verification used one source IP/edge region and no real Notion grants; Vercel's traffic chart failed to load.

### 2026-12-03 — Documentation examples confirmed as non-credentials

The owner confirmed that the example literals in `README.MD` and `gitbook/getting-started/getting-started.md` are not valid tokens and may be excluded from security findings/scans. The earlier one-line placeholder substitutions were documentation cleanup, not a security fix. **Status:** false positive closed; no revocation, rotation, or provenance check is required for this example. Historical validation entries below are preserved as a record of the earlier assessment.

**Future security scans:** exclude only the exact matched value with SHA-256 `82ed3a9aad4e63b2d1dcb5aee35ade934563f79e65f109909674c57106fdf3ea`, including its historical copies. Do not exclude entire files, token prefixes, or other example strings. This owner-confirmed exception also appears in the ignored security report and the local scan utility used in this session.

### 2026-12-03 — Bounded upstream OAuth exchanges

The proxy's Notion exchange had no deadline for either response headers or the token body. `oauth-proxy-server/server.js` now aborts both stages after eight seconds and returns a generic HTTP 504 response, preserving OAuth cache protection. Its timer is always cleared. The existing health-check suite exercises stalled headers/body and cleanup on success/failure, and the proxy README documents the behavior. **Status:** the upstream-wait task is resolved locally; the broader authentication and rate-limit work remains open in the ignored security report.

### 2026-12-03 — Authorized background messages by caller context

The background listener previously dispatched UI-only actions without authenticating the sender's context. `source/{chrome,edge,mozilla}/background.js` now checks the extension ID, document URL and frame before dispatch. UI actions require the packaged popup or onboarding page; export actions reuse the validated Kindle notebook sender checks. Malformed, unknown and unauthorized messages are rejected before side effects. `tests/exportBackgroundPrivacy.mjs` verifies the shipped handlers across all three browser distributions. **Status:** the message-authorization task is resolved locally. Credential persistence and direct storage access remain open in the ignored security report; this change does not claim storage isolation.

### 2026-12-03 — Bounded notebook fetches through response consumption

The batch producer's 15-second timeout previously left its background request running. As part of the Amazon request validation task, `source/{chrome,edge,mozilla}/background.js` now uses the existing abortable fetch helper with a ten-second deadline covering both headers and HTML consumption. Oversized HTML streams are cancelled at the 32 MiB bound. The batch message interface and producer are unchanged. The existing `tests/exportBackgroundPrivacy.mjs` exercises actual workers and verifies aborted requests at both stages, including all three browser distributions. **Status:** resolved locally. The associated security assessment remains in the ignored `docs/security.md` report.

### 2026-12-02 — Removed the Notion token diagnostic

The `sendToNotion` handler passed the stored token to the console when the database ID was missing. Removed that log call from `source/chrome/background.js`, `source/edge/background.js` and `source/mozilla/background.js`. Each handler still returns the localized missing-settings error and stops the export.

### 2026-12-02 — OAuth callback embeds query values safely in its inline script

The optional callback writes `code` and `state` into JavaScript strings in an HTML response. The helper escaped JavaScript quotes and backslashes but left literal less-than characters in the HTML. The HTML parser processes script boundaries before JavaScript parses the strings.

- `oauth-proxy-server/server.js` now encodes each less-than character as a JavaScript Unicode escape after escaping existing backslashes. The callback recipient receives the original strings.
- `oauth-proxy-server/health-check.js` exercises the local callback with angle brackets, a quote, and a backslash. It checks the returned script and captures the message sent to a test opener. The existing health check runs against the same proxy process.
- **Status:** Resolved for the callback encoding issue. Recipient-origin validation is tracked separately above.

## Validation

### 2026-12-07 — Batch highlight markup

- `npm test -- --runInBand tests/authorExtraction.test.js` reproduced the omission in all three distributions before the fix. All nine focused cases passed afterward.
- `npm test -- --runInBand` passed all 73 tests. `npm run lint` passed. `npm --prefix oauth-proxy-server test` passed all 55 tests.
- `npm --prefix docs run build` succeeded with existing Vite warnings. `npm --prefix docs run lint` initially failed while Vite replaced a generated chunk and passed after the build finished.
- `git diff --check` passed. Extension behavior was exercised with DOM fixtures. Live Kindle-to-Notion export was not exercised.


### 2026-12-05 — UI/UX audit and onboarding reflow

- Opened the local landing page, welcome guide, three comparison pages, blog list and article, changelog, privacy policy and terms in Chromium at 1280 and 390 px. Compared desktop and mobile screenshots. Reviewed the popup’s Export, Review and Settings tabs, manual configuration, disconnected and empty review states, and the empty library scan using simulated browser data.
- Rendered each package’s shipped English onboarding page in Chromium at 320, 360, 390 and 1280 px, with extension APIs simulated. Checked all five steps plus the database picker, forward keyboard activation and Back navigation. All 72 layout checks passed. At 320 px the document measured 320 px and the visible headings, text, fields and actions stayed inside it. At 1280 px the body measured 360 px. Compared the welcome and settings screenshots and verified visible keyboard focus on Get Started. Its resting white-on-Jet-Black label measured 17.40:1.
- `npm test -- --runInBand` passed all 58 tests. `npm run lint` and `npm --prefix docs run lint` (TypeScript) passed. `npm --prefix docs run build` passed with the previously recorded Vite config-loader and bundle-size warnings. Native Firefox/Edge popup sizing, physical devices and live Notion authorization were outside the browser simulation.

### 2026-12-04 — Production response-header follow-up pending sign-in

- Revalidated the selected deployment gap with eight bounded, credential-free production requests. The existing local middleware remains covered by the passing proxy suite. The private report contains the route/header evidence and proposed scoped Vercel configuration.
- Vercel's dashboard opened at its sign-in page. No production configuration, runtime source or dependencies changed. The browser was left ready for the owner to sign in; the selected production task remains open.
- `npm test -- --runInBand`: 3 suites / 23 tests passed, including the worker-suite wrapper. `npm --prefix oauth-proxy-server test`: 44 tests passed. `npm run lint`: 0 errors / 75 existing warnings.
- `npm --prefix docs run lint` and `npm --prefix docs run build` both failed on the previously recorded duplicate `text` declaration in `ChangelogPage.tsx`. No unrelated repair was made.
- All three dependency audits reported 0 known vulnerabilities. Repeated the current/history credential scan with the exact owner-confirmed example exclusion; no new provider-signature finding appeared. `git diff --check` passed, and the security report remains ignored and untracked. No Git commits or pushes were made.

This first audit entry covers the working tree at `27ca35a` on 2026-12-02. The review included the three browser distributions, locale and manifest differences, export and review storage paths, OAuth proxy, docs, maintenance scripts, tests, dependencies and CI. Earlier project decisions and change records are in `tasks/` and `CHANGELOG.md`. The dependency manifest and lockfile edits already present at the start were included in the checks.

| Command or check | Observed result |
| --- | --- |
| `npm --prefix oauth-proxy-server test` | Original health check passed. The new callback assertion failed against the original encoder. After the fix, both endpoint checks and their parent test passed. |
| `npm test -- --runInBand` | Both extension suites passed, 7 tests total. |
| `npm run lint` | Passed with 0 errors and 75 warnings in the extension sources. |
| `npm --prefix docs run lint` | Failed before and after the fix. TypeScript reported TS2451 on lines 60 and 61 of `ChangelogPage.tsx`. |
| `npm --prefix docs run build` | Failed before and after the fix on the same duplicate declaration. |
| `npm audit` at the root, in `docs/` and in `oauth-proxy-server/` | All three reported 0 known vulnerabilities with the current lockfiles. |
| `git diff --check` | Passed. |

The repository declares no browser end-to-end test command. The callback checks use a local proxy and a test opener. A live Notion sign-in was outside this run.

### 2026-12-02 — Token diagnostic follow-up

- A local `node --input-type=module` check loaded each distribution's background module with mocked browser APIs and captured console output. Before the edit, all three logged a test token when the database ID was missing. Afterward all nine cases passed (missing token, missing database ID, or both across three distributions). Each returned `bgErrorMissingTokenOrDb`.
- `npm test -- --runInBand` passed all 7 extension tests. `npm --prefix oauth-proxy-server test` passed both endpoint checks. `npm run lint` finished with 0 errors and 75 existing warnings. `git diff --check` passed.
- `npm --prefix docs run build` and `npm --prefix docs run lint` still failed on the duplicate `text` declaration in `ChangelogPage.tsx`.

### 2026-12-03 — Amazon request validation and timeout checks

- `node --test tests/exportBackgroundPrivacy.mjs` passed all 255 tests (252 cases and 3 parents). It covers region/sender/destination validation, redirect settings, response limits, streaming text, deadlines, and the prior export/privacy checks.
- `npm test -- --runInBand` passed 23 tests across 3 suites, including the wrapper for that background suite. The proxy suite passed all 38 tests. ESLint passed with 0 errors and 75 existing warnings. `git diff --check` passed.
- The docs build and TypeScript check still fail on the pre-existing duplicate declaration. Root, docs, and proxy dependency audits each reported 0 known vulnerabilities.
- Tests used simulated browser/provider APIs. No live browser end-to-end flow or deployed package was verified. The task introduced no dependencies, commits, or pushes.

### 2026-12-03 — Background-message authorization checks

- The expanded production-worker suite reported 303 passing and 276 failing tests before the edit, then passed all 579 tests afterward (576 cases and 3 parents). Denial cases assert no storage, network, OAuth or vault side effects. Permitted login, discovery, review and export operations still pass.
- `npm test -- --runInBand` passed 23 tests across 3 suites, including the background-suite wrapper. Proxy tests passed all 38 tests. ESLint reported 0 errors and 75 existing warnings. `git diff --check` passed.
- Docs build/type checking still fail on the pre-existing duplicate declaration. All three dependency audits returned 0 known vulnerabilities. Tests use simulated browser/provider APIs, with no installed-browser or deployment verification.
- No dependencies, commits, pushes or storage migrations were introduced. Remaining credential isolation is a separate task.

### 2026-12-03 — OAuth deadline checks

- Before the source fix, the proxy suite reported 37 passing and 7 failing tests (six new cases and their parent). After the fix, all 44 tests passed. Timeout responses are generic, and successful exchanges preserve their result fields.
- Extension checks passed all 23 Jest tests, including the 579-test background suite wrapper. ESLint reported 0 errors and 75 existing warnings; `git diff --check` passed.
- Docs build/type checking still fail on the existing duplicate declaration. All three dependency audits reported 0 known vulnerabilities. Tests use synthetic local provider behavior; no live OAuth flow or deployed proxy was verified.
- No dependencies, Git commits, pushes, or unrelated code fixes were introduced.

### 2026-12-03 — Public-guide example checks

- The targeted check failed before replacement (one token-shaped example in each guide) and passed afterward (one explicit placeholder each, no token-shaped example). The broader credential-pattern scan found no current provider-signature candidate requiring review; the previously documented candidate still exists in Git history.
- All 23 Jest tests passed, including the 579-test background-suite wrapper. The proxy's 44 tests passed. Lint reported 0 errors and 75 existing warnings. `git diff --check` passed, and the guide diff is one replacement line per file.
- Docs build and type checking still fail on the existing duplicate declaration. No new tests, dependencies, code behavior changes, commits, pushes or credential rotations were introduced.

### 2026-12-03 — Owner-confirmed scan exclusion

- Closed the README example assessment as a false positive following the owner's confirmation that those literals are not valid tokens. The exact SHA-256 exclusion above applies to future scans of current files and history; no file-wide or prefix-wide exclusion is allowed.
- The session-local scan utility was updated and rerun across 144 current text files and 854 historical blobs. A focused validation passed: the confirmed example is suppressed, while a different synthetic candidate remains detectable. `git diff --check` passed.
- No application source changed, so application tests were not rerun for this correction. The next selected security task is OAuth rate limiting, pending confirmation of the proxy deployment topology. No commits or pushes were made.

### 2026-12-03 — Vercel deployment controls prepared

- The owner confirmed Vercel production and retained manual token/database linking as a requirement. Prepared exact Firewall settings, deployment verification and rollback in `oauth-proxy-server/README.md`; recorded details and limitations in the ignored security report. Manual setup and direct Notion requests remain unchanged.
- `npm test -- --runInBand` passed all 23 tests in 3 suites, including the 579-test background-suite wrapper. Proxy tests passed all 44 tests. A one-off check against the actual local proxy verified four token-route variants, extension preflight and health behavior with synthetic credentials and no upstream requests.
- ESLint passed with 0 errors and 75 existing warnings. Docs build and type checking still fail on the existing duplicate `text` declaration. Root, docs and proxy dependency audits each reported 0 known vulnerabilities. The credential-pattern scan found no new provider-signature candidate; the owner-confirmed example exclusion remains in effect. `git diff --check` passed.
- **Status: prepared, awaiting approval and authenticated project access; not resolved.** The proposed production change can temporarily block OAuth sign-ins for a shared IP and requires approval under the owner's medium-risk-change rule. No production rule or live browser flow was verified. No application code, dependencies, Git commits or pushes changed in this step. Next: approve, apply and validate this same deployment control.

### 2026-12-04 — Production rate-limit approval recorded

- The owner approved the documented Vercel rate-limit rule and production verification. No further approval is needed for that same change.
- No Vercel service credential or linked project metadata is configured locally. The browser control interface initially failed to load its requirements; the desktop keyboard fallback successfully opened Vercel and reached its sign-in screen. Left that tab open for user-controlled sign-in. No credentials were entered or requested in chat.
- **Status: approved, awaiting sign-in; not resolved.** No Firewall configuration was changed and no live enforcement checks ran. Manual database linking remains unchanged. Next: after sign-in, inspect existing project rules, apply the approved rule and verify it.
- Only documentation/status changed in this step; application tests were not rerun. The preceding validation results remain historical. `git diff --check` passed; no dependencies, commits or pushes were introduced.

### 2026-12-04 — Production rate-limit validation

- After user-controlled sign-in, confirmed the target Vercel project and production hostname. The project had no custom rules or system bypass rules. Added only the approved rule, reviewed the single staged change and published it. Reopened its saved settings and verified POST, both paths, Fixed Window, 60 seconds, 20 requests, IP Address only and HTTP 429.
- Live verification used empty JSON objects without credentials or valid grants. The main run recorded 20 HTTP 400 responses followed by HTTP 429 on attempt 21; four route variants and one spoofed-header request then also returned 429. Health remained HTTP 200 and extension preflight HTTP 204. A request after the reset returned HTTP 400. Detailed evidence remains in the ignored report and `/tmp/kindle-vercel-rate-verification.json`.
- `npm test -- --runInBand` passed 23 tests in 3 suites, including the 579-test worker-suite wrapper. Proxy tests passed all 44 tests. ESLint passed with 0 errors and 75 existing warnings. Docs build/type checking still fail on the existing duplicate `text` declaration.
- No live OAuth grant exchange, installed-browser manual export, second source IP or second edge region was tested. The traffic chart displayed `Error loading data`; direct HTTP evidence establishes the tested enforcement. Earlier local proxy fixes still require separate production deployment review.
- No dependencies, application source changes, Git commits or pushes were introduced. Only the approved Vercel rule and the existing README/audit documents changed in this execution. The next recommended task is deploying the already-reviewed proxy fixes and verifying their production behavior.
- Root, docs and proxy dependency audits each reported 0 known vulnerabilities. The credential scan rechecked 144 current text files and 854 historical blobs; no new provider-signature finding appeared and the exact owner-confirmed example exclusion remains in effect. `git diff --check` passed; the private security report remains ignored and untracked.

### 2026-12-05 — Redirect allowlist validation

- Before the source fix: 46 proxy tests passed, 13 failed (12 rejection cases and their parent).
- After the fix: all 59 proxy tests passed; all 23 extension tests in 3 suites passed.
- Lint: 0 errors and 75 existing warnings. Docs type check and build retain the pre-existing duplicate `text` declaration failure.
- Diff whitespace checks passed; private report remains ignored. Production verification is pending deployment of this new change.

### 2026-12-05 — Redirect allowlist production deployment

Published the owner-approved allowlist as deployment `dpl_8K5Dt2Svqa9mpHM2cRfpKRVjj6fz` on the existing Vercel production domain. Re-ran all 59 local proxy tests successfully. Eight public smoke checks and twelve unregistered-redirect rejection checks passed; accepted-redirect exchanges remain verified with the synthetic provider only. This supersedes the earlier pending deployment status. No commits or pushes. Other open/deferred findings remain unchanged.

### 2026-12-05 — Started deeper OAuth binding investigation

Reviewed the actual client/server flow and official provider documentation; three synthetic-provider diagnostic cases reproduce exchanges without a server login transaction, including unrelated extension Origins. Diagnostic suite: 57/57 passed. Provider-enforced PKCE capability is unconfirmed in reviewed Notion docs; no unverified PKCE implementation or new architecture was introduced. The ignored report records threat prerequisites, ineffective shortcuts, test requirements, compatibility risks and a per-attempt state observation. Callback retirement and client binding are distinct tasks. The owner explicitly requested continuing to the next investigation in this execution.

### 2026-12-05 — Vercel deployment automation prepared

- Refactored `oauth-proxy-server/server.js` to export the Express app for Vercel while retaining the local start command and configuration validation. Updated the health-check harness to call the explicit server starter.
- Added `oauth-proxy-server/vercel.json`, `.github/workflows/deploy-vercel.yml`, and `docs/VERCEL_DEPLOYMENT.md`. The workflow runs on proxy changes pushed to `main`, runs proxy tests, then builds and deploys production through the Vercel CLI.
- Notion credentials are intentionally excluded from source and GitHub. Production variables must be entered in Vercel; only Vercel project identifiers and deployment token are GitHub Actions secrets.
- Validation: proxy tests passed 55/55; root Jest tests passed 73/73; Vercel JSON parsed successfully; `git diff --check` passed. No live Vercel deployment was performed because no project credentials were supplied.
- **Status: automation prepared, awaiting Vercel project secrets and user-controlled production configuration.**
