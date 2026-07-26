import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Prisma and Twilio ship native/dynamic requires that the bundler should not
  // try to trace into the server bundle.
  serverExternalPackages: ["@prisma/client", "prisma", "twilio"],
  experimental: {
    // `after()` lets an ingest request kick the job queue without making the
    // user wait on transcription.
    authInterrupts: true,
  },
};

export default nextConfig;
