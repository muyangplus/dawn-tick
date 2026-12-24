import { DatabaseSync } from 'node:sqlite';
import type { SqlDriver, SqlValue } from '../../src/db.ts';

/** SQLCipher 执行空语句时的报错原文。 */
export const EMPTY_STATEMENT_ERROR = 'not an error (code 0)';

/** Java 的 String.trim：只去掉 U+0020 及以下的字符，不动全角空格与 BOM。 */
function javaTrim(text: string): string {
  let from = 0;
  let to = text.length;
  while (from < to && text.charCodeAt(from) <= 0x20) from += 1;
  while (to > from && text.charCodeAt(to - 1) <= 0x20) to -= 1;
  return text.slice(from, to);
}

/** Java 的 String.split：丢掉末尾的空串，中间的保留；没有匹配时原样返回。 */
function javaSplit(text: string, separator: string): string[] {
  const parts = text.split(separator);
  if (parts.length === 1) return parts;
  while (parts.length > 0 && parts.at(-1) === '') parts.pop();
  return parts;
}

/** 对应 UtilsSQLite.concatRemoveEnd：单独成段的 END 只并回前一段。 */
function concatRemoveEnd(parts: readonly string[]): string[] {
  const out = [...parts];
  for (let index = out.indexOf('END'); index !== -1; index = out.indexOf('END')) {
    if (index === 0) throw new Error('Index -1 out of bounds');
    out.splice(index - 1, 2, `${out[index - 1]}; END`);
  }
  return out;
}

/**
 * 对应 @capacitor-community/sqlite 的 UtilsSQLite.getStatementsArray，缺陷一并保留：
 * 只认「;\n」，`--` 不分是否在字符串里都截断，只丢弃末尾的一条空语句。
 */
export function getStatementsArray(statements: string): string[] {
  const parts = concatRemoveEnd(javaSplit(statements.replaceAll('end;', 'END;'), ';\n').map(javaTrim));
  const out = parts.map((part) => {
    const lines: string[] = [];
    for (const raw of javaSplit(part, '\n')) {
      const line = javaTrim(raw);
      const comment = line.indexOf('--');
      const kept = comment === -1 ? line : line.slice(0, comment);
      if (kept.length > 0) lines.push(kept);
    }
    return lines.join(' ');
  });
  const last = out.at(-1);
  if (last === undefined) throw new Error('Index -1 out of bounds');
  if (javaTrim(last) === '') out.pop();
  return out;
}

function isEmptyStatement(sql: string): boolean {
  return /^[\s;]*$/.test(sql.replace(/\/\*[\s\S]*?\*\/|--[^\n]*/g, ' '));
}

/**
 * 模拟 Android 端驱动：exec 走插件的 execute（切分、逐条 execSQL、整段一个事务、失败回滚）。
 * execSQL 只执行一段里的第一条语句，node:sqlite 的 prepare 同样忽略后面的内容。
 * deleteSQL 的软删除改写只对带 sql_deleted 列的表生效，本项目没有，不模拟。
 */
export function openFakeAndroidSqlite(location = ':memory:'): SqlDriver {
  const db = new DatabaseSync(location);
  db.exec('PRAGMA foreign_keys = ON');
  const execSql = (sql: string): void => {
    // 各版本 Node 对空语句的处理不一，这里自行判断
    if (isEmptyStatement(sql)) throw new Error(EMPTY_STATEMENT_ERROR);
    db.prepare(sql).run();
  };
  return {
    async exec(sql: string): Promise<void> {
      const statements = getStatementsArray(sql);
      db.exec('BEGIN EXCLUSIVE');
      try {
        for (const statement of statements) execSql(statement.endsWith(';') ? statement : `${statement};`);
        db.exec('COMMIT');
      } finally {
        if (db.isTransaction) db.exec('ROLLBACK');
      }
    },
    async all<T>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
      return db.prepare(sql).all(...params) as T[];
    },
    async get<T>(sql: string, params: readonly SqlValue[] = []): Promise<T | undefined> {
      return db.prepare(sql).get(...params) as T | undefined;
    },
    async run(sql: string, params: readonly SqlValue[] = []): Promise<void> {
      db.prepare(sql).run(...params);
    },
    async close(): Promise<void> {
      db.close();
    },
  };
}
