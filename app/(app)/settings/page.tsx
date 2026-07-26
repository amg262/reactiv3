import { auth } from "@/auth";
import { db } from "@/lib/db";

export default async function SettingsPage() {
  const session = await auth();
  const user = await db.user.findUniqueOrThrow({
    where: { id: session!.user.id },
    include: { accounts: { where: { provider: "google" } } },
  });

  const google = user.accounts[0];
  const hasRefreshToken = Boolean(google?.refresh_token);

  return (
    <div>
      <h1 className="text-2xl font-semibold">Settings</h1>

      <section className="mt-8 rounded-xl border border-[var(--color-line)] bg-white p-5">
        <h2 className="font-medium">Google account</h2>
        <p className="mt-1 text-sm text-[var(--color-muted)]">
          {user.email ?? "Not connected"}
        </p>
        {!hasRefreshToken && (
          <p className="mt-3 rounded-lg bg-[var(--color-accent-soft)] px-4 py-3 text-sm">
            No refresh token is stored for this account, so tasks cannot be
            written to Google Tasks once the current access token expires. Sign
            out and sign back in to re-grant offline access.
          </p>
        )}
      </section>

      <p className="mt-6 text-sm text-[var(--color-muted)]">
        Task list selection and digest delivery are configured here once those
        integrations are wired up.
      </p>
    </div>
  );
}
