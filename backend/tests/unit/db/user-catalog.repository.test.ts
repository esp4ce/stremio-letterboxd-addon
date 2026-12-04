import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { initDb, closeDb } from '../../../src/db/index.js';
import { createUser } from '../../../src/db/repositories/user.repository.js';
import {
  findUserCatalog,
  saveUserCatalog,
  deleteUserCatalogsOlderThan,
} from '../../../src/db/repositories/user-catalog.repository.js';

beforeAll(() => initDb());
afterAll(() => closeDb());

describe('stored member catalogs', () => {
  it('forgets copies older than the cutoff and keeps the recent ones', () => {
    const user = createUser({ letterboxdId: 'stored-catalog-member', letterboxdUsername: 'storedcatalog', refreshToken: 'r' });
    saveUserCatalog(user.id, 'some-key', [{ id: 'tt1' }]);

    deleteUserCatalogsOlderThan(Date.now() - 60_000);
    expect(findUserCatalog('some-key')?.metas).toEqual([{ id: 'tt1' }]);

    deleteUserCatalogsOlderThan(Date.now() + 1);
    expect(findUserCatalog('some-key')).toBeNull();
  });
});
