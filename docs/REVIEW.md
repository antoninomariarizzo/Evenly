# Architecture and security review — 23 November 2026

Baseline: `b213d90`, initially clean working tree. Seven specialist passes covered documentation, correctness, security, tests, architecture, performance and compatibility. The security agent supplied findings and a Git scan before its final response was interrupted by a usage limit; the primary reviewer continued its findings. No production resource was changed. This report describes repository evidence, not a certification of the deployed application.

## Architecture

Expo Router enters through `src/app/_layout.tsx` and `index.tsx`. `SessionGate` owns Firebase authentication; `Workspace` and focused screens use `useData` for refresh, device state and writes. Firebase JS SDK owns passwords, verification/reset emails and token persistence. The API sends bearer ID tokens; `worker/index.ts` verifies their signature and claims, and `worker/service.ts` checks D1 membership/ownership for operations. Evenly has no password database.

D1 is authoritative. Stable participants are separate from memberships and profiles. Six ordered migrations define the ledger, currency catalog, tombstones, preferences, split metadata and indexes. Parameterized queries and guarded atomic batches preserve authorization, versions, exact shares and idempotency receipts. Money uses integer minor units/bigint, separately per currency.

Account/project-scoped IndexedDB (Web) and SQLite (native) store operational snapshots and immutable queued expense additions/edits/deletions. Revision checks, reconnect/foreground refresh and ordered outbox draining synchronize them. Recovery snapshots are separately validated/checksummed and never grant access. JSON recovery and XLSX expense exports have different contracts; XLSX retains literal text and actual numeric/date cells, four localized columns and the existing two-decimal display format.

The Worker serves `/api/*`; Static Assets serves the SPA. The deployment script validates environment alignment, exports D1, applies migrations and deploys. CI runs checks, not production deployment. Existing Miniflare and browser fixtures complement pure accounting/validation tests; they do not prove live Firebase delivery or provider configuration.

## Confirmed defects and focused fixes

| Priority | Location / current behavior | Failure and evidence | Smallest correction / verification | Compatibility |
| --- | --- | --- | --- | --- |
| P1 | `src/lib/useData.ts`, `commit`: `enqueueExpense` then awaited `loadQueue` | A read failure after durable enqueue reports failed submission; submitting again creates another request ID | Separate committed outcome from subsequent refresh; display warning. Inject post-save read failure and assert one queued operation; durable-write failure must still reject | No persisted changes |
| P2 | `worker/index.ts`, POST body parsing | `request.text()` buffers everything before enforcing 1.5 MB | Read bounded UTF-8 bytes, cancel overflow; test exact boundary, split multibyte characters and early cancellation | Same limit and valid JSON behavior |
| P2 | `worker/service.ts`, `mutate`; HTTP restore preview | `null`, `items:[null]`, `shares:[null]` dereference invalid objects and produce retryable 503 | Validate records before dereference; assert 400/validation failure and unchanged ledger | Valid payloads and original idempotency hashes preserved |
| P2 | `invite_accept`, `restorePreview`, `restore` | A 201st participant or union of current and backup members exceeds the existing snapshot validator limit, breaking subsequent sync | Enforce 200-member result and atomic invitation guard; test capacity, rejoin, concurrent join and restore union rejection | No migration; never truncate existing data |
| P2 | `worker/service.ts`, `account_close` ownership conditions | Deleted spaces still count as owned but cannot be opened/transferred, permanently blocking closure | Ignore tombstoned spaces in precheck and atomic guard; test closure preserves financial history and live ownership still blocks | No deletion or permission weakening for live spaces |
| P2 | `.github/workflows/check.yml`, browser installation | Chromium-only installation cannot run configured WebKit project on a clean runner | Install Chromium and WebKit; run full configured suite | Same browser matrix |
| P2 | `tests/auth.test.ts` | Missing/garbage-token tests never exercise real signature/claim verification | Local signed RS256/JWKS tests, mocking only key transport | No auth bypass or production configuration change |
| P2 | `docs/DEPLOYMENT.md`, README setup | New Firebase client can disagree with configured Worker; unguarded env copy and database creation instructions risk incorrect setup | Explain project/origin alignment, guarded env creation, reuse existing bindings, explicit deployment environment loading | Documentation only |

## Low-risk simplifications

- `useData` exposes unused `backupTime`, `localGroups` and `viewLocal` placeholders: remove after repository-wide consumer search. Preserve `localOnly`, which is used.
- UI/auth screens import `errorText` through synchronization/storage code. Move the unchanged helper to existing `i18n.ts`, without adding a layer.
- Unchanged 30-second refreshes rewrite the index and full snapshot. Skip those writes when no index fetch/new snapshot occurred; retain authorization, validation and latest-cache reread. Test unchanged and changed revisions plus a concurrently newer cache. Repeated I/O is source-confirmed; device latency savings are not measured.
- README/architecture/recovery contradict offline edits, mixed currencies and manual conversion, and retain implementation-history prose. Describe current behavior and link focused operational guides; retain historical verification records as evidence.
- Optional private import tests silently return when fixtures are absent. Explicitly skip them so test totals distinguish execution from unavailable private data.

## Larger changes requiring a separate decision

