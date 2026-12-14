import { conversionPlan } from "../shared/conversion";
import type {
  Expense,
  Group,
  Participant,
  Profile,
  ConversionAdjustment,
  Snapshot,
  Write,
} from "../shared/model";
import type {
  D1Database,
  D1PreparedStatement,
} from "@cloudflare/workers-types";
import {
  amount,
  id,
  isRecord,
  label,
  requireThat,
  ValidationError,
  MAX_HISTORY_ROWS,
} from "../shared/validation";
import {
  canonical,
  differences,
  makeBackup,
  validateBackup,
  webDigest,
} from "../shared/backup";
import {
  currencies,
  equalSplit as splitCore,
  validDate as dateCore,
  validateShares as sharesCore,
} from "../src/lib/money";
function checked<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    throw new ValidationError(
      e instanceof Error ? e.message : "Invalid financial input",
    );
  }
}
const equalSplit = (...args: Parameters<typeof splitCore>) =>
  checked(() => splitCore(...args));
const validDate = (...args: Parameters<typeof dateCore>) =>
  checked(() => dateCore(...args));
const validateShares = (...args: Parameters<typeof sharesCore>) =>
  checked(() => sharesCore(...args));
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "rejected",
  ) {
    super(message);
  }
}
function assert(test: unknown, message: string, status = 400): asserts test {
  if (!test) throw new ApiError(status, message);
}
export type Identity = { subject: string; name: string; email?: string };
export async function getProfile(
  db: D1Database,
  identity: Identity,
): Promise<Profile> {
  const existing = await db
    .prepare("SELECT * FROM profiles WHERE subject=?")
    .bind(identity.subject)
    .first<{ id: string; display_name: string; deleted: number }>();
  if (existing) {
    if (existing.deleted)
      throw new ApiError(403, "This account has been closed");
    return { id: existing.id, display_name: existing.display_name };
  }
  const pid = crypto.randomUUID();
  await db
    .prepare(
      "INSERT INTO profiles(id,subject,display_name) VALUES(?,?,?) ON CONFLICT(subject) DO NOTHING",
    )
    .bind(
      pid,
      identity.subject,
      identity.name.trim().slice(0, 80) || "New member",
    )
    .run();
  return (await db
    .prepare(
      "SELECT id,display_name FROM profiles WHERE subject=? AND deleted=0",
    )
    .bind(identity.subject)
    .first<Profile>())!;
}
export type KnownGroups = Record<
  string,
  { revision: number; instance_id: string }
