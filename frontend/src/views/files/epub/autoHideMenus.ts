export interface AutoHideMenusOptions {
  onVisibilityChange: (visible: boolean) => void;
  hideDelayMs?: number;
  toggleHideDelayMs?: number;
  topEdgePx?: number;
  bottomEdgePx?: number;
}

const INTERACTIVE_SELECTOR =
  "a, button, input, select, textarea, summary, label, video, audio, [role='button'], [role='link'], [contenteditable]";

/**
 * Returns true when a click/tap inside the book viewport should toggle the
 * auto-hiding reader chrome rather than interacting with book content.
 */
export function shouldToggleMenusForClick(target: EventTarget | null, selectionText = ""): boolean {
  if (selectionText.trim().length > 0) return false;
  const el = target as Element | null;
  if (el?.closest?.(INTERACTIVE_SELECTOR)) return false;
  return true;
}

/**
 * Coordinates auto-hiding of both the app top header and EPUB bottom toolbar.
 * Keeps chrome visible while pinned (loading/prompts/sidebar), hovered, or focused,
 * and smoothly hides after inactivity or page turns.
 */
export class AutoHideMenus {
  private readonly onVisibilityChange: (visible: boolean) => void;
  private readonly hideDelayMs: number;
  private readonly toggleHideDelayMs: number;
  private readonly topEdgePx: number;
  private readonly bottomEdgePx: number;

  private visible = true;
  private pinned = true;
  private menuHovered = false;
  private edgeHovered = false;
  private focused = false;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(options: AutoHideMenusOptions) {
    this.onVisibilityChange = options.onVisibilityChange;
    this.hideDelayMs = options.hideDelayMs ?? 2200;
    this.toggleHideDelayMs = options.toggleHideDelayMs ?? 3500;
    this.topEdgePx = options.topEdgePx ?? 68;
    this.bottomEdgePx = options.bottomEdgePx ?? 84;
  }

  isVisible(): boolean {
    return this.visible;
  }

  private isHeldOpen(): boolean {
    return this.pinned || this.menuHovered || this.edgeHovered || this.focused;
  }

  private clearTimer() {
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  private setVisible(next: boolean) {
    if (this.visible === next || this.disposed) return;
    this.visible = next;
    this.onVisibilityChange(next);
  }

  private scheduleHide(delayMs = this.hideDelayMs) {
    this.clearTimer();
    if (this.disposed || this.isHeldOpen() || !this.visible) return;
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      if (!this.isHeldOpen()) {
        this.setVisible(false);
      }
    }, delayMs);
  }

  private onHoldStateChanged(wasHeld: boolean) {
    const held = this.isHeldOpen();
    if (held) {
      this.clearTimer();
      this.setVisible(true);
    } else if (wasHeld && this.visible) {
      this.scheduleHide(this.hideDelayMs);
    }
  }

  setPinned(pinned: boolean) {
    if (this.pinned === pinned) return;
    const wasHeld = this.isHeldOpen();
    this.pinned = pinned;
    this.onHoldStateChanged(wasHeld);
  }

  setMenuHovered(hovered: boolean) {
    if (this.menuHovered === hovered) return;
    const wasHeld = this.isHeldOpen();
    this.menuHovered = hovered;
    this.onHoldStateChanged(wasHeld);
  }

  setEdgeHovered(hovered: boolean) {
    if (this.edgeHovered === hovered) return;
    const wasHeld = this.isHeldOpen();
    this.edgeHovered = hovered;
    this.onHoldStateChanged(wasHeld);
  }

  setFocused(focused: boolean) {
    if (this.focused === focused) return;
    const wasHeld = this.isHeldOpen();
    this.focused = focused;
    this.onHoldStateChanged(wasHeld);
  }

  handlePointerY(viewportY: number, viewportHeight: number) {
    if (viewportHeight <= 0) return;
    const inEdgeZone = viewportY <= this.topEdgePx || viewportY >= viewportHeight - this.bottomEdgePx;
    this.setEdgeHovered(inEdgeZone);
  }

  showTemporarily(delayMs = this.hideDelayMs) {
    if (this.disposed) return;
    this.setVisible(true);
    this.scheduleHide(delayMs);
  }

  toggle() {
    if (this.disposed) return;
    if (this.visible) {
      if (!this.pinned && !this.menuHovered && !this.focused) {
        this.clearTimer();
        this.edgeHovered = false;
        this.setVisible(false);
      }
    } else {
      this.showTemporarily(this.toggleHideDelayMs);
    }
  }

  hideImmediately() {
    if (this.disposed || this.isHeldOpen()) return;
    this.clearTimer();
    this.setVisible(false);
  }

  dispose() {
    this.disposed = true;
    this.clearTimer();
  }
}
