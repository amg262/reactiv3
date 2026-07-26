import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "reactiv3 — calls into tasks",
  description:
    "Turn phone calls into reviewed, actionable tasks synced to Google Tasks.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
