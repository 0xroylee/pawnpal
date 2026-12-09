import { readFileSync } from "node:fs";
import { expect, test, type Request } from "@playwright/test";
import { loadDetectorFixture, recordingFor } from "../replay.js";
import { recordedAnalysis, reviewLines } from "../coach-review-support.js";
import { playMove } from "../helpers.js";
import {
  advanceClock,
  createInvite,
  gameView,
  joinInvite,
  move,
  resign,
  twoPhones,
  withPrivateServer,
} from "./helpers.js";

test("accepted moves are privately graded on the moving phone", async ({
  browser,
}) => {
  test.setTimeout(90000);
  await withPrivateServer(async (url) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
    const requests: Request[] = [];
    phones.host.on("request", (request) => requests.push(request));
    phones.guest.on("request", (request) => requests.push(request));
    try {
      const host = await createInvite(phones.host.request);
      const guest = await joinInvite(phones.guest.request, host.code);
      for (const [context, player] of [
        [phones.host, host],
        [phones.guest, guest],
      ] as const)
        await context.addInitScript(({ gameId, secret }) => {
          const key = `pawnpal.friend.${gameId}`;
          if (!localStorage.getItem(key))
            localStorage.setItem(
              key,
              JSON.stringify({ secret, round: 1, analyses: {} }),
            );
          localStorage.setItem("pawnpal.voiceOn", "true");
          const reader = {
            getVoices: () => [{ lang: "en-US", localService: true }],
            addEventListener: () => {},
            removeEventListener: () => {},
            cancel: () => {},
            speak: () =>
              sessionStorage.setItem(
                "spoken",
                String(Number(sessionStorage.getItem("spoken") ?? 0) + 1),
              ),
          };
          Object.defineProperty(window, "speechSynthesis", {
            configurable: true,
            value: reader,
          });
          Object.defineProperty(window, "SpeechSynthesisUtterance", {
            configurable: true,
            value: class {
              constructor(public text: string) {}
            },
          });
        }, player);
      const hostPage = await phones.host.newPage();
      const guestPage = await phones.guest.newPage();
      const errors: string[] = [];
      for (const page of [hostPage, guestPage])
        page.on("pageerror", (error) => errors.push(error.message));
      await Promise.all([
        hostPage.goto(`/play/?game=${host.gameId}`),
        guestPage.goto(`/play/?game=${host.gameId}`),
      ]);
      await expect(hostPage.getByText("Your move!")).toBeVisible();
      for (const [page, uci, ply] of [
        [hostPage, "e2e4", 1],
        [guestPage, "g7g6", 2],
        [hostPage, "d1h5", 3],
      ] as const) {
        await expect(page.getByText("Your move!")).toBeVisible();
        await playMove(page, uci);
        await expect
          .poll(
            async () =>
              (await gameView(phones.host.request, host)).moves.length,
          )
          .toBe(ply);
      }
      const read = () =>
        hostPage.evaluate(
          (id) =>
            JSON.parse(localStorage.getItem(`pawnpal.friend.${id}`) ?? "null"),
          host.gameId,
        );
      await expect
        .poll(async () => (await read())?.analyses?.["1"]?.["3"]?.grade, {
          timeout: 30000,
        })
        .toBe("blunder");
      const stored = await read();
      expect(stored.analyses["1"]["1"].grade).toBeTruthy();
      expect(stored.analyses["1"]["3"].grade).toBeTruthy();
      expect(stored.analyses["1"]["2"]).toBeUndefined();
      expect(stored.analyses["1"]["4"]).toBeUndefined();
      await expect(hostPage.locator(".pp-coach-bubble")).toHaveCount(0);
      await hostPage.reload();
      await expect(hostPage.getByText("Owl is thinking...")).toBeVisible();
      await expect
        .poll(async () => (await read())?.analyses?.["1"]?.["3"]?.grade)
        .toBe("blunder");
      await expect
        .poll(
          async () =>
            guestPage.evaluate(
              (id) =>
                JSON.parse(
                  localStorage.getItem(`pawnpal.friend.${id}`) ?? "null",
                )?.analyses?.["1"]?.["2"]?.grade,
              host.gameId,
            ),
          { timeout: 30000 },
        )
        .toBeTruthy();
      await guestPage
        .getByRole("button", { name: "Give up", exact: true })
        .click();
      await guestPage.getByRole("button", { name: "Yes, give up" }).click();
      await expect(
        hostPage.getByRole("heading", { name: "Owl gave up" }),
      ).toBeVisible();
      for (const page of [hostPage, guestPage]) {
        await page
          .getByRole("button", { name: "See your moves with Pip" })
          .click();
        await expect(
          page.getByRole("heading", {
            name: "Game review",
            exact: true,
            level: 1,
          }),
        ).toBeVisible();
        await expect(page.locator(".pp-stars")).toHaveCount(0);
      }
      await expect(hostPage.getByText("Blunders · 1")).toBeVisible();
      await hostPage.getByRole("button", { name: "See whole game" }).click();
      await expect(hostPage.locator(".pp-review__timeline")).toContainText(
        "Qh5",
      );
      await expect(hostPage.locator(".pp-review__timeline")).toContainText(
        "Big oops",
      );
      await expect(hostPage.locator(".pp-review__timeline")).not.toContainText(
        "g6",
      );
      await guestPage.getByRole("button", { name: "See whole game" }).click();
      await expect(guestPage.locator(".pp-review__timeline")).toContainText(
        "g6",
      );
      await expect(guestPage.locator(".pp-review__timeline")).not.toContainText(
        "Qh5",
      );
      await expect(guestPage.locator(".pp-review__timeline")).not.toContainText(
        "e4",
      );
      for (const page of [hostPage, guestPage]) {
        expect(
          await page.evaluate(() => sessionStorage.getItem("spoken")),
        ).toBeNull();
        await page.getByRole("button", { name: "Done" }).click();
        await expect(
          page.getByRole("button", { name: "See your moves with Pip" }),
        ).toBeVisible();
      }
      expect(errors).toEqual([]);
      for (const request of requests) {
        const body = request.postData();
        if (body)
          expect(body).not.toMatch(/grade|\bcp\b|\bpv\b|analysis|name/i);
      }
    } finally {
      await phones.close();
    }
  });
});

