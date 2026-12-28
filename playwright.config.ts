import { defineConfig, devices } from "@playwright/test";

/**
 * E2E 명세는 프로덕션 빌드(preview)를 대상으로 한다. (PWA 서비스 워커·CSP 포함 검증)
 * Chromium·Firefox·WebKit 3개 엔진 매트릭스로 실행한다.
 * 엔진별 제약(서비스 워커 오프라인·가짜 MediaRecorder)은 명세 안에서 명시적으로 skip한다.
 * 실행: npm run test:e2e  (빌드 후 playwright test)
 */
export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: "http://127.0.0.1:4173",
    viewport: { width: 1440, height: 950 },
    locale: "ko-KR",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    acceptDownloads: true,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 950 } },
    },
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"], viewport: { width: 1440, height: 950 } },
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"], viewport: { width: 1440, height: 950 } },
    },
  ],
  webServer: {
    command: "npm run preview -- --port 4173 --strictPort",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
