import { z } from 'zod';
import { isValidTimeZone } from '../native-sync/job-rules.js';
import { METADATA_LANGUAGES } from '../stremio/metadata-language.constants.js';

export const loginBodySchema = z.object({
  username: z.string().min(1, 'Username is required'),
  password: z.string().min(1, 'Password is required'),
  totp: z.string().optional(),
  rememberMe: z.boolean().optional().default(true),
});

export type LoginBody = z.infer<typeof loginBodySchema>;

export const userPreferencesSchema = z.object({
  catalogs: z.object({
    watchlist: z.boolean(),
    diary: z.boolean(),
    friends: z.boolean(),
    popular: z.boolean().default(false),
    top250: z.boolean().default(true),
    likedFilms: z.boolean().default(false),
    recommended: z.boolean().default(true),
    // Supporters only. Unset means on for a Supporter.
    watched: z.boolean().optional(),
  }),
  ownLists: z.array(z.string()),
  externalLists: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      owner: z.string(),
      filmCount: z.number(),
    })
  ),
  externalWatchlists: z.array(
    z.object({
      username: z.string(),
      displayName: z.string(),
    })
  ).optional(),
  contributors: z.array(
    z.object({
      t: z.enum(['d', 'a', 's']),
      id: z.string(),
      name: z.string(),
    })
  ).optional(),
  showActions: z.boolean().default(true),
  actions: z
    .object({
      rate: z.boolean().optional(),
      watched: z.boolean().optional(),
      diary: z.boolean().optional(),
      liked: z.boolean().optional(),
      watchlist: z.boolean().optional(),
    })
    .optional(),
  showRatings: z.boolean().default(true),
  showReviews: z.boolean().optional(),
  hideUnreleased: z.boolean().optional(),
  hideNoHomeRelease: z.boolean().optional(),
  // Hide seen, by catalog id: the save keeps it only where it is offered (see seen-films.ts).
  hideSeen: z.record(z.string(), z.boolean()).optional(),
  search: z.boolean().optional(),
  catalogNames: z.record(z.string(), z.string()).optional(),
  catalogOrder: z.array(z.string()).optional(),
  sortVariants: z.record(z.string(), z.array(z.string())).optional(),
  nativeSync: z.boolean().optional(),
  // Native Sync per Stremio Profile: the Main Profile, and the others by the key the relay names them with.
  nativeSyncProfiles: z
    .object({
      main: z.boolean().optional(),
      others: z
        .record(z.string().regex(/^[0-9a-f]{16}$/), z.boolean())
        .refine((others) => Object.keys(others).length <= 6)
        .optional(),
    })
    .optional(),
  timezone: z.string().max(64).refine(isValidTimeZone).optional().catch(undefined),
  metadataLanguage: z.enum(METADATA_LANGUAGES).optional(),
});

// The session token travels in an httpOnly cookie, never in the response body.
export const loginResponseSchema = z.object({
  manifestUrl: z.string(),
  user: z.object({
    id: z.string(),
    username: z.string(),
    displayName: z.string().nullable(),
  }),
  lists: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      filmCount: z.number(),
      description: z.string().optional(),
    })
  ),
  preferences: userPreferencesSchema.nullable(),
});

export type LoginResponse = z.infer<typeof loginResponseSchema>;

export const preferencesBodySchema = z.object({
  preferences: userPreferencesSchema,
});

export type PreferencesBody = z.infer<typeof preferencesBodySchema>;

/**
 * An install config as /configure encodes it, to be signed. Its length stays under the longest
 * path segment the addon routes read (maxParamLength in app.ts), signature included.
 */
export const installUrlBodySchema = z.object({
  config: z.string().min(1).max(9000).regex(/^[A-Za-z0-9_-]+$/),
});
