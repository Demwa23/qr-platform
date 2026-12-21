import "dotenv/config";
import { z } from "zod";

const bool = z
  .string()
  .optional()
  .transform((v) => v === "true" || v === "1");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(4000),
  HOST: z.string().default("0.0.0.0"),
  /** Login role used by the API and worker (must be a member of qr_app_role, must NOT own tables). */
  DATABASE_URL: z.string().min(1),
  /** Owner role used only to run migrations. */
  MIGRATION_DATABASE_URL: z.string().optional(),
  DATABASE_SSL: bool,
  DATABASE_POOL_MAX: z.coerce.number().default(20),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().default(30),
  /** Secret used to salt visitor hashes for unique-scan counting. */
  SCAN_HASH_SALT: z.string().min(16).default("change-me-scan-salt-please"),
  /** Public URL of the web app, used in emails and payment redirects. */
  APP_URL: z.string().url().default("http://localhost:5173"),
  /** Public base URL that dynamic codes encode. Codes become `${SHORT_URL_BASE}/${shortCode}`. */
  SHORT_URL_BASE: z.string().url().default("http://localhost:4000/r"),
  /** Public URL of this API (used for webhook callback URLs). */
  API_PUBLIC_URL: z.string().url().default("http://localhost:4000"),
  CORS_ORIGINS: z.string().default("http://localhost:5173,http://localhost:8081"),
  TRUST_PROXY: bool,
  SERVE_WEB_DIR: z.string().optional(),

  // "db" keeps file bytes in PostgreSQL. It is the default on Render, whose free instances have no lasting disk:
  // anything written to local storage there is lost on every restart or sleep.
  STORAGE_DRIVER: z.enum(["local", "s3", "db"]).default(process.env.RENDER ? "db" : "local"),
  STORAGE_DIR: z.string().default("./storage"),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),

  SMTP_URL: z.string().optional(),
  EMAIL_FROM: z.string().default("QR Nexus <no-reply@localhost>"),

  GEOIP_DB_PATH: z.string().optional(),

  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),

  MPESA_ENV: z.enum(["sandbox", "production"]).default("sandbox"),
  MPESA_CONSUMER_KEY: z.string().optional(),
  MPESA_CONSUMER_SECRET: z.string().optional(),
  MPESA_SHORTCODE: z.string().optional(),
  MPESA_PASSKEY: z.string().optional(),
  /** Random secret embedded in the M-Pesa callback path, since Daraja callbacks are not signed. */
  MPESA_CALLBACK_SECRET: z.string().optional(),

  /**
   * Key (64 hex chars, 32 bytes base64, or any random string of 32+ characters) that encrypts shops' Daraja credentials at rest. Falls back to a key derived from
   * JWT_SECRET; set it explicitly in production so rotating JWT_SECRET doesn't make saved credentials unreadable.
   */
  PAYMENT_CREDENTIALS_KEY: z.string().optional(),
  /** SMS for queue tickets. "none" (default) keeps SMS off; queue pages still update live. */
  SMS_PROVIDER: z.enum(["none", "africastalking"]).default("none"),
  AT_USERNAME: z.string().optional(),
  AT_API_KEY: z.string().optional(),
  /** Approved alphanumeric sender ID or shortcode; leave empty to use Africa's Talking's shared one. */
  AT_SENDER_ID: z.string().optional(),

  RATE_LIMIT_MAX: z.coerce.number().default(300),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().default(20),
  REDIS_URL: z.string().optional(),
  BULK_MAX_UPLOAD_BYTES: z.coerce.number().default(5 * 1024 * 1024),
  UPLOAD_MAX_IMAGE_BYTES: z.coerce.number().default(5 * 1024 * 1024),
  UPLOAD_MAX_DOCUMENT_BYTES: z.coerce.number().default(15 * 1024 * 1024),
  SUBSCRIPTION_GRACE_DAYS: z.coerce.number().default(3),
  LOG_LEVEL: z.string().default("info"),
});

export type Config = z.infer<typeof schema>;

function load(): Config {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${msg}`);
  }
  const c = parsed.data;
  if (c.NODE_ENV === "production") {
    if (c.SCAN_HASH_SALT === "change-me-scan-salt-please") throw new Error("Set SCAN_HASH_SALT in production");
  }
  return c;
}

export const config = load();

export const stripeEnabled = () => !!config.STRIPE_SECRET_KEY && !!config.STRIPE_WEBHOOK_SECRET;
export const mpesaEnabled = () =>
  !!config.MPESA_CONSUMER_KEY && !!config.MPESA_CONSUMER_SECRET && !!config.MPESA_SHORTCODE && !!config.MPESA_PASSKEY && !!config.MPESA_CALLBACK_SECRET;
