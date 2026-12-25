import {
  linkStremboxdLetterboxd,
  readStremboxdLetterboxd,
  readUnseenSession,
  UnseenAccountError,
  type UnseenIdentity,
  type UnseenSession,
} from "./unseen-session";
import { TRAKT_INVITATION } from "./sites";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:3001";

/** The Accounts tab of the settings, where the Stremboxd Account is managed: old /account links land here. */
export const ACCOUNTS_TAB_PATH = "/configure?section=accounts";

/** The settings tab an address names with `?section=`, among `sections`; null for none or another. */
export function sectionOf<Section extends string>(search: string, sections: readonly Section[]): Section | null {
  const requested = new URLSearchParams(search).get("section");
  return sections.find((section) => section === requested) ?? null;
}

/** The subscription portal of the account signed in to Unseen; Polar sends the member back to the Accounts tab. */
export const PORTAL_URL = `${BACKEND_URL}/billing/portal?session=unseen&return=account`;

/**
 * The Stremboxd Account the Accounts tab manages: the one signed in to Unseen, or else the Letterboxd
 * account signed in on Stremboxd in this browser, which this signs in to Unseen (same account,
 * no password). Null when neither is open.
 */
export async function openAccount(): Promise<UnseenSession | null> {
  const session = await readUnseenSession();
  if (session) return session;
  if (!(await readStremboxdLetterboxd())) return null;
  return linkStremboxdLetterboxd();
}

async function post(path: string, body: unknown): Promise<Response> {
  // The session is the httpOnly Unseen cookie: the page never holds it.
  const response = await fetch(`${BACKEND_URL}${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const answer = (await response.json().catch(() => null)) as { code?: unknown } | null;
    throw new UnseenAccountError(response.status, typeof answer?.code === "string" ? answer.code : null);
  }
  return response;
}

/**
 * Unlinks a Linked Identity, never the last one. Stremio gets a Restore first; throws, with
 * nothing changed, when it fails. Returns the account afterwards.
 */
export async function unlinkIdentity(provider: UnseenIdentity["provider"]): Promise<UnseenSession> {
  return (await (await post("/account/identities/unlink", { provider })).json()) as UnseenSession;
}

/**
 * Whether unlinking this platform unlinks Trakt as well, to be said before the member confirms:
 * Letterboxd alone, and only for an account that linked Trakt. An account the backend says nothing
 * of Trakt about warns of nothing.
 */
export function unlinkAlsoUnlinksTrakt(session: UnseenSession, provider: UnseenIdentity["provider"]): boolean {
  return provider === "letterboxd" && session.traktLinked === true;
}

/**
 * What the Accounts tab shows of Trakt, which is linked and managed on the Traktboxd site and never
 * signs anyone in: "linked" for an account that holds it. An account that does not is shown
 * nothing of it, unless the site invites its members to link Trakt (`invitation`) and the account
 * holds Letterboxd, which Trakt only joins: "invited" then. An account the backend says nothing of
 * Trakt about has not linked it.
 */
export function traktOnAccount(session: UnseenSession, invitation: boolean = TRAKT_INVITATION): "linked" | "invited" | null {
  if (session.traktLinked === true) return "linked";
  return invitation && session.identities.some((identity) => identity.provider === "letterboxd") ? "invited" : null;
}

/** Deletes the Stremboxd Account, Stremio restored first; throws, with nothing deleted, when the Restore fails. */
export async function deleteAccount(): Promise<void> {
  await post("/account/delete", { confirm: true });
}

/** What the member reads when an unlink or the deletion was not made. */
export function accountChangeMessage(code: string | null | undefined): string {
  switch (code) {
    case "LAST_IDENTITY":
      return "This is the only way left to sign in to your account. To be rid of it, delete the account instead.";
    case "RESTORE_FAILED":
      return "Your addons couldn't be put back as they were, so nothing was changed. Try again in a moment.";
    case "RELAY_UNAVAILABLE":
      return "Unseen is unavailable right now, so nothing was changed. Try again in a moment.";
    case "NOT_LINKED":
      return "This platform is no longer linked to your account.";
    case "NO_SESSION":
      return "You're signed out. Reload the page and sign in again.";
    default:
      return "Something went wrong and nothing was changed. Try again in a moment.";
  }
}
