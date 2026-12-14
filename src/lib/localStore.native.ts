import * as SQLite from "expo-sqlite";
let ready: Promise<SQLite.SQLiteDatabase> | undefined;
function database() {
  return (ready ??= (async () => {
    const db = await SQLite.openDatabaseAsync("evenly-offline.db");
    await db.execAsync(
      "CREATE TABLE IF NOT EXISTS records(account TEXT NOT NULL,key TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(account,key))",
    );
    return db;
  })());
}
export const localStore = {
  async get<T>(account: string, key: string): Promise<T | null> {
    const row = await (
      await database()
    ).getFirstAsync<{ value: string }>(
      "SELECT value FROM records WHERE account=? AND key=?",
      account,
      key,
    );
    return row ? JSON.parse(row.value) : null;
  },
  async put(account: string, key: string, value: unknown) {
    await (
      await database()
    ).runAsync(
      "INSERT INTO records VALUES(?,?,?) ON CONFLICT(account,key) DO UPDATE SET value=excluded.value WHERE excluded.key NOT LIKE 'snapshot:%' OR json_extract(records.value,'$.instance_id')<>json_extract(excluded.value,'$.instance_id') OR json_extract(records.value,'$.group.revision')<=json_extract(excluded.value,'$.group.revision')",
      account,
      key,
      JSON.stringify(value),
    );
  },
  async remove(account: string, key: string) {
    await (
      await database()
    ).runAsync("DELETE FROM records WHERE account=? AND key=?", account, key);
  },
  async list<T>(account: string, prefix: string): Promise<T[]> {
    return (
      await (
        await database()
      ).getAllAsync<{ value: string }>(
        "SELECT value FROM records WHERE account=? AND key>=? AND key<? ORDER BY key",
        account,
        prefix,
        prefix + "\uffff",
      )
    ).map((r) => JSON.parse(r.value));
  },
};
