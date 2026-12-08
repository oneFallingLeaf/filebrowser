import type { Rendition } from "@likecoin/epub-ts";

const FONT_LAYOUT_WAIT_MS = 350;

/** Apply appearance before epub-ts measures the chapter or jumps to its last page. */
export function createReaderChapterView(
  EngineRendition: typeof Rendition,
  styleChapter: (document: Document) => void,
): Rendition["manager"]["View"] {
  const IframeView = EngineRendition.prototype.requireView("iframe") as Rendition["manager"]["View"];

  return class ReaderChapterView extends IframeView {
    override async load(source: string) {
      const contents = await super.load(source);
      const doc = contents.document;
      styleChapter(doc);
      // Trigger font selection after injecting reader CSS. Never let a slow or
      // unavailable font block navigation indefinitely.
      doc.body.getBoundingClientRect();
      if (doc.fonts?.status === "loading") {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            doc.fonts.ready,
            new Promise<void>((resolve) => { timer = setTimeout(resolve, FONT_LAYOUT_WAIT_MS); }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      }
      if (this._abortController?.signal.aborted) throw new DOMException("Aborted", "AbortError");
      return contents;
    }
  };
}
