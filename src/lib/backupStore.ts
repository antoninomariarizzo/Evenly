import type { BackupStore, BackupCopies } from "../../shared/backup";
let dbPromise: Promise<IDBDatabase> | undefined;
function database() {
  return (dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("evenly-recovery", 1);
    req.onupgradeneeded = () =>
      req.result.createObjectStore("backups", {
        keyPath: ["account", "group"],
      });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
}
async function request<T>(
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("backups", mode),
      req = op(tx.objectStore("backups"));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Backup storage aborted"));
  });
}
export const backupStore: BackupStore = {
  async lock(key, action) {
    if (!navigator.locks)
      throw new Error(
        "This browser cannot safely update recovery copies; use a current browser.",
      );
    return navigator.locks.request("evenly-backup:" + key, action);
  },
  async get(account, group) {
    const row = await request<{ copies: BackupCopies } | undefined>(
      "readonly",
      (s) => s.get([account, group]),
    );
    return row?.copies || null;
  },
  async put(account, group, copies) {
    await request("readwrite", (s) => s.put({ account, group, copies }));
  },
  async list(account) {
    const all = await request<IDBValidKey[]>("readonly", (s) => s.getAllKeys());
    return all
      .filter((k) => Array.isArray(k) && k[0] === account)
      .map((k) => (k as string[])[1]);
  },
};
