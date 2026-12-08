import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { AVAILABLE_LOCALES } from "../../../src/web/i18n/locale.js";
import { playMove } from "../helpers.js";
import {
  advanceClock,
  createInvite,
  joinInvite,
  gamePost,
  gameView,
  move,
  twoPhones,
  withPrivateServer,
} from "./helpers.js";

const zh = JSON.parse(
  readFileSync(
    new URL("../../../src/web/i18n/zh-Hans.json", import.meta.url),
    "utf8",
  ),
) as Record<string, string>;

const sizes = [
  { width: 390, height: 844 },
  { width: 360, height: 640 },
  { width: 844, height: 390 },
  { width: 667, height: 375 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
];

async function box(locator: Locator) {
  await expect(locator).toBeVisible();
  const result = await locator.boundingBox();
  expect(result).not.toBeNull();
  return result!;
}

function separated(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) {
  return (
    a.x + a.width <= b.x + 1 ||
    b.x + b.width <= a.x + 1 ||
    a.y + a.height <= b.y + 1 ||
    b.y + b.height <= a.y + 1
  );
}

async function checkLandscapeHeader(page: Page, opponentName: string) {
  const top = page.locator(".pp-game__topbar");
  const topBox = await box(top);
  const opponent = top.locator(".pp-game__opponent--top");
  await expect(opponent.locator(".pp-player__name")).toHaveText(opponentName);
  const fit = await opponent.locator(".pp-player__name").evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const style = getComputedStyle(element);
    return {
      available: element.getBoundingClientRect().width,
      required: range.getBoundingClientRect().width,
      scroll: element.scrollWidth,
      client: element.clientWidth,
      ellipsized:
        style.textOverflow === "ellipsis" &&
        range.getBoundingClientRect().width >
          element.getBoundingClientRect().width,
    };
  });
  expect(fit.scroll).toBeLessThanOrEqual(fit.client);
  expect(fit.ellipsized).toBe(false);
  expect(fit.available).toBeGreaterThanOrEqual(fit.required + 8);
  const avatar = await box(opponent.locator(".pp-profile-avatar"));
  const name = await box(opponent.locator(".pp-player__name"));
  const ring = await box(top.locator(".pp-friend-clock__ring:visible"));
  const time = await box(top.locator(".pp-friend-clock__time:visible"));
  const sound = await box(top.getByRole("button", { name: "Mute sounds" }));
  for (const item of [avatar, name, ring, time, sound]) {
    expect(item.x).toBeGreaterThanOrEqual(topBox.x);
    expect(item.y).toBeGreaterThanOrEqual(topBox.y);
    expect(item.x + item.width).toBeLessThanOrEqual(
      topBox.x + topBox.width + 1,
    );
    expect(item.y + item.height).toBeLessThanOrEqual(
      topBox.y + topBox.height + 1,
    );
  }
  const items = [avatar, name, ring, time, sound];
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++) {
      if (i === 0 && j === 2 && Math.abs(avatar.x - ring.x) < 1) continue;
      expect(separated(items[i]!, items[j]!)).toBe(true);
    }
  const local = page.locator(
    ".pp-game__kid:visible .pp-profile-avatar:visible",
  );
  await expect(local).toHaveCount(1);
  const markup = await local.innerHTML();
  expect(
    await page
      .locator(".pp-profile-avatar:visible")
      .evaluateAll(
        (avatars, value) =>
          avatars.filter((avatar) => avatar.innerHTML === value).length,
        markup,
      ),
  ).toBe(1);
}

