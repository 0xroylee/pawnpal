import { expect, type Page } from "@playwright/test";

export async function holdVoices(page: Page, atLoad: boolean) {
  await page.addInitScript((atLoad) => {
    const voiceWindow = window as unknown as {
      __voiceListeners: Set<() => void>;
      __releaseVoices: () => void;
    };
    let voices: { lang: string; localService: boolean }[] = [];
    voiceWindow.__voiceListeners = new Set();
    voiceWindow.__releaseVoices = () => {
      voices = [{ lang: "en-US", localService: true }];
      for (const listener of voiceWindow.__voiceListeners) listener();
    };
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      value: class {
        constructor(readonly text: string) {}
      },
    });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        getVoices: () => voices,
        cancel() {},
        speak() {},
        addEventListener(type: string, listener: () => void) {
          if (type === "voiceschanged")
            voiceWindow.__voiceListeners.add(listener);
        },
        removeEventListener(type: string, listener: () => void) {
          if (type === "voiceschanged")
            voiceWindow.__voiceListeners.delete(listener);
        },
      },
    });
    if (atLoad) voiceWindow.__releaseVoices();
  }, atLoad);

  return async () => {
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as unknown as { __voiceListeners: Set<() => void> })
              .__voiceListeners.size,
        ),
      )
      .toBeGreaterThan(0);
    await page.evaluate(() =>
      (window as unknown as { __releaseVoices: () => void }).__releaseVoices(),
    );
    await expect(page.locator(".pp-bubble__voice")).toBeVisible();
  };
}

export async function expectStableReviewVoice(
  page: Page,
  release: () => Promise<void>,
) {
  await expect(page.locator(".pp-bubble__voice")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  const boxes = () =>
    page.locator(".pp-review").evaluate((review) => {
      const box = (selector: string) => {
        const element = review.querySelector(selector)!;
        const r = element.getBoundingClientRect();
        return {
          x: r.x + scrollX,
          y: r.y + scrollY,
          width: r.width,
          height: r.height,
        };
      };
      return {
        previous: box("nav button:first-child"),
        next: box("nav button:last-child"),
        text: box(".pp-bubble__text"),
      };
    });
  const before = await boxes();
  await release();
  const after = await boxes();
  for (const key of ["previous", "next", "text"] as const) {
    for (const dimension of ["x", "y", "width", "height"] as const)
      expect(
        Math.abs(after[key][dimension] - before[key][dimension]),
      ).toBeLessThanOrEqual(0.5);
  }
  const text = page.locator(".pp-bubble__text");
  expect(
    await text.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThanOrEqual(1);
  const voice = await page.locator(".pp-bubble__voice").boundingBox();
  expect(voice!.x).toBeGreaterThanOrEqual(
    after.text.x + after.text.width - 52 - 1,
  );
  await expect(page.locator(".pp-review nav button").last()).toBeEnabled();
}
