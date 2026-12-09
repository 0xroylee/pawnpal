import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

import { openDevFen, playMove } from "./helpers.js";
import { chooserSequence } from "./coach-chooser-support.js";
import { recordedAnalysis, slotsFor } from "./coach-review-support.js";
import { selectFact } from "../../src/web/coach/detectors/priority.js";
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

for (const locale of ["en", "zh-Hans"] as const) {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 768, height: 1024 },
  ]) {
    test(`${locale} chooser lines and roles fit at ${viewport.width}×${viewport.height}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.context().addInitScript(() => {
        localStorage.setItem("pawnpal.voiceOn", "true");
        Object.defineProperty(window, "speechSynthesis", {
          configurable: true,
          value: {
            getVoices: () => [{ lang: "en-US", localService: true }],
            addEventListener() {},
            removeEventListener() {},
            cancel() {},
            speak: () => sessionStorage.setItem("spoken", "yes"),
          },
        });
        Object.defineProperty(window, "SpeechSynthesisUtterance", {
          configurable: true,
          value: class {
            constructor(public text: string) {}
          },
        });
      });
      const requests: string[] = [];
      page.context().on("request", (request) => requests.push(request.url()));
      const inspect = async (current: Page) => {
        const bounds = await current
          .getByTestId("coach-text")
          .evaluate((text) => {
            const container = text.closest(".pp-feedback, .pp-bubble");
            if (!container) {
              throw new Error("Coach text has no feedback or bubble container");
            }
            const child = text.getBoundingClientRect();
            const parent = container.getBoundingClientRect();
            return {
              scroll: text.scrollWidth <= text.clientWidth,
              inside:
                child.left >= parent.left - 1 &&
                child.right <= parent.right + 1 &&
                child.top >= parent.top - 1 &&
                child.bottom <= parent.bottom + 1,
              sideways:
                document.documentElement.scrollWidth > window.innerWidth,
            };
          });
        expect(bounds).toEqual({ scroll: true, inside: true, sideways: false });
      };
      const hints = await chooserSequence(page, "/", 5, locale, () =>
        inspect(page),
      );
      expect(hints).toHaveLength(2);
      expect(hints[0]).not.toBe(hints[1]);
      const fixture = loadDetectorFixture(
        "missed-fork-depth-qualified-negative-1",
      );
      const analysis = recordedAnalysis(
        fixture.fen,
        fixture.move,
        fixture.kidColor,
        1,
        fixture.recorded!.white.linesBefore,
        fixture.recorded!.white.linesAfter,
      );
      const fact = selectFact(analysis.facts)!;
      expect(fact.kind).toBe("threat");
      const slots = slotsFor(fact, fixture.kidColor);
      expect(slots.piece).toBe("knight");
      expect(slots.attacker).toBe("queen");
      const en = JSON.parse(
        readFileSync(
          new URL("../../src/web/i18n/en.json", import.meta.url),
          "utf8",
        ),
      ) as Record<string, string>;
      const catalog = locale === "en" ? en : zh;
      const group = Object.keys(catalog)
        .filter((key) => key.startsWith("coach.threat.explain."))
        .sort();
      const values: Record<string, string> =
        locale === "en"
          ? { piece: "knight", attacker: "queen" }
          : { piece: "马", attacker: "后" };
      const eligible = group.filter((key) =>
        [...catalog[key]!.matchAll(/\{(\w+)\}/g)].every(
          (match) => values[match[1]!] !== undefined,
        ),
      );
      const chosen = eligible[1 % eligible.length]!;
      expect(chosen).toBe("coach.threat.explain.2");
      const expected = catalog[chosen]!.replace(
        /\{(\w+)\}/g,
        (_, slot: string) => values[slot]!,
      );
      const factPage = await page.context().newPage();
      await factPage.setViewportSize(viewport);
      await factPage.addInitScript((recording) => {
        globalThis.__pawnpalReplay = recording;
      }, recordingFor(fixture));
      await openDevFen(factPage, fixture.fen, fixture.kidColor, {
        replay: true,
      });
      await playMove(factPage, fixture.move);
      await expect(
        factPage.locator('[data-testid="coach-text"][data-mode="nudge"]'),
      ).toBeVisible({ timeout: 8_000 });
      await factPage
        .getByRole("button", { name: catalog["coach.keepMove"], exact: true })
        .click();
      await expect(
        factPage.locator('[data-testid="coach-text"][data-mode="explain"]'),
      ).toHaveText(expected);
      await inspect(factPage);
      if (locale === "zh-Hans") {
        expect(
          requests.filter(
            (url) => new URL(url).pathname === "/api/coach/rephrase",
          ),
        ).toEqual([]);
        expect(
          await page.evaluate(() => sessionStorage.getItem("spoken")),
        ).toBeNull();
        expect(
          await factPage.evaluate(() => sessionStorage.getItem("spoken")),
        ).toBeNull();
      }
    });
  }
}
