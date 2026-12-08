const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const CSS_URL_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)/gi;
const CSS_IMPORT_RE = /@import\s+(?:url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)|"([^"]*)"|'([^']*)')/gi;
const XLINK_NS = "http://www.w3.org/1999/xlink";

export interface EpubArchiveLike {
  createUrl(url: string, options?: { base64?: boolean }): Promise<string>;
  getText(url: string): Promise<string> | undefined;
}

export interface ResolvedArchiveRef {
  path: string;
  hash: string;
}

/**
 * Resolves a relative EPUB asset reference against an archive path (e.g. `/OEBPS/Text/ch1.xhtml`).
 * Returns null for external URLs, data/blob URLs, and fragment-only references.
 */
export function resolveArchivePath(basePath: string, ref: string): ResolvedArchiveRef | null {
  const trimmed = ref.trim();
  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//") || SCHEME_RE.test(trimmed)) {
    return null;
  }
  const normalizedBase = basePath.startsWith("/") ? basePath : `/${basePath}`;
  try {
    const parsed = new URL(trimmed, `https://epub.local${normalizedBase}`);
    return { path: parsed.pathname, hash: parsed.hash };
  } catch {
    return null;
  }
}

async function replaceAsync(
  input: string,
  pattern: RegExp,
  replacer: (...args: string[]) => Promise<string>,
): Promise<string> {
  const matches: Array<{ index: number; length: number; args: string[] }> = [];
  const regex = new RegExp(pattern.source, pattern.flags);
  let match = regex.exec(input);
  while (match !== null) {
    matches.push({ index: match.index, length: match[0].length, args: [...match] });
    if (match[0].length === 0) regex.lastIndex += 1;
    match = regex.exec(input);
  }
  if (!matches.length) return input;

  const replacements = await Promise.all(matches.map((item) => replacer(...item.args)));
  let result = "";
  let cursor = 0;
  for (const [i, item] of matches.entries()) {
    result += input.slice(cursor, item.index) + (replacements[i] ?? "");
    cursor = item.index + item.length;
  }
  return result + input.slice(cursor);
}

/**
 * Lazily extracts and caches ONLY the assets and stylesheets referenced by
 * chapters that are actually rendered, instead of unpacking the entire EPUB
 * archive upfront before the first page can display.
 */
export class LazyArchiveResources {
  private readonly archive: EpubArchiveLike;
  private readonly assetUrls = new Map<string, Promise<string | null>>();
  private readonly cssUrls = new Map<string, Promise<string | null>>();
  private readonly ownedBlobUrls: string[] = [];
  private destroyed = false;

  constructor(archive: EpubArchiveLike) {
    this.archive = archive;
  }

  private getAssetUrl(path: string): Promise<string | null> {
    const cached = this.assetUrls.get(path);
    if (cached !== undefined) return cached;

    const pending = Promise.resolve()
      .then(() => this.archive.createUrl(path, { base64: false }))
      .catch(() => null);
    this.assetUrls.set(path, pending);
    return pending;
  }

  private async resolveRef(basePath: string, ref: string): Promise<string | null> {
    const resolved = resolveArchivePath(basePath, ref);
    if (!resolved) return null;
    const blobUrl = await this.getAssetUrl(resolved.path);
    return blobUrl ? `${blobUrl}${resolved.hash}` : null;
  }

  private resolveCssUrl(cssPath: string, visiting: Set<string>): Promise<string | null> {
    if (visiting.has(cssPath)) return Promise.resolve(null);
    const cached = this.cssUrls.get(cssPath);
    if (cached !== undefined) return cached;

    const nextVisiting = new Set(visiting);
    nextVisiting.add(cssPath);

    const pending = (async (): Promise<string | null> => {
      const textPromise = this.archive.getText(cssPath);
      if (!textPromise) return null;
      let rawCss: string;
      try {
        rawCss = await textPromise;
      } catch {
        return null;
      }
      if (this.destroyed) return null;

      const rewritten = await this.rewriteCssText(rawCss, cssPath, nextVisiting);
      if (this.destroyed) return null;

      const blobUrl = URL.createObjectURL(new Blob([rewritten], { type: "text/css" }));
      if (this.destroyed) {
        URL.revokeObjectURL(blobUrl);
        return null;
      }
      this.ownedBlobUrls.push(blobUrl);
      return blobUrl;
    })();

    this.cssUrls.set(cssPath, pending);
    return pending;
  }

  async rewriteCssText(cssText: string, basePath: string, visiting = new Set<string>()): Promise<string> {
    let output = cssText;

    if (output.includes("@import")) {
      output = await replaceAsync(
        output,
        CSS_IMPORT_RE,
        async (full, g1, g2, g3, g4, g5) => {
          const ref = g1 ?? g2 ?? g3 ?? g4 ?? g5 ?? "";
          const resolved = resolveArchivePath(basePath, ref);
          if (!resolved) return full;
          const url = await this.resolveCssUrl(resolved.path, visiting);
          return url ? `@import url("${url}")` : full;
        },
      );
    }

    if (output.includes("url(") || output.includes("URL(")) {
      output = await replaceAsync(
        output,
        CSS_URL_RE,
        async (full, g1, g2, g3) => {
          const ref = g1 ?? g2 ?? g3 ?? "";
          const url = await this.resolveRef(basePath, ref);
          return url ? `url("${url}")` : full;
        },
      );
    }

    return output;
  }

