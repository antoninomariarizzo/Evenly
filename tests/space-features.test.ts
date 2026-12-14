import * as validation from "../shared/validation";
import { unstable_splitSqlQuery as splitSqlQuery } from "wrangler";
import { Miniflare } from "miniflare";
import { readFileSync, readdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  beforeAll,
  afterAll,
  beforeEach,
  describe,
  it,
  expect,
  vi,
} from "vitest";
import {
  getProfile,
  mutate,
  snapshot,
  groupList,
  restorePreview,
} from "../worker/service";
import { makeBackup, webDigest, canonical } from "../shared/backup";
import { balances, currencyLedgers } from "../src/lib/money";
import type { Profile, Snapshot, Write } from "../shared/model";
import type { D1Database } from "@cloudflare/workers-types";
const migration = readdirSync(new URL("../worker/migrations/", import.meta.url))
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) =>
    readFileSync(new URL("../worker/migrations/" + f, import.meta.url), "utf8"),
  )
  .join("\n");
let mf: Miniflare,
  db: D1Database,
  a: Profile,
  b: Profile,
  c: Profile,
  gid: string,
  alice: string,
  bob: string;
const request = (
  action: string,
  payload: Record<string, unknown>,
  requestId: string = crypto.randomUUID(),
): Write => ({ action, payload, requestId });
const call = (
  user: Profile,
  action: string,
  p: Record<string, unknown>,
  requestId?: string,
) => mutate(db, user, request(action, p, requestId));
const read = () => snapshot(db, gid, a);
const expense = (extra: Record<string, unknown> = {}) => ({
  group_id: gid,
  payer_id: alice,
  description: "Dinner",
  currency: "EUR",
  amount: "2395",
  date: "2026-11-18",
  split: "equal",
  shares: [{ user_id: alice }, { user_id: bob }],
  ...extra,
});
const net = (s: Snapshot) =>
  balances(
    s.members.map((m) => m.id),
    s.expenses,
    s.conversions,
  );
