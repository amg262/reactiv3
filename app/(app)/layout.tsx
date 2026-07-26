import Link from "next/link";
import { redirect } from "next/navigation";
import { auth, signOut } from "@/auth";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await auth();
  if (!session?.user) redirect("/signin");

  return (
    <div className="min-h-screen">
      <header className="border-b border-[var(--color-line)] bg-white">
        <div className="mx-auto flex max-w-5xl items-center gap-6 px-6 py-4">
          <Link href="/calls" className="text-sm font-semibold tracking-tight">
            reactiv3
          </Link>
          <nav className="flex items-center gap-4 text-sm text-[var(--color-muted)]">
            <Link href="/calls" className="hover:text-[var(--color-ink)]">
              Calls
            </Link>
            <Link href="/settings" className="hover:text-[var(--color-ink)]">
              Settings
            </Link>
          </nav>
          <form
            className="ml-auto"
            action={async () => {
              "use server";
              await signOut({ redirectTo: "/" });
            }}
          >
            <button
              type="submit"
              className="text-sm text-[var(--color-muted)] hover:text-[var(--color-ink)]"
            >
              Sign out
            </button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-10">{children}</main>
    </div>
  );
}
