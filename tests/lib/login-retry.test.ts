import { describe, it, expect } from "vitest";
import { retryWhileRateLimited } from "../../src/lib/login-retry";

// Upstream rate-limits our server's IP, and 62% of sign-ins failed on it over a week.
// The backend answers 503 RATE_LIMITED with retryAfterSeconds; a later try often passes.

const rateLimited = (retryAfterSeconds = 30) =>
  new Response(JSON.stringify({ error: "busy", code: "RATE_LIMITED", retryAfterSeconds }), { status: 503 });
const ok = () => new Response(JSON.stringify({ manifestUrl: "m" }), { status: 200 });

const noSleep = async () => {};

describe("retryWhileRateLimited", () => {
  it("tries again after the wait the server asks for", async () => {
    const responses = [rateLimited(12), ok()];
    const waits: number[] = [];

    const result = await retryWhileRateLimited(async () => responses.shift()!, {
      maxRetries: 2,
      onWait: (seconds) => waits.push(seconds),
      sleep: noSleep,
    });

    expect(result.response.status).toBe(200);
    expect(result.data).toEqual({ manifestUrl: "m" });
    expect(waits).toEqual([12]);
  });

  it("gives up after the allowed retries and returns the last refusal", async () => {
    let sent = 0;

    const result = await retryWhileRateLimited(async () => {
      sent++;
      return rateLimited();
    }, { maxRetries: 2, onWait: () => {}, sleep: noSleep });

    expect(sent).toBe(3);
    expect(result.response.status).toBe(503);
    expect(result.data).toMatchObject({ code: "RATE_LIMITED" });
  });

  it("does not retry a wrong password", async () => {
    let sent = 0;

    const result = await retryWhileRateLimited(async () => {
      sent++;
      return new Response(JSON.stringify({ error: "Invalid", code: "INVALID_CREDENTIALS" }), { status: 401 });
    }, { maxRetries: 2, onWait: () => {}, sleep: noSleep });

    expect(sent).toBe(1);
    expect(result.response.status).toBe(401);
  });
});
