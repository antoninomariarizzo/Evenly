import { unstable_splitSqlQuery as splitSqlQuery } from "wrangler";
import { Miniflare } from "miniflare";
import { readFileSync, readdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, afterAll, beforeEach, describe, it, expect } from "vitest";
import {
  getProfile,
  mutate,
  snapshot,
  groupList,
  restorePreview,
} from "../worker/service";
import {
  makeBackup,
  validateBackup,
  webDigest,
  canonical,
} from "../shared/backup";
import { balances, currencyLedgers } from "../src/lib/money";
import type { Profile, Snapshot, Write } from "../shared/model";
import type { D1Database } from "@cloudflare/workers-types";
const migrationFiles = readdirSync(
  new URL("../worker/migrations/", import.meta.url),
)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) =>
    readFileSync(new URL("../worker/migrations/" + f, import.meta.url), "utf8"),
  );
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
async function seed(database: D1Database, files = migrationFiles) {
  await database.batch(
    splitSqlQuery(files.join("\n"))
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
  it("accepts the last expense, permits edits at capacity, and releases a slot on deletion", async () => {
    await call(a, "expense_save", expense());
    // Simulate the pre-existing history count without inserting 19,998 unrelated fixtures.
    await db
      .prepare("UPDATE expense_counts SET total=19999 WHERE group_id=?")
      .bind(gid)
      .run();
    const last = await call(a, "expense_save", expense());
    await expect(call(a, "expense_save", expense())).rejects.toThrow(
      "Space history limit reached",
    );
    await call(a, "expense_save", expense({ id: last.id, version: 1 }));
    await call(a, "expense_delete", { group_id: gid, id: last.id, version: 2 });
    await call(a, "expense_save", expense());
    expect(
      await db
        .prepare("SELECT total FROM expense_counts WHERE group_id=?")
        .bind(gid)
        .first("total"),
    ).toBe(20000);
  });
  it("rounds exact shares and isolates cross-group reads and writes", async () => {
    await call(a, "expense_save", expense());
    const s = await read();
    expect(s.expenses[0].shares.map((s) => s.amount)).toEqual([1198, 1197]);
    await expect(snapshot(db, gid, c)).rejects.toThrow(/access/);
    await expect(call(c, "expense_save", expense())).rejects.toThrow(/access/);
    expect(await groupList(db, c)).toEqual([]);
  });
  it("validates custom totals, excludes unselected members and rolls back bad writes", async () => {
    await expect(
      call(
        a,
        "expense_save",
        expense({ split: "custom", shares: [{ user_id: bob, amount: "1" }] }),
      ),
    ).rejects.toThrow(/add up/);
    expect((await read()).expenses).toHaveLength(0);
    await call(a, "expense_save", expense({ shares: [{ user_id: bob }] }));
    expect(net(await read())[alice]).toBe(2395n);
    await expect(
      call(a, "expense_save", expense({ payer_id: "outsider" })),
    ).rejects.toThrow(/active/);
    await expect(
      call(a, "expense_save", expense({ currency: "ZZZ" })),
    ).rejects.toThrow(/currency/);
  });
  it("keeps currencies separate through expense writes and restore", async () => {
    await call(a, "expense_save", expense({ amount: "1000" }));
    const usd = await call(
      a,
      "expense_save",
      expense({ currency: "USD", amount: "2000", payer_id: bob }),
    );
    await call(
      b,
      "expense_save",
      expense({
        payer_id: alice,
        currency: "USD",
        amount: "300",
        split: "custom",
        shares: [{ user_id: bob, amount: "300" }],
      }),
    );
    const state = await read();
    const ledgers = currencyLedgers(
      state.members.map((m) => m.id),
      state.expenses,
      state.conversions,
      "EUR",
    );
    expect(ledgers.find((l) => l.currency === "EUR")?.net[alice]).toBe(500n);
    expect(ledgers.find((l) => l.currency === "USD")?.net[alice]).toBe(-700n);
    expect(() => net(state)).toThrow(/separately/);
    await expect(
      call(
        a,
        "expense_save",
        expense({ id: usd.id, version: 1, currency: "EUR" }),
      ),
    ).rejects.toThrow(/currency cannot be changed/);
    const backup = await makeBackup(state);
    expect(backup.version).toBe(3);
    await call(a, "expense_save", expense({ currency: "JPY", amount: "50" }));
    const preview = await restorePreview(db, a, backup);
    await call(a, "restore", {
      group_id: gid,
      backup,
      confirmation: preview.confirmation,
      confirm: true,
      expected_revision: (await read()).group.revision,
    });
    const restored = await read();
    expect(
      currencyLedgers(
        restored.members.map((m) => m.id),
        restored.expenses,
        restored.conversions,
        "EUR",
      ),
    ).toEqual(ledgers);
  });
  it("returns exact group-list balances only for active memberships", async () => {
    await call(a, "expense_save", expense({ amount: "15500" }));
    await call(
      b,
      "expense_save",
      expense({ currency: "USD", payer_id: bob, amount: "6050" }),
    );
    expect((await groupList(db, a))[0].balances).toEqual([
      { currency: "EUR", amount: "7750" },
      { currency: "USD", amount: "-3025" },
    ]);
    expect((await groupList(db, b))[0].balances).toEqual([
      { currency: "EUR", amount: "-7750" },
      { currency: "USD", amount: "3025" },
    ]);
    expect(await groupList(db, c)).toEqual([]);
    await call(
      b,
      "expense_save",
      expense({
        payer_id: bob,
        currency: "EUR",
        amount: "7750",
        split: "custom",
        shares: [{ user_id: alice, amount: "7750" }],
      }),
    );
    expect((await groupList(db, a))[0].balances![0]).toEqual({
      currency: "EUR",
      amount: "0",
    });
    await call(a, "member_remove", {
      group_id: gid,
      participant_id: bob,
      expected_revision: (await read()).group.revision,
    });
    expect(await groupList(db, b)).toEqual([]);
  });
  it("removes access, preserves balances, forbids new backdated entries and reuses verified identity", async () => {
    await call(a, "expense_save", expense());
    const outstanding = await call(a, "invite_create", { group_id: gid });
    const before = await read();
    await call(a, "member_remove", {
      group_id: gid,
      participant_id: bob,
      expected_revision: before.group.revision,
    });
    const after = await read();
    expect(net(after)).toEqual(net(before));
    expect(after.members.find((m) => m.id === bob)?.active).toBe(false);
    await expect(snapshot(db, gid, b)).rejects.toThrow(/inactive/);
    await expect(
      call(a, "expense_save", expense({ date: "2019-01-01" })),
    ).rejects.toThrow(/active/);
    const revision = (await read()).group.revision;
    await call(b, "profile_update", { display_name: "New name" });
    expect((await read()).group.revision).toBe(revision);
    await expect(
      call(b, "invite_accept", { token: outstanding.token }),
    ).rejects.toThrow(/invalid or expired/);
    const invitation = await call(a, "invite_create", { group_id: gid });
    await call(b, "invite_accept", { token: invitation.token });
    expect((await snapshot(db, gid, b)).self_id).toBe(bob);
  });
  it("removal racing a prepared expense aborts the whole financial write", async () => {
    let release!: () => void, reached!: () => void;
    const gate = new Promise<void>((r) => (release = r)),
      waiting = new Promise<void>((r) => (reached = r));
    let calls = 0;
    const wrapped = {
      prepare: db.prepare.bind(db),
      batch: async (statements: any[]) => {
        calls++;
        if (calls === 2) {
          reached();
          await gate;
        }
        return db.batch(statements);
      },
    } as unknown as D1Database;
    const inFlight = mutate(wrapped, a, request("expense_save", expense()));
    await waiting;
    const s = await read();
    await call(a, "member_remove", {
      group_id: gid,
      participant_id: bob,
      expected_revision: s.group.revision,
    });
    release();
    await expect(inFlight).rejects.toThrow(/changed/);
    expect((await read()).expenses).toHaveLength(0);
  });
  it("serializes concurrent edits and replays concurrent identical requests once", async () => {
    const req = request("expense_save", expense());
    const results = await Promise.all([mutate(db, a, req), mutate(db, a, req)]);
    expect(results[0].id).toBe(results[1].id);
    await expect(
      mutate(db, a, { ...req, payload: expense({ amount: "500" }) }),
    ).rejects.toThrow(/different data/);
    const id = results[0].id;
    const edits = await Promise.allSettled([
      call(a, "expense_save", expense({ id, version: 1, amount: "3000" })),
      call(a, "expense_save", expense({ id, version: 1, amount: "4000" })),
    ]);
    expect(edits.filter((e) => e.status === "fulfilled")).toHaveLength(1);
    expect((await read()).expenses[0].version).toBe(2);
  });
  it("allows explicit owner corrections and settlements for inactive people only", async () => {
    const saved = await call(b, "expense_save", expense());
    const before = await read();
    await call(a, "member_remove", {
      group_id: gid,
      participant_id: bob,
      expected_revision: before.group.revision,
    });
    await expect(
      call(a, "expense_save", expense({ id: saved.id, version: 1 })),
    ).rejects.toThrow(/active/);
    await call(
      a,
      "expense_save",
      expense({ id: saved.id, version: 1, amount: "3000", historical: true }),
    );
    await expect(
      call(a, "expense_save", expense({ historical: true })),
    ).rejects.toThrow(/existing expense/);
    expect(net(await read())).toEqual({ [alice]: 1500n, [bob]: -1500n });
  });
  it("requires ownership transfer before the last owner can leave", async () => {
    let s = await read();
    await expect(
      call(a, "member_remove", {
        group_id: gid,
        participant_id: alice,
        expected_revision: s.group.revision,
      }),
    ).rejects.toThrow(/Transfer ownership/);
    await call(a, "owner_transfer", {
      group_id: gid,
      participant_id: bob,
      expected_revision: s.group.revision,
    });
    s = await snapshot(db, gid, b);
    await call(b, "member_remove", {
      group_id: gid,
      participant_id: alice,
      expected_revision: s.group.revision,
    });
    await expect(read()).rejects.toThrow(/inactive/);
  });
  it("checks invitation expiry, revocation and membership permissions", async () => {
    await expect(call(b, "invite_create", { group_id: gid })).rejects.toThrow(
      /owner/,
    );
    const i = await call(a, "invite_create", { group_id: gid });
    await call(a, "invite_revoke", { group_id: gid, id: i.id });
    await expect(call(c, "invite_accept", { token: i.token })).rejects.toThrow(
      /invalid or expired/,
    );
    const expired = await call(a, "invite_create", { group_id: gid });
    await db
      .prepare("UPDATE invitations SET expires_at=? WHERE id=?")
      .bind("2000-01-01", expired.id)
      .run();
    await expect(
      call(c, "invite_accept", { token: expired.token }),
    ).rejects.toThrow(/expired/);
  });
  it("edits/deletes financial records with authorization and version checks", async () => {
    const e = await call(a, "expense_save", expense());
    await expect(
      call(b, "expense_delete", { group_id: gid, id: e.id, version: 1 }),
    ).rejects.toThrow(/creator or owner/);
    await call(a, "expense_delete", { group_id: gid, id: e.id, version: 1 });
    const r = await call(b, "expense_save", expense({ payer_id: bob }));
    await call(
      a,
      "expense_save",
      expense({ id: r.id, version: 1, payer_id: bob, amount: "400" }),
    );
    await expect(
      call(b, "expense_delete", { group_id: gid, id: r.id, version: 1 }),
    ).rejects.toThrow(/changed/);
    await call(b, "expense_delete", { group_id: gid, id: r.id, version: 2 });
    expect(net(await read())).toEqual({ [alice]: 0n, [bob]: 0n });
  });
  it("restores only after preview and confirmation, preserves current history, never restores access", async () => {
    await call(a, "expense_save", expense());
    const old = await makeBackup(await read());
    await call(
      a,
      "expense_save",
      expense({ description: "Newer", amount: "500" }),
    );
    let s = await read();
    await call(a, "member_remove", {
      group_id: gid,
      participant_id: bob,
      expected_revision: s.group.revision,
    });
    const preview = await restorePreview(db, a, old);
    expect(preview.older).toBe(true);
    await expect(
      call(a, "restore", {
        backup: old,
        ...preview,
        expected_revision: preview.current_revision,
      }),
    ).rejects.toThrow(/confirmation/);
    await call(a, "restore", {
      group_id: gid,
      backup: old,
      confirmation: preview.confirmation,
      expected_revision: preview.current_revision,
      confirm: true,
    });
    s = await read();
    expect(s.expenses).toHaveLength(1);
    expect(s.members.find((m) => m.id === bob)?.active).toBe(false);
    expect(
      (
        await db
          .prepare("SELECT * FROM recovery_points WHERE group_id=?")
          .bind(gid)
          .all()
      ).results,
    ).toHaveLength(1);
    expect(s.expenses[0].version).toBeGreaterThan(old.expenses[0].version);
  });
  it("rejects stale previews, corrupt backups, forged ownership and missing metadata", async () => {
    const old = await makeBackup(await read());
    const preview = await restorePreview(db, a, old);
    await call(a, "expense_save", expense());
    await expect(
      call(a, "restore", {
        group_id: gid,
        backup: old,
        confirmation: preview.confirmation,
        expected_revision: preview.current_revision,
        confirm: true,
      }),
    ).rejects.toThrow(/changed|stale/);
    await expect(
      restorePreview(db, a, { ...old, checksum: "bad" }),
    ).rejects.toThrow(/checksum/);
    const forged = { ...old, group: { ...old.group, owner_id: bob } };
    const { checksum, ...content } = forged;
    forged.checksum = await webDigest(canonical(content));
    await expect(restorePreview(db, b, forged)).rejects.toThrow(/owner/);
    const missing = { ...old, group: { ...old.group, id: "missing" } };
    const { checksum: _, ...rest } = missing;
    missing.checksum = await webDigest(canonical(rest));
    await expect(restorePreview(db, a, missing)).rejects.toThrow(
      /Cross-group|not found/,
    );
  });
  it("account closure detaches identity without deleting financial history", async () => {
    await call(a, "expense_save", expense());
    const before = net(await read());
    await call(b, "account_close", {});
    const s = await read();
    expect(net(s)).toEqual(before);
    expect(s.members.find((m) => m.id === bob)?.active).toBe(false);
    expect(
      (
        await db
          .prepare(
            "SELECT profile_id FROM participants WHERE group_id=? AND id=?",
          )
          .bind(gid, bob)
          .first()
      )?.profile_id,
    ).toBeNull();
    await expect(
      call(b, "group_create", { name: "No", currency: "EUR" }),
    ).rejects.toThrow(/changed/);
  });
});
it("persists D1 data across runtime restart and isolates database bindings", async () => {
  const directory = mkdtempSync(join(tmpdir(), "evenly-d1-"));
  const config = {
    modules: true,
    script: 'export default {fetch(){return new Response("ok")}}',
    d1Databases: { DB: "development", PROD: "production" },
    d1Persist: directory,
    compatibilityDate: "2026-03-17",
  };
  let runtime = new Miniflare(config);
  try {
    let dev = await runtime.getD1Database("DB");
    await dev.exec(
      "CREATE TABLE persist_test(value TEXT); INSERT INTO persist_test VALUES('kept')",
    );
    await runtime.dispose();
    runtime = new Miniflare(config);
    dev = await runtime.getD1Database("DB");
    expect(
      (await dev.prepare("SELECT value FROM persist_test").first())?.value,
    ).toBe("kept");
    const prod = await runtime.getD1Database("PROD");
    await expect(
      prod.prepare("SELECT value FROM persist_test").first(),
    ).rejects.toThrow();
  } finally {
    await runtime.dispose();
    rmSync(directory, { recursive: true, force: true });
  }
});

