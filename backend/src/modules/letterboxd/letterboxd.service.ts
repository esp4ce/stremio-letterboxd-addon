import {
  type AuthenticatedClient,
  type UserList,
  getList as rawGetList,
  UpstreamError,
} from './letterboxd.client.js';
import { createChildLogger } from '../../lib/logger.js';
import { fetchPageHtml, extractListIdFromListPage } from '../../lib/html-scraper.js';
import { callWithAppToken } from '../../lib/app-client.js';
import { matchesSlug } from '../../lib/slug-match.js';
import { listIdFromSlug } from '../../lib/list-id.js';

const logger = createChildLogger('letterboxd-service');

export interface ParsedListUrl {
  username: string;
  slug: string;
}

export function parseLetterboxdListUrl(input: string): ParsedListUrl | null {
  // Match URLs like: https://letterboxd.com/username/list/slug-name/
  const match = input.match(
    /(?:https?:\/\/)?(?:www\.)?letterboxd\.com\/([a-zA-Z0-9_-]+)\/list\/([a-zA-Z0-9_:-]+)/
  );
  if (!match) return null;
  return { username: match[1]!, slug: match[2]! };
}

export interface ResolvedExternalList {
  id: string;
  name: string;
  owner: string;
  filmCount: number;
}

// Null when the list does not exist or is private; any other upstream refusal is thrown.
export async function resolveListById(listId: string): Promise<ResolvedExternalList | null> {
  try {
    const list = await callWithAppToken((token) => rawGetList(token, listId));
    const owner = list.owner?.displayName || list.owner?.username || 'Unknown';
    return { id: list.id, name: list.name, owner, filmCount: list.filmCount };
  } catch (err) {
    if (err instanceof UpstreamError && err.status === 404) return null;
    throw err;
  }
}

export async function resolveExternalList(
  client: AuthenticatedClient,
  username: string,
  slug: string
): Promise<ResolvedExternalList | null> {
  logger.info({ username, slug }, 'Resolving external list');

  const slugListId = listIdFromSlug(slug);
  if (slugListId) {
    try {
      const list = await callWithAppToken((token) => rawGetList(token, slugListId));
      const ownerName = list.owner?.displayName || list.owner?.username || username;
      return { id: list.id, name: list.name, owner: ownerName, filmCount: list.filmCount };
    } catch (err) {
      logger.warn({ listId: slugListId, err }, 'List ID derived from slug failed, falling back');
    }
  }

  // Strategy 1: Scrape the public HTML page to extract the list LID (most reliable)
  const listUrl = `https://letterboxd.com/${username}/list/${slug}/`;
  const pageHtml = await fetchPageHtml(listUrl);

  if (pageHtml) {
    const listId = extractListIdFromListPage(pageHtml);
    if (listId) {
      logger.info({ listId, username, slug }, 'Strategy 1: extracted list ID from HTML');
      try {
        const list = await callWithAppToken((token) => rawGetList(token, listId));
        const ownerName = list.owner?.displayName || list.owner?.username || username;
        return { id: list.id, name: list.name, owner: ownerName, filmCount: list.filmCount };
      } catch (err) {
        logger.warn({ listId, err }, 'Strategy 1: API call failed for extracted ID, falling back');
      }
    } else {
      logger.warn({ username, slug }, 'Strategy 1: no list ID found in HTML');
    }
  } else {
    logger.warn({ username, slug }, 'Strategy 1: failed to fetch HTML page');
  }

  // Strategy 2 (fallback): Search member → get lists → match by slug
  const member = await client.searchMemberByUsername(username);
  if (!member) {
    logger.warn({ username }, 'Member not found');
    return null;
  }

  const allLists: UserList[] = [];
  let cursor: string | undefined;
  let page = 0;

  do {
    page++;
    const listsResponse = await client.searchLists({
      member: member.id,
      memberRelationship: 'Owner',
      perPage: 100,
      cursor,
    });
    allLists.push(...listsResponse.items);
    cursor = listsResponse.cursor;
  } while (cursor && page < 5);

  const list = allLists.find((l: UserList) => matchesSlug(l.name, slug));

  if (!list) {
    logger.warn({ username, slug, listsCount: allLists.length }, 'List not found by slug');
    return null;
  }

  return {
    id: list.id,
    name: list.name,
    owner: member.displayName || member.username,
    filmCount: list.filmCount,
  };
}
