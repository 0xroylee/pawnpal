import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { openMissedFork, playMove } from "./helpers.js";

const root = process.cwd();
const url = pathToFileURL(resolve(root, "design/kit.html")).href;

test("the catalog is in sync with the components", () => {
  execFileSync("bun", ["design/scripts/build-kit.tsx", "--check"], {
    cwd: root,
  });
});

test("every catalog component has a description, props table, examples, best practices and limitations", async ({
  page,
}) => {
  await page.goto(url);
  const components = page.locator(".kit-component");
  expect(await components.evaluateAll((els) => els.map((el) => el.id))).toEqual(
    [
      "comp-button",
      "comp-icon-button",
      "comp-button-group",
      "comp-block-stack",
      "comp-inline-stack",
      "comp-card",
      "comp-tile",
      "comp-spacing",
    ],
  );
  for (const component of await components.all()) {
    await expect(component.locator("h4")).toBeVisible();
    await expect(component.locator("p").first()).toBeVisible();
    expect(
      await component.locator("table.kit-props tbody tr").count(),
    ).toBeGreaterThan(0);
    expect(
      await component.locator("figure.kit-example").count(),
    ).toBeGreaterThan(0);
    for (const title of ["Best practices", "Limitations"]) {
      const list = component
        .getByRole("heading", { name: title })
        .locator("+ ul");
      expect(await list.locator("li").count()).toBeGreaterThan(0);
    }
  }
});

for (const width of [1280, 768, 390]) {
  test(`catalog examples measure at ${width}px`, async ({ page }) => {
    await page.setViewportSize({
      width,
      height: width === 1280 ? 800 : width === 768 ? 1024 : 844,
    });
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);
    const box = async (example: string, name: string) => {
      const result = await page
        .locator(`figure[data-example="${example}"]`)
        .getByRole("button", { name })
        .boundingBox();
      if (!result) throw new Error("Missing button box");
      return result;
    };
    expect((await box("button-1", "Continue")).height).toBe(
      width === 390 ? 56 : 72,
    );
    expect((await box("button-6", "Back")).height).toBe(
      width === 390 ? 48 : 60,
    );
    expect((await box("button-7", "Play!")).height).toBe(
      width === 390 ? 56 : 88,
    );
    await expect(page.locator('[data-example="button-7"] button')).toHaveCSS(
      "font-size",
      width === 390 ? "24px" : "32px",
    );
    expect((await box("button-2", "Show me")).height).toBe(
      width === 390 ? 56 : 72,
    );
    expect((await box("button-3", "Keep my move")).height).toBe(
      width === 390 ? 48 : 60,
    );
    const primary = await box("button-group-1", "Try again");
    const secondary = await box("button-group-1", "Show me");
    const plain = await box("button-group-1", "Keep my move");
    if (width === 390) {
      const group = await page
        .locator('[data-example="button-group-1"] .pp-actions')
        .boundingBox();
      if (!group) throw new Error("Missing group box");
      for (const button of [primary, secondary, plain])
        expect(Math.abs(button.width - group.width)).toBeLessThanOrEqual(1);
      expect(primary.y).toBeLessThan(secondary.y);
      expect(secondary.y).toBeLessThan(plain.y);
      expect([primary.height, secondary.height, plain.height]).toEqual([
        56, 48, 48,
      ]);
    }
    if (width === 1280) {
      for (const scroller of await page.locator(".kit-props-scroll").all())
        expect(
          await scroller.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
    }
    const overflow = await page
      .locator("#catalog")
      .evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(overflow).toBe(false);
  });
}

