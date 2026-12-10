import type { UserPreferences } from '../../db/repositories/user.repository.js';

/** The Action Streams a member can turn on or off one by one, in stream-list order. */
export const STREAM_ACTIONS = ['rate', 'watched', 'diary', 'liked', 'watchlist'] as const;

export type StreamAction = (typeof STREAM_ACTIONS)[number];
export type StreamActions = Record<StreamAction, boolean>;

// Diary only writes for Supporters: on by default for them (no Supporter loses it),
// off for everyone else.
const DEFAULT_ACTIONS: Omit<StreamActions, 'diary'> = { rate: true, watched: true, liked: true, watchlist: true };

/**
 * Which Action Streams this member sees. Computed on read, so members saved before
 * per-action choices existed keep their buttons without a migration. `showActions`
 * stays the master switch: off means no action at all.
 */
export function resolveStreamActions(
  preferences: UserPreferences | null,
  access: { entitled?: boolean } = {},
): StreamActions {
  const masterOn = preferences?.showActions !== false;
  const chosen = preferences?.actions ?? {};
  const defaults: StreamActions = { ...DEFAULT_ACTIONS, diary: access.entitled === true };
  const resolved = {} as StreamActions;
  for (const action of STREAM_ACTIONS) {
    resolved[action] = masterOn && (chosen[action] ?? defaults[action]);
  }
  return resolved;
}

/** True when Diary's visibility depends on Supporter access (no explicit choice yet). */
export function isDiaryUndecided(preferences: UserPreferences | null): boolean {
  return preferences?.showActions !== false && preferences?.actions?.diary === undefined;
}

export function hasStreamAction(actions: StreamActions): boolean {
  return STREAM_ACTIONS.some((action) => actions[action]);
}