it.skipIf(!process.env.EVENLY_IMPORT_DIR)(
  "reconciles the reviewed private import in D1 when explicitly supplied",
  async () => {
    const directory = process.env.EVENLY_IMPORT_DIR!;
    const runtime = new Miniflare({
      modules: true,
      script: 'export default {fetch(){return new Response("ok")}}',
      d1Databases: ["DB"],
      compatibilityDate: "2026-03-17",
    });
    try {
      const database = (await runtime.getD1Database(
        "DB",
      )) as unknown as D1Database;
      await seed(database, migrationFiles.slice(0, 6));
      const statements = JSON.parse(
        readFileSync(join(directory, "statements.json"), "utf8"),
      ) as { sql: string; params: unknown[] }[];
      for (let i = 0; i < statements.length; i += 100)
        await database.batch(
          statements
            .slice(i, i + 100)
            .map((s) => database.prepare(s.sql).bind(...s.params)),
        );
      await seed(database, migrationFiles.slice(6));
      const report = JSON.parse(
        readFileSync(join(directory, "report.json"), "utf8"),
      );
      // Balance column zero belongs to the first profile in the prepared statements.
      const firstProfileId = statements.find((s) =>
        s.sql.startsWith("INSERT INTO profiles("),
      )?.params[0];
      expect(typeof firstProfileId).toBe("string");
      const profile = await database
        .prepare("SELECT * FROM profiles WHERE id=?")
        .bind(firstProfileId)
        .first<Profile>();
      expect(profile).not.toBeNull();
      const groups = await groupList(database, profile!);
      let expenses = 0;
      for (const g of groups) {
        const s = await snapshot(database, g.id, profile!);
        expenses += s.expenses.length;
        expect(s.conversions).toHaveLength(0);
        expect(Number(net(s)[s.self_id])).toBe(
          report.balances_minor_units[g.currency][0],
        );
        await makeBackup(s);
      }
      expect(expenses).toBe(report.expenses + report.repayments);
    } finally {
      await runtime.dispose();
    }
  },
  60000,
);