for (const width of [1280, 390]) {
  test(`nudge button heights, phone full-width parity and pp-btn skin classes match at ${width}x${width === 390 ? 844 : 800}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
    const { miss } = await openMissedFork(page);
    await playMove(page, miss);
    const panel = page.locator('.pp-feedback[data-mode="nudge"]');
    await expect(panel).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await panel.evaluate((el) =>
      Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)),
    );
    const group = panel.locator(".pp-feedback__actions");
    const names = ["Try again", "Show me", "Keep my move"];
    const real = await Promise.all(
      names.map((name) => group.getByRole("button", { name }).boundingBox()),
    );
    const realGroup = await group.boundingBox();
    const skin = async (locator: typeof group) =>
      ((await locator.getAttribute("class")) ?? "")
        .split(/\s+/)
        .filter((c) => c.startsWith("pp-btn"))
        .sort();
    const realClasses = await Promise.all(
      names.map((name) => skin(group.getByRole("button", { name }))),
    );
    const realFonts = await Promise.all(
      names.map((name) =>
        group
          .getByRole("button", { name })
          .evaluate((el) => getComputedStyle(el).fontSize),
      ),
    );
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);
    const catalog = page.locator('[data-example="button-group-1"] .pp-actions');
    const catalogGroup = await catalog.boundingBox();
    for (const [i, name] of names.entries())
      expect(await skin(catalog.getByRole("button", { name }))).toEqual(
        realClasses[i],
      );
    for (const [i, name] of names.entries()) {
      const button = catalog.getByRole("button", { name });
      if (width === 390)
        await expect(button).toHaveCSS("font-size", realFonts[i]);
      const box = await button.boundingBox();
      expect(Math.abs(box!.height - real[i]!.height)).toBeLessThanOrEqual(1);
      expect(real[i]!.height).toBeCloseTo(
        width === 390 ? (i === 0 ? 56 : 48) : 72,
        0,
      );
      if (width === 390) {
        expect(Math.abs(box!.width - catalogGroup!.width)).toBeLessThanOrEqual(
          1,
        );
        expect(Math.abs(real[i]!.width - realGroup!.width)).toBeLessThanOrEqual(
          1,
        );
      }
    }
  });
  test(`BlockStack spacing examples use the named scale at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);
    for (const [i, gap] of [0, 8, 12, 16, 24, 32].entries()) {
      const boxes = page.locator(
        `[data-example="spacing-${i + 1}"] .kit-spacing-box`,
      );
      const first = await boxes.nth(0).boundingBox();
      const second = await boxes.nth(1).boundingBox();
      expect(
        Math.abs(second!.y - first!.y - first!.height - gap),
      ).toBeLessThanOrEqual(0.5);
    }
  });
}
test("Tile examples expose static pressed values", async ({ page }) => {
  await page.goto(url);
  const tiles = page.locator('[data-example="tile-1"] button');
  await expect(tiles.nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(tiles.nth(1)).toHaveAttribute("aria-pressed", "false");
  await expect(tiles.nth(2)).toHaveAttribute("aria-pressed", "false");
  await expect(
    page.locator('[data-example="tile-2"] button'),
  ).not.toHaveAttribute("aria-pressed");
  await expect(
    page.locator('[data-example="tile-3"] button'),
  ).not.toHaveAttribute("aria-pressed");
});
test("pattern cards link each expected class to its specimen", async ({
  page,
}) => {
  await page.goto(url);
  const expected = [
    [".pp-feedback", "#pattern-feedback", "app"],
    [".pp-bubble", "#pattern-bubble", "app"],
    [".pp-grade", "#pattern-grade", "app"],
    [".pp-player", "#pattern-player", "app"],
    [".pp-stat", "#pattern-stats", "app"],
    [".pp-suggest", "#pattern-suggestion", "app"],
    [".pp-badge", "#pattern-badges", "kit"],
    [".pp-progress", "#pattern-stats", "kit"],
    [".pp-timeline", "#pattern-suggestion", "kit"],
  ] as const;
  const cards = page.locator("#cat-patterns .kit-cards a");
  expect(await cards.count()).toBe(expected.length);
  for (const [i, [css, href, source]] of expected.entries()) {
    const card = cards.nth(i);
    await expect(card).toHaveAttribute("href", href);
    await expect(card).toHaveAttribute("data-pattern-class", css);
    await expect(
      page.locator(`#cat-patterns [data-pattern-source="${source}"]`),
    ).toContainText(css);
    expect(await page.locator(href).locator(css).count()).toBeGreaterThan(0);
  }
});

// A pattern listed as a screen pattern must be rendered by the app, and a
// kit-only specimen must not be: the catalog cannot drift from the screens.
test("pattern sources match the app's markup", async ({ page }) => {
  await page.goto(url);
  const markup = readdirSync(resolve(root, "src/web"), { recursive: true })
    .map(String)
    .concat(
      readdirSync(resolve(root, "site"), { recursive: true }).map(
        (file) => `../../site/${String(file)}`,
      ),
    )
    .filter((file) => file.endsWith(".tsx") && !file.includes(".test."))
    .map((file) => readFileSync(resolve(root, "src/web", file), "utf8"))
    .join("\n");
  for (const source of ["app", "kit"] as const) {
    const classes = await page
      .locator(`#cat-patterns [data-pattern-source="${source}"] a`)
      .evaluateAll((links) =>
        links.map((link) => link.getAttribute("data-pattern-class")!.slice(1)),
      );
    expect(classes.length).toBeGreaterThan(0);
    for (const name of classes) {
      const used = new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(markup);
      expect(used, `${name} rendered by the app`).toBe(source === "app");
    }
  }
});

test("the props tables scroll instead of breaking names at 390", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  await page.evaluate(() => document.fonts.ready);
  const cells = page.locator("table.kit-props tbody tr td:first-child");
  expect(await cells.count()).toBeGreaterThan(0);
  for (const cell of await cells.all()) {
    const lines = await cell.locator("span").evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length;
    });
    expect(lines).toBe(1);
  }
  const catalog = page.locator("#catalog");
  expect(
    await catalog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  const scrollers = page.locator(".kit-props-scroll");
  expect(await scrollers.count()).toBeGreaterThan(0);
  for (const scroller of await scrollers.all()) {
    const overflow = await scroller.evaluate((el) => ({
      overflowing: el.scrollWidth > el.clientWidth,
      overflowX: getComputedStyle(el).overflowX,
    }));
    if (overflow.overflowing)
      expect(["auto", "scroll"]).toContain(overflow.overflowX);
    await scroller.evaluate((el) => {
      el.scrollLeft = el.scrollWidth;
    });
    const bounds = await scroller.boundingBox();
    const cell = await scroller
      .locator("tbody tr:first-child td:last-child")
      .boundingBox();
    expect(cell!.x).toBeGreaterThanOrEqual(bounds!.x - 1);
    expect(cell!.x + cell!.width).toBeLessThanOrEqual(
      bounds!.x + bounds!.width + 1,
    );
  }
});