  private async rewriteSrcset(srcset: string, basePath: string): Promise<string> {
    const parts = srcset.split(",");
    const rewritten = await Promise.all(
      parts.map(async (part) => {
        const trimmed = part.trim();
        if (!trimmed) return part;
        const spaceIndex = trimmed.search(/\s/);
        const rawUrl = spaceIndex === -1 ? trimmed : trimmed.slice(0, spaceIndex);
        const descriptor = spaceIndex === -1 ? "" : trimmed.slice(spaceIndex);
        const url = await this.resolveRef(basePath, rawUrl);
        return url ? `${url}${descriptor}` : trimmed;
      }),
    );
    return rewritten.join(", ");
  }

  async rewriteDocument(doc: Document, sectionUrl: string): Promise<void> {
    if (this.destroyed || !doc) return;
    const tasks: Array<Promise<void>> = [];

    for (const link of Array.from(doc.querySelectorAll("link[href]"))) {
      const rel = (link.getAttribute("rel") ?? "").toLowerCase();
      if (!rel.split(/\s+/).includes("stylesheet")) continue;
      const href = link.getAttribute("href");
      if (!href) continue;
      const resolved = resolveArchivePath(sectionUrl, href);
      if (!resolved) continue;
      tasks.push(
        this.resolveCssUrl(resolved.path, new Set()).then((blobUrl) => {
          if (blobUrl && !this.destroyed) link.setAttribute("href", blobUrl);
        }),
      );
    }

    for (const styleEl of Array.from(doc.querySelectorAll("style"))) {
      const text = styleEl.textContent ?? "";
      if (!text.includes("url(") && !text.includes("URL(") && !text.includes("@import")) continue;
      tasks.push(
        this.rewriteCssText(text, sectionUrl).then((rewritten) => {
          if (rewritten !== text && !this.destroyed) styleEl.textContent = rewritten;
        }),
      );
    }

    for (const styledEl of Array.from(doc.querySelectorAll("[style]"))) {
      const inlineStyle = styledEl.getAttribute("style") ?? "";
      if (!inlineStyle.includes("url(") && !inlineStyle.includes("URL(")) continue;
      tasks.push(
        this.rewriteCssText(inlineStyle, sectionUrl).then((rewritten) => {
          if (rewritten !== inlineStyle && !this.destroyed) styledEl.setAttribute("style", rewritten);
        }),
      );
    }

    const attrPairs: Array<[string, string]> = [
      ["img[src], source[src], video[src], audio[src], embed[src], input[src]", "src"],
      ["video[poster]", "poster"],
      ["object[data]", "data"],
    ];
    for (const [selector, attr] of attrPairs) {
      for (const el of Array.from(doc.querySelectorAll(selector))) {
        const value = el.getAttribute(attr);
        if (!value) continue;
        tasks.push(
          this.resolveRef(sectionUrl, value).then((blobUrl) => {
            if (blobUrl && !this.destroyed) el.setAttribute(attr, blobUrl);
          }),
        );
      }
    }

    for (const el of Array.from(doc.querySelectorAll("img[srcset], source[srcset]"))) {
      const srcset = el.getAttribute("srcset");
      if (!srcset) continue;
      tasks.push(
        this.rewriteSrcset(srcset, sectionUrl).then((rewritten) => {
          if (rewritten !== srcset && !this.destroyed) el.setAttribute("srcset", rewritten);
        }),
      );
    }

    for (const imageEl of Array.from(doc.querySelectorAll("image"))) {
      const href = imageEl.getAttribute("href");
      if (href) {
        tasks.push(
          this.resolveRef(sectionUrl, href).then((blobUrl) => {
            if (blobUrl && !this.destroyed) imageEl.setAttribute("href", blobUrl);
          }),
        );
      }
      const xlinkHref = imageEl.getAttributeNS?.(XLINK_NS, "href") || imageEl.getAttribute("xlink:href");
      if (xlinkHref) {
        tasks.push(
          this.resolveRef(sectionUrl, xlinkHref).then((blobUrl) => {
            if (!blobUrl || this.destroyed) return;
            if (imageEl.getAttributeNS?.(XLINK_NS, "href")) {
              imageEl.setAttributeNS(XLINK_NS, "xlink:href", blobUrl);
            } else {
              imageEl.setAttribute("xlink:href", blobUrl);
            }
          }),
        );
      }
    }

    await Promise.all(tasks);
  }

  destroy() {
    this.destroyed = true;
    for (const url of this.ownedBlobUrls) {
      URL.revokeObjectURL(url);
    }
    this.ownedBlobUrls.length = 0;
    this.assetUrls.clear();
    this.cssUrls.clear();
  }
}
