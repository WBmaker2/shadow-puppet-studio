import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
    reporters: ["default"],
    coverage: {
      provider: "v8",
      include: ["src/domain/**/*.ts", "src/app/store.ts", "src/app/version.ts"],
      exclude: ["src/domain/types.ts"],
      reporter: ["text-summary", "text"],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 75,
        statements: 80,
      },
    },
  },
});
