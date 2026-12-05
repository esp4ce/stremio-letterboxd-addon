// Upstream rate-limits our server as a whole, so a sign-in refused now often passes
// a little later. The backend says how long to wait (503, code RATE_LIMITED).

const DEFAULT_WAIT_SECONDS = 30;

interface RetryOptions {
  maxRetries: number;
  /** Called before each wait, with the number of seconds about to be waited. */
  onWait: (seconds: number) => void;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Sends the request, trying again while the server says it is rate-limited. */
export async function retryWhileRateLimited(
  send: () => Promise<Response>,
  { maxRetries, onWait, sleep = defaultSleep }: RetryOptions,
): Promise<{ response: Response; data: unknown }> {
  for (let retry = 0; ; retry++) {
    const response = await send();
    const data: unknown = await response.json();
    const body = data as { code?: string; retryAfterSeconds?: number };
    if (response.status !== 503 || body.code !== "RATE_LIMITED" || retry >= maxRetries) {
      return { response, data };
    }
    const seconds = body.retryAfterSeconds ?? DEFAULT_WAIT_SECONDS;
    onWait(seconds);
    await sleep(seconds * 1000);
  }
}
