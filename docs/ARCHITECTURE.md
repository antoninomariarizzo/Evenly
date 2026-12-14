# Evenly: small, occasionally used personal ledger

Expo SDK 58 provides the shared UI, money utilities and financial forms. Expo Router in `src/app/` handles routes and query-based group/tab/dialog navigation. A Cloudflare Worker serves the API and Workers Static Assets serves the Web export. D1 is the authoritative relational database. There are no WebSockets, queues, scheduled jobs, R2 buckets or separate application servers.

Firebase Authentication (Spark) supplies email/password registration, verification, login, persistent sessions and reset emails. The Firebase JS SDK supports Web/iOS/Android; the Worker uses `jose` to check Firebase RS256 ID tokens against Google's published keys, including issuer, audience, expiry, issued-at/auth-time and verified email. Native persistence is app-private AsyncStorage via the SDK's React Native adapter; Web uses IndexedDB/local persistence. Passwords are never stored by Evenly. Firebase owns password cryptography, reset codes and refresh-token handling. Default hosted email-action pages work in mobile and desktop browsers; return to the app and sign in after reset. No custom SMTP service or Firebase database is required.

An existing ID token can remain valid until expiry after provider-side logout/revocation (normally up to one hour); group authorization is rechecked in D1 on every request, so membership removal takes effect immediately independently of token lifetime. The account-close backend operation also tombstones the app identity; provider-account deletion is a separate administrative action. Account deletion must never delete ledger rows.

## Relational schema

`profiles` maps a provider subject to an application UUID; `groups` has a default currency, owner participant, revision and creation time. `participants` holds stable per-group UUIDs, minimal historical labels and nullable profile links. `memberships` stores active status and owner/member role separately. A unique group/profile link prevents duplicate identities on verified rejoin. Provider subjects or names from backups never grant access.

`expenses` and `expense_shares` reference participant IDs with composite group foreign keys. `conversion_adjustments` references both participants and the creator within the same group. Positive amounts are integer minor units, capped at 10^12 per record. SQLite integer checks, supported-currency checks, foreign keys and a transaction-end totals guard supplement backend validation. Categories are retained from the supplied Splitwise export; they do not add a categorization subsystem. Balances are derived independently per currency using bigint utilities, never stored as authoritative balances. There are no automatic exchange-rate feeds or implicit cross-currency netting. Manual conversions require confirmation by an active member and use manually entered rational rates and two linked conversion adjustments per debtor–creditor pair. Existing record currencies are immutable; new records may use any supported currency. Migration 0002 preserves all financial rows while replacing the single-currency foreign keys.

`invitations` holds random, reusable, revocable seven-day links; owners alone manage them. Removing a member revokes all outstanding group links. The owner can issue a fresh link for an authorized rejoin. `write_requests` stores per-account request IDs, payload hashes and committed results. `app_meta` holds the database instance ID. `mutation_guards` contains only ephemeral rows within atomic batches. `recovery_points` stores the latest three pre-restore group snapshots.

## Authorization and removal

Active members read their group and add ordinary financial records. Creator or owner edits/deletes records. Ordinary new expenses—including backdated ones—must have only active payers and participants. Owners alone can enable the separate historical-correction option for existing expenses. Removing a member preserves all participants, shares, conversion adjustments and balances, revokes API access, and excludes them from ordinary selections. Owners transfer ownership before removing themselves; the MVP has exactly one owner.

Invitations reactivate a verified returning account's existing participant UUID. A deleted account leaves detached historical participants; a new account with the same name/email is not automatically merged. Any administrative identity relinking requires independent proof and a reviewed migration. Credentials, invitation tokens and account/provider identifiers are excluded from device backups.

## Atomicity and consistency

D1 primary reads are used directly; no read replication is enabled or required. Full snapshots use one read batch. D1 documents `batch()` as transactional and rolls the complete batch back on a statement failure. The server plans a mutation from a snapshot, then puts a CHECK-based authorization/revision guard **inside** the write batch, followed by financial writes, total validation, revision increment and idempotency receipt. No PostgreSQL RPCs, explicit BEGIN, row locks or interactive transactions are assumed.

Any concurrent membership change invalidates the group revision used by a financial write. If the write commits first it becomes preserved history; if removal commits first the write fails completely. Record versions reject stale forms, including forms opened before a restore. Concurrent identical request IDs return the stored result; different payloads with the same ID fail. Unknown transport failures retain the same client request ID. Backup failures are handled separately from server-commit success.

Refresh follows writes and foreground/reconnect events. Only an open, focused group polls every 30 seconds, reading the indexed revision/instance ID first; full history is fetched only when needed. Manual refresh remains available. Durable offline expense creation, editing and deletion are supported for previously downloaded spaces. Administrative writes remain online-only. See [OFFLINE.md](OFFLINE.md).

## Device recovery

Native SQLite and Web IndexedDB store three complete validated JSON recovery versions per account/project/group plus one pinned apparent-reset point. Format version, synchronization timestamp, server revision, instance ID, participants, currency and complete financial records are included with SHA-256 over canonical JSON. Counts and financial consistency are checked before saving. Errors, missing groups, authorization failures, truncation and invalid totals do not replace earlier valid data. Revision regression preserves the higher-revision copy. Unexpected empty/new-database responses preserve an earlier recovery point. A checksum detects accidental corruption; it establishes neither authenticity nor ownership.