test("missing grades are shown as ungraded rather than a clean game", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
    try {
      const host = await createInvite(phones.host.request);
      await joinInvite(phones.guest.request, host.code);
      await move(phones.host.request, host, 1, 0, "e2e4");
      await resign(phones.host.request, host, 1);
      await phones.host.addInitScript(
        ({ gameId, secret }) =>
          localStorage.setItem(
            `pawnpal.friend.${gameId}`,
            JSON.stringify({
              secret,
              round: 1,
              analyses: { "1": { "1": null } },
            }),
          ),
        host,
      );
      const page = await phones.host.newPage();
      await page.goto(`/play/?game=${host.gameId}`);
      await page
        .getByRole("button", { name: "See your moves with Pip" })
        .click();
      await expect(page.getByText("No grade")).toBeVisible();
      await expect(
        page.getByText("Nice work! You played a clean game."),
      ).toHaveCount(0);
      await page.getByRole("button", { name: "Home" }).click();
      await expect(
        page.getByRole("heading", { name: "Let's play chess!" }),
      ).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(
            (id) => localStorage.getItem(`pawnpal.friend.${id}`),
            host.gameId,
          ),
        )
        .toBeNull();
    } finally {
      await phones.close();
    }
  });
});

test("a rematch closes an open review and keeps each round's analyses separate", async ({
  browser,
}) => {
  await withPrivateServer(async (url) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
    try {
      const host = await createInvite(phones.host.request);
      const guest = await joinInvite(phones.guest.request, host.code);
      await move(phones.host.request, host, 1, 0, "e2e4");
      await resign(phones.host.request, host, 1);
      for (const [context, player] of [
        [phones.host, host],
        [phones.guest, guest],
      ] as const)
        await context.addInitScript(({ gameId, secret }) => {
          const key = `pawnpal.friend.${gameId}`;
          if (!localStorage.getItem(key))
            localStorage.setItem(
              key,
              JSON.stringify({
                secret,
                round: 1,
                analyses: { "1": { "1": null } },
              }),
            );
        }, player);
      const page = await phones.host.newPage();
      const guestPage = await phones.guest.newPage();
      await Promise.all([
        page.goto(`/play/?game=${host.gameId}`),
        guestPage.goto(`/play/?game=${host.gameId}`),
      ]);
      await page.getByRole("button", { name: "Play again" }).click();
      await expect(page.getByText("Waiting for Owl...")).toBeVisible();
      await page
        .getByRole("button", { name: "See your moves with Pip" })
        .click();
      await expect(page.locator(".pp-review__timeline")).toContainText("e4");
      await expect(
        guestPage.getByText("Fox wants to play again!"),
      ).toBeVisible();
      await guestPage.getByRole("button", { name: "Play again" }).click();
      await expect(page.getByText("Owl is thinking...")).toBeVisible();
      await expect(page.locator(".pp-review__timeline")).toHaveCount(0);
      await expect(guestPage.getByText("Your move!")).toBeVisible();
      const second = await gameView(phones.host.request, host);
      expect(second).toMatchObject({
        round: 2,
        you: "b",
        turn: "w",
        moves: [],
        status: "playing",
      });
      expect(second.deadlineAt).toBeGreaterThan(second.serverTime);
      const read = () =>
        page.evaluate(
          (id) =>
            JSON.parse(localStorage.getItem(`pawnpal.friend.${id}`) ?? "null"),
          host.gameId,
        );
      await expect.poll(async () => (await read())?.round).toBe(2);
      expect((await read()).analyses["1"]).toEqual({ "1": null });
      await playMove(guestPage, "d2d4");
      await expect(page.getByText("Your move!")).toBeVisible();
      await playMove(page, "c7c5");
      await expect
        .poll(
          async () => (await gameView(phones.host.request, host)).moves.length,
        )
        .toBe(2);
      await guestPage
        .getByRole("button", { name: "Give up", exact: true })
        .click();
      await guestPage.getByRole("button", { name: "Yes, give up" }).click();
      await page
        .getByRole("button", { name: "See your moves with Pip" })
        .click();
      await page.getByRole("button", { name: "See whole game" }).click();
      await expect(page.locator(".pp-review__timeline")).toContainText("c5");
      await expect(page.locator(".pp-review__timeline")).not.toContainText(
        "e4",
      );
      await expect(page.locator(".pp-review__timeline")).not.toContainText(
        "d4",
      );
      expect((await read()).analyses["1"]).toEqual({ "1": null });
    } finally {
      await phones.close();
    }
  });
});

