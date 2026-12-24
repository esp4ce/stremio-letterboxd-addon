import type { ReactNode } from "react";
import { unlinkAlsoUnlinksTrakt } from "../../lib/stremboxd-account";
import type { UnseenIdentity, UnseenSession } from "../../lib/unseen-session";

/*
 * What the Accounts tab says before a platform is unlinked. It goes with AccountPanel, which is
 * copied as it is between the two sites (stremio-letterboxd-addons and unseen-core/web). Change both.
 */

type Provider = UnseenIdentity["provider"];

/** What unlinking each platform does, said before the member confirms. */
const UNLINK_EFFECTS: Record<Provider, ReactNode> = {
  letterboxd: (
    <>
      <p>Your Letterboxd account is unlinked and the access Stremboxd kept for it is erased.</p>
      <p>
        The Stremboxd addon installed in Stremio stops serving your Letterboxd catalogs until you link a Letterboxd account again. Your
        account, its settings and your supporter access stay.
      </p>
    </>
  ),
  stremio: (
    <>
      <p>Unseen first puts your Stremio addons back exactly as they were before it (Restore), then forgets your Stremio access and its copy of your library.</p>
      <p>
        If the Restore fails, nothing is unlinked. If Stremio no longer lets Unseen in, Stremio is unlinked anyway and the addons Unseen
        changed (&quot;· Unseen&quot; ones included) show nothing: remove and reinstall them in Stremio, or link Stremio again in Unseen
        first to have them put back.
      </p>
    </>
  ),
  nuvio: (
    <>
      <p>Unseen first puts back the addons, names and home rows it changed in Nuvio (Restore), then signs out of Nuvio and forgets your Nuvio access.</p>
      <p>If the Restore fails, nothing is unlinked.</p>
    </>
  ),
};

/** Said with what unlinking Letterboxd does, to a member who linked Trakt: Trakt only joins an account that holds Letterboxd. */
const TRAKT_UNLINKED_TOO: ReactNode = (
  <p>
    Trakt is unlinked too: Traktboxd stops following your Trakt history, and a Catch-Up under way is stopped. What it already wrote to
    your Letterboxd account stays. You can link Trakt again once a Letterboxd account is linked.
  </p>
);

/** What unlinking a platform from this account does, said before the member confirms. */
export function UnlinkEffects({ session, provider }: { session: UnseenSession; provider: Provider }) {
  return (
    <>
      {UNLINK_EFFECTS[provider]}
      {unlinkAlsoUnlinksTrakt(session, provider) && TRAKT_UNLINKED_TOO}
    </>
  );
}