>;
export async function groupList(
  db: D1Database,
  profile: Profile,
  known: KnownGroups = {},
) {
  const groups = (
    await db
      .prepare(
        `SELECT g.*,COALESCE(sp.position,0) AS position,
    (SELECT COUNT(*) FROM memberships mc WHERE mc.group_id=g.id AND mc.active=1) AS member_count,
    (SELECT value FROM app_meta WHERE key='instance_id') AS instance_id
    FROM groups g LEFT JOIN space_preferences sp ON sp.group_id=g.id AND sp.profile_id=?
    JOIN participants p ON p.group_id=g.id JOIN memberships m ON m.group_id=p.group_id AND m.participant_id=p.id
    WHERE p.profile_id=? AND m.active=1 AND g.deleted_at IS NULL ORDER BY position,g.created_at DESC`,
      )
      .bind(profile.id, profile.id)
      .all<Group & { instance_id: string; member_count: number }>()
  ).results;
  const changed = groups.filter(
    (g) =>
      known[g.id]?.revision !== g.revision ||
      known[g.id]?.instance_id !== g.instance_id,
  );
  const totals = changed.length
    ? (
        await db
          .prepare(
            `WITH mine AS (
    SELECT p.group_id,p.id FROM participants p JOIN memberships m ON m.group_id=p.group_id AND m.participant_id=p.id
    WHERE p.profile_id=? AND m.active=1 AND p.group_id IN (SELECT value FROM json_each(?))
  ), deltas AS (
    SELECT e.group_id,e.currency,e.amount AS amount FROM expenses e JOIN mine p ON p.group_id=e.group_id AND p.id=e.payer_id
    UNION ALL SELECT s.group_id,e.currency,-s.amount FROM expense_shares s JOIN expenses e ON e.id=s.expense_id AND e.group_id=s.group_id JOIN mine p ON p.group_id=s.group_id AND p.id=s.user_id
    UNION ALL SELECT r.group_id,r.currency,r.amount FROM conversion_adjustments r JOIN mine p ON p.group_id=r.group_id AND p.id=r.sender_id
    UNION ALL SELECT r.group_id,r.currency,-r.amount FROM conversion_adjustments r JOIN mine p ON p.group_id=r.group_id AND p.id=r.recipient_id
  ) SELECT group_id,currency,CAST(SUM(amount) AS TEXT) AS amount FROM deltas GROUP BY group_id,currency`,
          )
          .bind(profile.id, JSON.stringify(changed.map((g) => g.id)))
          .all<{
            group_id: string;
            currency: Group["currency"];
            amount: string;
          }>()
      ).results
    : [];
  // A concurrent ledger change between metadata and totals is conservative: the
  // older revision forces another check, never tags old balances as a newer revision.
  return groups.map((g) => ({
    ...g,
    ...(changed.some((c) => c.id === g.id)
      ? {
          balances: totals
            .filter((r) => r.group_id === g.id)
            .map(({ currency, amount }) => ({ currency, amount })),
        }
      : {}),
  }));
}
export async function groupRevision(
  db: D1Database,
  gid: string,
  profile: Profile,
) {
  const row = await db
    .prepare(
      `SELECT g.revision,(SELECT value FROM app_meta WHERE key='instance_id') AS instance_id FROM groups g JOIN participants p ON p.group_id=g.id JOIN memberships m ON m.group_id=p.group_id AND m.participant_id=p.id WHERE g.id=? AND p.profile_id=? AND m.active=1 AND g.deleted_at IS NULL`,
    )
    .bind(gid, profile.id)
    .first<{ revision: number; instance_id: string }>();
  if (!row)
    throw new ApiError(
      403,
      "Group not found or membership is inactive; access is no longer available",
    );
  return row;
}
export async function snapshot(
  db: D1Database,
  gid: string,
  profile: Profile,
  record?: { kind: "expense" | "none"; id?: string },
): Promise<Snapshot> {
  // Authorize before scanning any financial history. Membership is rechecked below.
  await groupRevision(db, gid, profile);
  const results = await db.batch([
    db.prepare("SELECT * FROM groups WHERE id=?").bind(gid),
    db
      .prepare(
        `SELECT p.id,p.display_name,p.profile_id,m.active,m.role FROM participants p JOIN memberships m ON m.group_id=p.group_id AND m.participant_id=p.id WHERE p.group_id=? ORDER BY p.id`,
      )
      .bind(gid),
    db
      .prepare(
        record
          ? "SELECT * FROM expenses WHERE group_id=? AND id=?"
          : "SELECT * FROM expenses WHERE group_id=? ORDER BY date DESC,created_at DESC,id",
      )
      .bind(
        ...(record
          ? [gid, record.kind === "expense" ? record.id || "" : ""]
          : [gid]),
      ),
    db
      .prepare(
        record
          ? "SELECT expense_id,user_id,amount FROM expense_shares WHERE group_id=? AND expense_id=? ORDER BY user_id"
          : "SELECT expense_id,user_id,amount FROM expense_shares WHERE group_id=? ORDER BY user_id",
      )
      .bind(
        ...(record
          ? [gid, record.kind === "expense" ? record.id || "" : ""]
          : [gid]),
      ),
    db
      .prepare(
        record
          ? "SELECT * FROM conversion_adjustments WHERE group_id=? AND id=?"
          : "SELECT * FROM conversion_adjustments WHERE group_id=? ORDER BY date DESC,created_at DESC,id",
      )
      .bind(...(record ? [gid, ""] : [gid])),
    db.prepare("SELECT value FROM app_meta WHERE key='instance_id'"),
  ]);
  const group = results[0].results[0] as unknown as Group | undefined;
  if (!group || group.deleted_at)
    throw new ApiError(
      404,
      "Group not found; existing local recovery copies are preserved",
    );
  const people = results[1].results as unknown as (Omit<
    Participant,
    "active"
  > & { profile_id: string | null; active: number })[];
  const self = people.find((p) => p.profile_id === profile.id && p.active);
  if (!self)
    throw new ApiError(
      403,
      "Your membership is inactive or this group is not accessible",
    );
  const shares = results[3].results as unknown as {
    expense_id: string;
    user_id: string;
    amount: number;
  }[];
  const sharesByExpense = new Map<
    string,
    { user_id: string; amount: number }[]
  >();
  for (const s of shares) {
    const list = sharesByExpense.get(s.expense_id) || [];
    list.push({ user_id: s.user_id, amount: s.amount });
    sharesByExpense.set(s.expense_id, list);
  }
  const value: Snapshot = {
    group,
    members: people.map((p) => ({
      id: p.id,
      display_name: p.display_name,
      active: !!p.active,
      role: p.role,
    })),
    expenses: (results[2].results as unknown as Expense[]).map((e) => ({
      ...e,
      shares: sharesByExpense.get(e.id) || [],
    })),
    conversions: results[4].results as unknown as ConversionAdjustment[],
    self_id: self.id,
    instance_id: String(
      (results[5].results[0] as { value: string } | undefined)?.value,
    ),
    complete: true,
    counts: {
      members: people.length,
      expenses: results[2].results.length,
      shares: shares.length,
      conversions: results[4].results.length,
    },
  };
  return value;
}
function stmt(db: D1Database, sql: string, ...args: unknown[]) {
  return db.prepare(sql).bind(...args);
}
function insertExpenses(db: D1Database, expenses: Expense[]) {
  const json = JSON.stringify(expenses);
  return [
    stmt(
      db,
      `INSERT INTO expenses(id,group_id,created_by,payer_id,description,category,amount,currency,date,version,created_at,auto_participant_id,split_method) SELECT json_extract(value,'$.id'),json_extract(value,'$.group_id'),json_extract(value,'$.created_by'),json_extract(value,'$.payer_id'),json_extract(value,'$.description'),COALESCE(json_extract(value,'$.category'),''),json_extract(value,'$.amount'),json_extract(value,'$.currency'),json_extract(value,'$.date'),json_extract(value,'$.version'),json_extract(value,'$.created_at'),json_extract(value,'$.auto_participant_id'),json_extract(value,'$.split_method') FROM json_each(?)`,
      json,
    ),
    stmt(
      db,
      `INSERT INTO expense_shares(expense_id,group_id,user_id,amount) SELECT json_extract(e.value,'$.id'),json_extract(e.value,'$.group_id'),json_extract(s.value,'$.user_id'),CAST(json_extract(s.value,'$.amount') AS INTEGER) FROM json_each(?) e,json_each(e.value,'$.shares') s`,
      json,
    ),
  ];
}
function insertConversions(
  db: D1Database,
  conversions: ConversionAdjustment[],
) {
  return stmt(
    db,
    `INSERT INTO conversion_adjustments(id,group_id,created_by,sender_id,recipient_id,amount,currency,date,version,created_at,conversion_id,conversion_rate,conversion_from) SELECT json_extract(value,'$.id'),json_extract(value,'$.group_id'),json_extract(value,'$.created_by'),json_extract(value,'$.sender_id'),json_extract(value,'$.recipient_id'),json_extract(value,'$.amount'),json_extract(value,'$.currency'),json_extract(value,'$.date'),json_extract(value,'$.version'),json_extract(value,'$.created_at'),json_extract(value,'$.conversion_id'),json_extract(value,'$.conversion_rate'),json_extract(value,'$.conversion_from') FROM json_each(?)`,
    JSON.stringify(conversions),
  );
}
export async function restorePreview(
  db: D1Database,
  profile: Profile,
  input: unknown,
) {
  const backup = await validateBackup(input);
  const current = await snapshot(db, backup.group.id, profile);
  assert(
    current.group.owner_id === current.self_id,
    "Only the current owner can restore",
    403,
  );
  assert(
    backup.group.currency === current.group.currency,
    "Backup currency differs",
  );
  assert(
    new Set([...current.members, ...backup.members].map((member) => member.id))
      .size <= 200,
    "A space supports at most 200 historical participants",
  );
  const diff = differences(backup, current);
  return {
    ...diff,
    confirmation: await webDigest(
      canonical({
        checksum: backup.checksum,
        revision: current.group.revision,
        instance: current.instance_id,
        owner: current.self_id,
      }),
    ),
    group_id: current.group.id,
  };
}
export async function mutate(db: D1Database, profile: Profile, write: Write) {
  requireThat(isRecord(write), "Invalid request");
  id(write.requestId);
  requireThat(
    typeof write.action === "string" &&
      write.payload &&
      typeof write.payload === "object" &&
      !Array.isArray(write.payload),
    "Invalid request",
  );
  const p = write.payload as Record<string, any>;
  const action = write.action;
  const actor = profile.id;
  const fingerprint = await webDigest(canonical({ action, payload: p }));
  const receipt = async () => {
    const r = await stmt(
      db,
      "SELECT fingerprint,result FROM write_requests WHERE actor=? AND request_id=?",
      actor,
      write.requestId,
    ).first<{ fingerprint: string; result: string }>();
    if (r) {
      assert(
        r.fingerprint === fingerprint,
        "Request ID was used with different data",
        409,
      );
      return JSON.parse(r.result);
    }
    return null;
  };
  const previous = await receipt();
  if (previous) return previous;
  const now = new Date().toISOString(),
    rid = crypto.randomUUID();
  let gid: string | null = null;
  let expected: number | undefined;
  let state: Snapshot | undefined;
  let guardExtra = "1";
  let guardArgs: unknown[] = [];
  let result: Record<string, unknown> = { id: rid };
  const statements: D1PreparedStatement[] = [];
  if (action === "space_order") {
    assert(
      Array.isArray(p.items) && p.items.length <= 200,
      "Invalid space order",
    );
    const seen = new Set<string>();
    for (const [position, item] of p.items.entries()) {
      requireThat(isRecord(item), "Invalid space preference");
      id(item.id);
      assert(!seen.has(item.id), "Invalid space preference");
      seen.add(item.id);
      guardExtra +=
        " AND EXISTS(SELECT 1 FROM participants p JOIN memberships m ON m.group_id=p.group_id AND m.participant_id=p.id JOIN groups g ON g.id=p.group_id WHERE p.group_id=? AND p.profile_id=? AND m.active=1 AND g.deleted_at IS NULL)";
      guardArgs.push(item.id, actor);
      statements.push(
        stmt(
          db,
          "INSERT INTO space_preferences(profile_id,group_id,favorite,position) VALUES(?,?,?,?) ON CONFLICT(profile_id,group_id) DO UPDATE SET favorite=excluded.favorite,position=excluded.position",
          actor,
          item.id,
          0,
          position,
        ),
      );
    }
  } else if (action === "profile_update") {
    label(p.display_name);
    statements.push(
      stmt(
        db,
        "UPDATE profiles SET display_name=? WHERE id=?",
        p.display_name.trim(),
        actor,
      ),
      stmt(
        db,
        `UPDATE groups SET revision=revision+1 WHERE id IN (SELECT p.group_id FROM participants p JOIN memberships m ON m.group_id=p.group_id AND m.participant_id=p.id WHERE p.profile_id=? AND p.display_name<>? AND m.active=1)`,
        actor,
        p.display_name.trim(),
      ),
      stmt(
        db,
        `UPDATE participants SET display_name=? WHERE profile_id=? AND EXISTS(SELECT 1 FROM memberships m WHERE m.group_id=participants.group_id AND m.participant_id=participants.id AND m.active=1)`,
        p.display_name.trim(),
        actor,
      ),
    );
    result = { id: actor };
  } else if (action === "group_create") {
    label(p.name);
    assert(Object.hasOwn(currencies, p.currency), "Unsupported currency");
    assert(
      ["house", "plane", "mountain", "party", "people"].includes(
        p.icon || "house",
      ),
      "Invalid space icon",
    );
    gid = rid;
    const participant = crypto.randomUUID();
    statements.push(
      stmt(
        db,
        "INSERT INTO groups(id,name,currency,owner_id,revision,created_at) VALUES(?,?,?,?,1,?)",
        gid,
        p.name.trim(),
        p.currency,
        participant,
        now,
      ),
      stmt(
        db,
        "INSERT INTO participants(id,group_id,profile_id,display_name) VALUES(?,?,?,?)",
        participant,
        gid,
        actor,
        profile.display_name,
      ),
      stmt(
        db,
        "INSERT INTO memberships VALUES(?,?,1,'owner')",
        gid,
        participant,
      ),
    );
    statements.push(
      stmt(db, "UPDATE groups SET icon=? WHERE id=?", p.icon || "house", gid),
    );
  } else if (action === "invite_accept") {
    id(p.token);
    const inv = await stmt(
      db,
      "SELECT i.*,g.revision FROM invitations i JOIN groups g ON g.id=i.group_id WHERE token=? AND g.deleted_at IS NULL",
      p.token,
    ).first<{
      id: string;
      group_id: string;
      revoked: number;
      expires_at: string;
      revision: number;
    }>();
    assert(
      inv && !inv.revoked && inv.expires_at > now,
      "Invitation is invalid or expired",
    );
    gid = inv.group_id;
    expected = inv.revision;
    const participant = await stmt(
      db,
      "SELECT id FROM participants WHERE group_id=? AND profile_id=?",
      gid,
      actor,
    ).first<{ id: string }>();
    const pid = participant?.id || crypto.randomUUID();
    guardExtra =
      "EXISTS(SELECT 1 FROM invitations WHERE id=? AND revoked=0 AND expires_at>?)";
    guardArgs = [inv.id, now];
    if (!participant) {
      const count = await stmt(
        db,
        "SELECT COUNT(*) AS total FROM participants WHERE group_id=?",
        gid,
      ).first<{ total: number }>();
      assert(
        count && count.total < 200,
        "A space supports at most 200 historical participants",
      );
      guardExtra +=
        " AND (SELECT COUNT(*) FROM participants WHERE group_id=?)<200";
      guardArgs.push(gid);
      statements.push(
        stmt(
          db,
          "INSERT INTO participants(id,group_id,profile_id,display_name) VALUES(?,?,?,?)",
          pid,
          gid,
          actor,
          profile.display_name,
        ),
      );
    }
    statements.push(
      stmt(
        db,
        "INSERT INTO memberships VALUES(?,?,1,'member') ON CONFLICT(group_id,participant_id) DO UPDATE SET active=1",
        gid,
        pid,
      ),
    );
    result = { id: gid };
  } else if (action === "account_close") {
    const owned = await stmt(
      db,
      "SELECT g.id FROM groups g JOIN participants p ON p.group_id=g.id AND p.id=g.owner_id WHERE p.profile_id=? AND g.deleted_at IS NULL",
      actor,
    ).first();
    assert(
      !owned,
      "Transfer ownership of every group before closing your account",
    );
    guardExtra =
      "NOT EXISTS(SELECT 1 FROM groups g JOIN participants p ON p.group_id=g.id AND p.id=g.owner_id WHERE p.profile_id=? AND g.deleted_at IS NULL)";
    guardArgs = [actor];
    statements.push(
      stmt(
        db,
        "UPDATE groups SET revision=revision+1 WHERE id IN (SELECT group_id FROM participants WHERE profile_id=?)",
        actor,
      ),
      stmt(
        db,
        "UPDATE memberships SET active=0 WHERE (group_id,participant_id) IN (SELECT group_id,id FROM participants WHERE profile_id=?)",
        actor,
      ),
      stmt(
        db,
        "UPDATE participants SET profile_id=NULL WHERE profile_id=?",
        actor,
      ),
      stmt(
        db,
        "UPDATE profiles SET deleted=1,display_name='Closed account' WHERE id=?",
        actor,
      ),
    );
    result = { id: actor };
  } else {
    id(p.group_id);
    gid = p.group_id;
    state = await snapshot(
      db,
      gid!,
      profile,
      action === "expense_save" || action === "expense_delete"
        ? { kind: "expense", id: p.id }
        : action === "restore" || action === "balances_convert"
          ? undefined
          : { kind: "none" },
    );
    expected = state.group.revision;
    const self = state.self_id,
      owner = state.group.owner_id === self;
    const requireOwner = () =>
      assert(owner, "Only the owner can perform this action", 403);
    const member = (pid: unknown, active = false) => {
      id(pid);
      const m = state!.members.find((m) => m.id === pid);
      assert(
        m && (!active || m.active),
        active
          ? "Choose an active group participant"
          : "Unknown historical participant",
      );
      return m;
    };
    if (p.expected_revision !== undefined)
      assert(
        p.expected_revision === expected,
        "The group changed. Refresh and review your action again.",
        409,
      );
    if (action === "group_update") {
      requireOwner();
      label(p.name);
      assert(
        ["house", "plane", "mountain", "party", "people"].includes(p.icon),
        "Invalid space icon",
      );
      assert(
        p.expected_revision === expected,
        "Review the latest space before saving.",
        409,
      );
      statements.push(
        stmt(
          db,
          "UPDATE groups SET name=?,icon=? WHERE id=?",
          p.name.trim(),
          p.icon,
          gid,
        ),
      );
      result = { id: gid };
    } else if (action === "group_delete") {
      requireOwner();
      assert(
        p.confirm_name === state.group.name && p.expected_revision === expected,
        "Confirm the current space name before deleting.",
        409,
      );
      statements.push(
        stmt(db, "UPDATE groups SET deleted_at=? WHERE id=?", now, gid),
        stmt(db, "UPDATE invitations SET revoked=1 WHERE group_id=?", gid),
      );
      result = { id: gid };
    } else if (action === "balances_convert") {
      assert(
        p.expected_revision === expected && p.confirm === true,
        "Review and confirm the latest conversion preview.",
        409,
      );
      assert(
        p.rates && typeof p.rates === "object" && !Array.isArray(p.rates),
        "Invalid exchange rates",
      );
      const rows = checked(() =>
        conversionPlan(state!, p.rates, rid, validDate(p.date)),
      );
      assert(
        state.conversions.length + rows.length <= MAX_HISTORY_ROWS,
        "Space history limit reached",
      );
      const expenseIds = new Set(state.expenses.map((expense) => expense.id));
      assert(
        rows.every((row) => !expenseIds.has(row.id)),
        "Duplicate record",
      );
      statements.push(insertConversions(db, rows));
      result = { id: gid };
    } else if (action === "invite_create") {
      requireOwner();
      const token = crypto.randomUUID();
      statements.push(
        stmt(
          db,
          "INSERT INTO invitations(id,group_id,token,expires_at) VALUES(?,?,?,?)",
          rid,
          gid,
          token,
          new Date(Date.now() + 7 * 86400000).toISOString(),
        ),
      );
      result = { id: rid, token };
    } else if (action === "invite_revoke") {
      requireOwner();
      statements.push(
        stmt(
          db,
          "UPDATE invitations SET revoked=1 WHERE id=? AND group_id=?",
          p.id,
          gid,
        ),
      );
      result = { id: p.id };
    } else if (action === "member_remove") {
      requireOwner();
      member(p.participant_id, true);
      assert(
        p.participant_id !== state.group.owner_id,
        "Transfer ownership before removing the last owner",
      );
      assert(
        p.expected_revision === expected,
        "Refresh before changing membership",
        409,
      );
      statements.push(
        stmt(
          db,
          "UPDATE memberships SET active=0 WHERE group_id=? AND participant_id=?",
          gid,
          p.participant_id,
        ),
      );
      statements.push(
        stmt(
          db,
          "UPDATE invitations SET revoked=1 WHERE group_id=? AND revoked=0",
          gid,
        ),
      );
      result = { id: p.participant_id };
    } else if (action === "owner_transfer") {
      requireOwner();
      member(p.participant_id, true);
      assert(
        p.expected_revision === expected,
        "Refresh before transferring ownership",
        409,
      );
      statements.push(
        stmt(
          db,
          "UPDATE memberships SET role='member' WHERE group_id=? AND participant_id=?",
          gid,
          self,
        ),
        stmt(
          db,
          "UPDATE memberships SET role='owner' WHERE group_id=? AND participant_id=?",
          gid,
          p.participant_id,
        ),
        stmt(
          db,
          "UPDATE groups SET owner_id=? WHERE id=?",
          p.participant_id,
          gid,
        ),
      );
      result = { id: p.participant_id };
    } else if (action === "expense_save" || action === "expense_delete") {
      if (p.instance_id)
        assert(
          p.instance_id === state.instance_id,
          "The database changed. Review the saved device expense before retrying.",
          409,
        );
      const old = p.id ? state.expenses.find((e) => e.id === p.id) : undefined;
      if (p.id) {
        assert(old, "Expense no longer exists", 404);
        assert(
          owner || old.created_by === self,
          "Only the creator or owner can change this expense",
          403,
        );
        assert(
          old.version === p.version,
          "This expense changed. Reopen its latest version.",
          409,
        );
      }
      if (action === "expense_delete") {
        assert(old, "Expense ID required");
        statements.push(
          stmt(
            db,
            "DELETE FROM expenses WHERE id=? AND group_id=?",
            old.id,
            gid,
          ),
        );
        result = { id: old.id };
      } else {
        const correction = !!old && owner && p.historical === true;
        assert(
          !p.historical || correction,
          "Historical corrections require an existing expense and owner access",
        );
        member(p.payer_id, !correction);
        label(p.description, 160);
        const total = amount(p.amount);
        assert(
          typeof p.currency === "string" &&
            Object.hasOwn(currencies, p.currency),
          "Unsupported currency",
        );
        assert(
          !old || old.currency === p.currency,
          "Existing record currency cannot be changed; recreate it instead",
        );
        assert(
          Array.isArray(p.shares) && p.shares.length > 0,
          "Select participants",
        );
        p.shares.forEach((s: unknown) => {
          requireThat(isRecord(s), "Invalid expense share");
          member(s.user_id, !correction);
        });
        assert(["equal", "custom"].includes(p.split), "Invalid split method");
        const shares =
          p.split === "equal"
            ? equalSplit(
                BigInt(total),
                p.shares.map((s: any) => s.user_id),
              )
            : p.shares.map((s: any) => ({
                user_id: s.user_id,
                amount: amount(s.amount, false),
              }));
        validateShares(BigInt(total), shares);
        const auto =
          p.split === "custom" ? (p.auto_participant_id ?? null) : null;
        assert(
          auto === null ||
            shares.some((s: { user_id: string }) => s.user_id === auto),
          "Invalid automatic share participant",
        );
        const e: Expense = {
          auto_participant_id: auto,
          split_method:
            old && p.split_method === null && old.split_method == null
              ? null
              : p.split,
          id: old?.id || write.requestId,
          group_id: gid!,
          created_by: old?.created_by || self,
          payer_id: p.payer_id,
          description: p.description.trim(),
          category: old?.category || "",
          amount: total,
          currency: p.currency as keyof typeof currencies,
          date: validDate(p.date),
          version: (old?.version || 0) + 1,
          created_at: old?.created_at || now,
          shares,
        };
        if (!old) {
          const collision = await stmt(
            db,
            "SELECT 1 FROM conversion_adjustments WHERE id=? AND group_id=?",
            e.id,
            gid,
          ).first();
          assert(!collision, "Duplicate record");
          const count = await stmt(
            db,
            "SELECT total FROM expense_counts WHERE group_id=?",
            gid,
          ).first<{ total: number }>();
          assert(
            (count?.total ?? 0) < MAX_HISTORY_ROWS,
            "Space history limit reached",
          );
        }
        if (old)
          statements.push(
            stmt(
              db,
              "DELETE FROM expenses WHERE id=? AND group_id=?",
              old.id,
              gid,
            ),
          );
        statements.push(...insertExpenses(db, [e]));
        result = { id: e.id };
      }
    } else if (action === "restore") {
      requireOwner();
      const backup = await validateBackup(p.backup);
      assert(
        backup.group.id === gid &&
          backup.group.currency === state.group.currency,
        "Wrong group or currency",
      );
      const preview = await restorePreview(db, profile, backup);
      assert(
        p.confirmation === preview.confirmation &&
          p.expected_revision === expected,
        "Restore preview is stale. Preview again.",
        409,
      );
      assert(p.confirm === true, "Explicit confirmation is required");
      const preserved = await makeBackup(state);
      statements.push(
        stmt(
          db,
          "INSERT INTO recovery_points VALUES(?,?,?,?,?)",
          rid,
          gid,
          now,
          JSON.stringify(preserved),
          "before device restore",
        ),
      );
      // Restore financial history only. Never trust ownership, account links, or active roles from a device.
      for (const m of backup.members.filter(
        (m) => !state!.members.some((n) => n.id === m.id),
      )) {
        statements.push(
          stmt(
            db,
            "INSERT INTO participants(id,group_id,profile_id,display_name) VALUES(?,?,NULL,?)",
            m.id,
            gid,
            m.display_name,
          ),
          stmt(db, "INSERT INTO memberships VALUES(?,?,0,'member')", gid, m.id),
        );
      }
      const maxVersion =
        Math.max(
          0,
          ...state.expenses.map((e) => e.version),
          ...state.conversions.map((r) => r.version),
          ...backup.expenses.map((e) => e.version),
          ...backup.conversions.map((r) => r.version),
        ) + 1;
      assert(
        Number.isSafeInteger(maxVersion),
        "Backup record versions exceed the supported range",
      );
      statements.push(
        stmt(db, "DELETE FROM expenses WHERE group_id=?", gid),
        stmt(db, "DELETE FROM conversion_adjustments WHERE group_id=?", gid),
        ...insertExpenses(
          db,
          backup.expenses.map((e) => ({ ...e, version: maxVersion })),
        ),
        insertConversions(
          db,
          backup.conversions.map((r) => ({ ...r, version: maxVersion })),
        ),
        stmt(
          db,
          "DELETE FROM recovery_points WHERE group_id=? AND id NOT IN (SELECT id FROM recovery_points WHERE group_id=? ORDER BY created_at DESC,id DESC LIMIT 3)",
          gid,
          gid,
        ),
      );
      result = { id: gid, preserved_id: rid };
    } else throw new ApiError(400, "Unknown action");
  }
  let condition = "EXISTS(SELECT 1 FROM profiles WHERE id=? AND deleted=0)";
  const args: unknown[] = [actor];
  if (expected !== undefined) {
    condition += " AND EXISTS(SELECT 1 FROM groups WHERE id=? AND revision=?)";
    args.push(gid, expected);
    if (action !== "invite_accept") {
      condition +=
        " AND EXISTS(SELECT 1 FROM participants p JOIN memberships m ON m.group_id=p.group_id AND m.participant_id=p.id WHERE p.group_id=? AND p.profile_id=? AND m.active=1)";
      args.push(gid, actor);
    }
  }
  condition += " AND (" + guardExtra + ")";
  args.push(...guardArgs);
  const guard = crypto.randomUUID();
  const batch = [
    stmt(
      db,
      `INSERT INTO mutation_guards(id,valid) VALUES(?,CASE WHEN ${condition} THEN 1 ELSE 0 END)`,
      guard,
      ...args,
    ),
    ...statements,
  ];
  if (gid && expected !== undefined)
    batch.push(
      stmt(db, "UPDATE groups SET revision=revision+1 WHERE id=?", gid),
    );
  // Verify totals before commit, even when a future code path changes the insertion logic.
  if (gid && (action === "restore" || action === "expense_save"))
    batch.push(
      stmt(
        db,
        `INSERT INTO mutation_guards(id,valid) SELECT ?,CASE WHEN NOT EXISTS(SELECT 1 FROM expenses e WHERE group_id=? ${action === "expense_save" ? "AND e.id=?" : ""} AND (e.amount<>(SELECT COALESCE(SUM(s.amount),-1) FROM expense_shares s WHERE s.expense_id=e.id) OR NOT EXISTS(SELECT 1 FROM expense_shares s WHERE s.expense_id=e.id))) THEN 1 ELSE 0 END`,
        guard + "-totals",
        gid,
        ...(action === "expense_save" ? [result.id] : []),
      ),
    );
  batch.push(
    stmt(
      db,
      "INSERT INTO write_requests(actor,request_id,fingerprint,result) VALUES(?,?,?,?)",
      actor,
      write.requestId,
      fingerprint,
      JSON.stringify(result),
    ),
    stmt(
      db,
      "DELETE FROM mutation_guards WHERE id IN (?,?)",
      guard,
      guard + "-totals",
    ),
  );
  try {
    await db.batch(batch);
  } catch (error) {
    const committed = await receipt();
    if (committed) return committed;
    if (
      String(error).includes("CHECK constraint") ||
      String(error).includes("UNIQUE constraint")
    )
      throw new ApiError(
        409,
        "The group changed while saving. Refresh and try again.",
        "conflict",
      );
    throw error;
  }
  return result;
}
