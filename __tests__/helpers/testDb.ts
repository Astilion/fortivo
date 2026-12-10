import Database from 'better-sqlite3';
import type { SQLiteDatabase } from 'expo-sqlite';

type RawDb = InstanceType<typeof Database>;
type BindValue = string | number | null | Uint8Array;

export interface TestDb {
  db: SQLiteDatabase;
  raw: RawDb;
}

// expo-sqlite accepts params both as one array and variadically.
const flatten = (params: unknown[]): BindValue[] =>
  params.length === 1 && Array.isArray(params[0])
    ? (params[0] as BindValue[])
    : (params as BindValue[]);

const toRunResult = (info: Database.RunResult) => ({
  changes: info.changes,
  lastInsertRowId: Number(info.lastInsertRowid),
});

// The native addon receives SqliteError once per process (`addon.isInitialized`),
// so in every later test file of the same Jest worker it extends another file's
// Error and fails `instanceof Error` / `expect.any(Error)`.
export const toLocalError = (error: unknown): unknown => {
  if (error instanceof Error) return error;
  const { name, message, code } = error as {
    name: string;
    message: string;
    code?: unknown;
  };
  const local = Object.assign(new Error(message), { name, cause: error });
  return code === undefined ? local : Object.assign(local, { code });
};

const sqlite = <T>(call: () => T): T => {
  try {
    return call();
  } catch (error) {
    throw toLocalError(error);
  }
};

export const createTestDb = (): TestDb => {
  const raw = new Database(':memory:');
  raw.pragma('foreign_keys = ON');

  const adapter = {
    execAsync: async (sql: string): Promise<void> => {
      sqlite(() => raw.exec(sql));
    },

    runAsync: async (sql: string, ...params: unknown[]) =>
      toRunResult(sqlite(() => raw.prepare(sql).run(...flatten(params)))),

    getFirstAsync: async <T>(
      sql: string,
      ...params: unknown[]
    ): Promise<T | null> =>
      (sqlite(() => raw.prepare(sql).get(...flatten(params))) as
        | T
        | undefined) ?? null,

    getAllAsync: async <T>(sql: string, ...params: unknown[]): Promise<T[]> =>
      sqlite(() => raw.prepare(sql).all(...flatten(params))) as T[],

    // A plain BEGIN keeps expo-sqlite's "no nested transactions" behaviour:
    // a BEGIN inside an open transaction throws here as it does on device.
    withTransactionAsync: async (task: () => Promise<void>): Promise<void> => {
      sqlite(() => raw.exec('BEGIN'));
      try {
        await task();
        sqlite(() => raw.exec('COMMIT'));
      } catch (error) {
        // SQLite may have rolled back on its own (e.g. ON CONFLICT ROLLBACK);
        // a second ROLLBACK would throw and hide the real error.
        if (raw.inTransaction) raw.exec('ROLLBACK');
        throw error;
      }
    },

    prepareAsync: async (sql: string) => {
      const statement = sqlite(() => raw.prepare(sql));
      return {
        executeAsync: async (...params: unknown[]) =>
          toRunResult(sqlite(() => statement.run(...flatten(params)))),
        finalizeAsync: async () => {},
      };
    },

    closeAsync: async (): Promise<void> => {
      raw.close();
    },
  };

  return { db: adapter as unknown as SQLiteDatabase, raw };
};
