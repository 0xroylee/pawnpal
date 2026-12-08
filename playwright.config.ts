import { defineConfig, devices } from "@playwright/test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const localChannel = process.env.CI ? undefined : "chrome";
const testHome =
  process.env.PAWNPAL_E2E_HOME ?? mkdtempSync(join(tmpdir(), "pawnpal-e2e-"));
if (!process.env.PAWNPAL_E2E_HOME) {
  process.env.PAWNPAL_E2E_HOME = testHome;
  process.once("exit", () =>
    rmSync(testHome, { recursive: true, force: true }),
  );
}

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    locale: "en-US",
    // Pip reads coach lines aloud through the Web Speech API, which macOS
    // speaks through the computer's speakers. Test runs turn the API off so
    // they stay silent; the app skips read-aloud when it is missing. Specs
    // that check Pip's voice install their own speechSynthesis stub.
    launchOptions: { args: ["--disable-speech-api"] },
  },
  projects: [
    {
      name: "default",
      testIgnore: [
        "**/coi-fallback.spec.ts",
        "**/tablet.spec.ts",
        "**/site/**",
        "**/friends/**",
      ],
      use: {
        channel: localChannel,
        baseURL: "http://127.0.0.1:4799",
      },
    },
    {
      name: "no-coi",
      testMatch: "**/coi-fallback.spec.ts",
      use: {
        channel: localChannel,
        baseURL: "http://127.0.0.1:4798",
      },
    },
    {
      name: "site",
      testMatch: "**/site/*.spec.ts",
      use: {
        channel: localChannel,
        baseURL: "http://127.0.0.1:4797",
      },
    },
    {
      name: "friends",
      testDir: "./tests/e2e/friends",
      use: { channel: localChannel, baseURL: "http://127.0.0.1:4796" },
    },
    ...(process.env.PAWNPAL_E2E_WEBKIT === "1"
      ? [
          {
            name: "friends-webkit",
            testDir: "./tests/e2e/friends",
            testIgnore: [
              "**/rate-limit.spec.ts",
              "**/join-code.spec.ts",
              "**/installed-server.spec.ts",
              "**/vercel-function.spec.ts",
            ],
            use: {
              ...devices["iPhone 13"],
              browserName: "webkit" as const,
              channel: undefined,
              launchOptions: {},
              baseURL: "http://127.0.0.1:4796",
            },
          },
          {
            name: "tablet",
            testMatch: "**/tablet.spec.ts",
            use: {
              ...devices["iPad Mini"],
              browserName: "webkit" as const,
              channel: undefined,
              // The Chrome switch above doesn't apply to WebKit.
              launchOptions: {},
              reducedMotion: "reduce" as const,
              baseURL: "http://127.0.0.1:4798",
            },
          },
        ]
      : []),
  ],
  webServer: [
    {
      command: "node bin/pawnpal.js --no-open --port 4799",
      url: "http://127.0.0.1:4799/api/health",
      env: {
        PAWNPAL_DEV: "1",
        PAWNPAL_HOME: join(testHome, "default"),
      },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: "node bin/pawnpal.js --no-open --port 4798",
      url: "http://127.0.0.1:4798/api/health",
      env: {
        PAWNPAL_NO_COI: "1",
        PAWNPAL_HOME: join(testHome, "no-coi"),
      },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command:
        "bun run build:site && node scripts/serve-site.mjs site-dist --port 4797",
      url: "http://127.0.0.1:4797/",
      reuseExistingServer: !process.env.CI,
      timeout: 180_000,
    },
    {
      command: "node scripts/serve-friends.mjs site-dist --port 4796",
      url: "http://127.0.0.1:4796/api/friends/dev/ready",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