Logout stops access through that session and isolates the next account's local namespace; it intentionally retains recovery files for that same account's next login. Membership removal cannot retract downloaded history. Devices know only what they previously synchronized. Browser eviction, clearing site data, app uninstall or device loss may erase recovery copies. JSON export is available for user-controlled storage.

Restoration validates untrusted input, requires current owner access, previews differences and age, binds confirmation to current revision/instance/owner, stores the current server snapshot, and replaces financial rows atomically. It preserves current ownership/memberships. Missing historical participants can be restored only as detached inactive identities. Missing group/ownership metadata is not recoverable through the public endpoint: an administrator must use trusted exports or D1 Time Travel to re-establish ownership first.

## Boundaries

Full snapshots are appropriate for the supplied 1,940 records; no speculative scale infrastructure is added. The API caps requests at 1.5 MB and participant count at 200. Workers Free has a tight CPU allowance: production performance, including large restore payloads and cold JWT-key fetches, must be measured before launch. Quota errors fail safely and do not reset data. No free service provides an unconditional perpetual availability guarantee.

## Compact group interface

The main screen lists groups with the current member’s per-currency balances. `/api/groups` reads authorized memberships and integer ledger deltas in one D1 read batch; aggregated amounts cross the JSON boundary as decimal strings to avoid number precision loss. These summaries are derived, never persisted balances. Compact expense rows display payer-minus-own-share for the signed-in member, with full splits and record management in a details sheet. Members and balances share one tab. Settings exposes per-space Export backup and Recover backup directly; bounded device copies remain available for recovery. User-facing terminology is Space; stable API/database/backup keys retain group for compatibility. Members shows only nonzero currency balances and uses the header currency conversion action.

## Currency catalog

`shared/currencies.json` contains the SIX ISO 4217 List One currencies with numeric minor units, excluding fund codes (published 17 September 2026). Source: https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml . EUR, CHF, USD, GBP and SGD appear first; More currencies searches the remaining codes and names. Migration 0003 adds the matching currency reference table and rebuilds the related table tree without changing any ledger fields or identities. Future catalog changes require a new migration; do not edit applied migrations. Accounting remains exact and separate by currency; manual conversion requires explicit confirmation by an active member.

## Space management and manual conversions

Migration 0004 adds `groups.icon`, `groups.deleted_at`, `repayments.conversion_id/conversion_rate/conversion_from`, and `space_preferences(profile_id,group_id,favorite,position)`. Preferences do not alter another profile’s order. Rename/icon changes and soft deletion require current owner authorization. Deleted spaces are excluded from list, snapshot, revision and invitation access; history remains available for administrator recovery.

Conversions are atomic guarded mutations. Migration 0007 moves linked conversion entries to their own table and maps historical repayments to expenses paid by the sender and allocated entirely to the recipient. This preserves exact balances and record IDs. These expenses appear in XLSX exports. Source amounts come from current deterministic settlement suggestions; rates are positive decimals with at most 12 fractional digits. Integer rational arithmetic rounds half up to target minor units. Zero or oversized converted amounts are rejected. Every pair has inverse participants, one source-currency clearing entry and one default-currency debt entry. Backend snapshot/backup validation verifies pairing and rate arithmetic; individual edit/delete is prohibited. No money is transferred.

## Split metadata and display conventions

Migration 0005 adds nullable `expenses.auto_participant_id`, validated against that expense's shares. It preserves the chosen automatic remainder participant across edits, offline synchronization and backup restore without changing amounts or shares. Older records/backups omit the optional field and remain valid. The legacy `space_preferences.favorite` column is retained for migration compatibility but is always cleared/ignored; ordering is now a single per-user list. Existing preference order is preserved by the migration.

UI date fields and displays use DD/MM/YYYY; canonical stored/API dates remain YYYY-MM-DD. Exchange-rate parsing accepts one decimal comma or period and normalizes stored conversion rates to periods before using exact rational arithmetic. Space settings has a separate scroll region and sticky save footer; owner authorization and guarded backup/deletion behavior remain unchanged.

## Read usage and offline editing

Migration 0006 adds nullable `expenses.split_method` and five covering read indexes. Explicit equal/custom methods survive edits and backup restore; legacy unknown methods remain NULL with an explained custom-amount fallback, never inferred from rounded shares. The space activity list alone uses a stacked abbreviated month/day; other dates keep DD/MM/YYYY.

The operational outbox queues version-checked expense edits/deletes, including dependent operations on a pending addition. Cached space navigation never waits for network success. Acknowledgements are durable, downloads are batched per space, and conflicts retain local operations for explicit review. See [OFFLINE.md](OFFLINE.md) for failure handling and [D1-READS.md](D1-READS.md) for measured scan counts and request/query changes. The version 3 snapshot and backup formats use a dedicated conversions collection. Older cached snapshots and backups remain readable, and the API serves the previous snapshot shape to older clients.
