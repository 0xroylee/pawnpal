import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  ensureProfile,
  freshProfile,
  startServer,
  stopServer,
  mateInOneFen,
  openMissedFork,
  pickProfile,
  seedGame,
  playMove,
  winByCheckmate,
} from "./helpers.js";

const isolatedTest = test.extend<{ ownServer: string }>({
  ownServer: async ({ browserName }, use) => {
    void browserName;
    const home = mkdtempSync(join(tmpdir(), "pawnpal-spec-"));
    let server: Awaited<ReturnType<typeof startServer>> | undefined;
    try {
      server = await startServer(home);
      await use(server.url);
    } finally {
      if (server) await stopServer(server.child, "SIGTERM");
      rmSync(home, { recursive: true, force: true });
    }
  },
  baseURL: async ({ ownServer }, use) => {
    await use(ownServer);
  },
});

// The one phone gate: the same query as GameScreen and the phone block in
// design/components.css. Every viewport is either a phone or gets the default.
const phoneQuery =
  "(max-width: 599px), (orientation: landscape) and (max-height: 500px)";
const isPhone = ({ width, height }: { width: number; height: number }) =>
  width <= 599 || (width > height && height <= 500);

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
  { width: 360, height: 640 },
  { width: 320, height: 568 },
  { width: 844, height: 390 },
  { width: 667, height: 375 },
]) {
  test(`nudge actions ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const { miss } = await openMissedFork(page);
    await playMove(page, miss);
    const panel = page.locator('.pp-feedback[data-mode="nudge"]');
    await expect(panel).toBeVisible();
    await panel.evaluate((el) =>
      Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
    );
    const group = panel.locator(".pp-feedback__actions");
    const keep = group.getByRole("button", { name: "Keep my move" });
    const show = group.getByRole("button", { name: "Show me" });
    const retry = group.getByRole("button", { name: "Try again" });
    await expect.poll(async () => (await panel.boundingBox())?.y).toBeDefined();
    const [a, k, s, r] = await Promise.all([
      group.boundingBox(),
      keep.boundingBox(),
      show.boundingBox(),
      retry.boundingBox(),
    ]);
    const phone = isPhone(viewport);
    if (phone) {
      expect(r!.height).toBeCloseTo(56, 0);
      for (const b of [k!, s!]) {
        expect(b.height).toBeCloseTo(48, 0);
        expect(b.width).toBeCloseTo(a!.width, 0);
      }
      expect(r!.width).toBeCloseTo(a!.width, 0);
      expect(s!.y).toBeGreaterThanOrEqual(r!.y + r!.height);
      expect(k!.y).toBeGreaterThanOrEqual(s!.y + s!.height);
      if (viewport.width > viewport.height) {
        await retry.scrollIntoViewIfNeeded();
        await expect(retry).toBeInViewport({ ratio: 1 });
        await show.scrollIntoViewIfNeeded();
        await expect(show).toBeInViewport({ ratio: 1 });
        await keep.scrollIntoViewIfNeeded();
        await expect(keep).toBeInViewport({ ratio: 1 });
        const column = (await page
          .locator(".pp-game__side-column")
          .boundingBox())!;
        expect(a!.x).toBeGreaterThanOrEqual(column.x - 0.5);
        expect(a!.x + a!.width).toBeLessThanOrEqual(
          column.x + column.width + 0.5,
        );
      } else {
        await expect
          .poll(async () => {
            const bounds = (await panel.boundingBox())!;
            return (
              bounds.y >= -1 && bounds.y + bounds.height <= viewport.height + 1
            );
          })
          .toBe(true);
      }
    } else {
      const buttons = [k!, s!, r!];
      for (const [index, b] of buttons.entries()) {
        expect(b.height).toBeCloseTo(
          viewport.width === 1024 && index === 0 ? 60 : 72,
          0,
        );
        expect(b.x).toBeGreaterThanOrEqual(a!.x - 0.5);
        expect(b.x + b.width).toBeLessThanOrEqual(a!.x + a!.width + 0.5);
        expect(b.y).toBeGreaterThanOrEqual(a!.y - 0.5);
        expect(b.y + b.height).toBeLessThanOrEqual(a!.y + a!.height + 0.5);
        if (index > 0) {
          const previous = buttons[index - 1]!;
          expect(b.y).toBeGreaterThanOrEqual(previous.y - 0.5);
          if (Math.abs(b.y - previous.y) < 0.5)
            expect(b.x).toBeGreaterThan(previous.x);
        }
      }
      // Widths follow the label text, which differs between platforms, so
      // check main's flex rules instead of pixel values: each line fills the
      // group, its buttons share the free space equally (flex 1 0 auto), and
      // the label keeps main's inset (32 px, 16 px for the plain button).
      const texts = await group.getByRole("button").evaluateAll((nodes) =>
        nodes.map((node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return range.getBoundingClientRect().width;
        }),
      );
      const [keepText, showText, retryText] = texts;
      const lines = new Map<
        number,
        { b: typeof k; text: number; inset: number }[]
      >();
      for (const [b, text, inset] of [
        [k!, keepText!, 16],
        [s!, showText!, 32],
        [r!, retryText!, 32],
      ] as const) {
        const y = Math.round(b.y);
        lines.set(y, [...(lines.get(y) ?? []), { b, text, inset }]);
      }
      for (const line of lines.values()) {
        const used =
          line.reduce((sum, item) => sum + item.b!.width, 0) +
          12 * (line.length - 1);
        expect(Math.abs(used - a!.width)).toBeLessThanOrEqual(1.5);
        const shares = line.map(
          (item) => item.b!.width - item.text - 2 * item.inset,
        );
        for (const share of shares) {
          expect(share).toBeGreaterThanOrEqual(-1);
          expect(Math.abs(share - shares[0]!)).toBeLessThanOrEqual(1.5);
        }
      }
      if (viewport.width === 1280)
        expect(r!.y).toBeGreaterThanOrEqual(s!.y + s!.height);
      if (viewport.width === 1024) {
        expect(s!.y).toBeGreaterThanOrEqual(k!.y + k!.height);
        expect(r!.y).toBeGreaterThanOrEqual(s!.y + s!.height);
      }
      if (viewport.width === 768) {
        expect(k!.y).toBeCloseTo(s!.y, 0);
        expect(s!.y).toBeCloseTo(r!.y, 0);
      }
      await expect(retry).toHaveCSS("font-size", "22px");
    }
  });
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
]) {
  test(`hero size ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.getByRole("button", { name: "Play as guest" }).click();
    const hero = page.getByRole("button", { name: "Play!" });
    await expect(hero).toHaveCSS(
      "font-size",
      isPhone(viewport) ? "24px" : "32px",
    );
    expect((await hero.boundingBox())!.height).toBeCloseTo(
      isPhone(viewport) ? 56 : 88,
      0,
    );
  });
}

