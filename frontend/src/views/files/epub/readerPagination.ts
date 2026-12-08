import type { ManagerOptions, Rendition } from "@likecoin/epub-ts";

export type PageTurn = "previous" | "next";

type ScrollDirection = "forward" | "negative" | "reverse";

interface PageScroll {
  offset: number;
  extent: number;
  step: number;
  direction: ScrollDirection;
}

/** Returns an absolute scroll target, or null when the turn should cross a spine boundary. */
export function pageTurnOffset({ offset, extent, step, direction }: PageScroll, turn: PageTurn): number | null {
  if (step <= 0) return null;
  const logical = direction === "reverse" ? extent - offset : direction === "negative" ? -offset : offset;
  // The DOM rounds scroll measurements independently at fractional zooms. Do not
  // treat a few leftover pixels at the start or end of a chapter as a whole page.
  const last = Math.ceil(Math.max(0, extent - 1) / step);
  const current = logical >= extent - 1 ? last : Math.max(0, Math.min(last, Math.round(logical / step)));
  const target = current + (turn === "next" ? 1 : -1);
  if (target < 0 || target > last) return null;

  const position = target === last ? extent : target * step;
  return direction === "reverse" ? extent - position : direction === "negative" ? -position : position;
}

/** Let epub-ts manage rendering and fixed-layout spreads; use logical page offsets for reflowable text. */
export function createReaderManager(EngineRendition: typeof Rendition): new (options: ManagerOptions) => Rendition["manager"] {
  const DefaultManager = EngineRendition.prototype.requireManager("default") as new (
    options: ManagerOptions,
  ) => Rendition["manager"];

  return class ReaderManager extends DefaultManager {
    override next() {
      return this.turn("next");
    }

    override prev() {
      return this.turn("previous");
    }

    private pageScroll() {
      const { axis, direction, rtlScrollType } = this.settings as unknown as {
        axis: "horizontal" | "vertical";
        direction: "ltr" | "rtl";
        rtlScrollType: "default" | "negative" | "reverse";
      };
      const vertical = axis === "vertical";
      const el = this.container;
      const extent = vertical ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
      const scrollDirection = vertical || direction !== "rtl" || rtlScrollType === "reverse"
        ? "forward"
        : rtlScrollType === "default" ? "reverse" : "negative";
      return {
        vertical,
        extent: Math.max(0, extent),
        offset: vertical ? el.scrollTop : el.scrollLeft,
        step: vertical ? this.layout.height : this.layout.delta,
        direction: scrollDirection,
      } as const;
    }

    private async turn(turn: PageTurn) {
      const section = (turn === "next" ? this.views?.last() : this.views?.first())?.section;
      if (!section) return;
      if (!this.isPaginated || this.layout.name === "pre-paginated" || section.properties?.includes("rendition:layout-pre-paginated")) {
        await (turn === "next" ? super.next() : super.prev());
        return;
      }

      const page = this.pageScroll();
      const offset = pageTurnOffset(page, turn);
      if (offset !== null) {
        this.scrollTo(page.vertical ? 0 : offset, page.vertical ? offset : 0, true);
        return;
      }

      const adjacent = turn === "next" ? section.next?.() : section.prev?.();
      if (!adjacent) return;
      await this.display(adjacent);
      if (turn === "previous" && this.rendered) {
        // Measure the destination, not the outgoing chapter (axes and widths can differ).
        const end = this.pageScroll();
        const x = end.direction === "reverse" ? 0 : end.direction === "negative" ? -end.extent : end.extent;
        this.scrollTo(end.vertical ? 0 : x, end.vertical ? end.extent : 0, true);
      }
    }
  };
}
