import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { Snapshot } from "../shared/model";

// Commit effects after each render and rerender on state updates. Dependencies
// and cleanup are retained so refresh callbacks and polling use current state.
const hooks = vi.hoisted(() => ({
  slots: [] as any[],
  cursor: 0,
  dirty: false,
  effects: [] as (() => void)[],
}));
vi.mock("react", () => {
  const memo = (create: () => any, deps: unknown[]) => {
    const index = hooks.cursor++;
    const old = hooks.slots[index];
    if (!old || deps.some((dep, i) => !Object.is(dep, old.deps[i])))
      hooks.slots[index] = { deps, value: create() };
    return hooks.slots[index].value;
  };
  return {
    useState: (initial: any) => {
      const index = hooks.cursor++;
      if (!(index in hooks.slots)) hooks.slots[index] = { value: initial };
      return [
        hooks.slots[index].value,
        (next: any) => {
          const value =
            typeof next === "function" ? next(hooks.slots[index].value) : next;
          if (!Object.is(value, hooks.slots[index].value)) {
            hooks.slots[index].value = value;
            hooks.dirty = true;
          }
        },
      ];
    },
    useRef: (value: any) => memo(() => ({ current: value }), []),
    useMemo: memo,
    useCallback: (callback: any, deps: unknown[]) => memo(() => callback, deps),
    useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
      const index = hooks.cursor++;
      const old = hooks.slots[index];
      if (!old || deps.some((dep, i) => !Object.is(dep, old.deps[i]))) {
        const slot = { deps, cleanup: undefined as void | (() => void) };
        hooks.slots[index] = slot;
        hooks.effects.push(() => {
          old?.cleanup?.();
          slot.cleanup = effect();
        });
      }
    },
  };
});
const fixture = vi.hoisted(() => ({
  records: new Map<string, unknown>(),
  online: false,
  failAfterSave: false,
  failNextList: false,
}));
vi.mock("react-native", () => ({
  AppState: { addEventListener: () => ({ remove() {} }) },
}));
vi.mock("@react-native-community/netinfo", () => ({
  default: {
    addEventListener: (listener: (state: unknown) => void) => {
      listener({
        isConnected: fixture.online,
        isInternetReachable: fixture.online,
      });
      return () => {};
    },
  },
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: async () => null },
}));
vi.mock("expo-crypto", () => ({ randomUUID: () => "new-expense" }));
vi.mock("../src/lib/i18n", () => ({
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));
vi.mock("../src/lib/offlineShell", () => ({ requestBackgroundSync: vi.fn() }));
vi.mock("../src/lib/backupStore", () => ({ backupStore: {} }));
vi.mock("../shared/backup", () => ({ saveBackup: vi.fn(async () => {}) }));
vi.mock("../src/lib/api", () => ({
  api: vi.fn(),
  RequestError: class extends Error {},
}));
vi.mock("../src/lib/localStore", () => ({
  localStore: {
    get: vi.fn(async (_account: string, key: string) =>
      structuredClone(fixture.records.get(key) ?? null),
    ),
    put: vi.fn(async (_account: string, key: string, value: unknown) => {
      fixture.records.set(key, structuredClone(value));
      if (fixture.failAfterSave && key.startsWith("pending:"))
        fixture.failNextList = true;
    }),
    remove: vi.fn(async (_account: string, key: string) => {
      fixture.records.delete(key);
    }),
    list: vi.fn(async (_account: string, prefix: string) => {
      if (fixture.failNextList) {
        fixture.failNextList = false;
        throw new Error("Device read failed");
      }
      return [...fixture.records]
        .filter(([key]) => key.startsWith(prefix))
        .map(([, value]) => structuredClone(value));
    }),
  },
}));
import { useData } from "../src/lib/useData";
import { localStore } from "../src/lib/localStore";
import { api } from "../src/lib/api";
const state: Snapshot = {
  group: {
    id: "home",
    name: "Home",
    currency: "EUR",
    owner_id: "a",
    revision: 1,
    created_at: "2026-11-20T00:00:00Z",
  },
  members: [{ id: "a", display_name: "Alice", active: true, role: "owner" }],
  expenses: [],
  conversions: [],
  self_id: "a",
  instance_id: "db",
  complete: true,
  counts: { members: 1, expenses: 0, shares: 0, conversions: 0 },
};
let data: ReturnType<typeof useData>;
async function settle() {
  for (let i = 0; i < 60; i++) {
    if (hooks.dirty) {
      hooks.dirty = false;
      hooks.cursor = 0;
      data = useData("alice", "home");
      for (const effect of hooks.effects.splice(0)) effect();
    }
    await Promise.resolve();
  }
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  hooks.slots = [];
  hooks.cursor = 0;
  hooks.dirty = true;
  hooks.effects = [];
  fixture.online = false;
  fixture.failAfterSave = false;
  fixture.failNextList = false;
  fixture.records.clear();
  fixture.records.set("snapshot:home", structuredClone(state));
  fixture.records.set("index", {
    groups: [{ ...state.group, instance_id: "db", balances: [] }],
    profile: { id: "a", display_name: "Alice" },
  });
  vi.mocked(api).mockImplementation(async (path) => {
    if (path.endsWith("/revision"))
      return { revision: 1, instance_id: "db" } as any;
    throw new Error("Unexpected request: " + path);
  });
});
afterEach(() => {
  for (const slot of hooks.slots) slot?.cleanup?.();
  vi.useRealTimers();
});
describe("durable save outcome and revision polling", () => {
  it("reports a durable addition as saved even if reloading its view fails", async () => {
    await settle();
    expect(data.ready).toBe(true);
    expect(data.snapshot?.group.id).toBe("home");
    fixture.failAfterSave = true;
    const saved = await data.commit("expense_save", {
      group_id: "home",
      description: "Lunch",
      amount: "100",
      currency: "EUR",
      date: "2026-11-22",
      payer_id: "a",
      split: "equal",
      shares: [{ user_id: "a", amount: "100" }],
    });
    await settle();
    expect(saved.id).toBe("new-expense");
    expect(data.backupWarning).toContain("Saved on this device.");
    expect(data.queue).toHaveLength(1);
    expect(data.snapshot?.expenses[0].id).toBe(saved.id);
    expect(
      [...fixture.records.keys()].filter((key) => key.startsWith("pending:")),
    ).toEqual(["pending:new-expense"]);
    expect(api).not.toHaveBeenCalled();
    fixture.failAfterSave = false;
    await data.refresh();
    await settle();
    expect(fixture.records.has("pending:new-expense")).toBe(true);
  });
  it("does not claim success when the durable write itself fails", async () => {
    await settle();
    vi.mocked(localStore.put).mockRejectedValueOnce(new Error("Storage full"));
    await expect(
      data.commit("expense_save", {
        group_id: "home",
        description: "Lunch",
        amount: "100",
        currency: "EUR",
        date: "2026-11-22",
        payer_id: "a",
        split: "equal",
        shares: [{ user_id: "a", amount: "100" }],
      }),
    ).rejects.toThrow("Storage full");
    expect(
      [...fixture.records.keys()].some((key) => key.startsWith("pending:")),
    ).toBe(false);
  });
  it("checks an unchanged revision without rewriting cached history or index", async () => {
    fixture.online = true;
    await settle();
    const groups = data.groups;
    const snapshot = data.snapshot;
    vi.clearAllMocks();
    await vi.advanceTimersByTimeAsync(30000);
    await settle();
    expect(api).toHaveBeenCalledExactlyOnceWith(
      "/groups/home/revision",
      undefined,
      "alice",
    );
    expect(localStore.put).not.toHaveBeenCalled();
    expect(localStore.remove).toHaveBeenCalledWith(
      expect.any(String),
      "blocked:home",
    );
    expect(data.snapshot).toBe(snapshot);
    expect(data.groups).toEqual(groups);
  });
  it("persists a changed revision and keeps the refreshed snapshot", async () => {
    fixture.online = true;
    await settle();
    const next = { ...state, group: { ...state.group, revision: 2 } };
    vi.mocked(api).mockImplementation(
      async (path) =>
        (path.endsWith("/revision")
          ? { revision: 2, instance_id: "db" }
          : next) as any,
    );
    vi.clearAllMocks();
    await vi.advanceTimersByTimeAsync(30000);
    await settle();
    expect(localStore.put).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      "snapshot:home",
      next,
    );
    expect(data.snapshot?.group.revision).toBe(2);
  });
  it("keeps a newer cached snapshot written while an unchanged revision request is in flight", async () => {
    fixture.online = true;
    await settle();
    const next = { ...state, group: { ...state.group, revision: 2 } };
    vi.mocked(api).mockImplementation(async (path) => {
      if (!path.endsWith("/revision"))
        throw new Error("Unexpected request: " + path);
      // Another tab finishes a newer download after this refresh reads revision 1.
      fixture.records.set("snapshot:home", structuredClone(next));
      return { revision: 1, instance_id: "db" } as any;
    });
    vi.clearAllMocks();
    await vi.advanceTimersByTimeAsync(30000);
    await settle();
    expect(api).toHaveBeenCalledExactlyOnceWith(
      "/groups/home/revision",
      undefined,
      "alice",
    );
    expect(localStore.put).not.toHaveBeenCalled();
    expect(data.snapshot?.group.revision).toBe(2);
    expect(fixture.records.get("snapshot:home")).toEqual(next);
  });
});

it("opens a legacy cached space offline with historical transfers represented as expenses", async () => {
  const { conversions, counts, ...current } = state;
  const { conversions: _count, ...oldCounts } = counts;
  const sender = state.members[0].id;
  const recipient = "b";
  fixture.records.set("snapshot:home", {
    ...current,
    members: [
      ...state.members,
      { id: recipient, display_name: "Bob", active: true, role: "member" },
    ],
    counts: { ...oldCounts, members: 2, repayments: 1 },
    repayments: [
      ...conversions,
      {
        id: "legacy-payment",
        group_id: "home",
        created_by: sender,
        sender_id: sender,
        recipient_id: recipient,
        amount: 5000,
        currency: "EUR",
        date: "2019-11-23",
        version: 1,
        created_at: "2019-11-23T00:00:00Z",
      },
    ],
  });
  await settle();
  expect(api).not.toHaveBeenCalled();
  expect(data.snapshot?.expenses).toContainEqual(
    expect.objectContaining({
      id: "legacy-payment",
      payer_id: sender,
      version: 2,
      shares: [{ user_id: recipient, amount: 5000 }],
    }),
  );
  expect(data.snapshot?.counts.conversions).toBe(0);
});
