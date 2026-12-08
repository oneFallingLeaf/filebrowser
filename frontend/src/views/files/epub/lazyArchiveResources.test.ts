import { afterEach, describe, expect, it, vi } from "vitest";
import { LazyArchiveResources, resolveArchivePath, type EpubArchiveLike } from "./lazyArchiveResources.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("resolveArchivePath", () => {
  it("resolves relative paths against chapter URLs and preserves hashes", () => {
    expect(resolveArchivePath("/OEBPS/Text/ch1.xhtml", "../Images/cover.jpg")).toEqual({
      path: "/OEBPS/Images/cover.jpg",
      hash: "",
    });
    expect(resolveArchivePath("/OEBPS/Styles/main.css", "../Fonts/Book Font.woff2#subset")).toEqual({
      path: "/OEBPS/Fonts/Book%20Font.woff2",
      hash: "#subset",
    });
    expect(resolveArchivePath("ch1.xhtml", "fig1.png")).toEqual({
      path: "/fig1.png",
      hash: "",
    });
  });

  it("ignores external, data, blob, and fragment-only references", () => {
    expect(resolveArchivePath("/OEBPS/ch1.xhtml", "#footnote-1")).toBeNull();
    expect(resolveArchivePath("/OEBPS/ch1.xhtml", "https://example.com/a.png")).toBeNull();
    expect(resolveArchivePath("/OEBPS/ch1.xhtml", "data:image/png;base64,AAA")).toBeNull();
    expect(resolveArchivePath("/OEBPS/ch1.xhtml", "blob:https://app.local/123")).toBeNull();
    expect(resolveArchivePath("/OEBPS/ch1.xhtml", "//cdn.example.com/a.css")).toBeNull();
  });
});

describe("LazyArchiveResources", () => {
  it("extracts only referenced chapter assets and caches shared stylesheets across chapters", async () => {
    let blobCounter = 0;
    const blobText = new Map<string, string>();
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      const id = `blob:css-${++blobCounter}`;
      void (blob as Blob).text().then((t) => blobText.set(id, t));
      return id;
    });
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const createUrl = vi.fn(async (path: string) => `blob:asset:${path}`);
    const getText = vi.fn((path: string) => {
      if (path === "/OEBPS/Styles/book.css") {
        return Promise.resolve(`@import "./base.css"; @font-face { src: url('../Fonts/serif.woff2'); }`);
      }
      if (path === "/OEBPS/Styles/base.css") {
        return Promise.resolve(`body { background: url("../Images/bg.png"); }`);
      }
      return undefined;
    });

    const archive: EpubArchiveLike = { createUrl, getText };
    const resources = new LazyArchiveResources(archive);

    const ch1 = document.implementation.createHTMLDocument();
    ch1.head.innerHTML = `<link rel="stylesheet" href="../Styles/book.css">`;
    ch1.body.innerHTML = `
      <img src="../Images/ch1.jpg" srcset="../Images/ch1.jpg 1x, ../Images/ch1@2x.jpg 2x">
      <img src="https://external.example/keep.png">
      <div style="background-image: url('../Images/ornament.svg')"></div>
      <svg><image href="../Images/plate.png" /></svg>
    `;

    await resources.rewriteDocument(ch1, "/OEBPS/Text/ch1.xhtml");

    expect(ch1.head.querySelector("link")?.getAttribute("href")).toBe("blob:css-2");
    const imgs = ch1.body.querySelectorAll("img");
    expect(imgs[0]?.getAttribute("src")).toBe("blob:asset:/OEBPS/Images/ch1.jpg");
    expect(imgs[0]?.getAttribute("srcset")).toBe(
      "blob:asset:/OEBPS/Images/ch1.jpg 1x, blob:asset:/OEBPS/Images/ch1@2x.jpg 2x",
    );
    expect(imgs[1]?.getAttribute("src")).toBe("https://external.example/keep.png");
    expect(ch1.body.querySelector("div")?.getAttribute("style")).toContain(
      'url("blob:asset:/OEBPS/Images/ornament.svg")',
    );
    expect(ch1.body.querySelector("image")?.getAttribute("href")).toBe("blob:asset:/OEBPS/Images/plate.png");

    // Rewriting chapter 2 reuses the cached stylesheet blob URL without re-reading CSS.
    const ch2 = document.implementation.createHTMLDocument();
    ch2.head.innerHTML = `<link rel="stylesheet" href="../Styles/book.css">`;
    ch2.body.innerHTML = `<img src="../Images/ch2.jpg">`;
    await resources.rewriteDocument(ch2, "/OEBPS/Text/ch2.xhtml");

    expect(ch2.head.querySelector("link")?.getAttribute("href")).toBe("blob:css-2");
    expect(ch2.body.querySelector("img")?.getAttribute("src")).toBe("blob:asset:/OEBPS/Images/ch2.jpg");
    expect(getText).toHaveBeenCalledTimes(2);
    expect(createObjectURL).toHaveBeenCalledTimes(2);

    // Chapter 99's unvisited images were never touched.
    expect(createUrl).not.toHaveBeenCalledWith("/OEBPS/Images/ch99.jpg", expect.anything());

    resources.destroy();
    expect(revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it("handles missing archive files and circular @import without throwing", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:css-cycle");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const archive: EpubArchiveLike = {
      createUrl: vi.fn(async () => {
        throw new Error("missing");
      }),
      getText: vi.fn(async (path: string) => {
        if (path === "/a.css") return `@import "b.css";`;
        if (path === "/b.css") return `@import "a.css";`;
        return "";
      }),
    };

    const resources = new LazyArchiveResources(archive);
    const doc = document.implementation.createHTMLDocument();
    doc.head.innerHTML = `<link rel="stylesheet" href="a.css">`;
    doc.body.innerHTML = `<img src="missing.png">`;

    await expect(resources.rewriteDocument(doc, "/ch1.xhtml")).resolves.toBeUndefined();
    expect(doc.body.querySelector("img")?.getAttribute("src")).toBe("missing.png");

    resources.destroy();
  });
});
