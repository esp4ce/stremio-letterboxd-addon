import { humanToken } from "./human-check";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:3001";

/**
 * The path segment of an install URL for this encoded config: the config, signed by the backend,
 * which goes on serving a signed install when it no longer serves unsigned ones.
 *
 * A backend that does not have the route yet (the two are deployed apart) answers 404: the config
 * is then used unsigned, as before. Any other failure throws, since an unsigned URL might not be
 * served. `humanCheckHost` is where the human check shows if it wants an answer.
 */
export async function signInstallConfig(encoded: string, humanCheckHost?: HTMLElement | null): Promise<string> {
  const response = await fetch(`${BACKEND_URL}/auth/install-url`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ config: encoded, turnstileToken: await humanToken(humanCheckHost) }),
  });
  if (response.status === 404) return encoded;
  if (!response.ok) throw new Error("Install URL not signed");
  const { config } = (await response.json()) as { config?: unknown };
  if (typeof config !== "string" || !config.startsWith(encoded)) throw new Error("Install URL not signed");
  return config;
}
