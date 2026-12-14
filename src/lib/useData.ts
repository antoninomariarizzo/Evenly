import { errorText } from "./i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import NetInfo from "@react-native-community/netinfo";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Crypto from "expo-crypto";
import { api as requestApi, RequestError } from "./api";
import { backupStore } from "./backupStore";
import { saveBackup } from "../../shared/backup";
import { readSnapshot, validateSnapshot } from "../../shared/validation";
import { requestBackgroundSync } from "./offlineShell";
import { currencyLedgers } from "./money";
import { localStore } from "./localStore";
import {
  enqueueExpense,
  overlayExpenses,
  syncOutbox,
  type PendingExpense,
} from "./outbox";
import type { GroupSummary, Profile, Snapshot, Write } from "./types";
export const digest = (text: string) =>
  Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text);
async function cachedSnapshot(account: string, gid: string) {
  const cached = await localStore.get<Snapshot>(account, "snapshot:" + gid);
  return cached && Object.hasOwn(cached, "repayments")
    ? readSnapshot(cached)
    : cached;
}
export function useData(
  userId: string,
  groupId: string | null,
  localOnly = false,
) {
  const api = useCallback(
    <T>(path: string, body?: unknown) => requestApi<T>(path, body, userId),
    [userId],
  );
  const account = `${process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID}:${userId}`;
  const storageKey = `evenly:d1:pending:${account}`;
  const [groups, setGroups] = useState<GroupSummary[]>([]),
    [profile, setProfile] = useState<Profile | null>(null),
    [base, setBase] = useState<Snapshot | null>(null);
  const [pendingSummaries, setPendingSummaries] = useState<
    Record<string, GroupSummary["balances"]>
  >({});
  const [queue, setQueue] = useState<PendingExpense[]>([]),
    [pending, setPending] = useState<Write | null>(null);
  const [loading, setLoading] = useState(true),
    [ready, setReady] = useState(false),
    [online, setOnline] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [backupWarning, setBackupWarning] = useState(""),
    [readOnly, setReadOnly] = useState(false),
    [syncing, setSyncing] = useState(false);
  const current = useRef<Snapshot | null>(null),
    selected = useRef(groupId),
    alive = useRef(true),
    refreshFlight = useRef<Promise<void> | null>(null),
    refreshHasIndex = useRef(false),
    refreshNeedsIndex = useRef(false),
    refreshAgain = useRef<(index?: boolean) => Promise<void>>(async () => {}),
    mutationLock = useRef(false),
    syncLock = useRef<Promise<void> | null>(null),
    groupsRef = useRef<GroupSummary[] | null>(null),
    profileRef = useRef<Profile | null>(null),
    onlineRef = useRef(
      typeof navigator === "undefined" || navigator.onLine !== false,
    ),
    pendingRef = useRef<Write | null>(null);
  useEffect(() => {
    selected.current = groupId;
  }, [groupId]);
  const snapshot = useMemo(() => overlayExpenses(base, queue), [base, queue]);
  const loadQueue = useCallback(async () => {
    const q = await localStore.list<PendingExpense>(account, "pending:");
    const summaries: Record<string, GroupSummary["balances"]> = {};
    for (const gid of new Set(q.map((item) => item.expense.group_id))) {
      const cached = await cachedSnapshot(account, gid);
      const state = overlayExpenses(cached, q);
      if (state)
        summaries[gid] = currencyLedgers(
          state.members.map((m) => m.id),
          state.expenses,
          state.conversions,
          state.group.currency,
        ).map((l) => ({
          currency: l.currency,
          amount: (l.net[state.self_id] || 0n).toString(),
        }));
    }
    if (alive.current) {
      setQueue(q);
      setPendingSummaries(summaries);
    }
    return q;
  }, [account]);
  const refresh = useCallback(
    async (includeIndex = true) => {
      if (!onlineRef.current || localOnly) {
        setLoading(false);
        return;
      }
      if (refreshFlight.current) {
        if (includeIndex && !refreshHasIndex.current)
          refreshNeedsIndex.current = true;
        await refreshFlight.current;
        return;
      }
      const gid = selected.current;
      refreshHasIndex.current = includeIndex || !groupsRef.current;
      const work = (async () => {
        setSyncing(true);
        try {
          const cached = gid ? await cachedSnapshot(account, gid) : null;
          const indexNeeded = includeIndex || !groupsRef.current;
          const known = Object.fromEntries(
            (groupsRef.current || [])
              .filter((g) => g.balances !== undefined && g.instance_id)
              .map((g) => [
                g.id,
                { revision: g.revision, instance_id: g.instance_id },
              ]),
          );
          const [gr, mr, sr] = await Promise.allSettled([
            indexNeeded
              ? api<
                  (Omit<GroupSummary, "balances"> & {
                    balances?: GroupSummary["balances"];
                  })[]
                >(
                  "/groups" +
                    (Object.keys(known).length
                      ? "?known=" + encodeURIComponent(JSON.stringify(known))
                      : ""),
                )
              : groupsRef.current!,
            profileRef.current || api<Profile>("/me"),
            (async () => {
              if (!gid) return null;
              if (cached) {
                const rev = await api<{
                  revision: number;
                  instance_id: string;
                }>("/groups/" + gid + "/revision");
                if (
                  rev.revision === cached.group.revision &&
                  rev.instance_id === cached.instance_id
                )
                  return cached;
              }
              return api<unknown>("/groups/" + gid).then(readSnapshot);
            })(),
          ]);
          if (!alive.current) return;
          const failures: unknown[] = [];
          if (gr.status === "fulfilled" && mr.status === "fulfilled") {
            if (indexNeeded || mr.value !== profileRef.current) {
              const merged = gr.value.map((g) => {
                const previous = groupsRef.current?.find(
                  (old) => old.id === g.id,
                );
                return {
                  ...g,
                  balances:
                    g.balances ??
                    (previous?.revision === g.revision &&
                    previous?.instance_id === g.instance_id
                      ? previous.balances
                      : undefined),
                } as GroupSummary;
              });
              groupsRef.current = merged;
              profileRef.current = mr.value;
              await localStore.put(account, "index", {
                groups: merged,
                profile: mr.value,
              });
              if (alive.current) {
                setGroups(merged);
                setProfile(mr.value);
              }
            }
          } else {
            if (gr.status === "rejected") failures.push(gr.reason);
            if (mr.status === "rejected") failures.push(mr.reason);
          }
          if (sr.status === "fulfilled" && sr.value && gid) {
            const value = sr.value;
            if (value === cached) validateSnapshot(value);
            if (value !== cached)
              await localStore.put(account, "snapshot:" + gid, value);
            await localStore.remove(account, "blocked:" + gid);
            const latest = (await cachedSnapshot(account, gid)) || value;
            const changed =
              current.current?.group.id !== gid ||
              current.current.group.revision !== latest.group.revision ||
              current.current.instance_id !== latest.instance_id;
            if (alive.current && selected.current === gid) {
              current.current = latest;
              if (changed) setBase(latest);
              setReadOnly(false);
            }
            if (changed && value !== cached)
              void saveBackup(backupStore, account, latest, digest).catch(
                (e) => {
                  if (alive.current) setBackupWarning(errorText(e));
                },
              );
          } else if (sr.status === "rejected") {
            failures.push(sr.reason);
            if (
              sr.reason instanceof RequestError &&
              [403, 404].includes(sr.reason.status) &&
              gid
            ) {
              await localStore.put(account, "blocked:" + gid, true);
              if (alive.current && selected.current === gid) setReadOnly(true);
            }
          }
          if (alive.current && selected.current === gid)
            setError(failures.length ? errorText(failures[0]) : "");
        } catch (e) {
          if (alive.current && selected.current === gid) setError(errorText(e));
        } finally {
          if (alive.current && selected.current === gid) {
            setLoading(false);
            setSyncing(false);
          }
        }
      })();
      refreshFlight.current = work;
      try {
        await work;
      } finally {
        refreshFlight.current = null;
        const index = refreshNeedsIndex.current;
        refreshNeedsIndex.current = false;
        if (alive.current && (index || selected.current !== gid))
          void refreshAgain.current(index);
      }
    },
    [account, api, localOnly],
  );
  useEffect(() => {
    refreshAgain.current = refresh;
  }, [refresh]);
  const sync = useCallback(async () => {
    if (syncLock.current) return syncLock.current;
    if (localOnly || !onlineRef.current) return;
    const work = (async () => {
      const before = await localStore.list<PendingExpense>(account, "pending:");
      if (!before.length) return;
      await syncOutbox(
        account,
        (w) => api("/mutate", w),
        (gid) => api<unknown>("/groups/" + gid).then(readSnapshot),
      );
      if (!alive.current) return;
      await loadQueue();
      const gid = selected.current;
      if (gid) {
        const cached = await cachedSnapshot(account, gid);
        if (cached && alive.current && selected.current === gid) {
          current.current = cached;
          setBase(cached);
        }
      }
    })();
    syncLock.current = work;
    try {
      await work;
    } catch (e) {
      if (alive.current) setError(errorText(e));
    } finally {
      syncLock.current = null;
    }
  }, [account, api, localOnly, loadQueue]);
  useEffect(() => {
    alive.current = true;
    void (async () => {
      try {
        const index = await localStore.get<{
          groups: GroupSummary[];
          profile: Profile;
        }>(account, "index");
        const legacy = await AsyncStorage.getItem(storageKey);
        const write = legacy ? (JSON.parse(legacy) as Write) : null;
        if (!alive.current) return;
        if (index) {
          groupsRef.current = index.groups;
          profileRef.current = index.profile;
          setGroups(index.groups);
          setProfile(index.profile);
        }
        pendingRef.current = write;
        setPending(write);
        await loadQueue();
        setReady(true);
      } catch (e) {
        setError(errorText(e));
      }
    })();
    return () => {
      alive.current = false;
    };
  }, [account, storageKey, loadQueue]);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setBase(null);
    current.current = null;
    setReadOnly(localOnly);
    void (async () => {
      if (groupId) {
        const [cached, blocked] = await Promise.all([
          cachedSnapshot(account, groupId),
          localStore.get(account, "blocked:" + groupId),
        ]);
        if (!active) return;
        if (cached) {
          validateSnapshot(cached);
          current.current = cached;
          setBase(cached);
        }
        setReadOnly(!!blocked || localOnly);
      }
      if (!active) return;
      setLoading(false);
      // Cache navigation never waits for an API request or an outbox retry.
      if (!localOnly && onlineRef.current) {
        await sync();
        if (active) await refresh(!groupId);
      }
    })().catch((e) => {
      if (active) {
        setError(errorText(e));
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [account, groupId, localOnly, ready, refresh, sync]);
  useEffect(() => {
    if (!ready) return;
    let connected: boolean | undefined,
      focused = true;
    const reconnect = () => {
      void sync().then(() => refresh());
    };
    const app = AppState.addEventListener("change", (s) => {
      const active = s === "active";
      if (active && !focused) reconnect();
      focused = active;
    });
    const browserOnline = () => {
      onlineRef.current = true;
      setOnline(true);
      connected = true;
      reconnect();
    };
    const browserOffline = () => {
      onlineRef.current = false;
      setOnline(false);
      connected = false;
    };
    const background = (event: MessageEvent) => {
      if (event.data?.type === "retry-outbox") reconnect();
    };
    if (typeof window !== "undefined") {
      window.addEventListener("online", browserOnline);
      window.addEventListener("offline", browserOffline);
      navigator.serviceWorker?.addEventListener("message", background);
    }
    const network = NetInfo.addEventListener((s) => {
      const next = s.isConnected !== false && s.isInternetReachable !== false;
      onlineRef.current = next;
      setOnline(next);
      if (next && connected === false) reconnect();
      connected = next;
    });
    const timer = setInterval(() => {
      if (!focused || connected === false) return;
      void (async () => {
        await sync();
        const gid = selected.current;
        if (!gid) return;
        await refresh(false);
      })().catch((e) => setError(errorText(e)));
    }, 30000);
    return () => {
      app.remove();
      network();
      clearInterval(timer);
      if (typeof window !== "undefined") {
        window.removeEventListener("online", browserOnline);
        window.removeEventListener("offline", browserOffline);
        navigator.serviceWorker?.removeEventListener("message", background);
      }
    };
  }, [refresh, sync, ready]);
  async function send(write: Write) {
    const result = await api<{ id: string; token?: string }>("/mutate", write);
    try {
      await AsyncStorage.removeItem(storageKey);
      pendingRef.current = null;
      setPending(null);
    } catch {
      setBackupWarning(
        "Saved on the server. Local retry cleanup failed; retrying the same request is safe.",
      );
    }
    if (write.action === "profile_update") profileRef.current = null;
    await refresh();
    return result;
  }
  async function commit(action: string, payload: Record<string, unknown>) {
    if (!ready || mutationLock.current)
      throw new Error("Please wait for device storage.");
    const write = { requestId: Crypto.randomUUID(), action, payload };
    mutationLock.current = true;
    setBusy(true);
    try {
      if (action === "expense_save" || action === "expense_delete") {
        if (!current.current || readOnly)
          throw new Error(
            "Download this space while online before adding expenses.",
          );
        const saved = await enqueueExpense(account, current.current, write);
        setQueue((entries) => [...entries, saved]);
        // The durable write is complete; a failed view refresh must not invite
        // another submission with a new request ID.
        try {
          await loadQueue();
        } catch {
          setBackupWarning(
            "Saved on this device. The view could not refresh. Do not submit it again; refresh to see your saved change.",
          );
        }
        requestBackgroundSync();
        void sync().then(() => refresh(true));
        return { id: String(payload.id || write.requestId) };
      }
      if (!online || readOnly)
        throw new Error("This action requires an internet connection.");
      if (pendingRef.current)
        throw new Error("Resolve the pending submission first.");
      if (
        queue.some((q) => q.expense.group_id === payload.group_id) &&
        ["restore", "group_delete", "balances_convert"].includes(action)
      )
        throw new Error("Synchronize pending expenses before continuing.");
      await AsyncStorage.setItem(storageKey, JSON.stringify(write));
      pendingRef.current = write;
      setPending(write);
      try {
        return await send(write);
      } catch (e) {
        if (
          e instanceof RequestError &&
          [400, 403, 404, 409].includes(e.status)
        ) {
          await AsyncStorage.removeItem(storageKey);
          pendingRef.current = null;
          setPending(null);
        }
        throw e;
      }
    } finally {
      mutationLock.current = false;
      setBusy(false);
    }
  }
  async function retry() {
    if (pendingRef.current) return send(pendingRef.current);
    await sync();
    await refresh();
  }
  async function discardPending(requestId: string) {
    if (syncLock.current)
      throw new Error("Synchronization is in progress. Try again shortly.");
    const entries = await localStore.list<PendingExpense>(account, "pending:");
    const removed = new Set([requestId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const item of entries)
        if (
          item.dependsOn &&
          removed.has(item.dependsOn) &&
          !removed.has(item.write.requestId)
        ) {
          removed.add(item.write.requestId);
          grew = true;
        }
    }
    if (
      entries.some(
        (item) => removed.has(item.write.requestId) && item.committed,
      )
    )
      throw new Error(
        "This change is already saved on the server. Retry synchronization to download its current state.",
      );
    for (const id of removed) await localStore.remove(account, "pending:" + id);
    await loadQueue();
    await refresh();
  }
  return {
    groups: groups.map((g) =>
      pendingSummaries[g.id] && queue.some((q) => q.expense.group_id === g.id)
        ? { ...g, balances: pendingSummaries[g.id] }
        : g,
    ),
    profile,
    snapshot,
    loading,
    error,
    online,
    busy,
    pending,
    ready,
    refresh: async () => {
      await sync();
      await refresh();
    },
    commit,
    retry,
    backupWarning,
    readOnly,
    account,
    queue,
    discardPending,
    syncing,
  };
}