- **Deferred, history-size limits.** The original finding covered expenses and ordinary repayments. The subsequent change removed ordinary repayment writes and gave manual currency conversions a separate record type. The validator still caps each space at 20,000 expenses and 20,000 conversion adjustments. The server does not consistently enforce those limits on writes, so a space that crosses a cap can become unreadable to the client or recovery tools. Keep the limits in place and revisit them if usage changes. Any eventual check should avoid a full history scan on each write.
- **Dependency remediation:** the audit reports 20 affected packages (8 high, 11 moderate, 1 low). This is an advisory dependency graph, not 20 demonstrated exploitable application vulnerabilities. Findings include tooling chains (Wrangler/Miniflare), unused Firestore dependencies within Firebase, and ExcelJS/Expo transitive dependencies. Several automatic suggestions downgrade Expo/Firebase/ExcelJS across major versions. Do not run force-fix. Review reachable code and compatible patched versions in a separate lockfile change, then rerun platform/build/runtime checks.

## Optional changes not currently justified

Keep the current provider, database, storage boundaries and atomic mutation design. Full-history downloads remain appropriate pending production measurements; no delta-sync layer, generalized cache, new abstraction, dependency removal or broad file splitting is justified by this review. Future additive fields need deliberate API projection/version compatibility because strict snapshot allowlists can reject unknown fields. Observability configuration is absent; choose sampling/privacy/cost settings deliberately before enabling logs/traces. No production logging setting was changed.

## Security scope and limitations

The specialist inspected token handling, server authorization, parameterized input paths, export strings, account namespaces, service-worker cache exclusions, CORS, deployment configuration and CI. It scanned both reachable Git commits / 139 unique blobs for common private-key/token/credential patterns and found no matches; no tracked private environment/export/key paths were found. Gitleaks was unavailable. This limited pattern scan cannot prove absence of secrets. `.env.example` contains placeholders; Cloudflare account/database IDs and Firebase client identifiers are public configuration, not credentials.

Firebase password policy, enumeration protection, brute-force controls, authorized domains and live email delivery require provider verification. Cloudflare token permissions, deployed headers, production migration state, current data sizes, production CPU/D1 analytics, native SQLite execution and real-device behavior remain unverified. Downloaded history cannot be revoked from a device; it remains account-isolated in the application, not encrypted against someone controlling the browser profile. No production deploy, secret rotation or live financial write was performed.

## Verification

Baseline Node 24.22.3: lint and client/Worker typechecks passed; 73 unit/integration tests reported passing (two optional private-data cases did not execute). Web build and Expo dependency compatibility check passed. Worker packaging dry-run passed. The original review verification is recorded below.

The performance specialist reran `READ_PROFILE_LABEL=review npx --no-install vitest run tests/read-profile.test.ts`: passed with real local Miniflare and 1,936 synthetic expenses / 3,872 shares. Baseline rows read: list 11,641; snapshot 7,756; create 29; unchanged list 8. Covering-index assertion passed. These measurements are not improvements produced by this review and exclude HTTP authentication/profile overhead.

### Original review verification

All focused corrections and low-risk simplifications listed above were implemented. Security and documentation reviewers rechecked the changes; the performance reviewer rechecked poll behavior and added the concurrent newer-cache regression. No dependencies, applied migrations, database IDs, environment values, sessions or persisted queue formats changed. The history-cap and dependency-remediation items remain deferred.

Commands ran with Node 24.22.3 and existing installed project dependencies:

| Check | Actual result |
| --- | --- |
| `npm run lint` | Passed, no warnings on the final run |
| `npm run typecheck` | Passed client/shared and Worker checks |
| `npm test` | 16 files passed; **106 tests passed, 2 skipped** (private import fixtures not supplied) |
| `npx --no-install prettier --check` on all changed TS/TSX/JSON files | Passed |
| `git diff --check` | Passed |
| `npx --no-install expo install --check` | Dependencies compatible / up to date |
| `npm run build:web` | Passed, including public offline shell generation |
| `npx --no-install wrangler deploy --dry-run --env="" --outdir .artifacts/worker` | Passed local development Worker packaging; no deployment |
| `npm run test:e2e` | **61 passed, 3 skipped** across the configured projects; performance profiling intentionally runs only in the mobile project |
| `npm audit --json` | Reported **20 affected packages: 8 high, 11 moderate, 1 low**, no critical; not resolved in this change |
| Limited Git secret-pattern scan | No matches in 2 reachable commits / 139 unique blobs; no full secret scanner installed |

Added 35 executed regression cases: 17 signed-token checks, 8 bounded-body/shape checks, 5 real-D1 service cases and 5 hook orchestration cases. The hook harness uses mocked React scheduling and in-memory storage; it does not replace browser IndexedDB or native tests. Existing browser offline/restart/reconnect coverage still passed. No native build or live provider/email/device test ran. No new tooling was installed; Ponytail was not used.

Both baseline and final browser runs logged three `Cannot read properties of undefined (reading 'force')` page errors while their assertions passed. This existing touch-event issue was not isolated or fixed; passing test counts do not imply a clean browser console. Vitest also warned about its future native config loader handling ESM in the current CommonJS configuration; current tests succeeded.

Final synthetic Miniflare profiling passed with list **11,636**, snapshot **7,755**, create **28**, unchanged-list **7** rows read. Small differences from the initial run are not attributed to these changes. The demonstrated optimization is elimination of redundant device index/snapshot writes during unchanged polls, verified by tests; no production timing, CPU, D1-read reduction or battery improvement is claimed.

Official API references consulted: [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/), [Expo documentation index](https://docs.expo.dev/llms.txt), [D1 database/batch API](https://developers.cloudflare.com/d1/worker-api/d1-database/), [Wrangler commands](https://developers.cloudflare.com/workers/wrangler/commands/). Local implementation and executed checks are the evidence for the findings above.
