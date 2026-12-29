import TransitionLink from "../components/TransitionLink";
import type { FAQSection } from "../../lib/faq";
import { OFFERS } from "../../lib/offers";
import { ADDON_CATALOG_URL, CONTACT_EMAIL, ISSUES_URL } from "../../lib/seo";
import { traktboxdUrl, unseenUrl } from "../../lib/sites";

const LINK = "text-foreground underline underline-offset-2 hover:text-foreground";

/** What Supporter adds to the Stremboxd addon. */
const STREMBOXD_PERKS =
  "auto-log to diary (every film you finish lands in your Letterboxd diary, dated, automatically on Stremio Desktop and Web, or in one tap with the Diary button on any device), auto-sync (your Stremio/Nuvio addon updates itself whenever you save preferences, no reinstall needed), a persistent session (no need to log back in every visit), your Letterboxd status on every film in Stremio (your rating, watched, liked and watchlist), a Watched catalog with every film you've watched, and titles in your language (film titles and synopses in Stremio in French, Spanish, Portuguese, Italian, German, Dutch or Turkish)";

/** What Supporter adds to Unseen, as Unseen's own FAQ and offer say it. */
const UNSEEN_PERKS =
  "hiding what you've seen in every catalog of every addon, where free covers Stremboxd's catalogs plus 3 others, and Add Letterboxd, which hides what you've marked watched on Letterboxd too";

/** What Supporter adds to Traktboxd, as Traktboxd's own FAQ and offer say it. */
const TRAKTBOXD_PERKS =
  "each new film you watch on Trakt added to your Letterboxd diary on its own, and your past Trakt history written there once you've approved its preview, where free covers linking Trakt and that preview";