it("migrates historical repayments and existing conversion pairs without changing balances", async () => {
  const local = new Miniflare({
    modules: true,
    script: 'export default {fetch(){return new Response("ok")}}',
    d1Databases: ["DB"],
    compatibilityDate: "2026-03-17",
  });
  try {
    const db = (await local.getD1Database("DB")) as unknown as D1Database;
    await seed(db, migrationFiles.slice(0, 6));
    await db.batch([
      db.prepare(
        "INSERT INTO profiles(id,subject,display_name) VALUES('profile','subject','Alice')",
      ),
      db.prepare(
        "INSERT INTO groups(id,name,currency,owner_id,revision,created_at) VALUES('home','Home','EUR','alice',7,'2026-01-01T00:00:00Z')",
      ),
      db.prepare(
        "INSERT INTO participants(id,group_id,profile_id,display_name) VALUES('alice','home','profile','Alice'),('bob','home',NULL,'Bob')",
      ),
      db.prepare(
        "INSERT INTO memberships VALUES('home','alice',1,'owner'),('home','bob',0,'member')",
      ),
      db.prepare(`INSERT INTO repayments(id,group_id,created_by,sender_id,recipient_id,amount,currency,date,version,created_at,conversion_id,conversion_rate,conversion_from) VALUES
        ('historical','home','alice','bob','alice',12716,'EUR','2022-11-16',2,'2022-11-16T00:00:00Z',NULL,NULL,NULL),
        ('pair-s','home','alice','bob','alice',100,'CHF','2026-01-02',1,'2026-01-02T00:00:00Z','pair','1.1','CHF'),
        ('pair-t','home','alice','alice','bob',110,'EUR','2026-01-02',1,'2026-01-02T00:00:00Z','pair','1.1','CHF')`),
    ]);
    const legacy = (
      await db.prepare("SELECT * FROM repayments ORDER BY date DESC,id").all()
    ).results;
    const profile = { id: "profile", display_name: "Alice" };
    await db
      .prepare(
        `INSERT INTO expenses(id,group_id,created_by,payer_id,description,amount,currency,date,version,created_at) VALUES
      ('historical','home','alice','alice','Existing',1,'EUR','2026-01-01',1,'2026-01-01T00:00:00Z')`,
      )
      .run();
    await expect(seed(db, migrationFiles.slice(6))).rejects.toThrow();
    expect(
      (await db.prepare("SELECT * FROM repayments ORDER BY date DESC,id").all())
        .results,
    ).toEqual(legacy);
    expect(
      await db
        .prepare(
          "SELECT name FROM sqlite_master WHERE name='conversion_adjustments'",
        )
        .first(),
    ).toBeNull();
    await db.prepare("DELETE FROM expenses WHERE id='historical'").run();
    await seed(db, migrationFiles.slice(6));
    const current = await snapshot(db, "home", profile);
    expect(current.group.revision).toBe(8);
    expect(current.expenses).toMatchObject([
      {
        id: "historical",
        payer_id: "bob",
        amount: 12716,
        currency: "EUR",
        date: "2022-11-16",
        version: 3,
        shares: [{ user_id: "alice", amount: 12716 }],
      },
    ]);
    expect(current.conversions).toEqual(
      legacy.filter((row) => row.conversion_id),
    );
    expect((await groupList(db, profile))[0].balances).toEqual([
      { currency: "CHF", amount: "-100" },
      { currency: "EUR", amount: "-12606" },
    ]);
    expect(await validateBackup(await makeBackup(current))).toMatchObject({
      version: 3,
    });
    expect(
      await db
        .prepare("SELECT name FROM sqlite_master WHERE name='repayments'")
        .first(),
    ).toBeNull();
  } finally {
    await local.dispose();
  }
});
