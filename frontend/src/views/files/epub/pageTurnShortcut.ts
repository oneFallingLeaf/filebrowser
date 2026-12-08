export function pageTurnForKey(event: KeyboardEvent, rightToLeft: boolean): "previous" | "next" | null {
  const { key, defaultPrevented, altKey, ctrlKey, metaKey, shiftKey, isComposing } = event;
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null;
  if (defaultPrevented || altKey || ctrlKey || metaKey || shiftKey || isComposing) return null;

  // Chapter iframe elements belong to a different window, so don't use instanceof Element.
  const target = event.target as Element | null;
  if (target?.closest?.("input, select, textarea, [contenteditable], [role='combobox'], [role='textbox']")) return null;

  return (key === "ArrowRight") !== rightToLeft ? "next" : "previous";
}
