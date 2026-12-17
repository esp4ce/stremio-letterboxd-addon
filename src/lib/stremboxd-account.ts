import {
  linkStremboxdLetterboxd,
  readStremboxdLetterboxd,
  readUnseenSession,
  UnseenAccountError,
  type UnseenIdentity,
  type UnseenSession,
} from "./unseen-session";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:3001";

/** The subscription portal of the account signed in to Unseen; Polar sends the member back to /account. */
export const PORTAL_URL = `${BACKEND_URL}/billing/portal?session=unseen&return=account`;

/**
 * The Stremboxd Account /account manages: the one signed in to Unseen, or else the Letterboxd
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
      return "Your Stremio addons couldn't be put back as they were, so nothing was changed. Try again in a moment.";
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
