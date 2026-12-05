import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { initDb, closeDb } from '../../../src/db/index.js';
import {
  findPublicCatalog,
  savePublicCatalog,
  deletePublicCatalogsOlderThan,
} from '../../../src/db/repositories/public-catalog.repository.js';

beforeAll(() => initDb());
afterAll(() => closeDb());

describe('stored public catalogs', () => {
  it('forgets copies older than the cutoff and keeps the recent ones', () => {
    savePublicCatalog('public-key', [{ id: 'tt1' }]);

    deletePublicCatalogsOlderThan(Date.now() - 60_000);
    expect(findPublicCatalog('public-key')?.metas).toEqual([{ id: 'tt1' }]);

    deletePublicCatalogsOlderThan(Date.now() + 1);
    expect(findPublicCatalog('public-key')).toBeNull();
  });
});