async function seed(database: D1Database) {
  await database.batch(
    splitSqlQuery(migration)
      .map((sql) => sql.trim())
      .filter(Boolean)
      .map((sql) => database.prepare(sql)),
  );
}
describe("D1 ledger, access and recovery", () => {
  beforeAll(async () => {
    mf = new Miniflare({
      modules: true,
      script: 'export default {fetch(){return new Response("ok")}}',
      d1Databases: ["DB"],
      compatibilityDate: "2026-03-17",
    });
    db = (await mf.getD1Database("DB")) as unknown as D1Database;
    await seed(db);
  });
  afterAll(() => mf?.dispose());
  beforeEach(async () => {
    a = await getProfile(db, { subject: crypto.randomUUID(), name: "Alice" });
    b = await getProfile(db, { subject: crypto.randomUUID(), name: "Bob" });
    c = await getProfile(db, {
      subject: crypto.randomUUID(),
      name: "Outsider",
    });
    gid = String(
      (await call(a, "group_create", { name: "Home", currency: "EUR" })).id,
    );
    const inv = await call(a, "invite_create", { group_id: gid });
    await call(b, "invite_accept", { token: inv.token });
    const s = await read();
    alice = s.self_id;
    bob = (await snapshot(db, gid, b)).self_id;
  });

  it("lets active members convert with linked exact entries and stale-preview protection", async () => {
    await call(
      a,
      "expense_save",
      expense({ currency: "CHF", amount: "10000" }),
    );
    const before = await read();
    const payload = {
      group_id: gid,
      rates: { CHF: "1.1" },
      date: "2026-11-20",
      expected_revision: before.group.revision,
      confirm: true,
    };
    const requestId = "r".repeat(128);
    await expect(call(c, "balances_convert", payload)).rejects.toMatchObject({
      status: 403,
    });
    const limit = vi
      .spyOn(validation, "MAX_HISTORY_ROWS", "get")
      .mockReturnValue(1);
    try {
      await expect(
        call(b, "balances_convert", payload, requestId),
      ).rejects.toThrow("Space history limit reached");
      expect((await read()).group.revision).toBe(before.group.revision);
    } finally {
      limit.mockRestore();
    }
    await call(b, "balances_convert", payload, requestId);
    await call(b, "balances_convert", payload, requestId);
    const after = await read();
    expect(after.conversions).toHaveLength(2);
    expect(after.conversions.every((row) => row.id.length <= 128)).toBe(true);
    await expect(
      call(a, "expense_save", expense(), after.conversions[0].id),
    ).rejects.toThrow("Duplicate record");
    expect(after.conversions.map((row) => row.created_by)).toEqual([bob, bob]);
    expect(after.conversions[0].conversion_id).toBe(
      after.conversions[1].conversion_id,
    );
    const ledgers = currencyLedgers(
      after.members.map((m) => m.id),
      after.expenses,
      after.conversions,
      "EUR",
    );
    expect(ledgers.find((l) => l.currency === "CHF")!.net[alice]).toBe(0n);
    expect(ledgers.find((l) => l.currency === "EUR")!.net[alice]).toBe(5500n);
    await expect(call(a, "balances_convert", payload)).rejects.toThrow(
      /changed/,
    );
    const r = after.conversions[0];
    await expect(
      call(a, "expense_delete", {
        group_id: gid,
        id: r.id,
        version: r.version,
      }),
    ).rejects.toThrow(/not found|no longer exists/i);
    const backup = await makeBackup(after);
    expect(backup.conversions).toHaveLength(2);
    await call(a, "member_remove", {
      group_id: gid,
      participant_id: bob,
      expected_revision: after.group.revision,
    });
    const removed = await read();
    await expect(
      call(b, "balances_convert", {
        ...payload,
        expected_revision: removed.group.revision,
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(await read()).toEqual(removed);
  });
  it("renames and changes icons only for owners, orders spaces independently without favorites", async () => {
    const state = await read();
    await expect(
      call(b, "group_update", {
        group_id: gid,
        name: "Renamed",
        icon: "plane",
        expected_revision: state.group.revision,
      }),
    ).rejects.toThrow(/owner/);
    await expect(
      call(a, "group_update", {
        group_id: gid,
        name: " ",
        icon: "plane",
        expected_revision: state.group.revision,
      }),
    ).rejects.toThrow();
    await call(a, "group_update", {
      group_id: gid,
      name: "Trip",
      icon: "plane",
      expected_revision: state.group.revision,
    });
    expect((await read()).group).toMatchObject({ name: "Trip", icon: "plane" });
    await call(a, "space_order", { items: [{ id: gid, favorite: true }] });
    expect((await groupList(db, a))[0]).not.toHaveProperty("favorite");
    expect(
      (
        await db
          .prepare(
            "SELECT favorite FROM space_preferences WHERE profile_id=? AND group_id=?",
          )
          .bind(a.id, gid)
          .first()
      )?.favorite,
    ).toBe(0);
    const second = String(
      (await call(a, "group_create", { name: "Other", currency: "EUR" })).id,
    );
    await call(a, "space_order", { items: [{ id: second }, { id: gid }] });
    expect((await groupList(db, a)).map((g) => g.id)).toEqual([second, gid]);
    expect((await groupList(db, b)).map((g) => g.id)).toEqual([gid]);
    await expect(
      call(c, "space_order", { items: [{ id: gid, favorite: true }] }),
    ).rejects.toThrow();
  });
  it("tombstones a space without deleting history and rejects delayed offline submissions", async () => {
    await call(a, "expense_save", expense());
    const state = await read();
    await expect(
      call(b, "group_delete", {
        group_id: gid,
        confirm_name: "Home",
        expected_revision: state.group.revision,
      }),
    ).rejects.toThrow(/owner/);
    await call(a, "group_delete", {
      group_id: gid,
      confirm_name: "Home",
      expected_revision: state.group.revision,
    });
    expect(await groupList(db, a)).toEqual([]);
    await expect(read()).rejects.toThrow(/not found/);
    await expect(call(a, "expense_save", expense())).rejects.toThrow(
      /not found/,
    );
    expect(
      (await db
        .prepare("SELECT COUNT(*) AS n FROM expenses WHERE group_id=?")
        .bind(gid)
        .first<{ n: number }>())!.n,
    ).toBe(1);
  });
  it("persists automatic-share metadata through edits, backup and restore", async () => {
    const created = await call(
      a,
      "expense_save",
      expense({
        split: "custom",
        auto_participant_id: alice,
        shares: [
          { user_id: alice, amount: "1000" },
          { user_id: bob, amount: "1395" },
        ],
      }),
    );
    let state = await read();
    expect(state.expenses[0].auto_participant_id).toBe(alice);
    const backup = await makeBackup(state, webDigest);
    expect(backup.expenses[0].auto_participant_id).toBe(alice);
    await expect(
      call(
        a,
        "expense_save",
        expense({
          split: "custom",
          auto_participant_id: "unknown",
          shares: [
            { user_id: alice, amount: "1000" },
            { user_id: bob, amount: "1395" },
          ],
        }),
      ),
    ).rejects.toThrow(/automatic share/);
    await call(
      a,
      "expense_save",
      expense({
        id: created.id,
        version: 1,
        split: "custom",
        auto_participant_id: bob,
        shares: [
          { user_id: alice, amount: "1000" },
          { user_id: bob, amount: "1395" },
        ],
      }),
    );
    state = await read();
    expect(state.expenses[0].auto_participant_id).toBe(bob);
    const preview = await restorePreview(db, a, backup);
    await call(a, "restore", {
      group_id: gid,
      backup,
      expected_revision: state.group.revision,
      confirmation: preview.confirmation,
      confirm: true,
    });
    expect((await read()).expenses[0].auto_participant_id).toBe(alice);
    expect(net(await read())).toEqual(net(state));
  });
  it("persists equal/custom independently of rounded shares and preserves legacy unknown metadata", async () => {
    const created = await call(a, "expense_save", expense());
    let e = (await read()).expenses[0];
    expect(e.split_method).toBe("equal");
    expect(e.shares[0].amount).not.toBe(e.shares[1].amount);
    await call(a, "expense_save", expense({ id: created.id, version: 1 }));
    expect((await read()).expenses[0].split_method).toBe("equal");
    await call(
      a,
      "expense_save",
      expense({
        id: created.id,
        version: 2,
        split: "custom",
        shares: e.shares,
      }),
    );
    expect((await read()).expenses[0].split_method).toBe("custom");
    await db
      .prepare("UPDATE expenses SET split_method=NULL WHERE id=?")
      .bind(created.id)
      .run();
    await call(
      a,
      "expense_save",
      expense({
        id: created.id,
        version: 3,
        split: "custom",
        split_method: null,
        shares: e.shares,
      }),
    );
    e = (await read()).expenses[0];
    expect(e.split_method).toBeNull();
    expect(e.shares.map((s) => s.amount).sort()).toEqual([1197, 1198]);
    expect(
      (await makeBackup(await read(), webDigest)).expenses[0].split_method,
    ).toBeNull();
  });
  it("skips unchanged balances only for a matching instance and revision", async () => {
    await call(a, "expense_save", expense());
    const s = await read();
    expect(
      (
        await groupList(db, a, {
          [gid]: { revision: s.group.revision, instance_id: s.instance_id },
        })
      )[0].balances,
    ).toBeUndefined();
    expect(
      (
        await groupList(db, a, {
          [gid]: { revision: s.group.revision, instance_id: "old-instance" },
        })
      )[0].balances,
    ).toBeDefined();
    expect(
      await groupList(db, c, {
        [gid]: { revision: s.group.revision, instance_id: s.instance_id },
      }),
    ).toEqual([]);
  });
});
