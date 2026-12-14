import { describe, it, expect } from "vitest";
import {
  canonical,
  webDigest,
  makeBackup,
  saveBackup,
  validateBackup,
  type BackupStore,
  type BackupCopies,
} from "../shared/backup";
import type { Snapshot } from "../shared/model";
const fixture = (): Snapshot => ({
  group: {
    id: "group",
    name: "Home",
    currency: "EUR",
    owner_id: "alice",
    revision: 1,
    created_at: "2026-11-18T12:00:00Z",
  },
  members: [
    { id: "alice", display_name: "Alice", active: true, role: "owner" },
    { id: "bob", display_name: "Bob", active: true, role: "member" },
  ],
  expenses: [
    {
      id: "expense",
      group_id: "group",
      created_by: "alice",
      payer_id: "alice",
      description: "Dinner",
      amount: 3000,
      currency: "EUR",
      date: "2026-11-18",
      created_at: "2026-11-18T12:00:00Z",
      version: 1,
      shares: [
        { user_id: "alice", amount: 1500 },
        { user_id: "bob", amount: 1500 },
      ],
    },
  ],
  conversions: [],
  instance_id: "database",
  self_id: "alice",
  complete: true,
  counts: { members: 2, expenses: 1, shares: 2, conversions: 0 },
});
function store() {
  const records = new Map<string, BackupCopies>();
  return {
    get: async (a, g) => structuredClone(records.get(a + ":" + g) || null),
    put: async (a, g, c) => {
      records.set(a + ":" + g, structuredClone(c));
    },
    list: async (a) =>
      [...records.keys()]
        .filter((k) => k.startsWith(a + ":"))
        .map((k) => k.slice(a.length + 1)),
  } as BackupStore;
}
describe("device recovery copies", () => {
  it("is self-contained, checksummed and excludes account credentials", async () => {
    const b = await makeBackup(fixture());
    expect(await validateBackup(JSON.parse(JSON.stringify(b)))).toEqual(b);
    expect(b).not.toHaveProperty("self_id");
    await expect(
      validateBackup({ ...b, session_token: "secret" }),
    ).rejects.toThrow(/Unexpected/);
  });
  it("never overwrites valid data on incomplete, missing, erroneous or inconsistent sync", async () => {
    const disk = store(),
      s = fixture();
    await saveBackup(disk, "account", s);
    const before = await disk.get("account", "group");
    for (const bad of [
      { ...s, complete: false },
      { ...s, expenses: [] },
      { error: "denied" },
      null,
      { ...s, expenses: [{ ...s.expenses[0], amount: 1 }] },
    ]) {
      await expect(
        saveBackup(disk, "account", bad as Snapshot),
      ).rejects.toThrow();
      expect(await disk.get("account", "group")).toEqual(before);
    }
  });
  it("keeps three versions and pins an apparent-reset recovery point", async () => {
    const disk = store(),
      s = fixture();
    await saveBackup(disk, "account", s);
    for (let revision = 2; revision <= 5; revision++)
      await saveBackup(disk, "account", {
        ...s,
        group: { ...s.group, revision },
      });
    let c = await disk.get("account", "group");
    expect(c?.versions).toHaveLength(3);
    const reset = {
      ...s,
      group: { ...s.group, revision: 1 },
      instance_id: "new-database",
      expenses: [],
      counts: { ...s.counts, expenses: 0, shares: 0 },
    };
    expect((await saveBackup(disk, "account", reset)).warning).toMatch(/reset/);
    for (let revision = 2; revision <= 6; revision++)
      await saveBackup(disk, "account", {
        ...reset,
        group: { ...reset.group, revision },
      });
    c = await disk.get("account", "group");
    expect(c?.protected?.expenses).toHaveLength(1);
    expect(c?.versions).toHaveLength(3);
  });
  it("isolates accounts and retains copies across logout/removal", async () => {
    const disk = store();
    await saveBackup(disk, "firebase-project:alice", fixture());
    expect(await disk.list("firebase-project:bob")).toEqual([]);
    expect(await disk.get("other-project:alice", "group")).toBeNull();
    expect(
      (await disk.get("firebase-project:alice", "group"))?.versions[0].expenses,
    ).toHaveLength(1);
  });
  it("reports storage failure without destroying the previous copy", async () => {
    const disk = store();
    await saveBackup(disk, "a", fixture());
    const before = await disk.get("a", "group");
    disk.put = async () => {
      throw new Error("Quota exceeded");
    };
    await expect(
      saveBackup(disk, "a", {
        ...fixture(),
        group: { ...fixture().group, revision: 2 },
      }),
    ).rejects.toThrow(/Quota/);
    expect(await disk.get("a", "group")).toEqual(before);
  });
  it("rejects checksum corruption and changed history at the same revision", async () => {
    const b = await makeBackup(fixture());
    await expect(
      validateBackup({ ...b, group: { ...b.group, name: "tampered" } }),
    ).rejects.toThrow(/checksum/);
    const disk = store();
    await saveBackup(disk, "a", fixture());
    const changed = fixture();
    changed.expenses[0].description = "changed";
    await expect(saveBackup(disk, "a", changed)).rejects.toThrow(
      /without a revision/,
    );
  });
});

