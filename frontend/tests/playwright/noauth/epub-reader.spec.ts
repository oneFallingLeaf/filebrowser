import { readFile } from "node:fs/promises";
import { expect, test } from "../test-setup.ts";

const bookName = "epub-reader-pagination-test.epub";
const params = { source: "exclude", path: `/${bookName}` };
const resources = "/files/api/resources";

test.use({ viewport: { width: 1170, height: 650 } });

test.beforeEach(async ({ page }) => {
  const response = await page.request.post(resources, {
    params: { ...params, override: "true" },
    data: await readFile(new URL("../fixtures/pagination.epub", import.meta.url)),
  });
  await expect(response).toBeOK();
  await page.addInitScript(() => {
    localStorage.setItem("filebrowser.epubAppearance", JSON.stringify({
      pageLayout: "single",
      size: 200,
      font: "literata",
    }));
  });
});

test.afterEach(async ({ page }) => {
  const response = await page.request.delete(resources, { params });
  if (response.status() !== 404) await expect(response).toBeOK();
});

test("previous crosses a drifted chapter boundary and restores the last page", async ({ page }) => {
  await page.goto(`/files/files/exclude/${bookName}`);
  const chapter = page.frameLocator(".epub-pages iframe").locator("h1");
  const counter = page.locator(".epub-toolbar .page-counter");
  const stage = page.locator(".epub-pages > .epub-container");
  await expect(chapter).toHaveText("Chapter One");
  await page.getByRole("button", { name: "Table of contents" }).click();
  await page.getByRole("button", { name: "Chapter Two" }).click();
  await expect(chapter).toHaveText("Chapter Two");
  await expect(counter).toHaveText(/^1 \/ (?:[2-9]|[1-9]\d+)$/);

  // A fractional scroll (e.g. after reflow or focus) must not use up a key press.
  await stage.evaluate((element) => { element.scrollLeft = 1; });
  await page.keyboard.press("ArrowLeft");
  await expect(chapter).toHaveText("Chapter One");
  await expect(counter).toHaveText(/^(\d+) \/ \1$/);

  // The toolbar should follow the same path, not jump to the start of chapter one.
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Previous page" }).click();
  await expect(counter).not.toHaveText(/^(\d+) \/ \1$/);
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(counter).toHaveText(/^(\d+) \/ \1$/);
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(chapter).toHaveText("Chapter Two");

  await expect(page).toHaveURL(/#epubcfi=epubcfi\(%2F6%2F4!/);
  await page.reload();
  await expect(chapter).toHaveText("Chapter Two");
});

test("quick page turns and resize preserve the reading position", async ({ page }) => {
  // An invalid bookmark must stay recoverable, including on subsequent page turns.
  await page.goto(`/files/files/exclude/${bookName}#epubcfi=epubcfi(%2F6%2F999!%2F4%2F2)`);
  const counter = page.locator(".epub-toolbar .page-counter");
  const stage = page.locator(".epub-pages > .epub-container");
  await expect(counter).toHaveText(/^1 \/ /);

  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(counter).toHaveText(/^4 \/ /);

  const originalWidth = await stage.evaluate((element) => element.clientWidth);
  await page.setViewportSize({ width: 820, height: 670 });
  await expect.poll(() => stage.evaluate((element) => element.clientWidth)).toBeLessThan(originalWidth);
  await expect.poll(() => stage.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  await expect(counter).not.toHaveText(/^1 \/ /);
});
