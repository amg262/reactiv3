import { connection } from "next/server";
import { missingCoreEnv } from "@/lib/env";

/**
 * Where each required variable comes from. Knowing a variable is missing is
 * only half an answer — the other half is where to go and get it.
 */
const SOURCES: Record<string, string> = {
  DATABASE_URL:
    "Postgres connection string. On Supabase use the pooled connection (port 6543, user postgres.<ref>, with ?pgbouncer=true).",
  AUTH_SECRET: "Any random string — generate one with: openssl rand -base64 32",
  GOOGLE_CLIENT_ID:
    "Google Cloud console → Credentials → OAuth 2.0 Client ID (Web application).",
  GOOGLE_CLIENT_SECRET:
    "Same OAuth client as above. Add this app's /api/auth/callback/google as an authorized redirect URI.",
  ANTHROPIC_API_KEY: "console.anthropic.com → API keys.",
  JOBS_SECRET:
    "Any random string guarding the queue endpoint — openssl rand -hex 32. Set CRON_SECRET to the same value so Vercel's cron can call it.",
};

/**
 * Shown instead of the real page when the deployment has no configuration.
 *
 * Without this, a missing AUTH_SECRET surfaces as Auth.js's own "There is a
 * problem with the server configuration — check the server logs" screen, which
 * names nothing and is reached only after clicking through to sign in. The
 * failure is nearly always the same one (env vars never set on the host), so it
 * is worth naming precisely.
 */
export function SetupRequired({ missing }: { missing: string[] }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-6 py-20">
      <p className="text-sm font-medium tracking-widest text-[var(--color-accent)] uppercase">
        reactiv3
      </p>
      <h1 className="mt-4 text-3xl font-semibold text-balance">
        This deployment has not been configured yet
      </h1>
      <p className="mt-4 leading-relaxed text-[var(--color-muted)]">
        {missing.length === 1
          ? "One required environment variable is missing or invalid."
          : `${missing.length} required environment variables are missing or invalid.`}{" "}
        Sign-in and the job queue cannot start until they are set.
      </p>

      <ul className="mt-8 space-y-4 border-t border-[var(--color-line)] pt-8">
        {missing.map((name) => (
          <li key={name}>
            <code className="rounded bg-[var(--color-accent-soft)] px-1.5 py-0.5 text-sm font-medium">
              {name}
            </code>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--color-muted)]">
              {SOURCES[name] ?? "See .env.example."}
            </p>
          </li>
        ))}
      </ul>

      <p className="mt-8 border-t border-[var(--color-line)] pt-8 text-sm leading-relaxed text-[var(--color-muted)]">
        On Vercel these go in Project Settings → Environment Variables. They are
        read at request time, but existing instances keep the old environment —
        redeploy after saving.
      </p>
    </main>
  );
}

/**
 * Returns the setup screen when configuration is incomplete, and null when it
 * is fine — so a page can early-return it before touching anything that would
 * throw.
 *
 * `connection()` opts the caller out of prerendering, and it is the reason this
 * is async. Pages that reach this gate stop calling `auth()`, which is what was
 * making them dynamic; without it they prerender at build time and the setup
 * screen is baked into the build output. Setting the variables would then fix
 * nothing until something forced a fresh build — the worst possible failure for
 * a screen whose entire job is telling you how to fix the deployment.
 */
export async function setupGate(): Promise<React.ReactElement | null> {
  await connection();
  const missing = missingCoreEnv();
  return missing.length > 0 ? <SetupRequired missing={missing} /> : null;
}
