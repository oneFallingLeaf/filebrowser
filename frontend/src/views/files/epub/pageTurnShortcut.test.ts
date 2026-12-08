import { describe, expect, it } from "vitest";
import { pageTurnForKey } from "./pageTurnShortcut";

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
