import { unstable_splitSqlQuery as splitSqlQuery } from "wrangler";
import { describe, it, expect } from "vitest";
import { Miniflare } from "miniflare";
import { readFileSync } from "node:fs";
import type { D1Database } from "@cloudflare/workers-types";
import {
  currencyOrder,
  currencies,
  parseMoney,
  decimal,
} from "../src/lib/money";
import { getProfile, mutate, snapshot } from "../worker/service";
const sql = (name: string) =>
  splitSqlQuery(readFileSync(new URL("../worker/migrations/" + name, import.meta.url), "utf8"))
    .map((s) => s.trim())
    .filter(Boolean);
describe("currency catalog", () => {
  it("prioritizes the requested codes and uses each currency's exact precision", () => {
    expect(currencyOrder.slice(0, 5)).toEqual([
      "EUR",
      "CHF",
      "USD",
      "GBP",
      "SGD",
    ]);
    expect(parseMoney("1.25", "SGD")).toBe(125n);
    expect(parseMoney("10.01", "PLN")).toBe(1001n);
    expect(parseMoney("1.234", "BHD")).toBe(1234n);
    expect(parseMoney("10", "JPY")).toBe(10n);
    expect(() => parseMoney("1.001", "SGD")).toThrow(/2 decimal/);
    expect(decimal(1234n, "BHD")).toBe("1.234");
  });
  it("migrates existing ledger rows atomically and supports new space and expense currencies", async () => {
    const mf = new Miniflare({
      modules: true,
      script: 'export default {fetch(){return new Response("ok")}}',
      compatibilityDate: "2026-03-17",
      d1Databases: ["DB"],
    });
    try {
      const db = (await mf.getD1Database("DB")) as unknown as D1Database;
      await db.batch(
        [...sql("0001_initial.sql"), ...sql("0002_multi_currency.sql")].map(
          (s) => db.prepare(s),
        ),
      );
      const user = await getProfile(db, {
        subject: "currency-test",
        name: "Alice",
      });
      const call = (action: string, payload: Record<string, unknown>) =>
        mutate(db, user, { action, payload, requestId: crypto.randomUUID() });
      const id = crypto.randomUUID(),
        pid = crypto.randomUUID(),
        eid = crypto.randomUUID();
      await db.batch([
        db
          .prepare("INSERT INTO groups VALUES(?,?,?,?,1,?)")
          .bind(id, "Home", "EUR", pid, "2026-11-19T00:00:00Z"),
        db
          .prepare("INSERT INTO participants VALUES(?,?,?,?)")
          .bind(pid, id, user.id, "Alice"),
        db
          .prepare("INSERT INTO memberships VALUES(?,?,1,'owner')")
          .bind(id, pid),
        db
          .prepare("INSERT INTO expenses VALUES(?,?,?,?,?,?,?,?,?,?,?)")
          .bind(
            eid,
            id,
            pid,
            pid,
            "History",
            "",
            1234,
            "CHF",
            "2026-11-19",
            1,
            "2026-11-19T00:00:00Z",
          ),
        db
          .prepare("INSERT INTO expense_shares VALUES(?,?,?,?)")
          .bind(eid, id, pid, 1234),
      ]);
      const legacySnapshot = async () => {
        const expenses=(await db.prepare("SELECT * FROM expenses WHERE group_id=?").bind(id).all()).results;
        const shares=(await db.prepare("SELECT expense_id,user_id,amount FROM expense_shares WHERE group_id=?").bind(id).all()).results;
        return {expenses:expenses.map(e=>({...e,shares:shares.filter(r=>r.expense_id===e.id).map(({user_id,amount})=>({user_id,amount}))})),counts:{members:1,expenses:expenses.length,shares:shares.length,repayments:0}};
      };
      const state = await legacySnapshot();
      const migration = sql("0003_currency_catalog.sql");
      await expect(
        db.batch(
          [...migration, "INSERT INTO mutation_guards VALUES('fail',0)"].map(
            (s) => db.prepare(s),
          ),
        ),
      ).rejects.toThrow();
      expect(await legacySnapshot()).toEqual(state);
      await db.batch(migration.map((s) => db.prepare(s)));
      expect(await legacySnapshot()).toEqual(state);
      expect(
        (await db.prepare("PRAGMA foreign_key_check").all()).results,
      ).toEqual([]);
      const rows = (
        await db
          .prepare("SELECT code,digits FROM currencies ORDER BY code")
          .all<{ code: string; digits: number }>()
      ).results;
      expect(Object.fromEntries(rows.map((r) => [r.code, r.digits]))).toEqual(
        currencies,
      );
      await db.batch(
        sql("0004_spaces_and_conversions.sql").map((s) => db.prepare(s)),
      );
      const extra = await call("group_create", {
        name: "Old favorite",
        currency: "EUR",
      });
      await db.batch([
        db
          .prepare("INSERT INTO space_preferences VALUES(?,?,0,0)")
          .bind(user.id, id),
        db
          .prepare("INSERT INTO space_preferences VALUES(?,?,1,8)")
          .bind(user.id, extra.id),
      ]);
      await db.batch(
        sql("0005_expense_auto_and_order.sql").map((s) => db.prepare(s)),
      );
      const prefs = (
        await db
          .prepare(
            "SELECT group_id,favorite,position FROM space_preferences WHERE profile_id=? ORDER BY position",
          )
          .bind(user.id)
          .all()
      ).results;
      expect(prefs).toEqual([
        { group_id: extra.id, favorite: 0, position: 0 },
        { group_id: id, favorite: 0, position: 1 },
      ]);
      const migrated = await legacySnapshot();
      expect(
        migrated.expenses.map((row) => {
          const { auto_participant_id, ...e } = row as typeof row & {
            auto_participant_id: unknown;
          };
          expect(auto_participant_id).toBeNull();
          return e;
        }),
      ).toEqual(state.expenses);
      expect(migrated.counts).toEqual(state.counts);
      await db.batch(sql("0006_split_and_read_indexes.sql").map(s => db.prepare(s)));
      await db.batch(
        sql("0007_expenses_and_conversion_adjustments.sql").map((s) =>
          db.prepare(s),
        ),
      );
      await db.batch(sql("0008_ledger_limits.sql").map(s => db.prepare(s)));
      const second = await call("group_create", {
        name: "Singapore",
        currency: "SGD",
      });
      const next = await snapshot(db, String(second.id), user);
      await call("expense_save", {
        group_id: second.id,
        payer_id: next.self_id,
        description: "Zloty",
        amount: "101",
        currency: "PLN",
        date: "2026-11-20",
        split: "equal",
        shares: [{ user_id: next.self_id }],
      });
      expect(
        (await snapshot(db, String(second.id), user)).expenses[0].currency,
      ).toBe("PLN");
      await expect(
        db
          .prepare("UPDATE groups SET currency='ZZZ' WHERE id=?")
          .bind(second.id)
          .run(),
      ).rejects.toThrow();
    } finally {
      await mf.dispose();
    }
  });
});
