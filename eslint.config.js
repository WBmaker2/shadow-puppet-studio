import tseslint from "typescript-eslint";

/** 그림자 인형극 스튜디오 ESLint 설정 (타입스크립트 권장 규칙, 소스·테스트 대상) */
export default tseslint.config(
  {
    ignores: ["dist/**", "node_modules/**", "coverage/**", "playwright-report/**", "test-results/**", ".lighthouseci/**"],
  },
  ...tseslint.configs.recommended.map((config) => ({ ...config, files: ["src/**/*.ts", "tests/**/*.ts", "scripts/**/*.mjs"] })),
  {
    files: ["src/**/*.ts", "tests/**/*.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
      "no-empty": ["error", { allowEmptyCatch: true }],
      "prefer-const": "error",
      eqeqeq: ["error", "smart"],
    },
  },
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: {
      globals: {
        process: "readonly",
        console: "readonly",
        Buffer: "readonly",
        URL: "readonly",
        TextDecoder: "readonly",
      },
    },
  },
);
