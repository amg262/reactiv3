import { OAuth2Client } from "google-auth-library";
import { db } from "@/lib/db";
import { env } from "@/lib/env";

export class GoogleNotConnectedError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "GoogleNotConnectedError";
  }
}

/**
 * Build an OAuth client for a user from their stored Google grant.
 *
 * The refresh token is the thing that matters: access tokens last an hour, and
 * sync runs on a queue that may fire long after the user last signed in.
 * `google-auth-library` refreshes automatically when it sees an expired
 * credential, and the `tokens` listener writes the new access token back so
 * the next job starts from a live one instead of paying a refresh every time.
 */
export async function googleClientFor(userId: string): Promise<OAuth2Client> {
  const account = await db.account.findFirst({
    where: { userId, provider: "google" },
  });

  if (!account) {
    throw new GoogleNotConnectedError(
      "This account has no Google connection. Sign in with Google to link one.",
    );
  }
  if (!account.refresh_token) {
    throw new GoogleNotConnectedError(
      "No Google refresh token is stored, so access cannot be renewed. Sign out and sign back in to re-grant offline access.",
    );
  }

  const e = env();
  const client = new OAuth2Client({
    clientId: e.GOOGLE_CLIENT_ID,
    clientSecret: e.GOOGLE_CLIENT_SECRET,
  });

  client.setCredentials({
    refresh_token: account.refresh_token,
    access_token: account.access_token ?? undefined,
    expiry_date: account.expires_at ? account.expires_at * 1000 : undefined,
  });

  client.on("tokens", (tokens) => {
    // Google only re-issues a refresh token on re-consent, so never overwrite
    // the stored one with undefined.
    void db.account
      .update({
        where: { id: account.id },
        data: {
          access_token: tokens.access_token ?? account.access_token,
          expires_at: tokens.expiry_date
            ? Math.floor(tokens.expiry_date / 1000)
            : account.expires_at,
          ...(tokens.refresh_token
            ? { refresh_token: tokens.refresh_token }
            : {}),
        },
      })
      .catch((error) => {
        // A failed write costs an extra refresh next time, nothing worse.
        console.warn("Could not persist refreshed Google token.", error);
      });
  });

  return client;
}
