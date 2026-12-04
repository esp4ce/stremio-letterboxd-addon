import { getDb } from '../index.js';

export interface StoredCatalog<T> {
  userId: string;
  metas: T[];
  updatedAt: number;
}

export function findUserCatalog<T>(cacheKey: string): StoredCatalog<T> | null {
  const row = getDb()
    .prepare('SELECT user_id, metas, updated_at FROM user_catalogs WHERE cache_key = ?')
    .get(cacheKey) as { user_id: string; metas: string; updated_at: number } | undefined;
  return row ? { userId: row.user_id, metas: JSON.parse(row.metas) as T[], updatedAt: row.updated_at } : null;
}

export function saveUserCatalog(userId: string, cacheKey: string, metas: unknown[]): void {
  getDb()
    .prepare(
      `INSERT INTO user_catalogs (cache_key, user_id, metas, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET metas = excluded.metas, updated_at = excluded.updated_at`,
    )
    .run(cacheKey, userId, JSON.stringify(metas), Date.now());
}

export function deleteUserCatalogs(userId: string): void {
  getDb().prepare('DELETE FROM user_catalogs WHERE user_id = ?').run(userId);
}

export function deleteUserCatalogsOlderThan(cutoff: number): number {
  return getDb().prepare('DELETE FROM user_catalogs WHERE updated_at < ?').run(cutoff).changes;
}
