import { authHeaders } from "./session-token";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:3001";

/** A Stremio profile as the server lists it: named by an opaque key, with what Stremio holds for it. */
export interface StremioProfileView {
  key: string;
  name: string;
  /** The account's first profile. */
  main: boolean;
  /** Whether it holds the member's Stremboxd. */
  installed: boolean;
  /** Whether Auto-log to Diary is on in what it holds; null when it does not hold Stremboxd. */
  nativeSync: boolean | null;
  /** Still on in Stremio though the member's saved choice is off: it could not be turned off there yet. */
  stuck?: boolean;
}

export interface StremioProfiles {
  /** Whether the member's Stremio is linked to their account, so that each profile can be reached. */
  linked: boolean;
  /** Every profile of an account that has several, the main one first; none otherwise. */
  profiles: StremioProfileView[];
}

function isProfile(value: unknown): value is StremioProfileView {
  const profile = value as Partial<StremioProfileView> | null;
  return (
    typeof profile === "object" &&
    profile !== null &&
    typeof profile.key === "string" &&
    typeof profile.name === "string" &&
    typeof profile.main === "boolean" &&
    typeof profile.installed === "boolean"
  );
}

/** The member's Stremio profiles, or null when the server could not say. */
export async function fetchStremioProfiles(): Promise<StremioProfiles | null> {
  try {
    const response = await fetch(`${BACKEND_URL}/unseen/stremio/profiles`, { credentials: "include", headers: authHeaders() });
    if (!response.ok) return null;
    const body = (await response.json()) as { linked?: unknown; profiles?: unknown } | null;
    if (typeof body?.linked !== "boolean" || !Array.isArray(body.profiles)) return null;
    return { linked: body.linked, profiles: body.profiles.filter(isProfile) };
  } catch {
    return null;
  }
}
