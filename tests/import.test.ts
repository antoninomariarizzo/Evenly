import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { reviewedSql } from "../scripts/reviewed-sql.mjs";
import { validateBackup } from "../shared/backup";

it("converts a reviewed repayment and rejects mismatched digests or statements", () => {
  const statements = [
    {
      sql: "INSERT INTO repayments(id,group_id,created_by,sender_id,recipient_id,amount,currency,date,version,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
      params: [
        "payment",
        "space",
        "alice",
        "alice",
        "bob",
        500,
        "EUR",
        "2026-01-01",
        1,
        "2026-01-01T00:00:00Z",
      ],
    },
  ];
  const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
  const reviewed = Buffer.from(JSON.stringify(statements));
  const sql = reviewedSql(reviewed, hash(reviewed));
  expect(sql).toContain("'Historical repayment','',500");
  expect(sql).toContain(
    "INSERT INTO expense_shares VALUES('payment','space','bob',500);",
  );
  expect(() => reviewedSql(reviewed, "0".repeat(64))).toThrow(/reviewed digest/);

  statements[0].sql += " ";
  const modified = Buffer.from(JSON.stringify(statements));
  expect(() => reviewedSql(modified, hash(modified))).toThrow(
    /Unexpected import/,
  );
});

it.skipIf(!process.env.EVENLY_IMPORT_DIR)(
  "validates the supplied private export artifacts when explicitly requested",
  async () => {
    const directory = process.env.EVENLY_IMPORT_DIR!;
    for (const currency of ["EUR", "CHF", "USD", "DKK"])
      await validateBackup(
        JSON.parse(readFileSync(join(directory, currency + ".json"), "utf8")),
      );
  },
);
