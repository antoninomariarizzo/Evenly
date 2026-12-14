# D1 read investigation — 22 November 2026

D1 `rows_read` counts rows scanned, not rows returned. An aggregate returning one balance may read thousands of expense/share rows. Index lookups and writes that read existing data also contribute. Official reference: https://developers.cloudflare.com/d1/platform/pricing/ and https://developers.cloudflare.com/d1/best-practices/use-indexes/ . The Workers Free allowance is 5,000,000 rows read per day, resetting at 00:00 UTC; dashboard/CLI queries also consume reads.

## Findings

The baseline browser trace showed `/groups` + `/me` on initial load, again alongside a full snapshot when opening a space, and again with a full snapshot on reconnect. This verified repeated unconditional fetching, not two simultaneous identical snapshot requests on every open. The existing 30-second timer checked revisions; it was not an unconditional full-history loop. Each queued addition separately downloaded a full snapshot, followed by another full refresh after draining. Ordinary backend mutations also loaded the entire ledger and ran a whole-history share-total guard.

Changes preserve D1 and the existing revision-based architecture:

- Cache-first navigation and a coalesced refresh fetch a lightweight authorized revision before downloading previously downloaded spaces. Initial list/profile loading is shared; profile reads are cached until profile updates.
- `/groups?known=...` skips financial aggregates for unchanged revision/instance pairs. Membership and tombstones are still checked on every list request, so cached knowledge cannot grant access.
- Outbox drains batch ordered operations, then download once per affected space. The subsequent refresh sees the stored revision and does not download history again unless it changed.
- Ordinary mutations load only their target expense/repayment plus membership metadata; full-ledger operations such as restore/conversion still read the full ledger. Atomic membership, revision, record-version, idempotency and exact-share guards remain. Share-total validation for a single expense checks only that expense.
- Migration 0006 adds covering indexes for payer/share/repayment aggregation and target-expense share reads, plus nullable saved split-method metadata. `EXPLAIN QUERY PLAN` confirms `shares_expense_detail` is used as a covering index for target-expense share reads. Unauthorized snapshot reads are rejected before scanning financial history.

## Measured local D1 scans

Service-method counters from real Miniflare D1 `meta.rows_read` (excluding the API route’s separate profile lookup/authentication), synthetic two-member space with 1,936 expenses and 3,872 shares (no production descriptions/data). The unchanged-list check follows one addition (1,937 expenses).

| Operation | Before | After |
| --- | ---: | ---: |
| Initial list with balances | 13,568 | 11,636 |
| Full space snapshot | 11,623 | 7,755 |
| Create one expense (backend operation) | 21,320 | 28 |
| List with known unchanged revision/instance | 13,575 | 7 |

The last comparison is unconditional old aggregation versus the new conditional request. Fresh history still costs proportionally to its size; initial downloads and changed-space aggregates are not free. `tests/read-profile.test.ts` reproduces current counts and enforces bounds for mutation and unchanged-list reads. Private `.artifacts/d1-reads-{baseline,current}.json` contains per-query counters. These are local measurements, not production analytics or a guarantee about daily usage. Full-history downloads after actual changes remain a future optimization if measured production usage warrants delta synchronization. No new provider or architecture rewrite was introduced.

## Split-method compatibility

`expenses.split_method` is nullable `equal` / `custom` metadata, included in snapshots and backup/restore. New expenses default to equal and save an explicit method. Rounded equal shares are never used to infer custom splitting. Older rows remain NULL because their method cannot be reconstructed reliably. The editor explicitly explains this legacy case and preserves the original amounts using custom mode; an unchanged save keeps NULL, while choosing a method records it. Older backups without the field remain valid.

## Browser request trace

The same synthetic 1,936-expense scenario under Chromium mobile emulation and 4× CPU throttling made 8 API calls before versus 5 after across sign-in/list, opening a space, entering an expense form and reconnecting. The new sequence is `/groups`, `/me`, one space snapshot, then `/groups` + `/revision` on reconnect. There is no second full snapshot. The multi-space offline browser test also asserts exactly one initial snapshot and one post-drain snapshot per changed space.

Single-run timings (before → after): initial sign-in/list 2,049 → 1,961 ms; space open 334 → 359 ms; opening/filling expense form 340 → 347 ms. These small differences are not evidence of faster interactions; the demonstrated improvements are fewer requests and scanned rows. No real Android/iOS phone was available, and this local synthetic run does not reproduce production network conditions or prove that every reported freeze is resolved.
