import { unstable_splitSqlQuery as splitSqlQuery } from "wrangler";
import { Miniflare } from "miniflare";
import { readFileSync, readdirSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import type { D1Database } from "@cloudflare/workers-types";
import type { Profile, Write } from "../shared/model";
import { makeBackup } from "../shared/backup";
import { ValidationError } from "../shared/validation";
import {
  getProfile,
  mutate,
  restorePreview,
  snapshot,
} from "../worker/service";

let runtime: Miniflare, db: D1Database, owner: Profile, gid: string;
const call = (
  profile: Profile,
  action: string,
  payload: Record<string, unknown>,
) => mutate(db, profile, { requestId: crypto.randomUUID(), action, payload });
const read = () => snapshot(db, gid, owner);
const person = (name: string) =>
  getProfile(db, { subject: crypto.randomUUID(), name });
async function fillParticipants(total: number) {
  const state = await read();
  const added = Array.from({ length: total - state.members.length }, () => ({
    id: crypto.randomUUID(),
  }));
  await db.batch([
    db
      .prepare(
        "INSERT INTO participants(id,group_id,display_name) SELECT json_extract(value,'$.id'),?,'Historical member' FROM json_each(?)",
      )
      .bind(gid, JSON.stringify(added)),
    db
      .prepare(
        "INSERT INTO memberships(group_id,participant_id,active,role) SELECT ?,json_extract(value,'$.id'),0,'member' FROM json_each(?)",
      )
      .bind(gid, JSON.stringify(added)),
  ]);
}
beforeAll(async () => {
  runtime = new Miniflare({
    modules: true,
    script: 'export default {fetch(){return new Response("ok")}}',
    d1Databases: ["DB"],
    compatibilityDate: "2026-03-17",
  });
  db = (await runtime.getD1Database("DB")) as unknown as D1Database;
  const statements = readdirSync("worker/migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .flatMap((f) =>
      splitSqlQuery(readFileSync("worker/migrations/" + f, "utf8"))
        .map((s) => s.trim())
        .filter(Boolean),
    );
  await db.batch(statements.map((s) => db.prepare(s)));
});
afterAll(() => runtime.dispose());
beforeEach(async () => {
  owner = await person("Owner");
  gid = String(
    (await call(owner, "group_create", { name: "Home", currency: "EUR" })).id,
  );
});

it("rejects a 201st historical participant, preserves the ledger and permits rejoining at capacity", async () => {
  await fillParticipants(199);
  const invitation = await call(owner, "invite_create", { group_id: gid });
  const member = await person("Member");
  await call(member, "invite_accept", { token: invitation.token });
  const full = await read();
  expect(full.members).toHaveLength(200);
  const outsider = await person("Outsider");
  const requestId = crypto.randomUUID();
  await expect(
    mutate(db, outsider, {
      requestId,
      action: "invite_accept",
      payload: { token: invitation.token },
    }),
  ).rejects.toThrow(/200 historical participants/);
  expect(await read()).toEqual(full);
  expect(
    await db
      .prepare("SELECT request_id FROM write_requests WHERE request_id=?")
      .bind(requestId)
      .first(),
  ).toBeNull();
  const self = (await snapshot(db, gid, member)).self_id;
  await call(owner, "member_remove", {
    group_id: gid,
    participant_id: self,
    expected_revision: full.group.revision,
  });
  const fresh = await call(owner, "invite_create", { group_id: gid });
  await call(member, "invite_accept", { token: fresh.token });
  expect((await read()).members).toHaveLength(200);
  expect((await snapshot(db, gid, member)).self_id).toBe(self);
});

it("serializes competing invitations for the final participant slot", async () => {
  await fillParticipants(199);
  const invitation = await call(owner, "invite_create", { group_id: gid });
  const [a, b] = await Promise.all([person("A"), person("B")]);
  const before = await read();
  const outcomes = await Promise.allSettled(
    [a, b].map((p) => call(p, "invite_accept", { token: invitation.token })),
  );
  expect(outcomes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  expect(outcomes.filter((r) => r.status === "rejected")).toHaveLength(1);
  const after = await read();
  expect(after.members).toHaveLength(200);
  expect(after.group.revision).toBe(before.group.revision + 1);
});

it("checks the restored participant union during preview and mutation without changing history", async () => {
  await fillParticipants(199);
  const current = await read();
  const added = {
    id: crypto.randomUUID(),
    display_name: "Recovered member",
    active: false,
    role: "member" as const,
  };
  const exact = await makeBackup({
    ...current,
    members: [...current.members, added],
    counts: { ...current.counts, members: 200 },
  });
  const preview = await restorePreview(db, owner, exact);
  expect(preview.current_revision).toBe(current.group.revision);
  const overflowMembers = [
    ...current.members.filter((m) => m.id !== current.self_id).slice(1),
    current.members.find((m) => m.id === current.self_id)!,
    added,
    { ...added, id: crypto.randomUUID() },
  ];
  const overflow = await makeBackup({
    ...current,
    members: overflowMembers,
    counts: { ...current.counts, members: overflowMembers.length },
  });
  expect(overflow.members).toHaveLength(200);
  await expect(restorePreview(db, owner, overflow)).rejects.toThrow(
    /200 historical participants/,
  );
  await expect(
    call(owner, "restore", {
      group_id: gid,
      backup: overflow,
      confirmation: preview.confirmation,
      expected_revision: current.group.revision,
      confirm: true,
    }),
  ).rejects.toThrow(/200 historical participants/);
  expect(await read()).toEqual(current);
  expect(
    await db
      .prepare("SELECT id FROM recovery_points WHERE group_id=?")
      .bind(gid)
      .first(),
  ).toBeNull();
  await call(owner, "restore", {
    group_id: gid,
    backup: exact,
    confirmation: preview.confirmation,
    expected_revision: current.group.revision,
    confirm: true,
  });
  expect((await read()).members).toHaveLength(200);
});

it("closes a deleted space owner without deleting history, while live ownership still blocks closure", async () => {
  const state = await read();
  await call(owner, "expense_save", {
    group_id: gid,
    payer_id: state.self_id,
    description: "Kept",
    currency: "EUR",
    amount: "100",
    date: "2026-11-22",
    split: "equal",
    shares: [{ user_id: state.self_id }],
  });
  await expect(call(owner, "account_close", {})).rejects.toThrow(
    /Transfer ownership/,
  );
  const current = await read();
  await call(owner, "group_delete", {
    group_id: gid,
    confirm_name: "Home",
    expected_revision: current.group.revision,
  });
  await call(owner, "account_close", {});
  expect(
    await db
      .prepare("SELECT deleted FROM profiles WHERE id=?")
      .bind(owner.id)
      .first(),
  ).toEqual({ deleted: 1 });
  expect(
    (
      await db
        .prepare("SELECT deleted_at FROM groups WHERE id=?")
        .bind(gid)
        .first()
    )?.deleted_at,
  ).toBeTruthy();
  expect(
    (
      await db
        .prepare("SELECT id FROM expenses WHERE group_id=?")
        .bind(gid)
        .all()
    ).results,
  ).toHaveLength(1);
  expect(
    await db
      .prepare("SELECT profile_id FROM participants WHERE group_id=?")
      .bind(gid)
      .first(),
  ).toEqual({ profile_id: null });
});

it("rejects malformed write envelopes and nested records as validation errors", async () => {
  await expect(
    mutate(db, owner, null as unknown as Write),
  ).rejects.toBeInstanceOf(ValidationError);
  await expect(
    call(owner, "space_order", { items: [null] }),
  ).rejects.toBeInstanceOf(ValidationError);
  const state = await read();
  await expect(
    call(owner, "expense_save", {
      group_id: gid,
      payer_id: state.self_id,
      description: "Invalid",
      currency: "EUR",
      amount: "100",
      date: "2026-11-22",
      split: "equal",
      shares: [null],
    }),
  ).rejects.toBeInstanceOf(ValidationError);
  expect(await read()).toEqual(state);
});
