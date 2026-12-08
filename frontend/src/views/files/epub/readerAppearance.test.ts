import { afterEach, describe, expect, it } from "vitest";
import {
  chapterFontStyles,
  chapterStyles,
  pageContainerMaxWidth,
  readReaderAppearance,
  resolvePalette,
  saveReaderAppearance,
  setChapterStyles,
  spreadModeForLayout,
} from "./readerAppearance.ts";

const defaults = {
  theme: "app",
  font: "publisher",
  size: 100,
  lineSpacing: "comfortable",
  pageLayout: "auto",
} as const;

const sepiaSingle = {
  theme: "sepia",
  font: "literata",
  size: 150,
  lineSpacing: "relaxed",
  pageLayout: "single",
} as const;

afterEach(() => localStorage.clear());

describe("EPUB reader appearance", () => {
  it("persists supported settings and ignores unknown ones", () => {
    expect(readReaderAppearance()).toEqual(defaults);
    saveReaderAppearance(sepiaSingle);
    expect(readReaderAppearance()).toEqual(sepiaSingle);
    localStorage.setItem(
      "filebrowser.epubAppearance",
      '{"font":"not-a-font","size":900,"theme":"dark","lineSpacing":"huge","pageLayout":"triple"}',
    );
    expect(readReaderAppearance()).toEqual({ ...defaults, theme: "dark" });
    localStorage.setItem("filebrowser.epubAppearance", "broken");
    expect(readReaderAppearance()).toEqual(defaults);
  });

  it("follows the app only when selected and leaves fixed-layout art alone", () => {
    expect(chapterStyles(defaults, true, false)).toContain("#191a1d");
    expect(chapterStyles(defaults, false, false)).toContain("#faf8f2");
    expect(chapterStyles(sepiaSingle, true, false)).toContain("#f3e7d1");
    expect(chapterStyles(sepiaSingle, true, false)).toContain('"Literata Variable"');
    expect(chapterStyles(sepiaSingle, false, false)).toContain("font-size: 150%");
    expect(chapterStyles(sepiaSingle, false, false)).toContain("line-height: 1.88");
    expect(chapterStyles(sepiaSingle, true, true)).toBe("");
    expect(resolvePalette("app", true).background).toBe("#191a1d");
    expect(resolvePalette("sepia", true).background).toBe("#f3e7d1");
  });

  it("separates font-face CSS from theme CSS to avoid font flashes on theme tweaks", () => {
    expect(chapterFontStyles("publisher", false)).toBe("");
    expect(chapterFontStyles("literata", true)).toBe("");
    expect(typeof chapterFontStyles("literata", false)).toBe("string");
    expect(chapterStyles(sepiaSingle, false, false)).not.toContain("@font-face");

    const doc = document.implementation.createHTMLDocument();
    setChapterStyles(doc, "body { color: red; }", "@font-face { font-family: Test; }");
    const fontSheet = doc.head.querySelector('style[data-epub-reader="fonts"]');
    const themeSheet = doc.head.querySelector('style[data-epub-reader="theme"]');
    expect(fontSheet?.textContent).toContain("@font-face");
    expect(themeSheet?.textContent).toContain("red");

    // Updating theme CSS preserves the exact same font <style> node untouched.
    setChapterStyles(doc, "body { color: blue; }", "@font-face { font-family: Test; }");
    expect(doc.head.querySelector('style[data-epub-reader="fonts"]')).toBe(fontSheet);
    expect(doc.head.querySelector('style[data-epub-reader="theme"]')?.textContent).toContain("blue");

    // Switching back to publisher font removes the font <style> element.
    setChapterStyles(doc, "body { color: green; }", "");
    expect(doc.head.querySelector('style[data-epub-reader="fonts"]')).toBeNull();
    expect(doc.head.querySelectorAll("style")).toHaveLength(1);
  });

  it("updates a single stylesheet per chapter when font CSS is omitted", () => {
    const first = document.implementation.createHTMLDocument();
    const second = document.implementation.createHTMLDocument();
    setChapterStyles(first, "body { color: red; }");
    setChapterStyles(first, "body { color: blue; }");
    setChapterStyles(second, "body { color: green; }");
    expect(first.head.querySelectorAll("style")).toHaveLength(1);
    expect(first.head.querySelector("style")?.textContent).toContain("blue");
    expect(second.head.querySelector("style")?.textContent).toContain("green");
  });

  it("computes spread mode and comfortable reading measure for single-page vs auto layout", () => {
    expect(spreadModeForLayout("single")).toBe("none");
    expect(spreadModeForLayout("auto")).toBe("auto");

    expect(pageContainerMaxWidth({ pageLayout: "single", size: 100 }, false)).toBe("720px");
    expect(pageContainerMaxWidth({ pageLayout: "single", size: 150 }, false)).toBe("864px");
    expect(pageContainerMaxWidth({ pageLayout: "single", size: 200 }, false)).toBe("980px");
    expect(pageContainerMaxWidth({ pageLayout: "auto", size: 100 }, false)).toBe("1440px");
    expect(pageContainerMaxWidth({ pageLayout: "single", size: 100 }, true)).toBe("100%");
  });
});