test.describe("result action layouts", () => {
  test.describe.configure({ mode: "serial" });
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 768, height: 1024 },
    { width: 600, height: 900 },
    { width: 599, height: 900 },
    { width: 800, height: 501 },
    { width: 800, height: 500 },
    { width: 390, height: 844 },
  ]) {
    test(`result action sizes and alignment ${viewport.width}x${viewport.height}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      const phone = isPhone(viewport);
      const profile = await ensureProfile(page, "panda");
      await seedGame(page, profile.id, {
        fen: mateInOneFen,
        ...(profile.activeGameId
          ? { replaceActiveGameId: profile.activeGameId }
          : {}),
      });
      await pickProfile(page, "Panda");
      await page.getByRole("button", { name: "Continue game" }).click();
      await playMove(page, "a1a8");
      await expect(
        page.getByRole("heading", { name: "You win by checkmate!" }),
      ).toBeVisible();
      const main = page.getByRole("button", {
        name: "Let's look at your game with Pip",
      });
      const group = page.locator(".pp-result__secondary").last();
      const result = page.locator(".pp-result");
      await expect(result).toBeVisible();
      await result.evaluate((el) =>
        Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
      );
      const [m, g, play, home] = await Promise.all([
        main.boundingBox(),
        group.boundingBox(),
        group.getByRole("button", { name: "Play again" }).boundingBox(),
        group.getByRole("button", { name: "Home" }).boundingBox(),
      ]);
      const stats = (await page.locator(".pp-result .pp-stats").boundingBox())!;
      expect(
        await page.evaluate((query) => matchMedia(query).matches, phoneQuery),
        "the browser and the spec agree on the phone gate",
      ).toBe(phone);
      const near = (actual: number, expected: number) =>
        expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1.5);
      expect(m!.height).toBeCloseTo(phone ? 56 : 72, 0);
      near(m!.width, stats.width);
      if (viewport.width === 1280 || viewport.width === 768)
        near(m!.width, 512);
      // The pair sits on the stats rail at every size.
      near(g!.width, stats.width);
      near(play!.x, stats.x);
      if (phone) {
        for (const b of [play!, home!]) {
          expect(b.height).toBeCloseTo(48, 0);
          expect(b.width).toBeCloseTo(g!.width, 0);
        }
        near(home!.y - (play!.y + play!.height), 12);
      } else {
        near(home!.x + home!.width, stats.x + stats.width);
        near(play!.width, home!.width);
        near(home!.x - (play!.x + play!.width), 16);
        near(play!.y, home!.y);
        expect(play!.height).toBeCloseTo(60, 0);
        expect(home!.height).toBeCloseTo(60, 0);
      }
    });
  }
});

for (const viewport of [
  { width: 600, height: 900 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
]) {
  test(`review text stays inside bubble ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const { miss } = await openMissedFork(page);
    await playMove(page, miss);
    await page.getByRole("button", { name: "Keep my move" }).click();
    await expect(
      page.locator('[data-testid="coach-text"][data-mode="explain"]'),
    ).toBeVisible();
    await page.getByRole("button", { name: "Give up", exact: true }).click();
    await page.getByRole("button", { name: "Yes, give up" }).click();
    await page
      .getByRole("button", { name: "Let's look at your game with Pip" })
      .click();
    const bubble = page.locator(".pp-bubble");
    const text = bubble.locator(".pp-bubble__text");
    await expect(text).toBeVisible();
    await bubble.evaluate((el) =>
      Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
    );
    await expect(
      bubble.getByRole("button", { name: "OK", exact: true }),
    ).toHaveCount(0);
    const [b, o] = await Promise.all([
      bubble.boundingBox(),
      text.boundingBox(),
    ]);
    expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    expect(o!.x).toBeGreaterThanOrEqual(b!.x);
    expect(o!.y).toBeGreaterThanOrEqual(b!.y);
    expect(o!.x + o!.width).toBeLessThanOrEqual(b!.x + b!.width);
    expect(o!.y + o!.height).toBeLessThanOrEqual(b!.y + b!.height);
  });
}

