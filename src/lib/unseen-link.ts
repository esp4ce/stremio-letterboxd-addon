import { sleepOrAbort, type LinkCode, type PollOptions } from "./stremio-sync";
import { UnseenAccountError } from "./unseen-session";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:3001";

/** A Stremio link code handed out by Unseen, with the ticket that proves this page asked for it. */
export interface UnseenLinkCode extends LinkCode {
  ticket: string;
}

async function post<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${BACKEND_URL}${path}`, {
    method: "POST",
    // Linking sets the Unseen session cookie, and joins the account already signed in, if any.
    credentials: "include",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    // The code says why a link was refused (a merge of two Supporters…); see accountErrorMessage.
    const failure = (await response.json().catch(() => null)) as { code?: unknown } | null;
    throw new UnseenAccountError(response.status, typeof failure?.code === "string" ? failure.code : null);
  }
  return (await response.json()) as T;
}

export async function requestStremioLinkCode(): Promise<UnseenLinkCode> {
  const { code, link, qrcode, ticket } = await post<UnseenLinkCode>("/unseen/stremio/link-codes");
  return { code, link, qrcode, ticket };
}

type LinkAnswer = { status: "pending" } | { status: "expired" } | { status: "linked"; token: string };

/** Polls a link until it is confirmed (the session token), expired or past its deadline. */
async function waitForLink(
  platform: "Stremio" | "Nuvio",
  path: string,
  ticket: string,
  signal: AbortSignal,
  options: PollOptions,
): Promise<string> {
  const intervalMs = options.intervalMs ?? 2000;
  const timeoutMs = options.timeoutMs ?? 120000;
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    if (signal.aborted) throw new Error(`${platform} linking aborted`);

    let answer: LinkAnswer;
    try {
      answer = await post(path, { ticket }, signal);
    } catch (error) {
      if (signal.aborted) throw new Error(`${platform} linking aborted`);
      throw error;
    }
    if (answer.status === "linked") return answer.token;
    if (answer.status === "expired") throw new Error(`${platform} linking expired`);

    if (Date.now() >= deadline) throw new Error(`${platform} linking timed out`);
    await sleepOrAbort(intervalMs, signal);
  }
}

/**
 * Waits for the member to confirm the code in Stremio, then returns the session
 * of the Stremboxd Account it signed them in to. The Stremio key itself never
 * reaches the browser: the Unseen relay reads and keeps it.
 */
export function waitForStremioLink(ticket: string, signal: AbortSignal, options: PollOptions = {}): Promise<string> {
  return waitForLink("Stremio", "/unseen/stremio/links", ticket, signal, options);
}

/** A Nuvio pairing code handed out by Unseen, with the ticket that proves this page asked for it. */
export interface UnseenNuvioCode {
  code: string;
  link: string;
  pollIntervalMs: number;
  ticket: string;
}

export async function requestNuvioLinkCode(): Promise<UnseenNuvioCode> {
  const { code, link, pollIntervalMs, ticket } = await post<UnseenNuvioCode>("/unseen/nuvio/link-codes");
  return { code, link, pollIntervalMs, ticket };
}

/** Same as waitForStremioLink for Nuvio: the relay keeps the Nuvio session, the page gets ours. */
export function waitForNuvioLink(ticket: string, signal: AbortSignal, options: PollOptions = {}): Promise<string> {
  return waitForLink("Nuvio", "/unseen/nuvio/links", ticket, signal, options);
}
