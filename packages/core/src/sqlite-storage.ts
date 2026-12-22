import { normalizeRow } from './columns.ts';
import type { SqlDriver, SqlValue } from './db.ts';
import {
  STORE_KEYS,
  createMetaAccessors,
  type Collection,
  type MetaRow,
  type Storage,
  type StoreName,
} from './storage.ts';

type Row = Record<string, unknown>;

/** 单条语句的参数上限：旧版 SQLite 默认只允许 999 个。 */
const MAX_SQL_PARAMS = 999;

function toSqlValue(value: unknown): SqlValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  throw new TypeError(`无法写入的值类型: ${typeof value}`);
}

class SqliteCollection<T> implements Collection<T> {
  readonly name: StoreName;
  private readonly db: SqlDriver;

  constructor(db: SqlDriver, name: StoreName) {
    this.db = db;
    this.name = name;
  }

  async get(key: string): Promise<T | undefined> {
    return this.db.get<T>(`SELECT * FROM ${this.name} WHERE ${STORE_KEYS[this.name]} = ?`, [key]);
  }

  async getAll(): Promise<T[]> {
    return this.db.all<T>(`SELECT * FROM ${this.name}`);
  }

  async put(value: T): Promise<void> {
    await this.putMany([value]);
  }

  /** 列相同的相邻行合成一条多行 INSERT：原生端每条语句都要跨一次桥，逐行写很慢。 */
  async putMany(values: readonly T[]): Promise<void> {
    let batch: Row[] = [];
    let batchColumns: string[] = [];
    for (const value of values) {
      // 最后一道防线：对象键先翻译成真实列名，避免驼峰键被当成列名写进 SQL。
      const row = normalizeRow(this.name, value as Row);
      const columns = Object.keys(row).filter((column) => row[column] !== undefined);
      if (columns.length === 0) continue;
      const sameColumns =
        columns.length === batchColumns.length && columns.every((column, index) => column === batchColumns[index]);
      if (batch.length > 0 && (!sameColumns || (batch.length + 1) * columns.length > MAX_SQL_PARAMS)) {
        await this.insertRows(batchColumns, batch);
        batch = [];
      }
      batchColumns = columns;
      batch.push(row);
    }
    if (batch.length > 0) await this.insertRows(batchColumns, batch);
  }

  private async insertRows(columns: readonly string[], rows: readonly Row[]): Promise<void> {
    const primary = STORE_KEYS[this.name];
    const updates = columns
      .filter((column) => column !== primary)
      .map((column) => `${column} = excluded.${column}`)
      .join(', ');
    const placeholders = `(${columns.map(() => '?').join(',')})`;
    const sql =
      `INSERT INTO ${this.name} (${columns.join(',')}) VALUES ${rows.map(() => placeholders).join(',')}` +
      (updates.length > 0 ? ` ON CONFLICT(${primary}) DO UPDATE SET ${updates}` : ` ON CONFLICT(${primary}) DO NOTHING`);
    await this.db.run(
      sql,
      rows.flatMap((row) => columns.map((column) => toSqlValue(row[column]))),
    );
  }

  async delete(key: string): Promise<void> {
    await this.db.run(`DELETE FROM ${this.name} WHERE ${STORE_KEYS[this.name]} = ?`, [key]);
  }

  async clear(): Promise<void> {
    await this.db.exec(`DELETE FROM ${this.name}`);
  }
}

/** SQLite 实现，用于 Windows（tauri-plugin-sql）、Android（Capacitor SQLite）与 Node 测试。 */
export function sqliteStorage(db: SqlDriver): Storage {
  const cache = new Map<StoreName, SqliteCollection<unknown>>();
  const collection = <T,>(name: StoreName): Collection<T> => {
    const existing = cache.get(name);
    if (existing !== undefined) return existing as SqliteCollection<T>;
    const created = new SqliteCollection<T>(db, name);
    cache.set(name, created as SqliteCollection<unknown>);
    return created;
  };

  return {
    kind: 'sqlite',
    collection,
    ...createMetaAccessors(collection<MetaRow>('app_meta')),
    async readMetaMany(keys) {
      const values = new Map<string, string>();
      for (let start = 0; start < keys.length; start += MAX_SQL_PARAMS) {
        const part = keys.slice(start, start + MAX_SQL_PARAMS);
        const rows = await db.all<MetaRow>(
          `SELECT key, value FROM app_meta WHERE key IN (${part.map(() => '?').join(',')})`,
          part,
        );
        for (const row of rows) values.set(row.key, row.value);
      }
      return keys.map((key) => values.get(key));
    },
    async close(): Promise<void> {
      await db.close();
    },
  };
}
