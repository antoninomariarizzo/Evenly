import type { Snapshot } from "./types";
// Account-scoped structured storage. Resolve writes only after the transaction commits.
let ready: Promise<IDBDatabase> | undefined;
function database() {
  return (ready ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("evenly-offline", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("records", {
        keyPath: ["account", "key"],
      });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }));
}
async function transaction<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("records", mode),
      request = action(tx.objectStore("records"));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error || new Error("Device storage failed"));
    tx.onerror = () => reject(tx.error);
  });
}
export const localStore = {
  async get<T>(account: string, key: string): Promise<T | null> {
    const row = await transaction("readonly", (s) => s.get([account, key]));
    return row?.value ?? null;
  },
  async put(account: string, key: string, value: unknown) {
    if (!key.startsWith("snapshot:")) {
      await transaction("readwrite", (s) => s.put({ account, key, value }));
      return;
    }
    const db = await database();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("records", "readwrite"),
        store = tx.objectStore("records"),
        read = store.get([account, key]);
      read.onsuccess = () => {
        const previous = read.result?.value as Snapshot | undefined,
          next = value as Snapshot;
        if (
          !previous ||
          previous.instance_id !== next.instance_id ||
          previous.group.revision <= next.group.revision
        )
          store.put({ account, key, value });
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error || new Error("Device storage failed"));
      tx.onerror = () => reject(tx.error);
    });
  },
  async remove(account: string, key: string) {
    await transaction("readwrite", (s) => s.delete([account, key]));
  },
  async list<T>(account: string, prefix: string): Promise<T[]> {
    const rows = await transaction("readonly", (s) =>
      s.getAll(
        IDBKeyRange.bound([account, prefix], [account, prefix + "\uffff"]),
      ),
    );
    return rows.map((r) => r.value);
  },
};
