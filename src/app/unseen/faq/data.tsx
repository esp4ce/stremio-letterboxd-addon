import type { FAQSection } from "../../../lib/faq";
import { stremboxdUrl } from "../../../lib/sites";

const LINK = "text-foreground underline underline-offset-2 hover:text-foreground";

/**
 * Unseen's FAQ, at /faq on Unseen's address. Every answer says what the relay does today
 * (esp4ce/unseen-core): nothing here may promise more.
 */
export const UNSEEN_SECTIONS: FAQSection[] = [
  {
    title: "How it works",
    items: [
      {
        q: "What does Unseen do?",
        a: "It hides the films and series you've already seen from the catalogs of the addons installed in your Stremio. Your addons keep their name and their place on your home screen.",
      },
      {
        q: "What counts as seen?",
        a: "A film counts once Stremio marks it watched. A series counts once you've watched every episode aired so far, or as soon as you start it if you choose so in your settings. You can also hide films you've started. A title you remove from your Stremio Library stays seen. A title Unseen can't match is always shown, never hidden.",
      },
      {
        q: "Can my Letterboxd count too?",
        a: "Yes, for Supporters. Turn on Add Letterboxd in your settings and the titles you've marked watched on Letterboxd are hidden too, on top of your Stremio Library. It needs a Letterboxd account linked to your Stremboxd account. If your supporter access ends, Letterboxd stops counting until you renew.",
      },
      {
        q: "Which addons can Unseen filter?",
        a: "Any addon with catalogs, Cinemeta included. An addon with only catalogs is filtered in place. An addon that also gives streams or subtitles is split in two: the original keeps its streams and subtitles, and a copy shows its catalogs, filtered, in the same place.",
      },
      {
        q: "Does Unseen work with Nuvio?",
        a: "Yes. Link Nuvio on the setup page, then tick the catalogs that should hide what you have seen, with the same free allowance as in Stremio. A film counts once Nuvio marks it watched, a series once you've watched every episode aired so far. An addon with only catalogs is filtered in place. An addon that also plays or describes titles stays as it is: its rows leave your home screen and a filtered copy of its catalogs takes their place. Nuvio's Discover may still show that addon's own catalogs, unfiltered. Your Unseen settings, such as hiding started titles or adding Letterboxd, apply to Stremio only for now.",
      },
    ],
  },
  {
    title: "Free & Supporter",
    items: [
      {
        q: "What is free?",
        a: "Hiding what you've seen in every Stremboxd catalog, plus 3 catalogs of your other addons, Cinemeta included. Arranging your addons (order, names, hidden rows, removing an addon) is free for everyone.",
      },
      {
        q: "What does Supporter add?",
        a: (
          <>
            Hiding what you&apos;ve seen in every catalog of every addon, and Add Letterboxd. It&apos;s the Stremboxd Supporter
            subscription: one subscription for Stremboxd and Unseen.{" "}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- Unseen's pages are served under another app path: full page loads, as everywhere on Unseen's address */}
            <a href="/#supporter" className={LINK}>
              See the Supporter offer
            </a>
            .
          </>
        ),
        aText:
          "Hiding what you've seen in every catalog of every addon, and Add Letterboxd. It's the Stremboxd Supporter subscription: one subscription for Stremboxd and Unseen.",
      },
      {
        q: "Are Stremboxd and Unseen the same subscription?",
        a: (
          <>
            Yes, one subscription covers both. Unseen is free to start: it hides what you&apos;ve seen in every Stremboxd
            catalog, plus 3 catalogs of your other addons. Supporter takes it to every catalog of every addon. If
            you&apos;re already a Stremboxd Supporter or a Founder, Unseen is included: sign in on the{" "}
            <a href="/configure" className={LINK}>
              setup page
            </a>{" "}
            with the same Letterboxd account, or link it to your account there.
          </>
        ),
        aText:
          "Yes, one subscription covers both. Unseen is free to start: it hides what you've seen in every Stremboxd catalog, plus 3 catalogs of your other addons. Supporter takes it to every catalog of every addon. If you're already a Stremboxd Supporter or a Founder, Unseen is included: sign in on the setup page with the same Letterboxd account, or link it to your account there.",
      },
      {
        q: "What happens if my supporter access ends?",
        a: "Nothing is removed and nothing changes in Stremio. The first 3 catalogs you chose keep hiding what you've seen; the others show everything for now (Paused Filtering). Renew and they filter again, with nothing to reinstall.",
      },
      {
        q: "Do I need a Letterboxd account?",
        a: "No. Linking Stremio creates your Stremboxd account. Link Letterboxd later if you want Add Letterboxd or the Stremboxd addon's Letterboxd features.",
      },
      {
        q: "How do I subscribe?",
        a: (
          <>
            Sign in on the{" "}
            <a href="/configure" className={LINK}>
              setup page
            </a>{" "}
            first, by linking Stremio or Nuvio. The subscription goes to the Stremboxd account you&apos;re signed in with, and covers Stremboxd too.
          </>
        ),
        aText:
          "Sign in on the setup page first, by linking Stremio or Nuvio. The subscription goes to the Stremboxd account you're signed in with, and covers Stremboxd too.",
      },
      {
        q: "How do I cancel?",
        a: (
          <>
            From the subscription portal, linked on your{" "}
            <a href={stremboxdUrl("/account")} className={LINK}>
              account page
            </a>
            . A subscription never ends on its own: unlinking an account or deleting yours doesn&apos;t cancel it.
          </>
        ),
        aText:
          "From the subscription portal, linked on your account page at stremboxd.com/account. A subscription never ends on its own: unlinking an account or deleting yours doesn't cancel it.",
      },
    ],
  },
  {
    title: "Your addons & privacy",
    items: [
      {
        q: "What does Unseen store?",
        a: "Your Stremio account id and access key, encrypted with a key only Unseen holds, on a service of its own. A copy of your Stremio Library reduced to what you've seen: which titles you've watched or started, never when, how far or how many times. The addresses of the addons it filters and a copy of your addon list before each change, both encrypted. Your settings. With Nuvio linked, your Nuvio session, encrypted too, what Nuvio marks watched, reduced the same way, and a copy of your Nuvio home rows before each change. Never your password.",
      },
      {
        q: "Does Unseen see what I watch?",
        a: "Only what it needs to hide it. To know what you've seen, Unseen reads your Stremio Library, or what Nuvio marks watched, and keeps only whether each title was watched or started, never when, how far or how many times. The streams, details and subtitles of your other addons never go through Unseen. Stremboxd is the one exception: once Unseen filters it, opening a film asks Unseen for Stremboxd's streams, and Unseen points the app straight to Stremboxd, without keeping the request.",
      },
      {
        q: "How long is my data kept?",
        a: (
          <>
            The copy of your library is deleted after 30 days without use, and at once when you unlink Stremio or Nuvio, or
            delete your account. With Add Letterboxd on, Unseen keeps your Letterboxd watched films in memory only; Stremboxd
            keeps them as{" "}
            <a href={stremboxdUrl("/faq#privacy")} className={LINK}>
              its own FAQ
            </a>{" "}
            explains.
          </>
        ),
        aText:
          "The copy of your library is deleted after 30 days without use, and at once when you unlink Stremio or Nuvio, or delete your account. With Add Letterboxd on, Unseen keeps your Letterboxd watched films in memory only; Stremboxd keeps them as its own FAQ explains.",
      },
      {
        q: "Does Unseen change my addons on its own?",
        a: "Only to carry out a choice you made: filtering an addon, filtering it again when Stremio reinstalls it, or a Restore. With Filter new addons automatically on (the default), it also filters a newly installed catalog addon, within your free allowance. A copy of your addon list is saved before every change.",
      },
      {
        q: "How do I undo everything?",
        a: (
          <>
            On the{" "}
            <a href="/configure" className={LINK}>
              setup page
            </a>
            , Undo puts your addons back as they were before your last change. Restore puts every addon Unseen filters back
            on its own address, with its own catalogs and names, Cinemeta included; addons you installed since stay.
            Unlinking Stremio or deleting your account on your{" "}
            <a href={stremboxdUrl("/account")} className={LINK}>
              account page
            </a>{" "}
            runs a Restore first, then Unseen forgets your access key and its copy of your library.
          </>
        ),
        aText:
          "On the setup page, Undo puts your addons back as they were before your last change. Restore puts every addon Unseen filters back on its own address, with its own catalogs and names, Cinemeta included; addons you installed since stay. Unlinking Stremio or deleting your account on your account page runs a Restore first, then Unseen forgets your access key and its copy of your library.",
      },
      {
        q: "Is Unseen official?",
        a: "No. Unseen is part of Stremboxd, an unofficial addon. It is not affiliated with Stremio, Nuvio or Letterboxd.",
      },
    ],
  },
];