for (const viewport of sizes) {
  test(`friend play and result fit ${viewport.width}x${viewport.height}`, async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name === "friends-webkit" &&
        ![390, 844].includes(viewport.width),
    );
    await withPrivateServer(async (url) => {
      const phones =
        testInfo.project.name === "friends-webkit"
          ? await (async () => {
              const host = await browser.newContext({
                locale: "en-US",
                baseURL: url,
                viewport,
                hasTouch: true,
              });
              const guest = await browser.newContext({
                locale: "en-US",
                baseURL: url,
                viewport,
                hasTouch: true,
              });
              return {
                host,
                guest,
                close: async () => {
                  await Promise.all([host.close(), guest.close()]);
                },
              };
            })()
          : await twoPhones(browser, url, viewport);
      try {
        const host = await createInvite(phones.host.request);
        const guest = await joinInvite(phones.guest.request, host.code);
        for (const [context, player] of [
          [phones.host, host],
          [phones.guest, guest],
        ] as const)
          await context.addInitScript(
            ({ gameId, secret }) =>
              localStorage.setItem(
                `pawnpal.friend.${gameId}`,
                JSON.stringify({ secret, round: 1, analyses: {} }),
              ),
            player,
          );
        const hostPage = await phones.host.newPage();
        const guestPage = await phones.guest.newPage();
        await Promise.all([
          hostPage.goto(`/play/?game=${host.gameId}`),
          guestPage.goto(`/play/?game=${host.gameId}`),
        ]);
        await expect(hostPage.getByText("Your move!")).toBeVisible();
        await expect(guestPage.getByText("Fox is thinking...")).toBeVisible();
        await advanceClock(phones.host.request, host.gameId, 151_000);
        await expect(
          guestPage.locator(".pp-friend-clock:visible"),
        ).toBeVisible();
        for (const page of [hostPage, guestPage]) {
          const board = await box(page.locator(".pp-board"));
          const strip = await box(page.locator(".pp-friend-strip"));
          expect(separated(board, strip)).toBe(true);
          expect(Math.abs(board.width - board.height)).toBeLessThanOrEqual(2);
          if (viewport.width === 390) {
            expect(board.width).toBeCloseTo(374, 0);
            expect(strip.y + strip.height).toBeLessThanOrEqual(viewport.height);
            expect(
              await page.evaluate(() => document.documentElement.scrollHeight),
            ).toBeLessThanOrEqual(viewport.height);
          } else if (viewport.width === 360) {
            expect(
              await page.evaluate(() => document.documentElement.scrollHeight),
            ).toBeGreaterThan(viewport.height);
          } else if (viewport.height < 500) {
            expect(
              Math.abs(board.width - (viewport.height - 16)),
            ).toBeLessThanOrEqual(2);
            expect(
              Math.abs(strip.x - (board.x + board.width) - 12),
            ).toBeLessThanOrEqual(2);
            await checkLandscapeHeader(page, page === hostPage ? "Owl" : "Fox");
            const top = await box(page.locator(".pp-game__topbar"));
            expect(top.x).toBeGreaterThanOrEqual(board.x + board.width);
            {
              const ring = await box(
                page.locator(".pp-friend-clock__ring:visible"),
              );
              expect(ring.x).toBeGreaterThanOrEqual(top.x);
              expect(ring.x + ring.width).toBeLessThanOrEqual(
                top.x + top.width,
              );
              expect(ring.y).toBeGreaterThanOrEqual(top.y);
              expect(ring.y + ring.height).toBeLessThanOrEqual(
                top.y + top.height,
              );
            }
          } else {
            expect(board.width).toBeGreaterThanOrEqual(512);
            if (viewport.width === 1280)
              expect(strip.x).toBeGreaterThanOrEqual(board.x + board.width);
          }
          if (viewport.width === 390) {
            const ring = await box(
              page.locator(".pp-friend-clock__ring:visible"),
            );
            const avatar = await box(
              page.locator(".pp-friend-clock:visible .pp-profile-avatar"),
            );
            expect(ring.x).toBeCloseTo(avatar.x, 0);
            expect(ring.y).toBeCloseTo(avatar.y, 0);
            expect(ring.width).toBeCloseTo(avatar.width, 0);
            expect(ring.height).toBeCloseTo(avatar.height, 0);
          }
          expect(
            await page.evaluate(
              () =>
                document.documentElement.scrollWidth -
                document.documentElement.clientWidth,
            ),
          ).toBeLessThanOrEqual(1);
          for (const button of [
            page.getByRole("button", { name: "½ Offer a draw" }),
            page.getByRole("button", { name: "Give up", exact: true }),
          ]) {
            await button.scrollIntoViewIfNeeded();
            const buttonBox = await box(button);
            expect(buttonBox.height).toBeGreaterThanOrEqual(48);
            expect(buttonBox.y + buttonBox.height).toBeLessThanOrEqual(
              viewport.height + 1,
            );
          }
        }
        await hostPage.bringToFront();
        const offerButton = hostPage.getByRole("button", {
          name: "½ Offer a draw",
        });
        if (testInfo.project.name === "friends-webkit") await offerButton.tap();
        else await offerButton.click();
        await expect(
          hostPage.getByRole("button", { name: "Draw offered" }),
        ).toBeDisabled();
        if (testInfo.project.name === "friends-webkit") {
          await hostPage.locator('.pp-board [data-square="e2"]').tap();
          await hostPage.locator('.pp-board [data-square="e4"]').tap();
        } else await playMove(hostPage, "e2e4");
        await expect(guestPage.getByText("Fox offers a draw")).toBeVisible();
        if (viewport.height < 500) {
          await advanceClock(phones.host.request, host.gameId, 151_000);
          await expect(
            hostPage.locator(".pp-friend-clock:visible"),
          ).toBeVisible();
          await expect(
            guestPage.locator(".pp-friend-clock:visible"),
          ).toBeVisible();
          await checkLandscapeHeader(hostPage, "Owl");
          await checkLandscapeHeader(guestPage, "Fox");
        }
        const offer = guestPage.locator(".pp-friend-offer");
        const offerTitle = await box(guestPage.getByText("Fox offers a draw"));
        const acceptBox = await box(
          guestPage.getByRole("button", { name: "Yes, it's a draw" }),
        );
        const declineBox = await box(
          guestPage.getByRole("button", { name: "Keep playing" }),
        );
        expect(separated(offerTitle, acceptBox)).toBe(true);
        expect(separated(acceptBox, declineBox)).toBe(true);
        for (const [button, minHeight] of [
          [guestPage.getByRole("button", { name: "Yes, it's a draw" }), 56],
          [guestPage.getByRole("button", { name: "Keep playing" }), 48],
        ] as const) {
          await button.scrollIntoViewIfNeeded();
          const buttonBox = await box(button);
          expect(buttonBox.height).toBeGreaterThanOrEqual(minHeight);
          const card = await box(offer);
          expect(buttonBox.x).toBeGreaterThanOrEqual(card.x);
          expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(
            card.x + card.width + 1,
          );
        }
        await guestPage.bringToFront();
        const acceptButton = guestPage.getByRole("button", {
          name: "Yes, it's a draw",
        });
        if (testInfo.project.name === "friends-webkit")
          await acceptButton.tap();
        else await acceptButton.click();
        for (const page of [hostPage, guestPage]) {
          await expect(
            page.getByRole("heading", { name: "It's a draw" }),
          ).toBeVisible();
          const heading = await box(
            page.getByRole("heading", { name: "It's a draw" }),
          );
          expect(
            separated(await box(page.locator(".pp-friend-versus")), heading),
          ).toBe(true);
          const line = await box(
            page.getByText("You both agreed. Good playing, both of you!"),
          );
          expect(heading.y + heading.height).toBeLessThanOrEqual(line.y + 1);
          expect(
            separated(line, await box(page.locator(".pp-friend-result__pip"))),
          ).toBe(true);
          const home = page.getByRole("button", { name: "Home" });
          await home.scrollIntoViewIfNeeded();
          expect((await box(home)).height).toBeGreaterThanOrEqual(48);
          expect(
            await page.evaluate(
              () =>
                document.documentElement.scrollWidth -
                document.documentElement.clientWidth,
            ),
          ).toBeLessThanOrEqual(1);
        }
      } finally {
        await phones.close();
      }
    });
  });
}

