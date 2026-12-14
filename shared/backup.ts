import type { Backup, Snapshot } from "./model";
import {
  keys,
  isRecord,
  upgradeLegacyLedger,
  requireThat,
  timestamp,
  validateLedger,
  validateSnapshot,
} from "./validation";
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object")
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map(
          (k) =>
            JSON.stringify(k) +
            ":" +
            canonical((value as Record<string, unknown>)[k]),
        )
        .join(",") +
      "}"
    );
  return JSON.stringify(value);
}
export type Digest = (text: string) => Promise<string>;
export const webDigest: Digest = async (text) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
    ),
  )
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
export async function makeBackup(
  snapshot: Snapshot,
  digest: Digest = webDigest,
): Promise<Backup> {
  validateSnapshot(snapshot);
  const { group, members, expenses, conversions, instance_id } = snapshot;
  const content = {
    format: "evenly-backup" as const,
    version: 3 as const,
    synchronized_at: new Date().toISOString(),
    instance_id,
    server_revision: group.revision,
    group,
    members,
    expenses,
    conversions,
  };
  return { ...content, checksum: await digest(canonical(content)) };
}
export async function validateBackup(
  value: unknown,
  digest: Digest = webDigest,
): Promise<Backup> {
  requireThat(isRecord(value), "Expected an object");
  const legacy = value.version === 1 || value.version === 2;
  requireThat(
    value.format === "evenly-backup" && (legacy || value.version === 3),
    "Unsupported backup version",
  );
  keys(value, [
    "format",
    "version",
    "synchronized_at",
    "instance_id",
    "server_revision",
    "group",
    "members",
    "expenses",
    legacy ? "repayments" : "conversions",
    "checksum",
  ]);
  const { checksum, ...content } = value;
  requireThat(
    typeof checksum === "string" &&
      checksum === (await digest(canonical(content))),
    "Backup checksum mismatch",
  );
  const ledger = legacy ? upgradeLegacyLedger(content) : content;
  validateLedger(ledger);
  timestamp(value.synchronized_at);
  requireThat(
    typeof value.instance_id === "string" && value.instance_id.length <= 128,
    "Invalid database identity",
  );
  requireThat(
    value.version !== 1 ||
      [...ledger.expenses, ...ledger.conversions].every(
        (r) => r.currency === ledger.group.currency,
      ),
    "Version 1 requires a single currency",
  );
  requireThat(
    value.server_revision === ledger.group.revision,
    "Revision mismatch",
  );
  if (!legacy) return value as Backup;
  const upgraded = { ...ledger, version: 3 } as Omit<Backup, "checksum">;
  return { ...upgraded, checksum: await digest(canonical(upgraded)) };
}
export type BackupCopies = { versions: Backup[]; protected: Backup | null };
export interface BackupStore {
  get(account: string, group: string): Promise<BackupCopies | null>;
  put(account: string, group: string, value: BackupCopies): Promise<void>;
  list(account: string): Promise<string[]>;
  lock?<T>(key: string, action: () => Promise<T>): Promise<T>;
}
async function saveBackupUnlocked(
  store: BackupStore,
  account: string,
  snapshot: Snapshot,
  digest: Digest = webDigest,
) {
  const next = await makeBackup(snapshot, digest);
  const copies = (await store.get(account, snapshot.group.id)) || {
    versions: [],
    protected: null,
  };
  const versions = await Promise.all(
    copies.versions.map((b) => validateBackup(b, digest)),
  );
  const last = versions[0];
  const empty = next.expenses.length + next.conversions.length === 0;
  const reset =
    !!last &&
    (next.instance_id !== last.instance_id ||
      next.server_revision < last.server_revision ||
      (empty && last.expenses.length + last.conversions.length > 0));
  if (
    last &&
    next.instance_id === last.instance_id &&
    next.server_revision === last.server_revision
  ) {
    requireThat(
      canonical(last.group) === canonical(next.group) &&
        canonical(last.members) === canonical(next.members) &&
        canonical(last.expenses) === canonical(next.expenses) &&
        canonical(last.conversions) === canonical(next.conversions),
      "History changed without a revision",
    );
    return { backup: last, warning: "" };
  }
  if (
    last &&
    next.instance_id === last.instance_id &&
    next.server_revision < last.server_revision
  ) {
    return {
      backup: last,
      warning:
        "The server revision moved backwards. Existing device history has been preserved; review server recovery before replacing it.",
    };
  }
  const protectedCopy = reset ? copies.protected || last : copies.protected;
  await store.put(account, snapshot.group.id, {
    versions: [next, ...copies.versions].slice(0, 3),
    protected: protectedCopy,
  });
  return {
    backup: next,
    warning: reset
      ? "An apparent reset was detected. The earlier recovery point has been preserved."
      : "",
  };
}
// Serialize read/validate/write across refreshes. Web storage also locks across tabs.
const pending = new WeakMap<BackupStore, Map<string, Promise<unknown>>>();
export async function saveBackup(
  store: BackupStore,
  account: string,
  snapshot: Snapshot,
  digest: Digest = webDigest,
) {
  let queue = pending.get(store);
  if (!queue) {
    queue = new Map();
    pending.set(store, queue);
  }
  const key = JSON.stringify([account, snapshot.group.id]);
  const previous = queue.get(key) || Promise.resolve();
  const action = () => saveBackupUnlocked(store, account, snapshot, digest);
  const result = previous
    .catch(() => {})
    .then(() => (store.lock ? store.lock(key, action) : action()));
  queue.set(key, result);
  try {
    return await result;
  } finally {
    if (queue.get(key) === result) queue.delete(key);
  }
}
export function differences(old: Backup, current: Snapshot) {
  const change = (a: { id: string }[], b: { id: string }[]) => ({
    added: a.filter((x) => !b.some((y) => x.id === y.id)).length,
    removed: b.filter((x) => !a.some((y) => x.id === y.id)).length,
    changed: a.filter((x) =>
      b.some((y) => x.id === y.id && canonical(x) !== canonical(y)),
    ).length,
  });
  return {
    backup_time: old.synchronized_at,
    backup_revision: old.server_revision,
    current_revision: current.group.revision,
    older: old.server_revision < current.group.revision,
    expenses: change(old.expenses, current.expenses),
    conversions: change(old.conversions, current.conversions),
  };
}