it("serializes overlapping snapshots and retains the newest revision", async () => {
  const storage = store();
  const newest = fixture();
  newest.group.revision = 3;
  const older = fixture();
  older.group.revision = 2;
  await Promise.all([
    saveBackup(storage, "alice", newest),
    saveBackup(storage, "alice", older),
  ]);
  expect(
    (await storage.get("alice", "group"))?.versions[0].server_revision,
  ).toBe(3);
});

it("reads legacy single-currency backups and versions mixed history explicitly", async () => {
  const legacy = async (state: Snapshot, version: 1 | 2) => {
    const { checksum, conversions, ...content } = await makeBackup(state);
    void checksum;
    const old = { ...content, version, repayments: conversions };
    return { ...old, checksum: await webDigest(canonical(old)) };
  };
  expect((await validateBackup(await legacy(fixture(), 1))).version).toBe(3);
  const mixed = fixture();
  mixed.expenses.push({ ...mixed.expenses[0], id: "usd", currency: "USD" });
  mixed.counts.expenses = 2;
  mixed.counts.shares = 4;
  expect((await validateBackup(await legacy(mixed, 2))).version).toBe(3);
  await expect(validateBackup(await legacy(mixed, 1))).rejects.toThrow(
    /single currency/,
  );
});

it("verifies the original checksum before upgrading historical transfers", async () => {
  const snapshot = fixture();
  const { checksum, conversions, ...current } = await makeBackup(snapshot);
  void checksum;
  void conversions;
  const [sender, recipient] = snapshot.members;
  const repayment = {
    id: "legacy-payment",
    group_id: snapshot.group.id,
    created_by: sender.id,
    sender_id: sender.id,
    recipient_id: recipient.id,
    amount: 12716,
    currency: snapshot.group.currency,
    date: "2022-11-16",
    created_at: "2022-11-16T00:00:00Z",
    version: 1,
  };
  const old = { ...current, version: 2, repayments: [repayment] };
  const signed = { ...old, checksum: await webDigest(canonical(old)) };
  const upgraded = await validateBackup(signed);
  expect(upgraded).toMatchObject({ version: 3, conversions: [] });
  expect(upgraded.expenses.find((e) => e.id === repayment.id)).toMatchObject({
    payer_id: sender.id,
    amount: 12716,
    shares: [{ user_id: recipient.id, amount: 12716 }],
  });
  expect(await validateBackup(upgraded)).toEqual(upgraded);
  await expect(
    validateBackup({
      ...signed,
      repayments: [{ ...repayment, amount: 12717 }],
    }),
  ).rejects.toThrow(/checksum/);
});
