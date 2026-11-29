import { expect, test } from "@playwright/test";
import {
  expectReplyWithinFiveSeconds,
  makeAnyLegalMove,
  stopServer,
} from "../helpers.js";
import { startSiteServer } from "./helpers.js";

test("falls back to single-threaded Stockfish when the host drops the headers", async ({
  page,
}) => {
  const { child, url } = await startSiteServer(["--no-headers"]);
  try {
    const response = await page.goto(`${url}/play/`);
    expect(response?.headers()).not.toHaveProperty(
      "cross-origin-embedder-policy",
    );
    await page.getByRole("button", { name: "Play!" }).click();
    await expect(page.locator(".pp-board")).toHaveAttribute(
      "data-engine-build",
      "lite-single",
    );
    await expect(page.evaluate(() => crossOriginIsolated)).resolves.toBe(false);
    await makeAnyLegalMove(page, "w");
    await expectReplyWithinFiveSeconds(page, 0);
  } finally {
    await stopServer(child, "SIGTERM");
  }
});
