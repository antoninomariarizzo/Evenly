# Backups and recovery

## Device copies

Each account/project has a separate local namespace. Native uses SQLite, Web uses IndexedDB. A successful full group sync produces a version-3 JSON backup (versions 1 and 2 remain readable) with complete participants, expenses, shares and conversion adjustments, currency, database instance, revision and timestamp. Canonical SHA-256 detects accidental corruption only. Three versions are retained plus a pinned apparent-reset recovery point. Failed/incomplete/unauthorized syncs retain the earlier copies. A server revision regression preserves the higher-revision device copy rather than silently replacing it.

Open a space and choose its settings gear to access Export backup and Recover backup. Export fetches a fresh authorized snapshot and opens a Save dialog before fetching when supported, preserving browser user activation. Other browsers use the standard download flow and explain the destination limitation. Cancellation does not start a fallback download. Native export writes into the chosen directory without a temporary export file. Recover backup opens the file chooser, validates the selected space and checksum, and shows differences and an overwrite warning before explicit owner-authorized confirmation. Isolated background recovery copies are retained. Downloaded files are sensitive financial data even though they exclude authentication, invitation secrets and provider/account IDs. Logout keeps copies for that account but does not expose them to another account's UI. Device storage is not a security boundary against someone who controls the device/browser profile. Membership removal cannot erase existing downloaded/exported copies. Browser eviction, clearing storage, uninstall or device loss can destroy local history. Only previously fully synchronized groups are available. Export a copy to storage you control if longer retention is important.

## One-group restoration

1. Sign in as the **current server-side owner** and open/refresh the group.
2. Select/import a device JSON. Validation checks schema/version, checksum, participant references, currencies, unique records, dates, amounts and exact shares. Extra fields such as credentials are rejected.
3. Preview compares timestamp/revision and added, removed and changed financial records. An older backup is prominently labeled. Review the actual selected file as well.
4. Explicitly confirm replacement. Confirmation is bound to the previewed current revision, database instance and owner. Any intervening write/removal/ownership transfer requires a new preview.
5. In a single D1 batch, preserve current server history as a recovery point, replace expenses, shares and conversion adjustments, raise record versions and increment the group revision. Current owner and active memberships never come from the file. Missing historical people are created as detached inactive participants.

A maximum of three server pre-restore snapshots per group is retained in `recovery_points`; administrators can export them with the database, or select the `snapshot` column using a parameterized administrative query. Restore does not perform an automatic merge and never silently prefer an older file. It cannot be used by an inactive former owner, another member or an outsider who possesses a backup.

## D1 server recovery

Verified official capabilities: [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) retains seven days on Free (thirty on Paid); [SQL export/import](https://developers.cloudflare.com/d1/best-practices/import-export-data/) supplies independent backups; [undelete](https://developers.cloudflare.com/changelog/post/2026-10-23-undelete-seven-day-window/) is available only within seven days of database deletion. Undelete limits subsequent Time Travel to states after undeletion. Check current docs before a destructive operation.

Before schema changes/imports, `scripts/deploy.mjs` exports the entire remote database and its hash. Store dated exports outside the device/account that hosts your only local copy. No R2 subscription is necessary for this data volume; a manually retained SQL export is sufficient longer-lived storage. There is no automatic scheduled archival service in the MVP.

Typical administrative inspection/export:

```sh
npx wrangler d1 export evenly-production --remote --env production --output=backups/manual.sql
npx wrangler d1 time-travel info evenly-production --env production
```

For whole-database rollback, freeze writes, export the present state, inspect the timestamp/bookmark and follow Wrangler's `d1 time-travel restore` command for the chosen timestamp/bookmark. This rolls back **every group, profile link, membership, invitation, request receipt and recovery point** to that database state. It is fundamentally different from the owner-facing one-group financial restore. Account membership revocations after the restore point may be undone: review/reapply access changes and revoke old invitations before reopening writes. Client revision-regression detection preserves newer device history for manual reconciliation.

If the database was accidentally deleted, try the documented undelete endpoint within seven days first. Otherwise create a replacement database deliberately, import a trusted full SQL export, verify profiles/owners/counts/balances, and only then change the Worker binding. Never do this implicitly during deployment.

If group metadata is missing, client JSON cannot prove ownership. An administrator needs an independent trusted server export, verified account records or other explicit ownership evidence, then re-establishes the group/owner relationship under maintenance control. If no such evidence survives, do not recreate permissions from a file or a matching name. A backup can be reviewed/exported locally without granting server access. Re-linking a deleted person's new account likewise needs independent identity proof.

Test the restore path in development first. Free-tier quota/CPU exhaustion can interrupt recovery requests; the transaction must fail without a partially restored ledger. Do not upgrade billing automatically to bypass a failed recovery.

## Pending device expenses

Operational offline snapshots and pending expenses live separately from checksummed server-history backups. Synchronize pending expenses before exporting or restoring a space backup. Recovery never silently discards the outbox. See OFFLINE.md for restart, rejection, retry and explicit device-copy removal behavior.
