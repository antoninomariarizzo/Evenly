import { unstable_splitSqlQuery as splitSqlQuery } from "wrangler";
import { it, expect } from "vitest";
import { Miniflare } from "miniflare";
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import type { D1Database } from "@cloudflare/workers-types";
import { getProfile, mutate, snapshot, groupList } from "../worker/service";
it("profiles real local D1 scans on a synthetic full history", async () => {
  const mf = new Miniflare({
    modules: true,
    script: 'export default {fetch(){return new Response("ok")}}',
    d1Databases: ["DB"],
    compatibilityDate: "2026-03-17",
  });
  try {
    const raw = (await mf.getD1Database("DB")) as unknown as D1Database;
    for (const file of readdirSync("worker/migrations")
      .filter((f) => f.endsWith(".sql"))
      .sort())
      await raw.batch(
        splitSqlQuery(readFileSync("worker/migrations/" + file, "utf8"))
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => raw.prepare(s)),
      );
    const a = await getProfile(raw, { subject: "read-profile-a", name: "A" }),
      b = await getProfile(raw, { subject: "read-profile-b", name: "B" });
    const call = (
      db: D1Database,
      action: string,
      payload: Record<string, unknown>,
    ) => mutate(db, a, { action, payload, requestId: crypto.randomUUID() });
    const gid = String(
      (
        await call(raw, "group_create", {
          name: "Synthetic ledger",
          currency: "EUR",
        })
      ).id,
    );
    const inv = await call(raw, "invite_create", { group_id: gid });
    await mutate(raw, b, {
      action: "invite_accept",
      payload: { token: inv.token },
      requestId: crypto.randomUUID(),
    });
    const state = await snapshot(raw, gid, a),
      ids = state.members.map((m) => m.id);
    const rows = Array.from({ length: 1936 }, (_, i) => ({
      id: crypto.randomUUID(),
      date: "2026-11-18",
      n: i,
    }));
    await raw.batch([
      raw
        .prepare(
          "INSERT INTO expenses(id,group_id,created_by,payer_id,description,category,amount,currency,date,version,created_at) SELECT json_extract(value,'$.id'),?,?,?,'Synthetic expense','',1000,'EUR',json_extract(value,'$.date'),1,'2026-11-18T00:00:00Z' FROM json_each(?)",
        )
        .bind(gid, ids[0], ids[0], JSON.stringify(rows)),
      ...ids.map((id) =>
        raw
          .prepare(
            "INSERT INTO expense_shares SELECT json_extract(value,'$.id'),?,?,500 FROM json_each(?)",
          )
          .bind(gid, id, JSON.stringify(rows)),
      ),
    ]);
    const records: { sql: string; rows_read: number; rows_written: number }[] =
      [];
    const add = (sql: string, result: any) => {
      records.push({
        sql,
        rows_read: result.meta.rows_read,
        rows_written: result.meta.rows_written,
      });
      return result;
    };
    function wrap(statement: any, sql: string): any {
      return {
        bind: (...args: unknown[]) => wrap(statement.bind(...args), sql),
        all: async () => add(sql, await statement.all()),
        run: async () => add(sql, await statement.run()),
        first: async (column?: string) => {
          const r = add(sql, await statement.all()).results[0];
          return column ? r?.[column] : r || null;
        },
        _raw: statement,
        _sql: sql,
      };
    }
    const db = {
      prepare: (sql: string) => wrap(raw.prepare(sql), sql),
      batch: async (ss: any[]) => {
        const rr = await raw.batch(ss.map((s) => s._raw));
        return rr.map((r, i) => add(ss[i]._sql, r));
      },
    } as unknown as D1Database;
    const phases: Record<
      string,
      { rows_read: number; queries: typeof records }
    > = {};
    async function measure(name: string, fn: () => Promise<unknown>) {
      records.length = 0;
      await fn();
      phases[name] = {
        rows_read: records.reduce((n, r) => n + r.rows_read, 0),
        queries: [...records],
      };
    }
    await measure("list", () => groupList(db, a));
    await measure("snapshot", () => snapshot(db, gid, a));
    await measure("create", () =>
      call(db, "expense_save", {
        group_id: gid,
        description: "New",
        amount: "1000",
        currency: "EUR",
        date: "2026-11-18",
        payer_id: ids[0],
        split: "equal",
        shares: ids.map((user_id) => ({ user_id })),
      }),
    );
    const latest = await snapshot(raw, gid, a);
    await measure("list_unchanged", () =>
      groupList(db, a, {
        [gid]: {
          revision: latest.group.revision,
          instance_id: latest.instance_id,
        },
      }),
    );
    expect(latest.expenses).toHaveLength(1937);
    expect(phases.create.rows_read).toBeLessThan(100);
    expect(phases.list_unchanged.rows_read).toBeLessThan(20);
    const plans = await raw
      .prepare(
        "EXPLAIN QUERY PLAN SELECT expense_id,user_id,amount FROM expense_shares WHERE group_id=? AND expense_id=? ORDER BY user_id",
      )
      .bind(gid, rows[0].id)
      .all();
    expect(JSON.stringify(plans.results)).toContain(
      "COVERING INDEX shares_expense_detail",
    );
    mkdirSync(".artifacts", { recursive: true });
    writeFileSync(
      ".artifacts/d1-query-plan.json",
      JSON.stringify(plans.results, null, 2),
    );
    writeFileSync(
      `.artifacts/d1-reads-${process.env.READ_PROFILE_LABEL || "current"}.json`,
      JSON.stringify(phases, null, 2),
    );
  } finally {
    await mf.dispose();
  }
}, 30000);
