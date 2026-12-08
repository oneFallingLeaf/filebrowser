import type { NavItem } from "@likecoin/epub-ts";
import { describe, expect, it } from "vitest";
import {
  findActiveTocEntry,
  findTocLabel,
  flattenToc,
  normalizeHref,
  resolveTocTarget,
} from "./tocNavigation.ts";

describe("normalizeHref", () => {
  it("strips fragments, decodes URI components, resolves dot segments, and removes leading slashes", () => {
    expect(normalizeHref("/OEBPS/Text/../Text/Chapter%201.xhtml#sec-2")).toBe(
      "OEBPS/Text/Chapter 1.xhtml",
    );
    expect(normalizeHref("ch1.xhtml#top")).toBe("ch1.xhtml");
    expect(normalizeHref("")).toBe("");
  });
});

describe("flattenToc", () => {
  it("flattens nested nav items with depth, cleans whitespace, and guarantees unique ids", () => {
    const raw: NavItem[] = [
      {
        id: "part-1",
        label: "  Part   One \n",
        href: "Text/part1.xhtml",
        subitems: [
          { id: "part-1", label: "Chapter 1", href: "Text/ch1.xhtml" },
          {
            id: "",
            label: "Chapter 2",
            href: "Text/ch2.xhtml#start",
            subitems: [{ id: "sec-2-1", label: "Section 2.1", href: "Text/ch2.xhtml#sec1" }],
          },
        ],
      },
      { id: "empty-label", label: "   ", href: "Text/blank.xhtml" },
      { id: "group-header", label: "Appendix", href: "" },
    ];

    const entries = flattenToc(raw);
    expect(entries).toEqual([
      { id: "part-1", label: "Part One", href: "Text/part1.xhtml", depth: 0 },
      { id: "part-1-1", label: "Chapter 1", href: "Text/ch1.xhtml", depth: 1 },
      { id: "toc-2", label: "Chapter 2", href: "Text/ch2.xhtml#start", depth: 1 },
      { id: "sec-2-1", label: "Section 2.1", href: "Text/ch2.xhtml#sec1", depth: 2 },
      { id: "group-header", label: "Appendix", href: "", depth: 0 },
    ]);
  });
});

describe("findActiveTocEntry & findTocLabel", () => {
  const entries = flattenToc([
    { id: "ch1", label: "Chapter 1", href: "Text/ch1.xhtml" },
    { id: "ch2a", label: "Chapter 2", href: "Text/ch2.xhtml#part-a" },
    { id: "ch2b", label: "Chapter 2.1", href: "Text/ch2.xhtml#part-b" },
    { id: "ch3", label: "Chapter 3", href: "OEBPS/Text/ch3.xhtml" },
  ]);

  it("matches exact and path-suffix hrefs", () => {
    expect(findActiveTocEntry(entries, "Text/ch1.xhtml")?.id).toBe("ch1");
    expect(findActiveTocEntry(entries, "OEBPS/Text/ch1.xhtml")?.id).toBe("ch1");
    expect(findTocLabel(entries, "Text/ch3.xhtml")).toBe("Chapter 3");
  });

  it("keeps preferred entry when multiple TOC entries point into the same file via fragments", () => {
    expect(findActiveTocEntry(entries, "Text/ch2.xhtml", "ch2b")?.id).toBe("ch2b");
    // Once the reader moves to another file, preferredId no longer matches and falls back cleanly.
    expect(findActiveTocEntry(entries, "Text/ch1.xhtml", "ch2b")?.id).toBe("ch1");
  });
});

describe("resolveTocTarget", () => {
  it("resolves TOC hrefs relative to a nested navPath and preserves fragments", () => {
    const spine = ["Text/ch1.xhtml", "Text/Chapter 2.xhtml"];
    expect(resolveTocTarget("../Text/ch1.xhtml#heading", spine, "Navigation/nav.xhtml")).toBe(
      "Text/ch1.xhtml#heading",
    );
    expect(resolveTocTarget("Chapter%202.xhtml#s1", spine, "Text/nav.xhtml")).toBe(
      "Text/Chapter 2.xhtml#s1",
    );
  });

  it("matches spine hrefs even when directory prefixes differ", () => {
    const spine = ["OEBPS/Text/ch1.xhtml"];
    expect(resolveTocTarget("Text/ch1.xhtml#intro", spine)).toBe("OEBPS/Text/ch1.xhtml#intro");
  });
});
