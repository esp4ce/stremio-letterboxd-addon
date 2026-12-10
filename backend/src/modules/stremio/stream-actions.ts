import type { UserPreferences } from '../../db/repositories/user.repository.js';

/** The Action Streams a member can turn on or off one by one, in stream-list order. */
export const STREAM_ACTIONS = ['rate', 'watched', 'diary', 'liked', 'watchlist'] as const;

export type StreamAction = (typeof STREAM_ACTIONS)[number];
export type StreamActions = Record<StreamAction, boolean>;

// Diary is opt-in: it only writes for Supporters, so nobody gets it without asking.
const DEFAULT_ACTIONS: StreamActions = { rate: true, watched: true, diary: false, liked: true, watchlist: true };

/**
 * Which Action Streams this member sees. Computed on read, so members saved before
 * per-action choices existed keep their buttons without a migration. `showActions`
 * stays the master switch: off means no action at all.
 */
export function resolveStreamActions(preferences: UserPreferences | null): StreamActions {
  const masterOn = preferences?.showActions !== false;
  const chosen = preferences?.actions ?? {};
  const resolved = {} as StreamActions;
  for (const action of STREAM_ACTIONS) {
    resolved[action] = masterOn && (chosen[action] ?? DEFAULT_ACTIONS[action]);
  }
  return resolved;
}

export function hasStreamAction(actions: StreamActions): boolean {
  return STREAM_ACTIONS.some((action) => actions[action]);
}
