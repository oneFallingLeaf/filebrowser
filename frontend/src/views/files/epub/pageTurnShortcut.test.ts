import { describe, expect, it } from "vitest";
import { pageTurnForKey } from "./pageTurnShortcut.ts";

function keydown(key: string, init: KeyboardEventInit = {}) {
  return new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
}

describe("EPUB page-turn shortcuts", () => {
  it("maps left and right to the book's reading direction", () => {
    expect(pageTurnForKey(keydown("ArrowRight"), false)).toBe("next");
    expect(pageTurnForKey(keydown("ArrowLeft"), false)).toBe("previous");
    expect(pageTurnForKey(keydown("ArrowLeft"), true)).toBe("next");
    expect(pageTurnForKey(keydown("ArrowRight"), true)).toBe("previous");
    expect(pageTurnForKey(keydown("ArrowDown"), false)).toBeNull();
  });

  it("supports PageUp, PageDown, Space, and Shift+Space for reading", () => {
    expect(pageTurnForKey(keydown("PageDown"), false)).toBe("next");
    expect(pageTurnForKey(keydown("PageUp"), false)).toBe("previous");
    expect(pageTurnForKey(keydown(" "), false)).toBe("next");
    expect(pageTurnForKey(keydown(" ", { shiftKey: true }), false)).toBe("previous");

    const button = document.createElement("button");
    button.addEventListener("keydown", (event) => expect(pageTurnForKey(event, false)).toBeNull());
    button.dispatchEvent(keydown(" "));
  });

  it("leaves browser shortcuts, keyboard selections and handled events alone", () => {
    for (const modifier of ["altKey", "ctrlKey", "metaKey", "shiftKey", "isComposing"]) {
      expect(pageTurnForKey(keydown("ArrowRight", { [modifier]: true }), false)).toBeNull();
    }
    const handled = keydown("ArrowLeft");
    handled.preventDefault();
    expect(pageTurnForKey(handled, false)).toBeNull();
  });

  it("leaves controls and editable text alone", () => {
    const target = document.createElement("div");
    target.innerHTML = '<select></select><input><div contenteditable><span></span></div>';
    const handler = (event: KeyboardEvent) => expect(pageTurnForKey(event, false)).toBeNull();
    target.addEventListener("keydown", handler);
    for (const field of target.querySelectorAll("select, input, span")) {
      field.dispatchEvent(keydown("ArrowRight"));
    }
  });
});
