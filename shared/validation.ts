import { convertAmount } from "./conversion";
import {
  currencyLedgers,
  currencies,
  validDate,
  validateShares,
  MAX_AMOUNT,
} from "../src/lib/money";
import type { Backup, Snapshot, ConversionAdjustment, Expense } from "./model";
export const MAX_HISTORY_ROWS: number = 20_000;
export class ValidationError extends Error {}
export function requireThat(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) throw new ValidationError(message);
}
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
export function keys(v: unknown, allowed: string[]) {
  requireThat(isRecord(v), "Expected an object");
  requireThat(
    Object.keys(v).every((k) => allowed.includes(k)),
    "Unexpected fields in snapshot",
  );
}
export function id(v: unknown): asserts v is string {
  requireThat(
    typeof v === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(v),
    "Invalid identifier",
  );
}
export function label(v: unknown, max = 80): asserts v is string {
  requireThat(
    typeof v === "string" && v.trim().length > 0 && v.length <= max,
    "Invalid display text",
  );
}
export function integer(
  v: unknown,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
): asserts v is number {
  requireThat(
    typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max,
    "Invalid integer",
  );
}
export function timestamp(v: unknown): asserts v is string {
  requireThat(
    typeof v === "string" &&
      /^\d{4}-\d\d-\d\dT/.test(v) &&
      Number.isFinite(Date.parse(v)),
    "Invalid timestamp",
  );
}
export function amount(v: unknown, positive = true): number {
  requireThat(typeof v === "number" || typeof v === "string", "Invalid amount");
  requireThat(/^\d+$/.test(String(v)), "Use integer minor units");
  const n = BigInt(v);
  requireThat(
    n >= (positive ? 1n : 0n) && n <= MAX_AMOUNT,
    "Amount outside supported range",
  );
  return Number(n);
}
function validateLedgerUnchecked(value: unknown, legacy: boolean) {
  requireThat(isRecord(value), "Invalid ledger");
  const { group, members, expenses } = value;
  const conversions = legacy ? value.repayments : value.conversions;
  keys(group, [
    "id",
    "name",
    "currency",
    "owner_id",
    "revision",
    "created_at",
    "icon",
    "deleted_at",
  ]);
  requireThat(isRecord(group), "Invalid group");
  id(group.id);
  id(group.owner_id);
  label(group.name);
  integer(group.revision, 1);
  timestamp(group.created_at);
  requireThat(
    typeof group.currency === "string" &&
      Object.hasOwn(currencies, group.currency),
    "Unsupported currency",
  );
  requireThat(
    Array.isArray(members) && members.length > 0 && members.length <= 200,
    "Invalid participants",
  );
  requireThat(
    Array.isArray(expenses) &&
      expenses.length <= MAX_HISTORY_ROWS &&
      Array.isArray(conversions) &&
      conversions.length <= MAX_HISTORY_ROWS,
    "Invalid history",
  );
  const ids = new Set<string>();
  for (const m of members) {
    keys(m, ["id", "display_name", "active", "role"]);
    id(m.id);
    label(m.display_name);
    requireThat(
      typeof m.active === "boolean" && ["owner", "member"].includes(m.role),
      "Invalid membership",
    );
    requireThat(!ids.has(m.id), "Duplicate participant");
    ids.add(m.id);
  }
  requireThat(ids.has(group.owner_id), "Missing historical owner");
  const seen = new Set<string>();
  for (const e of expenses) {
    keys(e, [
      "id",
      "group_id",
      "created_by",
      "payer_id",
      "auto_participant_id",
      "split_method",
      "description",
      "category",
      "amount",
      "currency",
      "date",
      "version",
      "created_at",
      "shares",
    ]);
    requireThat(
      e.split_method == null || ["equal", "custom"].includes(e.split_method),
      "Invalid split method",
    );
    id(e.id);
    requireThat(!seen.has(e.id), "Duplicate record");
    seen.add(e.id);
    requireThat(
      e.group_id === group.id &&
        typeof e.currency === "string" &&
        Object.hasOwn(currencies, e.currency),
      "Cross-group or currency mismatch",
    );
    requireThat(
      ids.has(e.payer_id) && ids.has(e.created_by),
      "Unknown payer or creator",
    );
    label(e.description, 160);
    if (e.category) label(e.category, 80);
    integer(e.amount, 1, Number(MAX_AMOUNT));
    integer(e.version, 1);
    timestamp(e.created_at);
    validDate(e.date);
    requireThat(Array.isArray(e.shares), "Missing shares");
    requireThat(
      e.auto_participant_id == null ||
        (typeof e.auto_participant_id === "string" &&
          e.shares.some(
            (s: { user_id: string }) => s.user_id === e.auto_participant_id,
          )),
      "Invalid automatic share participant",
    );
    for (const s of e.shares) {
      keys(s, ["user_id", "amount"]);
      requireThat(ids.has(s.user_id), "Unknown share participant");
      amount(s.amount, false);
    }
    validateShares(BigInt(e.amount), e.shares);
  }
  for (const r of conversions) {
    keys(r, [
      "id",
      "group_id",
      "created_by",
      "sender_id",
      "recipient_id",
      "conversion_id",
      "conversion_rate",
      "conversion_from",
      "amount",
      "currency",
      "date",
      "version",
      "created_at",
    ]);
    if (!legacy || r.conversion_id != null) {
      id(r.conversion_id);
      requireThat(
        typeof r.conversion_rate === "string" &&
          typeof r.conversion_from === "string",
        "Missing conversion metadata",
      );
    } else
      requireThat(
        r.conversion_rate == null && r.conversion_from == null,
        "Unlinked conversion metadata",
      );
    id(r.id);
    requireThat(!seen.has(r.id), "Duplicate record");
    seen.add(r.id);
    requireThat(
      r.group_id === group.id &&
        typeof r.currency === "string" &&
        Object.hasOwn(currencies, r.currency),
      "Cross-group or currency mismatch",
    );
    requireThat(
      ids.has(r.sender_id) &&
        ids.has(r.recipient_id) &&
        ids.has(r.created_by) &&
        r.sender_id !== r.recipient_id,
      "Invalid adjustment participants",
    );
    integer(r.amount, 1, Number(MAX_AMOUNT));
    integer(r.version, 1);
    timestamp(r.created_at);
    validDate(r.date);
  }
  const conversionPairs = new Map<string, typeof conversions>();
  for (const r of conversions) {
    if (r.conversion_id) {
      const pair = conversionPairs.get(r.conversion_id) || [];
      pair.push(r);
      conversionPairs.set(r.conversion_id, pair);
    }
  }
  for (const pair of conversionPairs.values()) {
    requireThat(pair.length === 2, "Conversion requires two linked entries");
    const source = pair.find((r) => r.currency === r.conversion_from),
      target = pair.find((r) => r.currency !== r.conversion_from);
    requireThat(
      source &&
        target &&
        target.currency === group.currency &&
        source.sender_id === target.recipient_id &&
        source.recipient_id === target.sender_id &&
        source.conversion_rate === target.conversion_rate &&
        source.conversion_from === target.conversion_from,
      "Invalid conversion pair",
    );
    requireThat(
      convertAmount(
        BigInt(source.amount),
        source.currency,
        target.currency,
        source.conversion_rate!,
      ) === BigInt(target.amount),
      "Conversion amounts do not match the rate",
    );
  }
  currencyLedgers(
    [...ids],
    expenses,
    conversions,
    group.currency as keyof typeof currencies,
  );
}
export function validateLedger(
  value: unknown,
): asserts value is Pick<
  Backup,
  "group" | "members" | "expenses" | "conversions"
