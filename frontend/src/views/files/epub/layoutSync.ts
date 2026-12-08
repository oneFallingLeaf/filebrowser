import type { Rendition } from "@likecoin/epub-ts";

export interface StageDimensions {
  readonly width: number;
  readonly height: number;
}

/**
 * Grid multiple (in CSS px) used for stage width snapping.
 * 4 CSS px is an exact integer number of physical pixels at common browser zooms
 * (100%=4, 125%=5, 150%=6, 175%=7, 200%=8, 250%=10) and stays an even integer
 * when split across a two-page spread, preventing sub-pixel column/scrollLeft drift.
 */
export const STAGE_WIDTH_GRID = 4;

export function snapStageWidth(rawWidth: number): number {
  if (!Number.isFinite(rawWidth) || rawWidth <= 0) return 0;
  const floored = Math.floor(rawWidth);
  return floored >= STAGE_WIDTH_GRID ? floored - (floored % STAGE_WIDTH_GRID) : floored;
}

export function snapStageHeight(rawHeight: number): number {
  if (!Number.isFinite(rawHeight) || rawHeight <= 0) return 0;
  return Math.floor(rawHeight);
}

export function snapStageDimensions(rect: { width: number; height: number }): StageDimensions {
  return {
    width: snapStageWidth(rect.width),
    height: snapStageHeight(rect.height),
  };
}

/**
 * Keeps `layout.settings.spread` in sync with the requested spread mode.
 * Workaround for epub-ts: `Layout.spread()` updates `_spread` without updating
 * `layout.settings.spread`, so `DefaultViewManager.updateAxis("horizontal")`
 * can silently revert `"none"` (single page) back to `"auto"` (two-page spread).
 */
export function syncSpreadSetting(
  rendition: Rendition,
  spreadMode: "none" | "auto",
  minSpreadWidth: number,
): void {
  rendition.settings.spread = spreadMode;
  rendition.settings.minSpreadWidth = minSpreadWidth;
  const layout = rendition.layout();
  if (layout) {
    layout.settings.spread = spreadMode;
    layout.spread(spreadMode, minSpreadWidth);
  }
}

/**
 * Forces a full view teardown, layout recalculation, and re-display at `cfi`.
 * Avoids epub-ts's `spread()` -> `resize()` trap where `spread()` mutates
 * `manager._stageSize` before `resize()` runs, causing `manager.resize()` to
 * early-return without clearing views or re-aligning `container.scrollLeft`.
 */
export function forceRelayoutRendition(
  rendition: Rendition,
  dimensions: StageDimensions,
  spreadMode: "none" | "auto",
  minSpreadWidth: number,
  cfi?: string,
): boolean {
  if (dimensions.width <= 0 || dimensions.height <= 0) return false;

  syncSpreadSetting(rendition, spreadMode, minSpreadWidth);

  const manager = rendition.manager;
  if (!manager?.stage) return false;

  manager._stageSize = undefined;
  rendition.resize(dimensions.width, dimensions.height, cfi || undefined);
  return true;
}
