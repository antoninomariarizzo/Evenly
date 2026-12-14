# Reviewed Splitwise import

The user supplied a Splitwise CSV export, not a CSV database. D1 remains the source of truth after import. Keep the untouched export and derived artifacts private; `.artifacts/`, `private-imports/` and `backups/` are ignored by Git.

Export columns express net effects. For ordinary two-person nonzero-net rows, the positive participant paid the stated total and each share is the amount paid minus that participant's net effect. Preserve the exported minor units. Repayments use the positive participant as sender and the negative participant as recipient.

Use privately prepared conversion artifacts. Record approved mappings for duplicate columns and resolutions for ambiguous expenses with the source export. Keep the original file, its SHA-256 digest, the reconciliation report, and the prepared statements under `private-imports/`. Verify expense amounts, shares and per-currency balances against the export before reviewing any SQL.

## Verified account links before production

Create and verify both Firebase accounts. Obtain their exact Firebase UIDs independently from the authenticated accounts/admin console; a display name/email in the CSV is not sufficient. Provide a private identity-map JSON:

```json
{
  "Participant A": {"subject": "VERIFIED_FIREBASE_UID_A"},
  "Participant B": {"subject": "VERIFIED_FIREBASE_UID_B"}
}
```

Apply the verified identity map when preparing statements. The import is intended for new groups and unused app profile rows. If accounts already have D1 profiles, adapt the reviewed statements to reuse their profile IDs. The script uses plain INSERT and refuses collisions. Keep writes disabled for the initial import and migration review.

During review, record the SHA-256 digest of the exact statements.json bytes and retain it separately from the import folder. Supply that recorded digest when running the import.

```sh
node scripts/import-reviewed.mjs private-imports/reviewed production --confirm-reviewed-import "$REVIEWED_STATEMENTS_SHA256"
```

This administrator CLI refuses unreconciled/unmapped reports, exports the current remote D1 database first, generates escaped insert-only SQL, and uses D1's SQL-file import. It is separate from ordinary deployment; deployment never imports or seeds data. Re-running an import with the same deterministic IDs fails rather than duplicating records. The importer maps the reviewed repayment rows to expenses paid by the sender and allocated entirely to the recipient. After import, verify the expense count equals the sum of both source counts in `report.json`, and verify all shares and balances against the report. Keep the old source/archive until acceptance is complete.

If the existing database is not empty, first rehearse the import into a separate development database, resolve profile links under administrative control, then schedule a backed-up maintenance window. Never run the old PostgreSQL test suite or a local reset against production.

## Consolidating imported groups

Before merging real groups, export the current remote database and rehearse both schema migration and merge against an isolated D1 copy. Map participants using independently verified existing profile links, never display names. Preserve every record ID, amount, currency, date, description, category and share; remap only group/participant references and raise moved record versions. Preserve destination membership and add the verified source members, with explicit review of owners and active status.

Execute revision/profile guards, membership insertion, financial moves, removal of the now-empty source groups, totals validation and destination revision increment in one transaction. Defer foreign keys only until transaction completion. Compare every resulting row to an independently constructed expected ledger, including per-currency balances. Guard against reruns and rehearse rollback on a late failure. Keep the pre-merge export: source-group device files remain historical copies and cannot restore into the destination group automatically. Open the remaining group from the refreshed group list; old source-group links no longer resolve.
