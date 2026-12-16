const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:3001";

/** A catalog of a member's addon, and whether "Hide seen" can be or is ticked on it. */
export interface UnseenCatalog {
  type: string;
  id: string;
  name: string;
  filterable: boolean;
  filtered: boolean;
}

/** One of the member's Stremio addons, in their Stremio order. */
export interface UnseenAddon {
  manifestId: string;
  name: string;
  wrappable: boolean;
  catalogs: UnseenCatalog[];
}

export interface HideSeenChoice {
  manifestId: string;
  catalogs: Array<[type: string, id: string]>;
}

async function call<T>(token: string, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${BACKEND_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body !== undefined && { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Unseen request failed with status ${response.status}`);
  return (await response.json()) as T;
}

/** The member's Stremio addons, read by the Unseen relay with the key only it holds. */
export async function listUnseenAddons(token: string): Promise<UnseenAddon[]> {
  const { addons } = await call<{ addons: UnseenAddon[] }>(token, "GET", "/unseen/stremio/addons");
  return addons;
}

/** Saves a copy of the member's addon list, then wraps the addons whose catalogs they ticked. */
export async function applyHideSeen(token: string, choices: HideSeenChoice[]): Promise<void> {
  await call(token, "POST", "/unseen/stremio/apply", { addons: choices });
}
