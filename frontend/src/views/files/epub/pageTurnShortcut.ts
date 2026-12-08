export function pageTurnForKey(event: KeyboardEvent, rightToLeft: boolean): "previous" | "next" | null {
  const { key, defaultPrevented, altKey, ctrlKey, metaKey, shiftKey, isComposing } = event;
  if (defaultPrevented || altKey || ctrlKey || metaKey || isComposing) return null;

  // Chapter iframe elements belong to a different window, so don't use instanceof Element.
  const target = event.target as Element | null;
  if (target?.closest?.("input, select, textarea, [contenteditable], [role='combobox'], [role='textbox']")) return null;

  if (key === "ArrowLeft" || key === "ArrowRight") {
    if (shiftKey) return null;
    return (key === "ArrowRight") !== rightToLeft ? "next" : "previous";
  }

  if (key === "PageDown") return shiftKey ? null : "next";
  if (key === "PageUp") return shiftKey ? null : "previous";

  if (key === " " || key === "Spacebar") {
    if (target?.closest?.("a, button, summary, [role='button'], [role='link']")) return null;
    return shiftKey ? "previous" : "next";
  }

  return null;
}