>;
export function validateLedger(value: unknown, legacy: true): void;
export function validateLedger(value: unknown, legacy = false): void {
  try {
    validateLedgerUnchecked(value, legacy);
  } catch (e) {
    throw e instanceof ValidationError
      ? e
      : new ValidationError(e instanceof Error ? e.message : "Invalid ledger");
  }
}
// Normalize the old on-device/API ledger after validating its original entries.
export function upgradeLegacyLedger(value: Record<string, unknown>) {
  validateLedger(value, true);
  const old = value as {
    expenses: Expense[];
    repayments: ConversionAdjustment[];
  };
  const expenses = [...old.expenses];
  const conversions: ConversionAdjustment[] = [];
  for (const row of old.repayments) {
    if (row.conversion_id != null) {
      conversions.push(row);
      continue;
    }
    const {
      id,
      group_id,
      created_by,
      sender_id,
      recipient_id,
      amount,
      currency,
      date,
      created_at,
      version,
    } = row;
    expenses.push({
      id,
      group_id,
      created_by,
      payer_id: sender_id,
      amount,
      currency,
      date,
      created_at,
      version: version + 1,
      description: "Historical repayment",
      category: "",
      auto_participant_id: null,
      split_method: "custom",
      shares: [{ user_id: recipient_id, amount }],
    });
  }
  const rest = { ...value };
  delete rest.repayments;
  return { ...rest, expenses, conversions };
}
export function readSnapshot(value: unknown): Snapshot {
  if (isRecord(value) && Object.hasOwn(value, "repayments")) {
    keys(value, [
      "group",
      "members",
      "expenses",
      "repayments",
      "instance_id",
      "self_id",
      "complete",
      "counts",
    ]);
    const counts = value.counts;
    keys(counts, ["members", "expenses", "shares", "repayments"]);
    requireThat(
      isRecord(counts) &&
        Array.isArray(value.expenses) &&
        Array.isArray(value.repayments) &&
        typeof counts.shares === "number" &&
        counts.expenses === value.expenses.length &&
        counts.repayments === value.repayments.length,
      "Incomplete history counts",
    );
    const upgraded = upgradeLegacyLedger(value);
    const migrated = value.repayments.length - upgraded.conversions.length;
    value = {
      ...upgraded,
      counts: {
        members: counts.members,
        expenses: upgraded.expenses.length,
        conversions: upgraded.conversions.length,
        shares: counts.shares + migrated,
      },
    };
  }
  validateSnapshot(value);
  return value;
}
export function validateSnapshot(value: unknown): asserts value is Snapshot {
  keys(value, [
    "group",
    "members",
    "expenses",
    "conversions",
    "instance_id",
    "self_id",
    "complete",
    "counts",
  ]);
  validateLedger(value);
  const s = value as Snapshot;
  id(s.instance_id);
  id(s.self_id);
  requireThat(s.complete === true, "Incomplete synchronization");
  requireThat(
    s.members.some((m) => m.id === s.self_id),
    "Missing current participant",
  );
  keys(s.counts, ["members", "expenses", "shares", "conversions"]);
  requireThat(
    s.counts.members === s.members.length &&
      s.counts.expenses === s.expenses.length &&
      s.counts.conversions === s.conversions.length &&
      s.counts.shares === s.expenses.reduce((n, e) => n + e.shares.length, 0),
    "Incomplete history counts",
  );
}