for (const viewport of [
  {
    width: 1280,
    height: 800,
    x: 300,
    groupWidth: 806,
    first: 89.6,
    second: 122,
  },
  {
    width: 768,
    height: 1024,
    x: 182,
    groupWidth: 530,
    first: 89.6,
    second: 122,
  },
  { width: 600, height: 900, x: 182, groupWidth: 362, first: 362, second: 362 },
]) {
  isolatedTest(
    `setup suggestion action layout ${viewport.width}`,
    async ({ page, ownServer }) => {
      await page.setViewportSize(viewport);
      const profile = await freshProfile(ownServer, "fox");
      for (let win = 1; win <= 3; win++) {
        await winByCheckmate(page, profile, "Fox");
        if (win < 3) await page.getByRole("button", { name: "Home" }).click();
      }
      await page.getByRole("button", { name: "Play again" }).click();
      await expect(page.locator('.pp-hello p[aria-live="polite"]')).toHaveText(
        "Ready to play Curious Kitten at level 2?",
      );
      const bubble = page.locator(".pp-hello .pp-bubble");
      await bubble.evaluate((el) =>
        Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
      );
      const group = bubble.locator(".pp-bubble__actions");
      const [g, first, second] = await Promise.all([
        group.boundingBox(),
        group.getByRole("button", { name: "Try it" }).boundingBox(),
        group.getByRole("button", { name: "Stay here" }).boundingBox(),
      ]);
      for (const [actual, expected] of [
        [g!.x, viewport.x],
        [g!.width, viewport.groupWidth],
        [first!.x, viewport.x],
        [first!.width, viewport.first],
        [second!.width, viewport.second],
        [first!.height, 60],
        [second!.height, 60],
        [g!.height, viewport.groupWidth === 362 ? 132 : 60],
        [
          second!.x,
          viewport.groupWidth === 362
            ? viewport.x
            : viewport.x + viewport.first + 12,
        ],
      ] as const) {
        expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1.5);
      }
      if (viewport.groupWidth === 362)
        expect(second!.y - first!.y).toBeCloseTo(72, 0);
      else expect(Math.abs(second!.y - first!.y)).toBeLessThanOrEqual(1.5);
    },
  );
}
