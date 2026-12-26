import { z } from 'zod';

export const envSchema = z.object({
  PORT: z.coerce.number().default(3001),
  PUBLIC_URL: z.string().url().default('http://localhost:3001'),

  ENABLE_HTTPS: z
    .string()
    .transform((val) => val === 'true')
    .default(false),
  HTTPS_CERT_PATH: z.string().default('./certs/localhost-cert.pem'),
  HTTPS_KEY_PATH: z.string().default('./certs/localhost-key.pem'),

  CATALOG_CLIENT_ID: z.string().min(1),
  CATALOG_CLIENT_SECRET: z.string().min(1),
  CATALOG_USER_AGENT: z.string().default('StremioAddon/1.0.0'),
  // Opaque network setting of the upstream client package, passed to it as it is. Unset: nothing changes.
  UPSTREAM_NETWORK: z.string().optional(),

  ENCRYPTION_KEY: z
    .string()
    .length(64, 'ENCRYPTION_KEY must be 64 hex characters (32 bytes)')
    .regex(/^[0-9a-fA-F]+$/, 'ENCRYPTION_KEY must be hexadecimal'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_TTL: z.string().default('7d'),
  ENTITLED_SESSION_TTL: z.string().default('365d'),
  DASHBOARD_PASSWORD: z.string().min(8, 'DASHBOARD_PASSWORD must be at least 8 characters'),
  // Optional: see isPolarConfigured in config/index.ts.
  POLAR_ACCESS_TOKEN: z.string().min(1).optional(),
  POLAR_PRODUCT_ID_YEARLY: z.string().min(1).optional(),
  // Supporter billed every 2 months. The former monthly product is archived, not deleted: its
  // subscribers keep renewing and stay Supporters, as access reads active subscriptions only.
  POLAR_PRODUCT_ID_BIMONTHLY: z.string().min(1).optional(),
  // Both set = Founder seats are on sale (see isFounderConfigured). Never unset the benefit id
  // once seats are sold: it is what grants existing Founders their access.
  POLAR_PRODUCT_ID_FOUNDER: z.string().min(1).optional(),
  POLAR_FOUNDER_BENEFIT_ID: z.string().min(1).optional(),
  POLAR_SERVER: z.enum(['production', 'sandbox']).default('production'),
  // The owner's own figures (modules/owner-stats), read by a client that can send no header: the
  // path is the secret, so the route exists only when it is set. 43 URL-safe characters or more
  // (32 random bytes), which the request log masks as an encoded segment.
  OWNER_STATS_PATH: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43,128}$/, 'OWNER_STATS_PATH must be 43 to 128 URL-safe characters (A-Z a-z 0-9 _ -)')
    .optional(),
  // A read-only Polar token with the metrics:read scope alone, for those figures. Unset, they
  // carry no revenue.
  POLAR_STATS_TOKEN: z.string().min(1).optional(),
  FRONTEND_URL: z.string().url().default('https://stremboxd.com'),
  // The Unseen site, served from its own address by the same frontend. Always an allowed origin.
  UNSEEN_SITE_URL: z.string().url().default('https://unseen.stremboxd.com'),

  DATABASE_PATH: z.string().default('./data/stremio-letterboxd.db'),

  // Scheduled SQLite snapshots. Remote upload is a no-op unless the S3 vars are set.
  BACKUP_ENABLED: z
    .string()
    .transform((val) => val !== 'false')
    .default(true),
  BACKUP_INTERVAL_HOURS: z.coerce.number().positive().default(24),
  BACKUP_INITIAL_DELAY_MINUTES: z.coerce.number().min(0).default(10),
  BACKUP_KEEP: z.coerce.number().int().min(1).default(3),
  BACKUP_DIR: z.string().min(1).optional(),
  BACKUP_S3_ENDPOINT: z.string().optional(),
  BACKUP_S3_BUCKET: z.string().optional(),
  BACKUP_S3_REGION: z.string().default('auto'),
  BACKUP_S3_ACCESS_KEY_ID: z.string().optional(),
  BACKUP_S3_SECRET_ACCESS_KEY: z.string().optional(),
  BACKUP_S3_PREFIX: z.string().default('stremboxd/'),

  CACHE_MAX_SIZE: z.coerce.number().default(1000),
  CACHE_FILM_TTL: z.coerce.number().default(3600),
  CACHE_WATCHLIST_TTL: z.coerce.number().default(300),

  TMDB_API_KEY: z.string().min(1).optional(),

  // Unseen relay (esp4ce/unseen-core), reached over Railway's private network.
  // Optional: unset means the /unseen routes answer 503.
  RELAY_URL: z.string().url().optional(),
  RELAY_SERVICE_SECRET: z.string().min(32, 'RELAY_SERVICE_SECRET must be at least 32 characters').optional(),
  // Traktboxd service, reached over Railway's private network, with a secret of its own: the
  // relay's opens nothing here. Optional: unset means its routes refuse every call.
  TRAKTBOXD_URL: z.string().url().optional(),
  TRAKTBOXD_SERVICE_SECRET: z.string().min(32, 'TRAKTBOXD_SERVICE_SECRET must be at least 32 characters').optional(),
  // The Traktboxd site, on an address of its own. Always an allowed origin, like the Unseen site.
  TRAKTBOXD_SITE_URL: z.string().url().default('https://trakt.stremboxd.com'),
  // Letterboxd average ratings on the posters of Supporters' catalogs served through Unseen
  // (esp4ce/unseen-core#18). Off by default; `off` stops every rating read for Unseen at once.
  // The relay has a switch of the same name: it stops pointing posters here.
  UNSEEN_POSTER_RATINGS: z.enum(['on', 'off']).default('off'),

  // Who the backend serves besides the two sites. Each setting is off by default and turned on
  // by itself, so any of them can be turned back at once.
  //
  // The routes the sites call (sign-in, preferences, list look-ups, accounts, Unseen) answer only
  // a request that names one of the allowed origins (middleware/site-only.middleware.ts).
  SITE_ONLY_ROUTES: z.enum(['off', 'enforce']).default('off'),
  // Install configs (lib/config-admission.ts). The pattern is a regular expression over the JSON
  // of an unsigned config, as it was written: a config it matches was not written by the site.
  // It is a setting, and not in the code, so that reading the code does not tell how such a
  // config is told apart. `refuse` stops serving those configs.
  INSTALL_CONFIG_FOREIGN_PATTERN: z
    .string()
    .min(1)
    .optional()
    .refine((val) => {
      try {
        return val === undefined || Boolean(new RegExp(val));
      } catch {
        return false;
      }
    }, 'INSTALL_CONFIG_FOREIGN_PATTERN must be a valid regular expression'),
  INSTALL_CONFIG_FOREIGN: z.enum(['accept', 'refuse']).default('accept'),
  // `learn` keeps the hash of every unsigned config served; `known-only` then serves those alone.
  // Leave `learn` on for as long as an install may stay unused before it is asked to be made again.
  INSTALL_CONFIG_UNSIGNED: z.enum(['accept', 'learn', 'known-only']).default('accept'),
  // Members' install URLs (modules/stremio/personal-address.ts). The first address of an account
  // can be retired, in the database: `count` counts the requests such an address gets, on the
  // "Access" line, and still serves them; `refuse` answers them with where to install again. The
  // member gets another address at a sign-in whose human check passed: while `login` is not in
  // TURNSTILE_REQUIRED_ON, `refuse` only counts. Back to `off`, every address is served again,
  // old and new.
  PERSONAL_ADDRESS_RETIRED: z.enum(['off', 'count', 'refuse']).default('off'),
  // Cloudflare Turnstile (lib/human-check.ts): the widget's secret key, and where its token is
  // required, as a comma-separated list of `login`, `unseen-login` and `install-url`. Require it
  // on a route only once every site that calls the route sends the token.
  TURNSTILE_SECRET_KEY: z.string().min(1).optional(),
  TURNSTILE_REQUIRED_ON: z
    .string()
    .default('')
    .transform((val) => val.split(',').map((scope) => scope.trim()).filter(Boolean))
    .pipe(z.array(z.enum(['login', 'unseen-login', 'install-url']))),

  POSTHOG_API_KEY: z.string().min(1).optional(),
  POSTHOG_HOST: z.string().url().default('https://us.i.posthog.com'),

  CORS_ORIGIN: z
    .string()
    .default('http://localhost:3000')
    .refine(
      (val) => !val.split(',').map((o) => o.trim()).includes('*'),
      'CORS_ORIGIN must not contain "*" — list explicit origins separated by commas',
    )
    .refine(
      (val) => val.split(',').every((o) => /^https?:\/\/[^\s,]+$/.test(o.trim())),
      'CORS_ORIGIN entries must be valid http(s) URLs',
    ),
  LOG_LEVEL: z
    .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'])
    .default('info'),
}).refine((env) => env.TURNSTILE_REQUIRED_ON.length === 0 || env.TURNSTILE_SECRET_KEY !== undefined, {
  path: ['TURNSTILE_REQUIRED_ON'],
  message: 'TURNSTILE_REQUIRED_ON needs TURNSTILE_SECRET_KEY: a token cannot be checked without the secret key',
});

export type Env = z.infer<typeof envSchema>;
