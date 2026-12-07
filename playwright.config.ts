import { defineConfig, devices } from '@playwright/test';

const projects = [
  {
    name: 'chromium',
    use: { ...devices['Desktop Chrome'] },
  },
]
if (process.env.CI) {
  projects.push({
    name: 'firefox',
    use: { ...devices['Desktop Firefox'] },
  })
  projects.push({
    name: 'webkit',
    use: { ...devices['Desktop Safari'] },
  })
}


/**
 * Read environment variables from file.
 * https://github.com/motdotla/dotenv
 */
// import dotenv from 'dotenv';
// dotenv.config({ path: path.resolve(__dirname, '.env') });

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
  testDir: './e2e',
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: 2,
  /* Opt out of parallel tests on CI. */
  workers: 4,
  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: [['html'], ['json', { outputFile: 'playwright-report/results.json' }]],
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:8888',

    /* Preserve each failed attempt, including the first; retry success does not erase it. */
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  timeout: 5 * 60 * 1000,
  expect: {
    timeout: 5000,
  },

  /* Configure projects for major browsers */
  projects: projects,

    /* Test against mobile viewports. */
    // {
    //   name: 'Mobile Chrome',
    //   use: { ...devices['Pixel 5'] },
    // },
    // {
    //   name: 'Mobile Safari',
    //   use: { ...devices['iPhone 12'] },
    // },

    /* Test against branded browsers. */
    // {
    //   name: 'Microsoft Edge',
    //   use: { ...devices['Desktop Edge'], channel: 'msedge' },
    // },
    // {
    //   name: 'Google Chrome',
    //   use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    // },

  /* Serve the app and source-only runtime harness through the same Vite server. */
  webServer: process.env.PLAYWRIGHT_BASE_URL ? undefined : {
    command: 'npm run dev -- --config e2e/vite.config.mjs --host 127.0.0.1 --port 8888 --strictPort',
    url: 'http://127.0.0.1:8888',
    reuseExistingServer: false,
    timeout: 1000 * 60,
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