for (const ending of ["timeout", "resign"] as const) {
  test(`both private reviews show the ${ending} outcome`, async ({
    browser,
  }) => {
    await withPrivateServer(async (url) => {
      const phones = await twoPhones(browser, url, { width: 390, height: 844 });
      try {
        const host = await createInvite(phones.host.request);
        const guest = await joinInvite(phones.guest.request, host.code);
        if (ending === "timeout") {
          await advanceClock(phones.host.request, host.gameId, 183_000);
          await gameView(phones.host.request, host);
        } else await resign(phones.host.request, host, 1);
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
        for (const [page, heading, line] of [
          [
            hostPage,
            ending === "timeout" ? "Time ran out for you" : "You gave up",
            "Owl wins this game. Good playing, both of you!",
          ],
          [
            guestPage,
            ending === "timeout" ? "Time ran out for Fox" : "Fox gave up",
            "You win this game. Good playing, both of you!",
          ],
        ] as const) {
          await expect(
            page.getByRole("heading", { name: heading, level: 1 }),
          ).toBeVisible();
          await expect(page.getByText(line, { exact: true })).toBeVisible();
          await page
            .getByRole("button", { name: "See your moves with Pip" })
            .click();
          const summary = page.locator(".pp-review__summary");
          await expect(
            summary.getByRole("heading", { name: heading, level: 2 }),
          ).toBeVisible();
          await expect(summary.getByText(line, { exact: true })).toBeVisible();
        }
      } finally {
        await phones.close();
      }
    });
  });
}

