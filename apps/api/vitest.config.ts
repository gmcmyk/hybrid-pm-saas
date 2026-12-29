import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { setupFiles: ["./src/testing/setup.ts"], testTimeout: 20_000, hookTimeout: 30_000 },
});
