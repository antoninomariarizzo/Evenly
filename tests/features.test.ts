import { describe, it, expect, vi, beforeEach } from "vitest";
import { customSplit } from "../src/lib/money";
import { convertAmount } from "../shared/conversion";
import {
  expenseWorkbook,
  exportRows,
  exportFilename,
} from "../src/lib/expenseExport";
import type { Snapshot } from "../shared/model";
import { enqueueExpense, overlayExpenses, syncOutbox } from "../src/lib/outbox";
import { localStore } from "../src/lib/localStore";
const memory = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../src/lib/localStore", () => ({
  localStore: {
    get: async (a: string, k: string) => memory.get(a + ":" + k) || null,
    put: async (a: string, k: string, v: unknown) => {
      memory.set(a + ":" + k, structuredClone(v));
    },
    remove: async (a: string, k: string) => {
      memory.delete(a + ":" + k);
    },
    list: async (a: string, k: string) =>
      [...memory]
        .filter(([key]) => key.startsWith(a + ":" + k))
        .map(([, v]) => structuredClone(v)),
  },
}));
const state: Snapshot = {
  group: {
    id: "home",
    name: "Home",
    currency: "EUR",
    owner_id: "a",
    revision: 1,
    created_at: "2026-11-20T00:00:00Z",
  },
  members: [
    { id: "a", display_name: "Alice", active: true, role: "owner" },
    { id: "b", display_name: "Bob", active: true, role: "member" },
  ],
  expenses: [],
  conversions: [],
  self_id: "a",
  instance_id: "db",
  complete: true,
  counts: { members: 2, expenses: 0, shares: 0, conversions: 0 },
};
const write = {
  requestId: "new-expense",
  action: "expense_save",
  payload: {
    group_id: "home",
    payer_id: "a",
    auto_participant_id: "b",
    description: "=SUM(A1:A2)",
    amount: "10001",
    currency: "CHF",
    date: "2026-11-19",
    split: "custom",
    shares: [
      { user_id: "a", amount: "5000" },
      { user_id: "b", amount: "5001" },
    ],
  },
};
beforeEach(() => memory.clear());
describe("exact custom amounts and conversions", () => {
  it("assigns the exact remainder and supports choosing another participant", () => {
    expect(
      customSplit(
        10000n,
        ["a", "b", "c"],
        { a: "35", b: "25" },
        "c",
        "EUR",
      ).map((s) => s.amount),
    ).toEqual(["3500", "2500", "4000"]);
    expect(
      customSplit(10001n, ["a", "b"], { b: "50" }, "a", "CHF")[0].amount,
    ).toBe("5001");
  });
  it("rejects negative remainder and invalid precision", () => {
    expect(() =>
      customSplit(100n, ["a", "b"], { a: "1.01" }, "b", "EUR"),
    ).toThrow(/exceed/);
    expect(() =>
      customSplit(100n, ["a", "b"], { a: "0.001" }, "b", "EUR"),
    ).toThrow(/decimal/);
    expect(customSplit(7n, ["a", "b"], { a: "2" }, "b", "JPY")[1].amount).toBe(
      "5",
    );
    expect(
      customSplit(1000n, ["a", "b"], { a: "0.001" }, "b", "BHD")[1].amount,
    ).toBe("999");
  });
  it("rounds exact rational rates half up in target precision", () => {
    expect(convertAmount(101n, "CHF", "EUR", "1.5")).toBe(152n);
    expect(convertAmount(100n, "JPY", "BHD", "0.0065")).toBe(650n);
    expect(() => convertAmount(1n, "EUR", "JPY", "0.01")).toThrow(/zero/);
    expect(() => convertAmount(10n, "EUR", "CHF", "-1")).toThrow();
  });
});
describe("durable expense outbox", () => {
  it("commits before returning, isolates accounts and overlays the saved expense", async () => {
    await enqueueExpense("alice", state, write);
    expect(await localStore.list("bob", "pending:")).toEqual([]);
    const queue = await localStore.list<any>("alice", "pending:");
    expect(overlayExpenses(state, queue)?.expenses).toHaveLength(1);
    expect(queue[0].expense.auto_participant_id).toBe("b");
    expect(queue[0].write.payload.auto_participant_id).toBe("b");
    expect(
      overlayExpenses(overlayExpenses(state, queue), queue)?.expenses,
    ).toHaveLength(1);
  });
  it("retains rejected and expired-login writes and retries the same request after acknowledgement loss", async () => {
    await enqueueExpense("alice", state, write);
    const ids: string[] = [];
    let committed = false;
    const send = async (w: typeof write) => {
      ids.push(w.requestId);
      if (!committed) {
        committed = true;
        throw new Error("Lost acknowledgement");
      }
    };
    const fetchState = async () =>
      overlayExpenses(state, await localStore.list<any>("alice", "pending:"))!;
    expect(await syncOutbox("alice", send as any, fetchState)).toHaveLength(1);
    expect(await syncOutbox("alice", send as any, fetchState)).toEqual([]);
    expect(ids).toEqual(["new-expense", "new-expense"]);
    expect(await localStore.get("alice", "snapshot:home")).toBeTruthy();
    await enqueueExpense("alice", state, write);
    expect(
      await syncOutbox(
        "alice",
        async () => {
          throw new Error("Sign in required");
        },
        fetchState,
      ),
    ).toHaveLength(1);
  });
  it("does not pretend to save if durable storage fails", async () => {
    const put = vi
      .spyOn(localStore, "put")
      .mockRejectedValueOnce(new Error("disk full"));
    await expect(enqueueExpense("alice", state, write)).rejects.toThrow(
      "disk full",
    );
    expect(await localStore.list("alice", "pending:")).toEqual([]);
    put.mockRestore();
  });
});
describe("offline edit/delete operation chains", () => {
  const pending = () => localStore.list<any>("alice", "pending:");
  async function seed() {
    await enqueueExpense("alice", state, write);
    const saved = overlayExpenses(state, await pending())!;
    await localStore.remove("alice", "pending:" + write.requestId);
    await localStore.put("alice", "snapshot:home", saved);
    return saved;
  }
  it("persists edit then delete across reloads, batches downloads and never resurrects deleted rows", async () => {
    const saved = await seed();
    await enqueueExpense("alice", saved, {
      ...write,
      requestId: "edit",
      payload: {
        ...write.payload,
        id: write.requestId,
        version: 1,
        description: "Edited offline",
      },
    });
    const reloaded = (await localStore.get<Snapshot>(
      "alice",
      "snapshot:home",
    ))!;
    expect(
      overlayExpenses(reloaded, await pending())!.expenses[0].description,
    ).toBe("Edited offline");
    await enqueueExpense("alice", reloaded, {
      requestId: "delete",
      action: "expense_delete",
      payload: { group_id: "home", id: write.requestId, version: 2 },
    });
    expect(overlayExpenses(reloaded, await pending())!.expenses).toEqual([]);
    const ids: string[] = [];
    const fetch = vi.fn(async () => state);
    expect(
      await syncOutbox(
        "alice",
        async (w) => {
          ids.push(w.requestId);
        },
        fetch,
      ),
    ).toEqual([]);
    expect(ids).toEqual(["edit", "delete"]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(
      (await localStore.get<Snapshot>("alice", "snapshot:home"))!.expenses,
    ).toEqual([]);
  });
  it("retains conflicts and dependent deletion while allowing unrelated additions", async () => {
    const saved = await seed();
    await enqueueExpense("alice", saved, {
      ...write,
      requestId: "edit",
      payload: { ...write.payload, id: write.requestId, version: 1 },
    });
    await enqueueExpense("alice", saved, {
      requestId: "delete",
      action: "expense_delete",
      payload: { group_id: "home", id: write.requestId, version: 2 },
    });
    await enqueueExpense("alice", saved, {
      ...write,
      requestId: "independent",
    });
    const send = vi.fn(async (w) => {
      if (w.requestId === "edit")
        throw Object.assign(new Error("Expense changed"), { status: 409 });
    });
    const remaining = await syncOutbox("alice", send, async () => saved);
    expect(remaining.map((q) => q.write.requestId)).toEqual(["edit", "delete"]);
    expect(remaining[0].conflict).toBe(true);
    expect(send.mock.calls.map(([w]) => w.requestId)).toEqual([
      "edit",
      "independent",
    ]);
    await syncOutbox("alice", send, async () => saved);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("retains acknowledged writes when downloading fails without resubmitting them", async () => {
    await enqueueExpense("alice", state, write);
    const send = vi.fn(async () => ({}));
    const remaining = await syncOutbox("alice", send, async () => {
      throw new Error("offline");
    });
    expect(remaining[0].committed).toBe(true);
    // Another member has already deleted the acknowledged addition. The receipt
    // is sufficient: retry must accept the server's current empty snapshot.
    expect(await syncOutbox("alice", send, async () => state)).toEqual([]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(
      (await localStore.get<Snapshot>("alice", "snapshot:home"))!.expenses,
    ).toEqual([]);
  });
  it("retains edits on expired login and rejects a mismatched space", async () => {
    const saved = await seed();
    await enqueueExpense("alice", saved, {
      ...write,
      requestId: "edit",
      payload: { ...write.payload, id: write.requestId, version: 1 },
    });
    const q = await syncOutbox(
      "alice",
      async () => {
        throw Object.assign(new Error("Sign in required"), { status: 401 });
      },
      async () => saved,
    );
    expect(q).toHaveLength(1);
    expect(q[0].conflict).toBe(false);
    await expect(
      enqueueExpense("alice", saved, {
        ...write,
        payload: { ...write.payload, group_id: "other" },
      }),
    ).rejects.toThrow(/does not match/);
  });
});

it("exports inclusive expense dates, exact columns and original currencies as real Excel cells", async () => {
  await enqueueExpense("alice", state, write);
  const s = overlayExpenses(
    state,
    await localStore.list<any>("alice", "pending:"),
  )!;
  expect(exportRows(s, "2026-11-19")).toHaveLength(1);
  expect(exportRows(s, "2026-11-20")).toHaveLength(0);
  const Excel = await import("exceljs");
  const book = new Excel.Workbook();
  await book.xlsx.load((await expenseWorkbook(s, "2026-11-19", "it")) as any);
  const sheet = book.worksheets[0];
  expect(sheet.getRow(1).values).toEqual([
    ,
    "Data spesa",
    "Descrizione",
    "Importo",
    "Valuta",
  ]);
  expect(sheet.getCell("A2").value).toBeInstanceOf(Date);
  expect(sheet.getCell("A2").numFmt).toBe("dd/mm/yyyy");
  expect(sheet.getCell("B2").value).toBe("=SUM(A1:A2)");
  expect(sheet.getCell("C2").value).toBe(100.01);
  expect(sheet.getCell("D2").value).toBe("CHF");
  expect(sheet.rowCount).toBe(2);
  expect(exportFilename("Home / Trip", "2026-11-19")).toBe(
    "Home _ Trip-2026-11-19.xlsx",
  );
});

it("accepts comma decimal rates without accepting mixed separators", () => {
  expect(convertAmount(12345n, "CHF", "EUR", "1,125")).toBe(
    convertAmount(12345n, "CHF", "EUR", "1.125"),
  );
  expect(() => convertAmount(12345n, "CHF", "EUR", "1,2.3")).toThrow();
  expect(() => convertAmount(12345n, "CHF", "EUR", "1,2,3")).toThrow();
});

it("formats exported amounts to two decimals without rounding numeric cell values", async () => {
  await enqueueExpense("alice", state, write);
  const original = overlayExpenses(
    state,
    await localStore.list<any>("alice", "pending:"),
  )!;
  const snapshot = {
    ...original,
    expenses: [10000, 10500, 10567].map((amount, i) => ({
      ...original.expenses[0],
      id: String(i),
      currency: "BHD" as const,
      amount,
    })),
  };
  const before = JSON.stringify(snapshot);
  const Excel = await import("exceljs");
  for (const language of ["en", "it"] as const) {
    const book = new Excel.Workbook();
    await book.xlsx.load(
      (await expenseWorkbook(snapshot, "2026-11-19", language)) as any,
    );
    const sheet = book.worksheets[0];
    [10, 10.5, 10.567].forEach((value, i) => {
      expect(sheet.getCell(`C${i + 2}`).value).toBe(value);
      expect(sheet.getCell(`C${i + 2}`).numFmt).toBe("0.00");
    });
  }
  expect(JSON.stringify(snapshot)).toBe(before);
});