test("friend review keeps recorded choices stable and private", async ({
  browser,
}) => {
  const fixture = JSON.parse(
    readFileSync(
      new URL(
        "../../fixtures/coach/chooser-friend-review.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ) as { moves: string[]; fixtureIds: string[] };
  const positions = fixture.fixtureIds.flatMap(
    (id) => recordingFor(loadDetectorFixture(id)).positions,
  );
  const analyses = [0, 1, 2].map((index) => {
    const before = positions[index * 2]!;
    const after = positions[index * 2 + 1]!;
    return recordedAnalysis(
      before.fen,
      fixture.moves[index * 2]!,
      "w",
      index * 2 + 1,
      before.lines,
      after.lines,
    );
  });
  expect(analyses.slice(1).map((analysis) => analysis.grade)).toEqual([
    "blunder",
    "blunder",
  ]);
  const first = reviewLines(analyses[1]!, "w");
  const second = reviewLines(analyses[2]!, "w");
  expect(first.explain.key).toBe("coach.hanging-piece.explain.4");
  expect(second.explain.key).toBe("coach.hanging-piece.explain.2");
  await withPrivateServer(async (url) => {
    const phones = await twoPhones(browser, url, { width: 390, height: 844 });
    const requests: Request[] = [];
    phones.host.on("request", (request) => requests.push(request));
    phones.guest.on("request", (request) => requests.push(request));
    try {
      const host = await createInvite(phones.host.request);
      const guest = await joinInvite(phones.guest.request, host.code);
      for (const [index, uci] of fixture.moves.entries()) {
        await move(
          index % 2 === 0 ? phones.host.request : phones.guest.request,
          index % 2 === 0 ? host : guest,
          1,
          index,
          uci,
        );
      }
      await resign(phones.guest.request, guest, 1);
      await phones.host.addInitScript(
        ({ gameId, secret, records }) => {
          localStorage.setItem(
            `pawnpal.friend.${gameId}`,
            JSON.stringify({ secret, round: 1, analyses: { "1": records } }),
          );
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
        },
        {
          ...host,
          records: Object.fromEntries(
            analyses.map((analysis) => [analysis.ply, analysis]),
          ),
        },
      );
      const page = await phones.host.newPage();
      await page.goto(`/play/?game=${host.gameId}`);
      await page
        .getByRole("button", { name: "See your moves with Pip" })
        .click();
      const bubble = page.getByTestId("coach-text");
      await expect(bubble).toHaveText(first.text);
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await expect(bubble).toHaveText(second.text);
      await page.getByRole("button", { name: "Previous", exact: true }).click();
      await expect(bubble).toHaveText(first.text);
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await expect(bubble).toHaveText(second.text);
      expect(
        await page.evaluate(() => sessionStorage.getItem("spoken")),
      ).toBeNull();
      for (const request of requests) {
        const url = decodeURIComponent(request.url());
        expect(url).not.toContain(first.text);
        expect(url).not.toContain(second.text);
        expect(new URL(url).search).not.toMatch(
          /grade|\bcp\b|\bpv\b|analysis/i,
        );
        const body = request.postData();
        if (body) {
          expect(body).not.toMatch(/grade|\bcp\b|\bpv\b|analysis|name/i);
          expect(body).not.toContain(first.text);
          expect(body).not.toContain(second.text);
        }
      }
    } finally {
      await phones.close();
    }
  });
});
