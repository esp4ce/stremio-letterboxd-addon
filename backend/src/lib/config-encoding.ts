import { z } from 'zod';

export const publicConfigSchema = z.object({
  u: z.string().optional(),
  c: z.object({
    watchlist: z.boolean().optional(),
    popular: z.boolean(),
    top250: z.boolean(),
    likedFilms: z.boolean().optional(),
  }),
  l: z.array(z.string()),
  f: z
    .array(
      z.object({
        t: z.enum(['d', 'a', 's']),
        id: z.string().min(1).max(32).regex(/^[A-Za-z0-9]+$/),
      })
    )
    .optional(),
  r: z.boolean(),
  n: z.record(z.string(), z.string()).optional(),
  w: z.array(z.string()).optional(),
  o: z.array(z.string()).optional(),
  s: z.record(z.string(), z.array(z.string())).optional(),
  h: z.boolean().optional(),
  nh: z.boolean().optional(),
  q: z.boolean().optional(),
});

export type PublicConfig = z.infer<typeof publicConfigSchema>;

export function encodeConfig(config: PublicConfig): string {
  const json = JSON.stringify(config);
  return Buffer.from(json, 'utf-8')
    .toString('base64url');
}

/** The preferences an encoded config carries, with its JSON as it was written. */
export function readConfig(encoded: string): { config: PublicConfig; json: string } | null {
  try {
    const json = Buffer.from(encoded, 'base64url').toString('utf-8');
    const parsed = JSON.parse(json);
    const result = publicConfigSchema.safeParse(parsed);
    if (!result.success) return null;

    // Watchlist only valid if username is set
    if (result.data.c.watchlist && !result.data.u) {
      result.data.c.watchlist = false;
    }

    return { config: result.data, json };
  } catch {
    return null;
  }
}

export function decodeConfig(encoded: string): PublicConfig | null {
  return readConfig(encoded)?.config ?? null;
}
