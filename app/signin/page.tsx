import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";

export default async function SignInPage() {
  const session = await auth();
  if (session?.user) redirect("/calls");

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
      <h1 className="text-2xl font-semibold">Sign in</h1>
      <p className="mt-3 text-sm leading-relaxed text-[var(--color-muted)]">
        reactiv3 uses your Google account both to sign you in and to write tasks
        into Google Tasks. You can revoke access at any time from your Google
        account settings.
      </p>
      <form
        className="mt-8"
        action={async () => {
          "use server";
          await signIn("google", { redirectTo: "/calls" });
        }}
      >
        <button
          type="submit"
          className="w-full rounded-lg border border-[var(--color-line)] bg-white px-5 py-3 text-sm font-medium transition-colors hover:bg-[var(--color-accent-soft)]"
        >
          Continue with Google
        </button>
      </form>
    </main>
  );
}
