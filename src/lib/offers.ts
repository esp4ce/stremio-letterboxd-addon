import { unseenUrl } from "./sites";

/**
 * Public prices, shown on the site and in its structured data. Billing itself is handled by the
 * checkout provider: changing an amount here does not change what checkout charges.
 * `amount` is the schema.org price (EUR, dot decimal); `price` is how the site writes it; `info` is
 * the plan card's fine print, shown behind an "i".
 */
export const OFFERS = {
  supporter: {
    amount: "14.99",
    price: "14,99\u00a0€",
    period: "/ year",
    detail: "or 3\u00a0€ / month, billed every 2 months",
    info: "One subscription for Stremboxd and Unseen. On Stremboxd: auto-sync, auto-log to Diary, a persistent session, your Letterboxd status in Stremio, the Watched catalog and titles in your language. On Unseen: hide what you’ve seen in every catalog of every addon, and Add Letterboxd.",
  },
  founder: {
    amount: "69.99",
    price: "69,99\u00a0€",
    period: "once",
    detail: "Lifetime access, 20 seats in total",
    info: "Everything Supporter gives on Stremboxd and Unseen, paid once. Founder access lasts as long as Stremboxd runs, which depends on Letterboxd and Stremio.",
  },
} as const;

/** One line of the Free / Supporter comparison; `info` is its fine print, shown behind an "i". */
export interface ComparisonRow {
  feature: string;
  free: string;
  supporter: string;
  info?: string;
}

/** The comparison's rows of one product, under that product's name. */
export interface ComparisonGroup {
  product: "stremboxd" | "unseen";
  name: string;
  rows: ComparisonRow[];
  /** The product has its own site: its name links to that site's home. */
  href?: string;
  /** A short tag next to the name. */
  chip?: string;
  /** One line under the name, shown at every width. */
  subline?: string;
  /** Phones show the Free column of this group too: its free side is a reason to start. */
  freeOnPhones: boolean;
}

const STREMBOXD_ROWS: ComparisonRow[] = [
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

/** Only what Unseen does today (esp4ce/unseen-core). */
const UNSEEN_ROWS: ComparisonRow[] = [
  {
    feature: "Hide what you’ve seen",
    free: "In 3 catalogs of your other addons",
    supporter: "In every catalog of every addon",
    info: "Every Stremboxd catalog is free on top, and Cinemeta counts among your other addons. If your supporter access ends, the catalogs past your first 3 show everything again, and nothing is removed. Arranging your addons is free for everyone.",
  },
  {
    feature: "Add Letterboxd",
    free: "Your Stremio Library only",
    supporter: "What you’ve marked watched on Letterboxd too",
    info: "Needs a Letterboxd account linked to your Stremboxd account. Stremio only for now.",
  },
  {
    feature: "Letterboxd ratings",
    free: "In Stremboxd’s catalogs",
    supporter: "On every catalog",
    info: "The average Letterboxd rating on each poster, whatever the addon.",
  },
];

/**
 * What the Supporter offer says on Stremboxd: Stremboxd's features first, then Unseen's, linked to
 * Unseen's site. Unseen's own site shows the same plans and prices, its features first.
 */
export const SUPPORTER_OFFER: { lead: string; groups: ComparisonGroup[]; footnote: string } = {
  lead: "One subscription for Stremboxd and Unseen. What is free today stays free.",
  groups: [
    { product: "stremboxd", name: "Stremboxd", rows: STREMBOXD_ROWS, freeOnPhones: false },
    {
      product: "unseen",
      name: "Unseen",
      rows: UNSEEN_ROWS,
      subline: "Free to start, every catalog with Supporter",
      freeOnPhones: true,
      href: unseenUrl("/"),
      chip: "New · included in Supporter",
    },
  ],
  footnote: "More supporter features are on the way, included at no extra cost.",
};
