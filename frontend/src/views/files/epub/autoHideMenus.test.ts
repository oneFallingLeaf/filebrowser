import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutoHideMenus, shouldToggleMenusForClick } from "./autoHideMenus.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("AutoHideMenus", () => {
  it("stays visible while pinned and auto-hides after unpinning", () => {
    const changes: boolean[] = [];
    const controller = new AutoHideMenus({
      onVisibilityChange: (visible) => changes.push(visible),
      hideDelayMs: 1000,
    });

    expect(controller.isVisible()).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(controller.isVisible()).toBe(true);

    controller.setPinned(false);
    vi.advanceTimersByTime(999);
    expect(controller.isVisible()).toBe(true);

    vi.advanceTimersByTime(1);
    expect(controller.isVisible()).toBe(false);
    expect(changes).toEqual([false]);

    controller.dispose();
  });

  it("reveals when pointer enters top/bottom edge zones and hides after leaving", () => {
    const controller = new AutoHideMenus({
      onVisibilityChange: () => {},
      hideDelayMs: 500,
      topEdgePx: 60,
      bottomEdgePx: 80,
    });
    controller.setPinned(false);
    vi.advanceTimersByTime(500);
    expect(controller.isVisible()).toBe(false);

    // Middle of viewport keeps menus hidden.
    controller.handlePointerY(400, 900);
    expect(controller.isVisible()).toBe(false);

    // Top edge reveals menus and keeps them open while hovered.
    controller.handlePointerY(24, 900);
    expect(controller.isVisible()).toBe(true);
    vi.advanceTimersByTime(2000);
    expect(controller.isVisible()).toBe(true);

    // Leaving edge schedules hide.
    controller.handlePointerY(300, 900);
    vi.advanceTimersByTime(500);
    expect(controller.isVisible()).toBe(false);

    // Bottom edge reveals menus too.
    controller.handlePointerY(850, 900);
    expect(controller.isVisible()).toBe(true);

    controller.dispose();
  });

  it("never hides while focused or menu-hovered, and toggles cleanly on tap", () => {
    const controller = new AutoHideMenus({
      onVisibilityChange: () => {},
      hideDelayMs: 500,
      toggleHideDelayMs: 1200,
    });
    controller.setPinned(false);
    vi.advanceTimersByTime(500);
    expect(controller.isVisible()).toBe(false);

    // Tap reveals temporarily.
    controller.toggle();
    expect(controller.isVisible()).toBe(true);

    // Focusing a control inside toolbar pins it open beyond the toggle timer.
    controller.setFocused(true);
    vi.advanceTimersByTime(5000);
    expect(controller.isVisible()).toBe(true);

    // Blurring resumes auto-hide.
    controller.setFocused(false);
    vi.advanceTimersByTime(500);
    expect(controller.isVisible()).toBe(false);

    // Second tap while visible hides immediately.
    controller.toggle();
    expect(controller.isVisible()).toBe(true);
    controller.toggle();
    expect(controller.isVisible()).toBe(false);

    controller.dispose();
  });

  it("hides immediately on page turn unless held open", () => {
    const controller = new AutoHideMenus({
      onVisibilityChange: () => {},
      hideDelayMs: 2000,
    });
    controller.setPinned(false);
    controller.showTemporarily();
    expect(controller.isVisible()).toBe(true);

    controller.hideImmediately();
    expect(controller.isVisible()).toBe(false);

    controller.setMenuHovered(true);
    controller.hideImmediately();
    expect(controller.isVisible()).toBe(true);

    controller.dispose();
  });
});

describe("shouldToggleMenusForClick", () => {
  it("ignores text selections and interactive book elements", () => {
    const wrapper = document.createElement("div");
    wrapper.innerHTML = `<p><span>Body</span><a href="#ch2"><em>Link</em></a><button>Play</button></p>`;

    expect(shouldToggleMenusForClick(wrapper.querySelector("span"), "")).toBe(true);
    expect(shouldToggleMenusForClick(wrapper.querySelector("span"), "selected words")).toBe(false);
    expect(shouldToggleMenusForClick(wrapper.querySelector("em"), "")).toBe(false);
    expect(shouldToggleMenusForClick(wrapper.querySelector("button"), "")).toBe(false);
  });
});
