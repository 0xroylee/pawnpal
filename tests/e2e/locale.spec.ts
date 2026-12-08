import { expect, test, type Page } from "@playwright/test";

async function expectEnglishPicker(page: Page) {
  await expect(
    page.getByRole("heading", { name: "Who's playing?" }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page).toHaveTitle("Pawnpal");
  await expect(page.getByRole("group", { name: "Language" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "中文", exact: true }),
  ).toHaveCount(0);
}

test.describe("locale gate", () => {
  test.use({ locale: "zh-CN" });

  test("opens the player picker in English for a Chinese browser", async ({
    page,
  }) => {
    await page.goto("/");
    await expectEnglishPicker(page);
  });

  test("ignores a stored Chinese locale while it is unavailable", async ({
    page,
  }) => {
    await page.addInitScript(() =>
      localStorage.setItem("pawnpal.locale", "zh-Hans"),
    );
    await page.goto("/");
    await expectEnglishPicker(page);
  });

  test("opens the player picker when the storage getter throws", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new Error("Storage unavailable");
        },
      });
    });
    await page.goto("/");
    await expectEnglishPicker(page);
  });
});
