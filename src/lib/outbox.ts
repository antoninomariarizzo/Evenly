import type { Snapshot, Write, Expense } from "./types";
import { validateSnapshot } from "../../shared/validation";
import { localStore } from "./localStore";
export type PendingExpense = {
  write: Write;
  expense: Expense;
  instance: string;
  sequence?: number;
  dependsOn?: string;
  committed?: boolean;
  conflict?: boolean;
  error?: string;
};
function ordered(queue: PendingExpense[]) {
  return [...queue].sort(
    (a, b) =>
      (a.sequence || 0) - (b.sequence || 0) ||
      a.expense.created_at.localeCompare(b.expense.created_at) ||
      a.write.requestId.localeCompare(b.write.requestId),
  );
}
async function enqueue(account: string, state: Snapshot, write: Write) {
  const q = ordered(await localStore.list<PendingExpense>(account, "pending:"));
  const view = overlayExpenses(state, q)!;
  const p = write.payload,
    old = p.id ? view.expenses.find((e) => e.id === p.id) : undefined;
  if (p.group_id !== state.group.id)
    throw new Error("Space does not match the downloaded history.");
  const deleting = write.action === "expense_delete";
  if (p.id && (!old || old.version !== p.version))
    throw new Error("This expense changed. Reopen its latest version.");
  if (
    old &&
    old.created_by !== state.self_id &&
    state.group.owner_id !== state.self_id
  )
    throw new Error("Only the creator or owner can change this expense");
  if (deleting && !old) throw new Error("Expense no longer exists");
  const expense: Expense = deleting
    ? old!
    : {
        auto_participant_id:
          p.auto_participant_id == null ? null : String(p.auto_participant_id),
        split_method:
          old && p.split_method === null && old.split_method == null
            ? null
            : (p.split as "equal" | "custom"),
        id: old?.id || write.requestId,
        group_id: state.group.id,
        created_by: old?.created_by || state.self_id,
        payer_id: String(p.payer_id),
        description: String(p.description),
        category: old?.category || "",
        amount: Number(p.amount),
        currency: p.currency as Expense["currency"],
        date: String(p.date),
        version: old ? old.version + 1 : 1,
        created_at: old?.created_at || new Date().toISOString(),
        shares: p.shares as Expense["shares"],
      };
  if (old && expense.currency !== old.currency)
    throw new Error(
      "Existing record currency cannot be changed; recreate it instead",
    );
  const previous = q.filter((item) => item.expense.id === expense.id).at(-1);
  if (previous?.conflict)
    throw new Error(
      "Resolve the conflicting change before editing this expense again.",
    );
  const item: PendingExpense = {
    write: { ...write, payload: { ...p, instance_id: state.instance_id } },
    expense,
    instance: state.instance_id,
    sequence: Math.max(0, ...q.map((i) => i.sequence || 0)) + 1,
    dependsOn: previous?.write.requestId,
  };
  validateSnapshot(overlayExpenses(state, [...q, item]));
  if (!deleting) {
    const historical =
      !!old && state.group.owner_id === state.self_id && p.historical === true;
    if (p.historical && !historical)
      throw new Error(
        "Historical corrections require an existing expense and owner access",
      );
    if (
      [expense.payer_id, ...expense.shares.map((s) => s.user_id)].some(
        (id) =>
          !state.members.some((m) => m.id === id && (m.active || historical)),
      )
    )
      throw new Error("Choose active participants.");
  }
  await localStore.put(account, "pending:" + write.requestId, item);
  return item;
}
export async function enqueueExpense(...args: Parameters<typeof enqueue>) {
  if (typeof navigator !== "undefined" && navigator.locks)
    return navigator.locks.request("evenly-enqueue:" + args[0], () =>
      enqueue(...args),
    );
  return enqueue(...args);
}
export function overlayExpenses(
  state: Snapshot | null,
  queue: PendingExpense[],
): Snapshot | null {
  if (!state) return null;
  const own = ordered(
    queue.filter((q) => q.expense.group_id === state.group.id),
  );
  if (!own.length) return state;
  const rows = new Map(state.expenses.map((e) => [e.id, e]));
  for (const q of own) {
    if (q.write.action === "expense_delete") rows.delete(q.expense.id);
    else if (!q.write.payload.id && rows.has(q.expense.id))
      continue; // acknowledged creation
    else rows.set(q.expense.id, q.expense);
  }
  const expenses = [...rows.values()];
  return {
    ...state,
    expenses,
    counts: {
      ...state.counts,
      expenses: expenses.length,
      shares: expenses.reduce((n, e) => n + e.shares.length, 0),
    },
  };
}
async function drainOutbox(
  account: string,
  send: (w: Write) => Promise<unknown>,
  fetchSnapshot: (gid: string) => Promise<Snapshot>,
) {
  const queue = ordered(
    await localStore.list<PendingExpense>(account, "pending:"),
  );
  const unresolved = new Set(queue.map((q) => q.write.requestId));
  const affected = new Set<string>();
  const committed: PendingExpense[] = [];
  for (const item of queue) {
    if (item.conflict || (item.dependsOn && unresolved.has(item.dependsOn)))
      continue;
    try {
      if (!item.committed) {
        await send(item.write);
        item.committed = true;
        // Record acknowledgement durably before snapshot/retry work.
        await localStore.put(account, "pending:" + item.write.requestId, item);
      }
      unresolved.delete(item.write.requestId);
      committed.push(item);
      affected.add(item.expense.group_id);
    } catch (e) {
      const status =
        e && typeof e === "object" && "status" in e ? Number(e.status) : 0;
      item.error = e instanceof Error ? e.message : "Synchronization failed";
      item.conflict = [400, 403, 404, 409].includes(status);
      await localStore.put(account, "pending:" + item.write.requestId, item);
      if (item.conflict) {
        affected.add(item.expense.group_id);
        continue;
      }
      break; // transport/auth failure: retain every write and retry later
    }
  }
  // One complete download per affected space, not one download per pending write.
  for (const gid of affected) {
    try {
      const state = await fetchSnapshot(gid);
      validateSnapshot(state);
      await localStore.put(account, "snapshot:" + gid, state);
      // A receipt proves commitment even if another member subsequently edited
      // or deleted the record. Never recreate it to "confirm" its existence.
      for (const item of committed.filter((i) => i.expense.group_id === gid))
        await localStore.remove(account, "pending:" + item.write.requestId);
    } catch (e) {
      for (const item of committed.filter((i) => i.expense.group_id === gid))
        await localStore.put(account, "pending:" + item.write.requestId, {
          ...item,
          error: e instanceof Error ? e.message : "Synchronization failed",
        });
    }
  }
  return localStore.list<PendingExpense>(account, "pending:");
}
export async function syncOutbox(...args: Parameters<typeof drainOutbox>) {
  if (typeof navigator !== "undefined" && navigator.locks)
    return navigator.locks.request("evenly-outbox:" + args[0], () =>
      drainOutbox(...args),
    );
  return drainOutbox(...args);
}