test("category cards link to their components", async ({ page }) => {
  await page.goto(url);
  await page.evaluate(() => document.fonts.ready);
  const cards = page.locator(".kit-category:not(#cat-patterns) .kit-cards a");
  expect(await cards.count()).toBeGreaterThan(0);
  for (const card of await cards.all()) {
    const href = await card.getAttribute("href");
    expect(await page.locator(href!).count()).toBeGreaterThan(0);
    await expect(page.locator(href!).locator("h4")).toHaveText(
      await card.locator("strong").innerText(),
    );
    expect((await card.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
});

for (const [width, height, phone] of [
  [599, 900, true],
  [600, 900, false],
  [844, 500, true],
  [844, 501, false],
] as const) {
  test(`catalog breakpoint ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);
    expect(
      (await page.locator('[data-example="button-1"] button').boundingBox())!
        .height,
    ).toBe(phone ? 56 : 72);
    await expect(
      page.locator('[data-example="button-group-1"] .pp-actions'),
    ).toHaveCSS("flex-direction", phone ? "column" : "row");
  });
}

test("foundation gutters stay fixed and catalog fits", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(url);
  const padding = await page
    .locator(".kit")
    .evaluate((el) => getComputedStyle(el).paddingLeft);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator(".kit")).toHaveCSS("padding-left", padding);
  const catalog = await page.locator("#catalog").boundingBox();
  for (const el of await page
    .locator(".kit-example, .kit-props-scroll")
    .all()) {
    const box = await el.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(catalog!.x - 1);
    expect(box!.x + box!.width).toBeLessThanOrEqual(
      catalog!.x + catalog!.width + 1,
    );
  }
});

test("the design kit shows terminal settings instead of removed PIN screens", async ({
  page,
}) => {
  await page.goto(url);
  await expect(page.locator("#screens")).toBeVisible();
  await expect(
    page.locator(".scr-pin, .scr-parent, #pattern-parent"),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Parent settings" }),
  ).toHaveCount(0);
  await expect(page.locator("#screens")).toContainText("npx pawnpal coach");
  await expect(page.locator("#screens .pp-board")).toHaveCount(3);
});
