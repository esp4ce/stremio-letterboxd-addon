import { getDb } from '../index.js';

export interface StoredPublicCatalog<T> {
  metas: T[];
  updatedAt: number;
}

export function findPublicCatalog<T>(cacheKey: string): StoredPublicCatalog<T> | null {
  const row = getDb()
    .prepare('SELECT metas, updated_at FROM public_catalogs WHERE cache_key = ?')
    .get(cacheKey) as { metas: string; updated_at: number } | undefined;
  return row ? { metas: JSON.parse(row.metas) as T[], updatedAt: row.updated_at } : null;
}

export function savePublicCatalog(cacheKey: string, metas: unknown[]): void {
  getDb()
    .prepare(
      `INSERT INTO public_catalogs (cache_key, metas, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(cache_key) DO UPDATE SET metas = excluded.metas, updated_at = excluded.updated_at`,
    )
    .run(cacheKey, JSON.stringify(metas), Date.now());
}

export function deletePublicCatalogsOlderThan(cutoff: number): number {
  return getDb().prepare('DELETE FROM public_catalogs WHERE updated_at < ?').run(cutoff).changes;
}
