import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

import { openDevFen, playMove } from "./helpers.js";
import { loadDetectorFixture, recordingFor } from "./replay.js";

const zh = JSON.parse(
  readFileSync(
    new URL("../../src/web/i18n/zh-Hans.json", import.meta.url),
    "utf8",
  ),
) as Record<string, string>;
const positions = JSON.parse(
  readFileSync(
    new URL("../fixtures/coach/e2e-detectors.json", import.meta.url),
    "utf8",
  ),
) as Array<{
  fixture: string;
  kind: string;
  pieceWords: { explain: string[] };
}>;

for (const id of ["hanging-piece-7", "allowed-mate-1"] as const) {
  test(`Pip explains ${id} in Chinese`, async ({ page }) => {
    const fixture = loadDetectorFixture(id);
    const position = positions.find((item) => item.fixture === id)!;
    await page.addInitScript((recording) => {
      localStorage.setItem("pawnpal.locale", "zh-Hans");
      globalThis.__pawnpalReplay = recording;
    }, recordingFor(fixture));
    await openDevFen(page, fixture.fen, fixture.kidColor, { replay: true });
    await playMove(page, fixture.move);
    const message = page.locator(
      `[data-testid="coach-text"][data-fact-kind="${position.kind}"]`,
    );
    await expect(message).toHaveAttribute("data-mode", "nudge", {
      timeout: 8000,
    });
    for (const label of [
      zh["coach.tryAgain"],
      zh["coach.showMe"],
      zh["coach.keepMove"],
    ])
      await expect(
        page.getByRole("button", { name: label, exact: true }),
      ).toBeVisible();
    expect(await message.innerText()).not.toMatch(/[a-z\d]/i);
    await page.getByRole("button", { name: zh["coach.keepMove"] }).click();
    await expect(message).toHaveAttribute("data-mode", "explain");
    const text = await message.innerText();
    const words = {
      pawn: zh["piece.pawn"],
      knight: zh["piece.knight"],
      bishop: zh["piece.bishop"],
      rook: zh["piece.rook"],
      queen: zh["piece.queen"],
      king: zh["piece.king"],
    };
    for (const word of position.pieceWords.explain)
      expect(text).toContain(words[word as keyof typeof words]);
    expect(text).not.toMatch(/[a-z\d]/i);
    if (id === "allowed-mate-1") {
      expect(text).toContain("一步");
      expect(text).not.toMatch(/两步|三步/);
    } else expect(text).toContain("车");
  });
}
