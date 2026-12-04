import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { setupServer } from 'msw/node';
import { http, HttpResponse } from 'msw';
import { initDb, closeDb } from '../../../src/db/index.js';
import { findFilmByImdb, externalIdLookupBreaker } from '../../../src/modules/stremio/meta.service.js';
import { filmLookupCache, imdbToLetterboxdCache, cinemetaCache, cinemetaRawCache } from '../../../src/lib/cache.js';

// In prod the external-ID lookup almost never resolves, so each film costs a Cinemeta
// call and an upstream search. The IMDb → Letterboxd mapping never changes: once found,
// it must survive a restart instead of being searched again.

const server = setupServer(
  http.get('https://v3-cinemeta.strem.io/meta/movie/:id.json', ({ params }) => {
    const id = String(params['id']).replace(/\.json$/, '');
    return HttpResponse.json({ meta: { id, name: 'Found Film', year: '2020', releaseInfo: '2020' } });
  }),
);

function makeClient() {
  const calls = { external: 0, search: 0, byLid: 0 };
  const client = {
    async getFilmByExternalId() {
      calls.external++;
      return null;
    },
    async searchFilms() {
      calls.search++;
      return { items: [{ id: 'LBSEARCH', name: 'Found Film', releaseYear: 2020 }] };
    },
    async getFilmByLid(id: string) {
      calls.byLid++;
      return { id, name: 'Found Film', releaseYear: 2020 };
    },
  };
  return { client: client as never, calls };
}

/** What a restart leaves behind: nothing held in memory. */
function forgetMemoryCaches() {
  filmLookupCache.clear();
  imdbToLetterboxdCache.clear();
  cinemetaCache.clear();
  cinemetaRawCache.clear();
  externalIdLookupBreaker.reset();
}

beforeAll(() => {
  initDb();
  server.listen({ onUnhandledRequest: 'error' });
});
afterAll(() => {
  server.close();
  closeDb();
});
beforeEach(forgetMemoryCaches);

describe('IMDb → Letterboxd mapping', () => {
  it('is not searched again after a restart once a film was found', async () => {
    await findFilmByImdb(makeClient().client, 'tt7000001');
    forgetMemoryCaches();

    const { client, calls } = makeClient();
    const result = await findFilmByImdb(client, 'tt7000001');

    expect(result?.letterboxdFilmId).toBe('LBSEARCH');
    expect(calls.search).toBe(0);
    expect(calls.external).toBe(0);
  });
});