for (const viewport of [
  { width: 667, height: 375 },
  { width: 844, height: 390 },
]) {
  test(`landscape names fit both countdowns at ${viewport.width}`, async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const animals =
      viewport.width === 667
        ? ([
            "fox",
            "bear",
            "owl",
            "cat",
            "frog",
            "tiger",
            "panda",
            "rabbit",
            "penguin",
          ] as const)
        : (["rabbit", "penguin"] as const);
    await withPrivateServer(async (url) => {
      for (const [index, animal] of animals.entries()) {
        const other = animals[(index + 1) % animals.length]!;
        const phones = await twoPhones(browser, url, viewport);
        try {
          const host = await createInvite(phones.host.request, animal);
          const guest = await joinInvite(
            phones.guest.request,
            host.code,
            other,
          );
          for (const [context, player] of [
            [phones.host, host],
            [phones.guest, guest],
          ] as const)
            await context.addInitScript(
              ({ gameId, secret }) =>
                localStorage.setItem(
                  `pawnpal.friend.${gameId}`,
                  JSON.stringify({ secret, round: 1, analyses: {} }),
                ),
              player,
            );
          const hostPage = await phones.host.newPage();
          const guestPage = await phones.guest.newPage();
          await Promise.all([
            hostPage.goto(`/play/?game=${host.gameId}`),
            guestPage.goto(`/play/?game=${host.gameId}`),
          ]);
          await expect(hostPage.getByText("Your move!")).toBeVisible();
          await advanceClock(phones.host.request, host.gameId, 155_000);
          for (const [page, name] of [
            [hostPage, other],
            [guestPage, animal],
          ] as const) {
            await expect(page.locator(".pp-friend-clock:visible")).toHaveCount(
              1,
            );
            await checkLandscapeHeader(
              page,
              name[0].toUpperCase() + name.slice(1),
            );
          }
          await move(phones.host.request, host, 1, 0, "e2e4");
          await expect(guestPage.getByText("Your move!")).toBeVisible();
          await advanceClock(phones.host.request, host.gameId, 155_000);
          await expect(
            hostPage.locator(".pp-game__opponent--top .pp-friend-clock"),
          ).toBeVisible();
          await expect(
            guestPage.locator(".pp-friend-own-clock--top"),
          ).toBeVisible();
          for (const [page, name] of [
            [hostPage, other],
            [guestPage, animal],
          ] as const) {
            await checkLandscapeHeader(
              page,
              name[0].toUpperCase() + name.slice(1),
            );
          }
        } finally {
          await phones.close();
        }
      }
    });
  });
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
]) {
  test(`Chinese friend game controls fit ${viewport.width}x${viewport.height}`, async ({
    browser,
  }) => {
    await withPrivateServer(async (url) => {
      const phones = await twoPhones(browser, url, viewport);
      try {
        const host = await createInvite(phones.host.request);
        const guest = await joinInvite(phones.guest.request, host.code);
        for (const [context, player] of [
          [phones.host, host],
          [phones.guest, guest],
        ] as const) {
          await context.addInitScript(({ gameId, secret }) => {
            localStorage.setItem("pawnpal.locale", "zh-Hans");
            localStorage.setItem(
              `pawnpal.friend.${gameId}`,
              JSON.stringify({ secret, round: 1, analyses: {} }),
            );
          }, player);
        }
        const hostPage = await phones.host.newPage();
        const guestPage = await phones.guest.newPage();
        await Promise.all([
          hostPage.goto(`/play/?game=${host.gameId}`),
          guestPage.goto(`/play/?game=${host.gameId}`),
        ]);
        await expect(
          hostPage.getByText("该你走了！", { exact: true }),
        ).toBeVisible();
        await expect(
          guestPage.getByText("狐狸正在思考……", { exact: true }),
        ).toBeVisible();
        for (const page of [hostPage, guestPage]) {
          await expect(page.locator(".pp-friend-strip")).toBeVisible();
          const problems = await page.locator("main").evaluate((main) => {
            const errors: string[] = [];
            for (const element of main.querySelectorAll<HTMLElement>(
              "button, .pp-tile",
            )) {
              if (!element.getClientRects().length) continue;
              if (
                element.scrollWidth > element.clientWidth ||
                element.scrollHeight > element.clientHeight
              )
                errors.push(`overflow: ${element.innerText}`);
              const walker = document.createTreeWalker(
                element,
                NodeFilter.SHOW_TEXT,
              );
              while (walker.nextNode()) {
                const node = walker.currentNode;
                if (!node.textContent?.trim()) continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                for (const rect of range.getClientRects()) {
                  if (rect.width > element.getBoundingClientRect().width - 4)
                    errors.push(`text width: ${element.innerText}`);
                }
              }
            }
            if (document.documentElement.scrollWidth > window.innerWidth)
              errors.push("sideways scroll");
            return errors;
          });
          expect(problems).toEqual([]);
        }
      } finally {
        await phones.close();
      }
    });
  });
}

