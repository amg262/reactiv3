import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { db } from "@/lib/db";

/**
 * Google sign-in doubles as the Tasks/Calendar grant, so the scopes below are
 * requested at login rather than through a second consent flow.
 *
 * `access_type: "offline"` + `prompt: "consent"` is what actually produces a
 * refresh token. Google only returns one on the *first* consent unless you
 * force the prompt, so without this an account that has signed in before comes
 * back with an access token that expires in an hour and no way to renew it.
 */
export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/tasks",
  "https://www.googleapis.com/auth/calendar.events",
] as const;

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: PrismaAdapter(db),
  session: { strategy: "database" },
  pages: { signIn: "/signin" },
  providers: [
    Google({
      authorization: {
        params: {
          scope: GOOGLE_SCOPES.join(" "),
          access_type: "offline",
          prompt: "consent",
        },
      },
    }),
  ],
  callbacks: {
    session({ session, user }) {
      session.user.id = user.id;
      return session;
    },
  },
});
