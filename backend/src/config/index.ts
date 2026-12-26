import { envSchema, type Env } from './env.schema.js';

function loadConfig(): Env {
  const result = envSchema.safeParse(process.env);

  if (!result.success) {
    console.error('❌ Invalid environment variables:');
    for (const issue of result.error.issues) {
      console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
    }
    process.exit(1);
  }

  return result.data;
}

export const config = loadConfig();

export const catalogConfig = {
  clientId: config.CATALOG_CLIENT_ID,
  clientSecret: config.CATALOG_CLIENT_SECRET,
  userAgent: config.CATALOG_USER_AGENT,
  network: config.UPSTREAM_NETWORK,
} as const;

export const jwtConfig = {
  secret: config.JWT_SECRET,
  ttl: config.JWT_TTL,
  entitledTtl: config.ENTITLED_SESSION_TTL,
} as const;

export const polarConfig = {
  accessToken: config.POLAR_ACCESS_TOKEN,
  productIdYearly: config.POLAR_PRODUCT_ID_YEARLY,
  productIdBimonthly: config.POLAR_PRODUCT_ID_BIMONTHLY,
  productIdFounder: config.POLAR_PRODUCT_ID_FOUNDER,
  founderBenefitId: config.POLAR_FOUNDER_BENEFIT_ID,
  server: config.POLAR_SERVER,
  frontendUrl: config.FRONTEND_URL,
  unseenSiteUrl: config.UNSEEN_SITE_URL,
  traktboxdSiteUrl: config.TRAKTBOXD_SITE_URL,
} as const;

/** Optional integration: unset means billing routes return 503 and entitlement resolves to false. */
export const isPolarConfigured =
  Boolean(config.POLAR_ACCESS_TOKEN) &&
  Boolean(config.POLAR_PRODUCT_ID_YEARLY) &&
  Boolean(config.POLAR_PRODUCT_ID_BIMONTHLY);

/**
 * The Founder offer is shown and sold only when both ids are set. To stop selling, unset the
 * product id only: the benefit id also grants existing Founders their access (isSupporter), so it
 * must stay set for the lifetime of the service.
 */
export const isFounderConfigured =
  isPolarConfigured && Boolean(config.POLAR_PRODUCT_ID_FOUNDER) && Boolean(config.POLAR_FOUNDER_BENEFIT_ID);

export interface ResolvedPolarConfig {
  accessToken: string;
  productIdYearly: string;
  productIdBimonthly: string;
  productIdFounder?: string;
  founderBenefitId?: string;
  server: 'production' | 'sandbox';
  frontendUrl: string;
  unseenSiteUrl: string;
  traktboxdSiteUrl: string;
}

/** Throws if Polar isn't configured — callers must check `isPolarConfigured` first. */
export function requirePolarConfig(): ResolvedPolarConfig {
  if (!isPolarConfigured) {
    throw new Error('Billing is not configured');
  }
  return polarConfig as ResolvedPolarConfig;
}

/**
 * Origins allowed to call the API with the session cookies: CORS_ORIGIN, plus the Unseen site's
 * own address, which the same frontend serves (so a new address needs no second setting), and the
 * Traktboxd site's.
 */
export const corsOrigins = [
  ...new Set([
    ...config.CORS_ORIGIN.split(',').map((o) => o.trim()),
    new URL(config.UNSEEN_SITE_URL).origin,
    new URL(config.TRAKTBOXD_SITE_URL).origin,
  ]),
];

/** Who the backend serves besides the two sites: see the settings' own comments in env.schema.ts. */
export const accessConfig = {
  siteOnlyRoutes: config.SITE_ONLY_ROUTES,
  foreignConfigPattern: config.INSTALL_CONFIG_FOREIGN_PATTERN ? new RegExp(config.INSTALL_CONFIG_FOREIGN_PATTERN) : undefined,
  foreignConfigs: config.INSTALL_CONFIG_FOREIGN,
  unsignedConfigs: config.INSTALL_CONFIG_UNSIGNED,
  // A member gets a new address only at a sign-in whose human check passed: without that check,
  // `refuse` would leave them with none, so retired addresses are then only counted.
  retiredAddresses:
    config.PERSONAL_ADDRESS_RETIRED === 'refuse' && !config.TURNSTILE_REQUIRED_ON.includes('login')
      ? ('count' as const)
      : config.PERSONAL_ADDRESS_RETIRED,
  turnstileSecretKey: config.TURNSTILE_SECRET_KEY,
  turnstileRequiredOn: config.TURNSTILE_REQUIRED_ON,
} as const;

export const cacheConfig = {
  maxSize: config.CACHE_MAX_SIZE,
  filmTtl: config.CACHE_FILM_TTL * 1000,
  watchlistTtl: config.CACHE_WATCHLIST_TTL * 1000,
} as const;

export const tmdbConfig = {
  apiKey: config.TMDB_API_KEY,
} as const;

export const serverConfig = {
  publicUrl: config.PUBLIC_URL,
} as const;

export const relayConfig = {
  url: config.RELAY_URL,
  serviceSecret: config.RELAY_SERVICE_SECRET,
} as const;

export const traktboxdConfig = {
  url: config.TRAKTBOXD_URL,
  serviceSecret: config.TRAKTBOXD_SERVICE_SECRET,
} as const;

/** Ratings on Unseen posters: read only while the switch is on (UNSEEN_POSTER_RATINGS). */
export const unseenPosterConfig = {
  ratings: config.UNSEEN_POSTER_RATINGS === 'on',
};
