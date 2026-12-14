import * as SQLite from "expo-sqlite";
import type { BackupStore, BackupCopies } from "../../shared/backup";
let ready: Promise<SQLite.SQLiteDatabase> | undefined;
function database() {
  return (ready ??= (async () => {
    const db = await SQLite.openDatabaseAsync("evenly-recovery.db");
    await db.execAsync(
      "CREATE TABLE IF NOT EXISTS backups(account TEXT NOT NULL,group_id TEXT NOT NULL,copies TEXT NOT NULL,PRIMARY KEY(account,group_id))",
    );
    return db;
  })());
}
export const backupStore: BackupStore = {
  async get(account, group) {
    const row = await (
      await database()
    ).getFirstAsync<{ copies: string }>(
      "SELECT copies FROM backups WHERE account=? AND group_id=?",
      account,
      group,
    );
    return row ? (JSON.parse(row.copies) as BackupCopies) : null;
  },
  async put(account, group, value) {
    await (
      await database()
    ).runAsync(
      "INSERT INTO backups VALUES(?,?,?) ON CONFLICT(account,group_id) DO UPDATE SET copies=excluded.copies",
      account,
      group,
      JSON.stringify(value),
    );
  },
  async list(account) {
    return (
      await (
        await database()
      ).getAllAsync<{ group_id: string }>(
        "SELECT group_id FROM backups WHERE account=?",
        account,
      )
    ).map((r) => r.group_id);
  },
};
