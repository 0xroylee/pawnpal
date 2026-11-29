import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { startServer, stopServer } from "./helpers.js";

test("stops with an unfinished connection and an open browser", async ({
  page,
}) => {
  let home: string | undefined;
  let server: Awaited<ReturnType<typeof startServer>> | undefined;
  let idle: ReturnType<typeof createConnection> | undefined;
  let partial: ReturnType<typeof createConnection> | undefined;
  try {
    home = await mkdtemp(join(tmpdir(), "pawnpal-stop-"));
    server = await startServer(home);
    const address = new URL(server.url);
    idle = createConnection({
      host: address.hostname,
      port: Number(address.port),
    });
    partial = createConnection({
      host: address.hostname,
      port: Number(address.port),
    });
    await Promise.all([once(idle, "connect"), once(partial, "connect")]);
    await page.goto(server.url);
    partial.write("GET / HTTP/1.1\r\nHost: localhost\r\nX-A: b");
    // Node 24.7.0: these sockets survived over 4 s without the fix and
    // closed in about 0.5 s with it. Allow 2 s for the CLI to exit.
    await page.waitForTimeout(300);
    const started = Date.now();
    await Promise.race([
      stopServer(server.child, "SIGTERM"),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error("Server did not stop within two seconds")),
          2_000,
        ),
      ),
    ]);
    expect(Date.now() - started).toBeLessThan(2_000);
  } finally {
    idle?.destroy();
    partial?.destroy();
    if (server) await stopServer(server.child, "SIGKILL");
    if (home) await rm(home, { recursive: true, force: true });
  }
});
