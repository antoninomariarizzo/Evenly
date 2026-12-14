// Administrator-only CLI. No public import endpoint and no ownership inferred from CSV names.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { reviewedSql } from "./reviewed-sql.mjs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { deploymentPlan, exportServer, run } from "./deploy.mjs";
const [directory, environment, confirmation, digest] = process.argv.slice(2);
if (
  !directory ||
  confirmation !== "--confirm-reviewed-import" ||
  !/^[0-9a-f]{64}$/.test(digest)
)
  throw new Error(
    "Usage: node scripts/import-reviewed.mjs PRIVATE_FOLDER development|production --confirm-reviewed-import REVIEWED_STATEMENTS_SHA256",
  );
const report = JSON.parse(
  readFileSync(resolve(directory, "report.json"), "utf8"),
);
if (
  report.identity_mapping !== "verified subjects supplied" ||
  report.footer_matches !== true ||
  report.sqlite_comparison !== "passed"
)
  throw new Error(
    "Import needs independently verified account subjects and a passing reconciliation",
  );
const plan = deploymentPlan(
  JSON.parse(readFileSync("wrangler.json", "utf8")),
  environment,
  process.env,
);
const sql = reviewedSql(
  readFileSync(resolve(directory, "statements.json")),
  digest,
);
exportServer(plan.binding, plan.args, "before-reviewed-import");
const staging = mkdtempSync(resolve(tmpdir(), "evenly-import-"));
try {
  const file = resolve(staging, "reviewed-import.sql");
  writeFileSync(file, sql, { mode: 0o600 });
  // D1 SQL-file import is transactional. Plain INSERT refuses collisions; never replace/upsert a live ledger.
  run([
    "wrangler",
    "d1",
    "execute",
    plan.binding.database_name,
    "--remote",
    "--file",
    file,
    ...plan.args,
  ]);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
console.log(
  "Import submitted. Verify all group counts, allocations and balances against report.json before enabling writes.",
);
