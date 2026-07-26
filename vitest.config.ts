import { defineConfig } from "vitest/config";
import { fileURLToPath } from "url";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    // The DB-backed suites share one Postgres. Running files in parallel lets
    // one suite's fixtures land in the middle of another's transaction, which
    // shows up as flakes that have nothing to do with the code under test.
    fileParallelism: false,
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
    },
  },
});
