import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "tests/browser",
  timeout: 60000,
  use: {
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    },
    baseURL: "http://localhost:8081",
    screenshot: "only-on-failure",
    serviceWorkers: "block",
  },
  webServer: {
    command:
      "EXPO_PUBLIC_FIREBASE_API_KEY=test-public-key EXPO_PUBLIC_FIREBASE_PROJECT_ID=evenly-test EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN=evenly-test.firebaseapp.com EXPO_PUBLIC_FIREBASE_APP_ID=test-app EXPO_PUBLIC_API_URL=http://localhost:8081 npx expo export --platform web --output-dir .artifacts/ui-web && node scripts/offline-shell.mjs .artifacts/ui-web && node scripts/serve-ui.mjs",
    url: "http://localhost:8081",
    reuseExistingServer: false,
    timeout: 180000,
  },
  projects: [
    {
      name: "android-chrome",
      use: { ...devices["Pixel 7"], defaultBrowserType: "chromium" },
    },
    {
      name: "ios-safari",
      use: { ...devices["iPhone 13"], defaultBrowserType: "webkit" },
    },
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    {
      name: "mobile",
      use: { ...devices["iPhone 13"], defaultBrowserType: "chromium" },
    },
  ],
});
