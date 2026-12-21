import { platform } from './index';

export default class Database {
  private constructor() {}

  static async load(_url: string): Promise<Database> {
    return new Database();
  }

  async select<T = Record<string, unknown>>(sql: string, parameters: unknown[] = []): Promise<T[]> {
    return platform.database.select<T>(sql, parameters);
  }

  async execute(sql: string, parameters: unknown[] = []): Promise<{ rowsAffected: number; lastInsertId?: number | bigint }> {
    return platform.database.execute(sql, parameters);
  }

  async close(): Promise<void> {
    return platform.database.close();
  }
}
