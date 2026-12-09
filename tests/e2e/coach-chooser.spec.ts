import { expect, test } from "@playwright/test";
import {
  chooserSequence,
  liveKidChooserSequence,
} from "./coach-chooser-support.js";

test("repeats three hint choices in two fresh games", async ({
  browser,
}, testInfo) => {
  const lines: string[][] = [];
  for (let run = 0; run < 2; run++) {
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      locale: "en-US",
    });
    try {
      lines.push(await chooserSequence(await context.newPage()));
    } finally {
      await context.close();
    }
  }
  expect(lines[0]).toEqual(lines[1]);
  expect(lines[0]).toHaveLength(3);
});

test("kid moves retain two chooser picks across plies 1, 5 and 7", async ({
  browser,
}, testInfo) => {
  const lines: string[][] = [];
  for (let run = 0; run < 2; run++) {
    const context = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      locale: "en-US",
    });
    try {
      lines.push(await liveKidChooserSequence(await context.newPage()));
    } finally {
      await context.close();
    }
  }
  expect(lines[0]).toHaveLength(3);
  expect(lines[0]).toEqual(lines[1]);
});
