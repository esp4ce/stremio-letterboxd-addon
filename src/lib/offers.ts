import type { Site } from "./sites";

/**
 * Public prices, shown on the site and in its structured data. Billing itself is handled by the
 * checkout provider: changing an amount here does not change what checkout charges.
 * `amount` is the schema.org price (EUR, dot decimal); `price` is how the site writes it.
 */
export const OFFERS = {
  supporter: { amount: "14.99", price: "14,99\u00a0€", period: "/ year", detail: "or 3\u00a0€ / month" },
  founder: { amount: "59", price: "59\u00a0€", period: "once", detail: "Lifetime access, 20 seats in total" },
} as const;

/** One line of the Free / Supporter comparison; `info` is its fine print, shown behind an "i". */
export interface ComparisonRow {
  feature: string;
  free: string;
  supporter: string;
  info?: string;
}

const STREMBOXD_COMPARISON: ComparisonRow[] = [
  {
    feature: "Auto-sync",
    free: "Reinstall the addon after every change",
    supporter: "The addon updates itself, nothing to do",
  },
  {
    feature: "Auto-log to Diary",
    free: "“Watched” only, no date",
    supporter: "Logged when you finish, or in one tap, dated",
    info: "Auto-log works on Stremio Desktop and Web for now. The Diary button works on every device.",
  },
  {
    feature: "Persistent session",
    free: "Log in again, every time",
    supporter: "You’re already in",
  },
  {
    feature: "Your Letterboxd status in Stremio",
    free: "Action buttons only",
    supporter: "Your rating, watched, liked and watchlist on every film",
    info: "Shown in the stream list of each film, next to the action buttons.",
  },
  {
    feature: "Watched catalog",
    free: "Your recent diary only",
    supporter: "Every film you’ve watched, sorted and filtered your way",
    info: "Sort by date, title, release, your rating, runtime or popularity, and filter by genre or decade. A long history takes a few minutes to load the first time.",
  },
  {
    feature: "Priority loading",
    free: "Standard speed",
    supporter: "Your catalogs load faster and go first at peak times",
  },
  {
    feature: "Titles in your language",
    free: "English titles and synopses",
    supporter: "Film titles and synopses in your language",
    info: "French, Spanish, Portuguese, Italian, German, Dutch and Turkish, from TMDB. Where no translation exists, English is kept.",
  },
];

/** Unseen's side of the same subscription. Only what Unseen does today (esp4ce/unseen-core). */
const UNSEEN_COMPARISON: ComparisonRow[] = [
  {
    feature: "Hide what you’ve seen",
    free: "Every Stremboxd catalog, plus 3 catalogs of your other addons",
    supporter: "Every catalog of every addon",
    info: "Cinemeta counts among your other addons. If your supporter access ends, the catalogs past your first 3 show everything again, and nothing is removed.",
  },
  {
    feature: "Add Letterboxd",
    free: "Your Stremio Library only",
    supporter: "What you’ve marked watched on Letterboxd is hidden too",
    info: "Needs a Letterboxd account linked to your Stremboxd account.",
  },
  {
    feature: "Arrange your addons",
    free: "Order, names and hidden rows",
    supporter: "Free for everyone",
  },
  {
    feature: "Stremboxd Supporter",
    free: "The free Stremboxd addon",
    supporter: "Auto-sync, auto-log to Diary, the Watched catalog and more",
    info: "Everything Supporter adds to the Stremboxd addon: auto-sync, auto-log to Diary, persistent session, your Letterboxd status in Stremio, the Watched catalog, priority loading and titles in your language. They need a Letterboxd account.",
  },
];

/** What the Supporter offer says on each site: same plans and prices, each site's own features first. */
export function supporterOfferContent(site: Site): { lead: string; comparison: ComparisonRow[]; footnote: string | null } {
  if (site === "unseen") {
    return {
      lead: "One subscription for Stremboxd and Unseen. Supporting pays the hosting and adds features on top.",
      comparison: UNSEEN_COMPARISON,
      footnote: null,
    };
  }
  return {
    lead: "What is free today stays free. Supporting pays the hosting and adds features on top.",
    comparison: STREMBOXD_COMPARISON,
    footnote: "More supporter features are on the way, included at no extra cost.",
  };
}
