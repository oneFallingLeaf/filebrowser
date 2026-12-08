import { afterEach, describe, expect, it } from "vitest";
import { chapterStyles, readReaderAppearance, saveReaderAppearance, setChapterStyles } from "./readerAppearance";

const defaults = { theme: "app", font: "publisher", size: 100 } as const;
const sepia = { theme: "sepia", font: "literata", size: 150 } as const;

afterEach(() => localStorage.clear());

describe("EPUB reader appearance", () => {
  it("persists supported settings and ignores unknown ones", () => {
    expect(readReaderAppearance()).toEqual(defaults);
    saveReaderAppearance(sepia);
    expect(readReaderAppearance()).toEqual(sepia);
    localStorage.setItem("filebrowser.epubAppearance", '{"font":"not-a-font","size":900,"theme":"dark"}');
    expect(readReaderAppearance()).toEqual({ ...defaults, theme: "dark" });
    localStorage.setItem("filebrowser.epubAppearance", "broken");
    expect(readReaderAppearance()).toEqual(defaults);
  });

  it("follows the app only when selected and leaves fixed-layout art alone", () => {
    expect(chapterStyles(defaults, true, false)).toContain("#191a1d");
    expect(chapterStyles(defaults, false, false)).toContain("#faf8f2");
    expect(chapterStyles(sepia, true, false)).toContain("#f2e5ce");
    expect(chapterStyles(sepia, true, false)).toContain('"Literata Variable"');
    expect(chapterStyles(sepia, false, false)).toContain("font-size: 150%");
    expect(chapterStyles(sepia, true, true)).toBe("");
  });

  it("updates a single stylesheet per chapter when preferences change", () => {
    const first = document.implementation.createHTMLDocument();
    const second = document.implementation.createHTMLDocument();
    setChapterStyles(first, "body { color: red; }");
    setChapterStyles(first, "body { color: blue; }");
    setChapterStyles(second, "body { color: green; }");
    expect(first.head.querySelectorAll("style")).toHaveLength(1);
    expect(first.head.querySelector("style")?.textContent).toContain("blue");
    expect(second.head.querySelector("style")?.textContent).toContain("green");
  });
});