for (const locale of ["en", "zh-Hans"] as const) {
  for (const viewport of sizes) {
    test(`friend signal fits ${viewport.width}x${viewport.height} in ${locale}`, async ({
      browser,
    }, testInfo) => {
      test.skip(locale === "zh-Hans" && !AVAILABLE_LOCALES.includes("zh-Hans"));
      test.skip(
        testInfo.project.name === "friends-webkit" &&
          ![390, 844].includes(viewport.width),
      );
      await withPrivateServer(async (url) => {
        const context = await browser.newContext({
          baseURL: url,
          viewport,
          locale: locale === "en" ? "en-US" : "zh-CN",
        });
        try {
          const host = await createInvite(context.request);
          const guest = await joinInvite(context.request, host.code);
          await context.addInitScript(
            ({ gameId, secret, locale }) => {
              localStorage.setItem("pawnpal.locale", locale);
              localStorage.setItem(
                `pawnpal.friend.${gameId}`,
                JSON.stringify({ secret, round: 1, analyses: {} }),
              );
            },
            { ...host, locale },
          );
          const page = await context.newPage();
          await page.goto(`/play/?game=${host.gameId}`);
          await expect(page.locator(".pp-board")).toBeVisible();
          for (const clockSide of ["own", "opponent"] as const) {
            if (clockSide === "opponent") {
              await playMove(page, "e2e4");
              await expect
                .poll(
                  async () =>
                    (await gameView(context.request, host)).moves.length,
                )
                .toBe(1);
            }
            await advanceClock(context.request, host.gameId, 151_000);
            await gamePost(context.request, guest, "signal", {
              round: 1,
              link: "live",
              rttMs: 320,
            });
            const opponent = page.locator(".pp-game__opponent:visible");
            const indicator = opponent.locator(".pp-signal");
            await expect(indicator).toHaveAttribute("data-signal", "good");
            const animal = locale === "en" ? "Owl" : zh["library.avatar.owl"]!;
            const name =
              locale === "en"
                ? "Owl's connection is good"
                : zh["friends.signal.good"]!.replace("{animal}", animal);
            const button = indicator.getByRole("button", { name, exact: true });
            const ring = page.locator(".pp-friend-clock__ring:visible");
            const time = page.locator(".pp-friend-clock__time:visible");
            await expect(ring).toBeVisible();
            await expect(time).toBeVisible();
            if (clockSide === "opponent")
              await expect(opponent.locator(".pp-friend-clock")).toBeVisible();
            else
              await expect(
                page.locator(
                  ".pp-friend-own-clock--top:visible, .pp-friend-own-clock--board:visible",
                ),
              ).toBeVisible();
            const indicatorBox = await box(button);
            const parentBox = await box(opponent);
            expect(indicatorBox.width).toBeGreaterThanOrEqual(48);
            expect(indicatorBox.height).toBeGreaterThanOrEqual(48);
            expect(indicatorBox.x).toBeGreaterThanOrEqual(parentBox.x - 1);
            expect(indicatorBox.y).toBeGreaterThanOrEqual(parentBox.y - 1);
            expect(indicatorBox.x + indicatorBox.width).toBeLessThanOrEqual(
              parentBox.x + parentBox.width + 1,
            );
            expect(indicatorBox.y + indicatorBox.height).toBeLessThanOrEqual(
              parentBox.y + parentBox.height + 1,
            );
            for (const item of [
              opponent.locator(".pp-profile-avatar"),
              opponent.locator(".pp-player__name"),
              ring,
              time,
              page.getByRole("button", {
                name: locale === "en" ? "Mute sounds" : zh["game.soundMute"]!,
                exact: true,
              }),
            ])
              expect(separated(indicatorBox, await box(item))).toBe(true);
            await button.click();
            const label = indicator.locator(".pp-signal__label");
            await expect(label).toHaveText(
              locale === "en" ? "320 ms" : "320 毫秒",
            );
            const geometry = await label.evaluate((element) => {
              const rect = element.getBoundingClientRect();
              const clips: string[] = [];
              for (
                let parent = element.parentElement;
                parent;
                parent = parent.parentElement
              ) {
                const style = getComputedStyle(parent);
                const bounds = parent.getBoundingClientRect();
                if (
                  /(hidden|clip|auto|scroll)/.test(style.overflowX) &&
                  (rect.left < bounds.left - 1 || rect.right > bounds.right + 1)
                )
                  clips.push("horizontal");
                if (
                  /(hidden|clip|auto|scroll)/.test(style.overflowY) &&
                  (rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1)
                )
                  clips.push("vertical");
              }
              return {
                left: rect.left,
                top: rect.top,
                right: rect.right,
                bottom: rect.bottom,
                width: window.innerWidth,
                height: window.innerHeight,
                clips,
              };
            });
            expect(geometry.left).toBeGreaterThanOrEqual(0);
            expect(geometry.top).toBeGreaterThanOrEqual(0);
            expect(geometry.right).toBeLessThanOrEqual(geometry.width);
            expect(geometry.bottom).toBeLessThanOrEqual(geometry.height);
            expect(geometry.clips).toEqual([]);
            expect(
              await page.evaluate(
                () =>
                  document.documentElement.scrollWidth -
                  document.documentElement.clientWidth,
              ),
            ).toBeLessThanOrEqual(1);
            await button.click();
          }
        } finally {
          await context.close();
        }
      });
    });
  }
}
