const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:3001";

/** A Linked Identity of the signed-in Stremboxd Account, as the page shows it: never an account id. */
export type UnseenIdentity = { provider: "letterboxd"; username?: string } | { provider: "stremio" } | { provider: "nuvio" };

/** Who is signed in to Unseen: their Linked Identities and whether they are a Supporter. */
export interface UnseenSession {
  identities: UnseenIdentity[];
  supporter: boolean;
}

/** Where the Unseen page signs in or links Letterboxd with a username and password. */
export const UNSEEN_LETTERBOXD_LOGIN_PATH = "/unseen/letterboxd/login";

/** A sign-in or link the backend refused; `code` says why (MERGE_NEEDS_SUPPORT…). */
export class UnseenAccountError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(status: number, code: string | null) {
    super(`Unseen account request failed with status ${status}`);
    this.name = "UnseenAccountError";
    this.status = status;
    this.code = code;
  }
}

async function request(method: "GET" | "POST", path: string): Promise<Response> {
  // The session is the httpOnly cookie the backend set: the page never holds it.
  return fetch(`${BACKEND_URL}${path}`, { method, credentials: "include" });
}

async function failureOf(response: Response): Promise<UnseenAccountError> {
  const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
  return new UnseenAccountError(response.status, typeof body?.code === "string" ? body.code : null);
}

/** The session the browser holds, or null when nobody is signed in. `fresh` asks billing again (after a checkout). */
export async function readUnseenSession(options: { fresh?: boolean } = {}): Promise<UnseenSession | null> {
  const response = await request("GET", `/unseen/session${options.fresh ? "?fresh=1" : ""}`);
  if (response.status === 401) return null;
  if (!response.ok) throw await failureOf(response);
  return (await response.json()) as UnseenSession;
}

/** What a page load finds: a member signed in, nobody, or a backend that could not tell for now. */
export type RestoredSession = { status: "signed-in"; session: UnseenSession } | { status: "signed-out" } | { status: "unavailable" };

/**
 * The session on a page load. Only a 401 means nobody is signed in: a busy backend (429), a
 * server error or a lost connection is tried again after each delay, then reported as
 * `unavailable`, never as a sign-out. Never throws.
 */
export async function restoreUnseenSession({ retryDelaysMs = [1000, 2000, 4000] }: { retryDelaysMs?: number[] } = {}): Promise<RestoredSession> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const session = await readUnseenSession();
      return session ? { status: "signed-in", session } : { status: "signed-out" };
    } catch {
      if (attempt >= retryDelaysMs.length) return { status: "unavailable" };
      await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]));
    }
  }
}

/** Where a checkout stands: confirmed (the fresh session), a tab that lost its session, or still on its way. */
export type CheckoutConfirmation = { status: "confirmed"; session: UnseenSession } | { status: "signed-out" } | { status: "pending" };

/**
 * After a checkout: asks billing again until Polar shows the purchase, or the deadline passes. A
 * busy backend or a lost connection is asked again; a 401 stops at once, since nothing can
 * confirm then. The backend asks Polar at most every 5 seconds, so the default pace matches.
 * Never throws.
 */
export async function confirmUnseenCheckout({ intervalMs = 5000, timeoutMs = 30000 } = {}): Promise<CheckoutConfirmation> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const session = await readUnseenSession({ fresh: true });
      if (!session) return { status: "signed-out" };
      if (session.supporter) return { status: "confirmed", session };
    } catch {
      // Busy or unreachable for now: asked again below, until the deadline.
    }
    if (Date.now() >= deadline) return { status: "pending" };
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/** The same, as a yes or no: whether the purchase showed before the deadline. Never throws. */
export async function waitForSupporter(options: { intervalMs?: number; timeoutMs?: number } = {}): Promise<boolean> {
  return (await confirmUnseenCheckout(options)).status === "confirmed";
}

export async function signOutOfUnseen(): Promise<void> {
  const response = await request("POST", "/unseen/logout");
  if (!response.ok && response.status !== 401) throw await failureOf(response);
}

/** The Letterboxd username signed in on Stremboxd in this browser, or null. Never throws. */
export async function readStremboxdLetterboxd(): Promise<string | null> {
  try {
    const response = await request("GET", "/unseen/letterboxd/stremboxd-session");
    if (!response.ok) return null;
    const { username } = (await response.json()) as { username?: unknown };
    return typeof username === "string" ? username : null;
  } catch {
    return null;
  }
}

/**
 * Signs in to Unseen with the Letterboxd account signed in on Stremboxd, or links it to the
 * account signed in to Unseen. Returns the session afterwards: it may be another account's, once merged.
 */
export async function linkStremboxdLetterboxd(): Promise<UnseenSession> {
  const response = await request("POST", "/unseen/letterboxd/stremboxd-session");
  if (!response.ok) throw await failureOf(response);
  return (await response.json()) as UnseenSession;
}

/** What the member reads when a link or merge is refused; null when the generic message fits. */
export function accountErrorMessage(code: string | null | undefined): string | null {
  switch (code) {
    case "MERGE_NEEDS_SUPPORT":
      return "Both accounts have a Supporter subscription, so they can't be merged here. Contact Stremboxd support and we'll merge them for you.";
    case "LETTERBOXD_ALREADY_LINKED":
      return "This account already has another Letterboxd account linked.";
    case "IDENTITY_CONFLICT":
      return "Both accounts are linked to a different account on the same platform, so they can't be merged here.";
    case "SUPPORTER_ACCESS_UNKNOWN":
      return "Your supporter access couldn't be checked. Nothing was changed; try again in a moment.";
    case "NO_STREMBOXD_SESSION":
      return "You're no longer signed in on Stremboxd. Sign in with your Letterboxd password instead.";
    default:
      return null;
  }
}