export const SECTIONS: FAQSection[] = [
  {
    title: "Getting started",
    items: [
      {
        q: "How do I install the addon?",
        a: "Enter your Letterboxd username on the configure page, pick your catalogs, and click Install. Stremio opens and adds it automatically.",
      },
      {
        q: "Do I need a password?",
        a: "No. Without a password the addon is stateless: your preferences are encoded in the URL and you get watchlist, liked films, popular, Top 500, and any public list. With your password the addon runs in full mode: your config is stored server-side and you unlock diary, friends activity, and actions (rate, like, add to watchlist). Changing settings without a password requires reinstalling the addon.",
      },
      {
        q: "Is my password stored?",
        a: "Never. It's used once to open a session. Only the session's tokens are kept, encrypted.",
      },
      {
        q: "Does it work on mobile?",
        a: "Yes, on any platform that runs Stremio. Some actions may behave differently depending on the app.",
      },
      {
        q: "Do I need a Stremio account?",
        a: "No. You can install and use the addon without a Stremio account. A Stremio account is only required if you want your installed addons and watch history to sync across multiple devices.",
      },
      {
        q: "Where do I find my Letterboxd username?",
        a: "It's in your Letterboxd profile URL: letterboxd.com/username.",
      },
    ],
  },
  {
    title: "Features",
    items: [
      {
        q: "What catalogs are available?",
        a: "Depending on your setup, you get up to nine catalog types: Watchlist (films you want to see), Diary (your recently logged films), Liked Films (films you hearted), Watched (every film you've watched, for Supporters), Friends Activity (what people you follow are watching), Popular This Week (trending on Letterboxd), Top 500 Narrative Features (Letterboxd's all-time chart), Recommendations (personalised picks, see below), and any custom lists you add. You can enable or disable each one individually.",
      },
      {
        q: "What is the Watchlist catalog?",
        a: "Your personal Letterboxd watchlist: the films you've marked to watch later. It must be set to Public in your Letterboxd privacy settings for the addon to read it.",
      },
      {
        q: "What is the Diary catalog?",
        a: "Your most recently logged films on Letterboxd, in reverse chronological order (latest first). It reflects what you've watched and recorded, not your full watched history: Supporters get the Watched catalog for that.",
      },
      {
        q: "What is the Watched catalog?",
        a: "Every film you've marked as watched on Letterboxd, your whole history, most recently watched first. You can sort it by date, title, release date, your rating, average rating, runtime or popularity, shuffle it, and filter it by genre or decade. A long history takes a few minutes to load the first time; until then, sorting and filtering show a loading notice. It's a supporter feature, on by default; you can hide it on the configure page.",
      },
      {
        q: "What is the Liked Films catalog?",
        a: "All the films you've given a heart (liked) on Letterboxd, sorted by the date you liked them.",
      },
      {
        q: "What is the Friends Activity catalog?",
        a: "A live feed of films your Letterboxd follows have recently logged. It mirrors the activity stream you see when you're logged in on Letterboxd. Requires a logged-in session.",
      },
      {
        q: "What is Popular This Week?",
        a: "The films that are generating the most activity on Letterboxd right now, counting logs, likes, and reviews. It updates every 24 hours and can be filtered by genre or decade.",
      },
      {
        q: "What is Top 500 Narrative Features?",
        a: "Letterboxd's official chart of the 500 highest-rated narrative feature films, weighted by number of ratings. Updated periodically by Letterboxd.",
      },
      {
        q: "How does the Recommendations catalog work?",
        a: "It analyses up to 80 of your highest-rated and liked films, queries TMDB for films similar to each one, then aggregates the results weighted by how much you liked each seed film (5★ seeds count twice as much as 3★ seeds). Films already on your watchlist or in your watched history are excluded. The result is a ranked list of films you're likely to enjoy but haven't seen yet. Recalculated every 48 hours. Requires a logged-in session.",
      },
      {
        q: "What are poster ratings?",
        a: "Community ratings from Letterboxd displayed as a star overlay on each film poster. Toggle it on or off in the configuration. It has no effect on how catalogs are sorted.",
      },
      {
        q: "How do I add a custom list?",
        a: "Paste any Letterboxd list URL in the configuration: the web address (e.g. letterboxd.com/user/list/slug) or the short link the app gives when you share a list (boxd.it/…). It works for your own lists and any public list from any user.",
      },
      {
        q: "How do actions work?",
        a: "When logged in, action buttons appear in the stream list of each film in Stremio: Rate, Watched, Like and Watchlist. You choose which ones to show, one by one, under Letterboxd actions on the configure page. Supporters also see their status on each film (rating, watched, liked, watchlist), and get Diary, which adds the film to your Letterboxd diary, dated today. Best used on Stremio desktop.",
      },
      {
        q: "What's the difference between Watched and Diary?",
        a: "Watched marks the film as seen on Letterboxd, with no date. Diary adds a dated entry to your diary, with an optional rating and like; if you had already marked the film watched, it counts as a rewatch. Diary is a supporter feature; you can hide it under Letterboxd actions on the configure page.",
      },
      {
        q: "What sort options are available inside a catalog?",
        a: "Every catalog supports filtering by genre (Action, Comedy, Drama… 30+ genres) and by decade (1920s through 2020s). Most catalogs also support sorting by: Recently Added, Oldest Added, Film Name, Release Date (newest or oldest), Average Rating (high or low), Popularity, Popularity This Week, Popularity This Month, Shortest, and Longest. Logged-in users additionally get Your Rating (high or low) and the Not Watched filter.",
      },
      {
        q: "What are sort variants and how do I add them?",
        a: "Sort variants create a separate, always-on catalog pre-set to a specific mode. There are four: Shuffle (random order every time, great for decision fatigue), Popular (sorted by all-time popularity), By Rating (sorted by average rating) and, on lists, Recently Added (the last film added comes first). In the configuration, expand any catalog and toggle the variants you want. Each active variant appears as its own catalog in Stremio named e.g. \"My Watchlist (Shuffle)\". The same menu has Hide seen, which hides the films you've seen in the catalog itself instead of adding one.",
      },
      {
        q: "Can I reorder or rename catalogs?",
        a: (
          <>
            Yes. In the configuration, drag any catalog card to reorder it, and the order is reflected in Stremio. Click the
            pencil icon on any card to rename it. Renaming is cosmetic only and doesn&apos;t change what the catalog
            contains. To order your addons themselves, Stremboxd first for example, use{" "}
            <a href={unseenUrl("/")} className={LINK}>
              Unseen
            </a>
            : arranging your addons is free.
          </>
        ),
        aText:
          "Yes. In the configuration, drag any catalog card to reorder it, and the order is reflected in Stremio. Click the pencil icon on any card to rename it. Renaming is cosmetic only and doesn't change what the catalog contains. To order your addons themselves, Stremboxd first for example, use Unseen (unseen.stremboxd.com): arranging your addons is free.",
      },
    ],
  },
  {
    title: "Other apps",
    items: [
      {
        q: "Can I use Stremboxd in another app?",
        a: "Yes. Get your addon address on the configure page, then install it in any app that supports Stremio addons.",
      },
      {
        q: "I use Trakt. Can my films go to Letterboxd?",
        a: (
          <>
            Yes, with{" "}
            <a href={traktboxdUrl("/")} className={LINK}>
              Traktboxd
            </a>
            . Link your Trakt account there and it shows you what your Trakt history would add to your Letterboxd diary,
            before anything is written. That preview is free. Having it written, then having each new film you watch on
            Trakt added on its own, is for Supporters.
          </>
        ),
        aText:
          "Yes, with Traktboxd (trakt.stremboxd.com). Link your Trakt account there and it shows you what your Trakt history would add to your Letterboxd diary, before anything is written. That preview is free. Having it written, then having each new film you watch on Trakt added on its own, is for Supporters.",
      },
      {
        q: "Can another app sign me in to Stremboxd or create my addon for me?",
        a: "No. Only stremboxd.com gives out addon addresses, and only stremboxd.com and Unseen sign you in. If any other app asks for your Letterboxd password to set up Stremboxd, don't enter it.",
      },
      {
        q: "I see \"Reinstall from stremboxd.com\" in my catalogs",
        a: "Your addon address was not created on stremboxd.com. Open the configure page, sign in again if you use Full access, install the addon from there, and remove the old one.",
      },
      {
        q: "I build an app. Can I call the Stremboxd backend?",
        a: "No, it is not a public API. Send your users to stremboxd.com and let them paste their address into your app. Questions: contact@stremboxd.com.",
      },
    ],
  },
  {
    title: "Supporter",
    items: [
      {
        q: "What does Supporter include?",
        a: (
          <>
            One subscription for Stremboxd,{" "}
            <a href={unseenUrl("/")} className={LINK}>
              Unseen
            </a>{" "}
            and{" "}
            <a href={traktboxdUrl("/")} className={LINK}>
              Traktboxd
            </a>
            . On Stremboxd: {STREMBOXD_PERKS}. On Unseen: {UNSEEN_PERKS}. On Traktboxd: {TRAKTBOXD_PERKS}. Everything else stays free.{" "}
            <TransitionLink href="/#supporter" className={LINK}>
              See the Supporter offer
            </TransitionLink>
            .
          </>
        ),
        aText: `One subscription for Stremboxd, Unseen and Traktboxd (unseen.stremboxd.com and trakt.stremboxd.com). On Stremboxd: ${STREMBOXD_PERKS}. On Unseen: ${UNSEEN_PERKS}. On Traktboxd: ${TRAKTBOXD_PERKS}. Everything else stays free. See the Supporter offer at stremboxd.com/#supporter.`,
      },
      {
        q: "Are Stremboxd, Unseen and Traktboxd the same subscription?",
        a: (
          <>
            Yes, one subscription covers all three.{" "}
            <a href={unseenUrl("/")} className={LINK}>
              Unseen
            </a>{" "}
            is free to start: it hides what you&apos;ve seen in every Stremboxd catalog, plus 3 catalogs of your other addons.
            Supporter takes it to every catalog of every addon.{" "}
            <a href={traktboxdUrl("/")} className={LINK}>
              Traktboxd
            </a>{" "}
            adds the films you watch on Trakt to your Letterboxd diary: linking Trakt and seeing what it would add are free, and having it written is for Supporters.
            If you&apos;re already a Supporter or a Founder, both are included: just sign in with the same Letterboxd account.
          </>
        ),
        aText:
          "Yes, one subscription covers all three. Unseen (unseen.stremboxd.com) is free to start: it hides what you've seen in every Stremboxd catalog, plus 3 catalogs of your other addons. Supporter takes it to every catalog of every addon. Traktboxd (trakt.stremboxd.com) adds the films you watch on Trakt to your Letterboxd diary: linking Trakt and seeing what it would add are free, and having it written is for Supporters. If you're already a Supporter or a Founder, both are included: just sign in with the same Letterboxd account.",
      },
      {
        q: "How much does Supporter cost?",
        a: `${OFFERS.supporter.price} ${OFFERS.supporter.period} ${OFFERS.supporter.detail}, one subscription for Stremboxd, Unseen and Traktboxd. Founder is ${OFFERS.founder.price} ${OFFERS.founder.period}, for as long as Stremboxd runs, while seats last.`,
      },
      {
        q: "What is a Founder?",
        a: (
          <>
            A one-time payment of {OFFERS.founder.price} for every Supporter feature, on Stremboxd, Unseen and Traktboxd, for the lifetime of the
            service. Only 20 Founder seats exist; once they are gone, the offer closes for good.
            Stremboxd depends on access to Letterboxd and Stremio, so if it shuts down, Founder access ends with it. If
            you already have a subscription, it keeps renewing until you cancel it from the portal.{" "}
            <TransitionLink
              href="/#supporter"
              className="text-foreground underline underline-offset-2 hover:text-foreground"
            >
              See the Founder offer
            </TransitionLink>
            .
          </>
        ),
        aText:
          `A one-time payment of ${OFFERS.founder.price} for every Supporter feature, on Stremboxd, Unseen and Traktboxd, for the lifetime of the service. Only 20 Founder seats exist; once they are gone, the offer closes for good. Stremboxd depends on access to Letterboxd and Stremio, so if it shuts down, Founder access ends with it. If you already have a subscription, it keeps renewing until you cancel it from the portal. See the Founder offer at stremboxd.com/pricing.`,
      },
      {
        q: "Do I need an account to subscribe?",
        a: (
          <>
            Yes. Log in with your Letterboxd password on the{" "}
            <TransitionLink
              href="/configure"
              className="text-foreground underline underline-offset-2 hover:text-foreground"
            >
              configure page
            </TransitionLink>{" "}
            first. The subscription is tied to the account you&apos;re logged in with: sign in to{" "}
            <a href={unseenUrl("/configure")} className={LINK}>
              Unseen
            </a>{" "}
            or{" "}
            <a href={traktboxdUrl("/configure")} className={LINK}>
              Traktboxd
            </a>{" "}
            with the same Letterboxd account and it covers them too.
          </>
        ),
        aText:
          "Yes. Log in with your Letterboxd password on the configure page first. The subscription is tied to the account you're logged in with: sign in to Unseen or Traktboxd with the same Letterboxd account, at unseen.stremboxd.com/configure or trakt.stremboxd.com/configure, and it covers them too.",
      },
      {
        q: "When do the features activate?",
        a: "Right after you pay. The checkout opens on top of the page, and once the payment goes through you land on the configure page with auto-sync and the persistent session unlocked. Diary and your Letterboxd status show up in Stremio right away, with no reinstall. If it takes more than a few seconds, reload the configure page.",
      },
      {
        q: "How do I cancel, change plan or get an invoice?",
        a: "Open the Accounts tab of the configure page and click \"Manage subscription\". It opens your billing portal, where you can cancel, switch between yearly and every 2 months, update your card and download invoices. After cancelling, you keep auto-sync and the persistent session until the end of the period you paid for.",
      },
      {
        id: "star",
        q: "How can I support Stremboxd for free?",
        a: (
          <>
            <a href={ADDON_CATALOG_URL} target="_blank" rel="noopener noreferrer" className={LINK}>
              Star Stremboxd on the community addon catalog
            </a>
            : it helps other Letterboxd users find the addon. You need an account on that site. To help pay for the
            hosting too,{" "}
            <TransitionLink href="/#supporter" className={LINK}>
              see the Supporter offer
            </TransitionLink>
            .
          </>
        ),
        aText: `Star Stremboxd on the community addon catalog (${ADDON_CATALOG_URL}): it helps other Letterboxd users find the addon. You need an account on that site. To help pay for the hosting too, see the Supporter offer at stremboxd.com/#supporter.`,
      },
    ],
  },
  {
    title: "Troubleshooting",
    items: [
      {
        q: "My watchlist is empty",
        a: "Your watchlist must be public on Letterboxd. Check your privacy settings at letterboxd.com/settings/privacy.",
      },
      {
        q: "A film is missing",
        a: "The addon maps IMDb IDs to Letterboxd entries. Some obscure or non-English titles may not match. This is a known limitation.",
      },
      {
        q: "I changed my settings but nothing updated",
        a: "Without a password, changes require reinstalling the addon, because the config is encoded in the URL so Stremio still uses the old one. When logged in, changes are stored server-side and apply on the next catalog refresh.",
      },
      {
        q: "My diary or friends feed is outdated",
        a: "When you are signed in, personal catalogs refresh every 5 minutes. Restarting Stremio usually forces a refresh. Without a password, lists refresh every 6 hours: sign in to see your changes within minutes.",
      },
      {
        q: "I get a 2FA prompt when logging in",
        a: "Enter the 6-digit code from your authenticator app when asked.",
      },
      {
        q: "Actions are not working",
        a: "Actions open an external link to process the request. If nothing happens, try on Stremio desktop.",
      },
      {
        q: "How do I report a problem or contact you?",
        a: (
          <>
            Something broken or missing?{" "}
            <a href={ISSUES_URL} target="_blank" rel="noopener noreferrer" className={LINK}>
              Open an issue on GitHub
            </a>
            : it&apos;s the fastest way to get it fixed, and others with the same problem can find it. For anything else,
            write to{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className={LINK}>
              {CONTACT_EMAIL}
            </a>
            .
          </>
        ),
        aText: `Something broken or missing? Open an issue on GitHub (${ISSUES_URL}): it's the fastest way to get it fixed, and others with the same problem can find it. For anything else, write to ${CONTACT_EMAIL}.`,
      },
    ],
  },
  {
    title: "Privacy",
    items: [
      {
        q: "Is this addon official?",
        a: "No. This is an unofficial source-available addon, not affiliated with or endorsed by Letterboxd.",
      },
      {
        q: "What does Unseen keep when I link Stremio or Nuvio?",
        a: "Your Stremio or Nuvio account id, and your Stremio key or Nuvio session, encrypted on a separate service that only Unseen uses. Never your email or password.",
      },
      {
        q: "What data do you store?",
        a: "For logged-in users: username, display name, an encrypted session token, and preferences. For Supporters who use the Watched catalog, we also keep the list of films you've marked as watched, with the date and your rating, so it can be sorted and filtered quickly; it is deleted after 30 days without use. Nothing else. Anonymous use is fully stateless.",
      },
      {
        q: "How often does data refresh?",
        a: "Signed-in catalogs (watchlist, diary, friends, your lists) refresh every 5 minutes. Without a password, lists refresh every 6 hours: signing in brings them down to 5 minutes. Recommendations are recalculated every 48 hours. Popular and Top 500 update every 24 hours. In the Watched catalog, new films appear within 30 minutes (at once when you use the buttons in Stremio), and films you unmark on Letterboxd disappear within a week.",
      },
      {
        q: "Is it free?",
        a: "The addon is free and source-available: catalogs, lists, ratings and actions cost nothing. Unseen is free too: it hides what you've seen in every Stremboxd catalog, plus 3 catalogs of your other addons. Supporter adds the rest, one subscription for Stremboxd, Unseen and Traktboxd.",
      },
    ],
  },
];
