import atkinson from "@fontsource-variable/atkinson-hyperlegible-next/wght.css?inline";
import atkinsonItalic from "@fontsource-variable/atkinson-hyperlegible-next/wght-italic.css?inline";
import literata from "@fontsource-variable/literata/wght.css?inline";
import literataItalic from "@fontsource-variable/literata/wght-italic.css?inline";

export const palettes = {
  light: { background: "#faf8f2", text: "#24221d", link: "#174878", scheme: "light" },
  dark: { background: "#191a1d", text: "#e7e5df", link: "#a7ccff", scheme: "dark" },
  sepia: { background: "#f2e5ce", text: "#392b21", link: "#64401d", scheme: "light" },
} as const;
export const readerThemes = ["app", "light", "dark", "sepia"] as const;
export const readerFonts = ["publisher", "literata", "atkinson"] as const;
export const readerSizes = [85, 100, 115, 130, 150, 175, 200] as const;

export interface ReaderAppearance {
  theme: (typeof readerThemes)[number];
  font: (typeof readerFonts)[number];
  size: (typeof readerSizes)[number];
}

const storageKey = "filebrowser.epubAppearance";
const defaults: ReaderAppearance = { theme: "app", font: "publisher", size: 100 };

export function readReaderAppearance(): ReaderAppearance {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null") as Partial<ReaderAppearance> | null;
    if (saved) {
      return {
        theme: saved.theme && readerThemes.includes(saved.theme) ? saved.theme : defaults.theme,
        font: saved.font && readerFonts.includes(saved.font) ? saved.font : defaults.font,
        size: saved.size && readerSizes.includes(saved.size) ? saved.size : defaults.size,
      };
    }
  } catch {
    // Storage may be disabled; reading still works.
  }
  return { ...defaults };
}

export function saveReaderAppearance(appearance: ReaderAppearance) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(appearance));
  } catch {
    // Keep the current selection for this session even if storage is unavailable.
  }
}

const faces = {
  literata: { css: literata + literataItalic, family: '"Literata Variable", Georgia, serif' },
  atkinson: { css: atkinson + atkinsonItalic, family: '"Atkinson Hyperlegible Next Variable", sans-serif' },
};

export function chapterStyles(appearance: ReaderAppearance, appDark: boolean, fixedLayout: boolean) {
  if (fixedLayout) return "";
  const { theme, font, size } = appearance;
  const palette = palettes[theme === "app" ? (appDark ? "dark" : "light") : theme];
  const text = "html body :not(svg, svg *, math, math *, img, video, canvas)";
  return `
    html, html body {
      background-color: ${palette.background} !important;
      color: ${palette.text} !important;
      color-scheme: ${palette.scheme};
    }
    ${text} { color: ${palette.text} !important; background-color: transparent !important; }
    html body a, html body a *:not(svg, svg *) { color: ${palette.link} !important; }
    ${font === "publisher" ? "" : `
      ${faces[font].css}
      html body, ${text}:not(pre, pre *, code, code *, kbd, kbd *, samp, samp *) {
        font-family: ${faces[font].family} !important;
      }`}
    ${size === 100 ? "" : `
      html { font-size: ${size}% !important; }
      html body, html body :is(p, li, dd, dt, blockquote) { font-size: 1rem !important; }`}
  `;
}

// Chapter documents are sandboxed iframes and don't inherit the app's CSS.
const chapterSheets = new WeakMap<Document, HTMLStyleElement>();

export function setChapterStyles(document: Document, css: string) {
  if (!document.head) return;
  let style = chapterSheets.get(document);
  if (!style) {
    style = document.createElement("style");
    document.head.append(style);
    chapterSheets.set(document, style);
  }
  if (style.textContent !== css) style.textContent = css;
}
