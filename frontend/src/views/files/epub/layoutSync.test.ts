import type { Rendition } from "@likecoin/epub-ts";
import { describe, expect, it, vi } from "vitest";
import {
  forceRelayoutRendition,
  snapPaginatedScroll,
  snapStageDimensions,
  snapStageHeight,
  snapStageWidth,
  syncSpreadSetting,
} from "./layoutSync.ts";

describe("stage dimension snapping", () => {
  it("floors and snaps width to multiples of 4 so 125%/150%/175% zoom stays pixel-aligned", () => {
    expect(snapStageWidth(864)).toBe(864);
    expect(snapStageWidth(863.43)).toBe(860);
    expect(snapStageWidth(621.71)).toBe(620);
    expect(snapStageWidth(3.8)).toBe(3);
    expect(snapStageWidth(0)).toBe(0);
    expect(snapStageWidth(-10)).toBe(0);

    expect(snapStageHeight(599.85)).toBe(599);
    expect(snapStageDimensions({ width: 1097.14, height: 598.86 })).toEqual({
      width: 1096,
      height: 598,
    });
  });
});

describe("syncSpreadSetting & forceRelayoutRendition", () => {
  it("updates layout.settings.spread alongside layout.spread so updateAxis cannot revert single-page mode", () => {
    const layoutSpread = vi.fn(() => false);
    const layout = { settings: { spread: "auto" }, spread: layoutSpread };
    const rendition = {
      settings: { spread: "auto", minSpreadWidth: 800 },
      layout: () => layout,
    } as unknown as Rendition;

    syncSpreadSetting(rendition, "none", 960);

    expect(rendition.settings.spread).toBe("none");
    expect(rendition.settings.minSpreadWidth).toBe(960);
    expect(layout.settings.spread).toBe("none");
    expect(layoutSpread).toHaveBeenCalledWith("none", 960);
  });

  it("clears manager._stageSize before calling resize so epub-ts never skips relayout", () => {
    const resizeCalls: Array<{
      width: number;
      height: number;
      cfi?: string;
      stageSizeAtCall: unknown;
    }> = [];
    const manager: { stage: object; _stageSize?: { width: number; height: number } } = {
      stage: {},
      _stageSize: { width: 864, height: 600 },
    };
    const layout = { settings: { spread: "auto" }, spread: vi.fn() };
    const rendition = {
      settings: { spread: "auto", minSpreadWidth: 800 },
      manager,
      layout: () => layout,
      resize(width: number, height: number, cfi?: string) {
        resizeCalls.push({ width, height, cfi, stageSizeAtCall: manager._stageSize });
      },
    } as unknown as Rendition;

    const ran = forceRelayoutRendition(
      rendition,
      { width: 864, height: 600 },
      "none",
      960,
      "epubcfi(/6/4!/4/2)",
    );

    expect(ran).toBe(true);
    expect(layout.settings.spread).toBe("none");
    expect(resizeCalls).toEqual([
      {
        width: 864,
        height: 600,
        cfi: "epubcfi(/6/4!/4/2)",
        stageSizeAtCall: undefined,
      },
    ]);
  });

  it("no-ops when given non-positive dimensions or before manager.stage is attached", () => {
    const resize = vi.fn();
    const rendition = {
      settings: {},
      manager: { stage: undefined },
      layout: () => undefined,
      resize,
    } as unknown as Rendition;

    expect(forceRelayoutRendition(rendition, { width: 0, height: 600 }, "none", 960)).toBe(false);
    expect(forceRelayoutRendition(rendition, { width: 864, height: 600 }, "none", 960)).toBe(false);
    expect(resize).not.toHaveBeenCalled();
  });
});

describe("snapPaginatedScroll", () => {
  it("snaps misaligned LTR scrollLeft back to the nearest page delta boundary", () => {
    const scrollTo = vi.fn();
    const container = { scrollLeft: 1440, scrollTop: 0, scrollWidth: 864 * 10 };
    const rendition = {
      manager: { isPaginated: true, container, scrollTo },
      layout: () => ({ delta: 864, name: "reflowable" }),
    } as unknown as Rendition;

    expect(snapPaginatedScroll(rendition, false)).toBe(true);
    expect(scrollTo).toHaveBeenCalledWith(1728, 0, true);
  });

  it("ignores already-aligned scroll positions and skips RTL or fixed-layout books", () => {
    const scrollTo = vi.fn();
    const container = { scrollLeft: 1728.4, scrollTop: 0, scrollWidth: 864 * 10 };
    const rendition = {
      manager: { isPaginated: true, container, scrollTo },
      layout: () => ({ delta: 864, name: "reflowable" }),
    } as unknown as Rendition;

    expect(snapPaginatedScroll(rendition, false)).toBe(false);
    container.scrollLeft = 1440;
    expect(snapPaginatedScroll(rendition, true)).toBe(false);
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
