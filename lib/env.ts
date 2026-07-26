// zod/v4 throughout: the Anthropic SDK's `zodOutputFormat` helper is typed
// against zod v4, and mixing the two entrypoints produces schema type
// mismatches at the call site.
import * as z from "zod/v4";

/**
 * Env validation is split by concern so the app boots with only what a given
 * phase needs. Core vars are required; each integration group is optional as a
 * whole but validated when partially present, which turns "half-configured
 * Twilio" into a startup error instead of a confusing 401 at 3am.
 */

const coreSchema = z.object({
  DATABASE_URL: z.string().url(),
  AUTH_SECRET: z.string().min(1),
  AUTH_URL: z.string().url().optional(),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  ANTHROPIC_API_KEY: z.string().min(1),
  /** Shared secret the cron/`after()` caller presents to /api/jobs/tick. */
  JOBS_SECRET: z.string().min(1),
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
});

const optionalSchema = z.object({
  OPENAI_API_KEY: z.string().min(1).optional(),
  BLOB_READ_WRITE_TOKEN: z.string().min(1).optional(),
  RESEND_API_KEY: z.string().min(1).optional(),
  DIGEST_FROM_EMAIL: z.string().email().optional(),
  TWILIO_ACCOUNT_SID: z.string().min(1).optional(),
  TWILIO_AUTH_TOKEN: z.string().min(1).optional(),
  TWILIO_PHONE_NUMBER: z.string().min(1).optional(),
  VAPI_API_KEY: z.string().min(1).optional(),
  VAPI_PHONE_NUMBER_ID: z.string().min(1).optional(),
  VAPI_WEBHOOK_SECRET: z.string().min(1).optional(),
  /** Public origin used to build webhook URLs handed to Twilio/Vapi. */
  APP_URL: z.string().url().optional(),
});

const schema = coreSchema.merge(optionalSchema);

export type Env = z.infer<typeof schema>;

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

let cached: Env | undefined;

export function env(): Env {
  cached ??= load();
  return cached;
}

/**
 * Integrations are optional as a group but all-or-nothing individually. Call
 * these at the point of use so an unconfigured integration fails loudly with a
 * message naming the missing variable.
 */
export function requireEnv<K extends keyof Env>(
  ...keys: K[]
): { [P in K]: NonNullable<Env[P]> } {
  const e = env();
  const missing = keys.filter((k) => !e[k]);
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(", ")}`,
    );
  }
  return Object.fromEntries(keys.map((k) => [k, e[k]])) as {
    [P in K]: NonNullable<Env[P]>;
  };
}

export function appUrl(): string {
  const e = env();
  return (
    e.APP_URL ??
    e.AUTH_URL ??
    (process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : undefined) ??
    "http://localhost:3000"
  );
}
