import { traktboxdUrl, unseenUrl, type ProductId } from "./sites";

/**
 * Public prices, shown on the site and in its structured data. Billing itself is handled by the
 * checkout provider: changing an amount here does not change what checkout charges.
 * `amount` is the schema.org price (EUR, dot decimal); `price` is how the site writes it; `info` is
 * the plan card's fine print, shown behind an "i".
 */
export const OFFERS = {
  supporter: {
    amount: "9.99",
    price: "9,99\u00a0€",
    period: "/ year",
    detail: "or 3\u00a0€ / month, billed every 2 months",
    info: "One subscription for Stremboxd, Unseen and Traktboxd. On Stremboxd: auto-sync, auto-log to Diary, a persistent session, your Letterboxd status in Stremio, the Watched catalog and titles in your language. On Unseen: hide what you’ve seen in every catalog of every addon, and Add Letterboxd. On Traktboxd: a Catch-Up written to your diary, and Follow.",
  },
  founder: {
    amount: "59",
    price: "59\u00a0€",
    period: "once",
    detail: "Lifetime access, 20 seats in total",
    info: "Everything Supporter gives on Stremboxd, Unseen and Traktboxd, paid once. Founder access lasts as long as Stremboxd runs, which depends on Letterboxd and Stremio.",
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
  product: ProductId;
  name: string;
  rows: ComparisonRow[];
}

/** Another product, included in the same plan: one box under the comparison, linked to its site. */
export interface IncludedProduct {
  product: ProductId;
  title: string;
  body: string;
  label: string;
  href: string;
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

/**
 * What the Supporter offer says on Stremboxd: Stremboxd's features compared, then one box for each
 * of the other two, Unseen and Traktboxd, included in the plan. Their own sites show the same plans
 * and prices.
 */
export const SUPPORTER_OFFER: { lead: string; groups: ComparisonGroup[]; included: IncludedProduct[]; footnote: string } = {
  lead: "One subscription for Stremboxd, Unseen and Traktboxd. What is free today stays free.",
  groups: [{ product: "stremboxd", name: "Stremboxd", rows: STREMBOXD_ROWS }],
  included: [
    {
      product: "unseen",
      title: "Unseen Supporter is included",
      body: "Hide what you’ve seen and get Letterboxd ratings in every catalog of every addon, not only Stremboxd’s.",
      label: "See Unseen",
      href: unseenUrl("/"),
    },
    {
      product: "traktboxd",
      title: "Traktboxd Supporter is included",
      body: "New films you watch on Trakt go to your Letterboxd diary, and past ones too if you want.",
      label: "See Traktboxd",
      href: traktboxdUrl("/"),
    },
  ],
  footnote: "More supporter features are on the way, included at no extra cost.",
};
