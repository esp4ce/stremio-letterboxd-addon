/** An Action Stream a member can turn on or off one by one (see CONTEXT.md, Action Choice). */
export type StreamAction = 'rate' | 'watched' | 'diary' | 'liked' | 'watchlist';

export interface UserPreferences {
  catalogs: {
    watchlist: boolean;
    diary: boolean;
    friends: boolean;
    popular: boolean;
    top250: boolean;
    likedFilms: boolean;
    recommended: boolean;
    /** Supporters only; unset means on for a Supporter. */
    watched?: boolean;
  };
  ownLists: string[];
  externalLists: Array<{
    id: string;
    name: string;
    owner: string;
    filmCount: number;
  }>;
  externalWatchlists?: Array<{ username: string; displayName: string }>;
  contributors?: Array<{ t: 'd' | 'a' | 's'; id: string; name: string }>;
  showActions?: boolean;
  /** Per-action choices under the showActions master switch; missing keys use the defaults. */
  actions?: Partial<Record<StreamAction, boolean>>;
  showRatings?: boolean;
  showReviews?: boolean;
  catalogNames?: Record<string, string>;
  catalogOrder?: string[];
  sortVariants?: Record<string, string[]>;
  hideUnreleased?: boolean;
  hideNoHomeRelease?: boolean;
  /** Hide seen, by catalog id: the films the member has seen left out (see lib/hide-seen.ts). */
  hideSeen?: Record<string, boolean>;
  search?: boolean;
  nativeSync?: boolean;
  /** Native Sync per Stremio profile: on for the main one, off for any other, unless said here (others by profile key). */
  nativeSyncProfiles?: { main?: boolean; others?: Record<string, boolean> };
  timezone?: string;
  metadataLanguage?: string;
}
