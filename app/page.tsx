import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { setupGate } from "@/components/setup-required";

export default async function LandingPage() {
  const gate = await setupGate();
  if (gate) return gate;

  const session = await auth();
  if (session?.user) redirect("/calls");

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-6 py-20">
      <p className="text-sm font-medium tracking-widest text-[var(--color-accent)] uppercase">
        reactiv3
      </p>
      <h1 className="mt-4 text-4xl leading-tight font-semibold text-balance">
        Every call leaves a to-do list behind. Stop writing it by hand.
      </h1>
      <p className="mt-6 text-lg leading-relaxed text-[var(--color-muted)]">
        Drop in a recording, forward a call, or paste a transcript. Claude pulls
        out the commitments — who owes what, and by when — and you review them
        before anything reaches your Google Tasks list.
      </p>
      <div className="mt-10">
        <Link
          href="/signin"
          className="inline-flex items-center rounded-lg bg-[var(--color-ink)] px-5 py-3 text-sm font-medium text-white transition-opacity hover:opacity-90"
        >
          Sign in with Google
        </Link>
      </div>
      <p className="mt-4 text-sm text-[var(--color-muted)]">
        Signing in also grants access to your Google Tasks and Calendar, which
        is where accepted tasks are written.
      </p>
    </main>
  );
}
