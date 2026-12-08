import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { startServer, stopServer } from "../helpers.js";

async function packedFiles(cache: string): Promise<string[]> {
  const child = spawn("npm", ["pack", "--dry-run", "--json"], {
    shell: process.platform === "win32",
    env: { ...process.env, npm_config_cache: cache },
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (data: string) => {
    stdout += data;
  });
  child.stderr.setEncoding("utf8").on("data", (data: string) => {
    stderr += data;
  });
  await new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`npm pack exited ${code}: ${stderr}`)),
    );
  });
  const report = JSON.parse(stdout) as { files: { path: string }[] }[];
  return report.flatMap((item) => item.files.map((file) => file.path));
}

test("installed server has no friend entry or relay and package excludes site routes", async ({
  browser,
}) => {
  const home = await mkdtemp(join(tmpdir(), "pawnpal-installed-friends-"));
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  const context = await browser.newContext({ locale: "en-US" });
  try {
    // The existing e2e server helper binds loopback; no e2e suite binds --lan.
    server = await startServer(home);
    const response = await context.request.post(
      `${server.url}/api/friends/invites`,
      { data: { animal: "fox" } },
    );
    expect(response.status()).toBe(404);
    const page = await context.newPage();
    await page.goto(server.url);
    await expect(
      page.getByRole("button", { name: "Play a friend" }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Play as guest" }).click();
    await expect(
      page.getByRole("heading", { name: "Let's play chess!" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Play a friend" }),
    ).toHaveCount(0);
    const files = await packedFiles(join(home, "npm-cache"));
    expect(files.length).toBeGreaterThan(0);
    expect(
      files.filter(
        (path) => path.startsWith("api/") || path.startsWith("site-dist/"),
      ),
    ).toEqual([]);
  } finally {
    await context.close();
    if (server) await stopServer(server.child, "SIGTERM");
    await rm(home, { recursive: true, force: true });
  }
});
