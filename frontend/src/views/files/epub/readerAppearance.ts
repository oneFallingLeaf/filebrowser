import atkinson from "@fontsource-variable/atkinson-hyperlegible-next/wght.css?inline";
import atkinsonItalic from "@fontsource-variable/atkinson-hyperlegible-next/wght-italic.css?inline";
import literata from "@fontsource-variable/literata/wght.css?inline";
import literataItalic from "@fontsource-variable/literata/wght-italic.css?inline";

export interface ReaderPalette {
  readonly background: string;
  readonly text: string;
  readonly muted: string;
  readonly link: string;
  readonly border: string;
  readonly surface: string;
  readonly scheme: "light" | "dark";
}

export const palettes = {
  light: {
    background: "#faf8f2",
    text: "#24221d",
    muted: "#5c574d",
    link: "#174878",
    border: "rgba(36, 34, 29, 0.16)",
    surface: "rgba(36, 34, 29, 0.05)",
    scheme: "light",
  },
  dark: {
    background: "#191a1d",
    text: "#e6e3dc",
    muted: "#a9a49a",
    link: "#8ec0ff",
    border: "rgba(230, 227, 220, 0.16)",
    surface: "rgba(230, 227, 220, 0.06)",
    scheme: "dark",
  },
  sepia: {
    background: "#f3e7d1",
    text: "#38291e",
    muted: "#6e5846",
    link: "#70441a",
    border: "rgba(56, 41, 30, 0.18)",
    surface: "rgba(56, 41, 30, 0.06)",
    scheme: "light",
  },
} as const satisfies Record<string, ReaderPalette>;

export const readerThemes = ["app", "light", "dark", "sepia"] as const;
export const readerFonts = ["publisher", "literata", "atkinson"] as const;
export const readerSizes = [85, 100, 115, 130, 150, 175, 200] as const;
export const readerLineSpacings = ["compact", "comfortable", "relaxed"] as const;
export const readerPageLayouts = ["auto", "single"] as const;

export const MIN_SPREAD_WIDTH = 960;

const lineSpacingValues: Record<(typeof readerLineSpacings)[number], number> = {
  compact: 1.38,
  comfortable: 1.62,
  relaxed: 1.88,
};

export interface ReaderAppearance {
  theme: (typeof readerThemes)[number];
  font: (typeof readerFonts)[number];
  size: (typeof readerSizes)[number];
  lineSpacing: (typeof readerLineSpacings)[number];
  pageLayout: (typeof readerPageLayouts)[number];
}

const storageKey = "filebrowser.epubAppearance";
const defaults: ReaderAppearance = {
  theme: "app",
  font: "publisher",
  size: 100,
  lineSpacing: "comfortable",
  pageLayout: "auto",
};

export function readReaderAppearance(): ReaderAppearance {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null") as Partial<ReaderAppearance> | null;
    if (saved) {
      return {
        theme: saved.theme && readerThemes.includes(saved.theme) ? saved.theme : defaults.theme,
        font: saved.font && readerFonts.includes(saved.font) ? saved.font : defaults.font,
        size: saved.size && readerSizes.includes(saved.size) ? saved.size : defaults.size,
        lineSpacing: saved.lineSpacing && readerLineSpacings.includes(saved.lineSpacing)
          ? saved.lineSpacing
          : defaults.lineSpacing,
        pageLayout: saved.pageLayout && readerPageLayouts.includes(saved.pageLayout)
          ? saved.pageLayout
          : defaults.pageLayout,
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

export function resolvePalette(theme: ReaderAppearance["theme"], appDark: boolean): ReaderPalette {
  return palettes[theme === "app" ? (appDark ? "dark" : "light") : theme];
}

export function spreadModeForLayout(pageLayout: ReaderAppearance["pageLayout"]): "none" | "auto" {
  return pageLayout === "single" ? "none" : "auto";
}

/**
 * Constrain reflowable line measure for comfortable reading:
 * - Single page: ~60-75 characters per line, expanding gently at larger text sizes.
 * - Two-page auto spread: cap total spread width on ultrawide monitors.
 * - Fixed-layout (comics/art books): keep full viewport width.
 */
export function pageContainerMaxWidth(appearance: Pick<ReaderAppearance, "pageLayout" | "size">, fixedLayout: boolean): string {
  if (fixedLayout) return "100%";
  if (appearance.pageLayout === "single") {
    const scale = Math.max(1, 1 + (appearance.size - 100) * 0.004);
    const px = Math.min(980, Math.round(720 * scale));
    return `${px}px`;
  }
  return "1440px";
}

const faces = {
  literata: { css: literata + literataItalic, family: '"Literata Variable", Georgia, serif' },
  atkinson: { css: atkinson + atkinsonItalic, family: '"Atkinson Hyperlegible Next Variable", sans-serif' },
};

export function chapterFontStyles(font: ReaderAppearance["font"], fixedLayout: boolean): string {
  if (fixedLayout || font === "publisher") return "";
  return faces[font].css;
}

export function chapterStyles(appearance: ReaderAppearance, appDark: boolean, fixedLayout: boolean): string {
  if (fixedLayout) return "";
  const { theme, font, size, lineSpacing } = appearance;
  const palette = resolvePalette(theme, appDark);
  const lineHeight = lineSpacingValues[lineSpacing] ?? lineSpacingValues.comfortable;
  const text = "html body :not(svg, svg *, math, math *, img, video, canvas)";
  return `
    html, html body {
      background-color: ${palette.background} !important;
      color: ${palette.text} !important;
      color-scheme: ${palette.scheme};
      line-height: ${lineHeight} !important;
      text-rendering: optimizeLegibility;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }
    ${text} { color: ${palette.text} !important; background-color: transparent !important; }
    html body a, html body a *:not(svg, svg *) {
      color: ${palette.link} !important;
      text-decoration-thickness: from-font;
      text-underline-offset: 0.14em;
    }
    html body :is(p, li, dd, dt, blockquote) {
      line-height: ${lineHeight} !important;
      overflow-wrap: break-word;
      hyphens: auto;
      -webkit-hyphens: auto;
      orphans: 2;
      widows: 2;
    }
    html body :is(h1, h2, h3, h4, h5, h6) {
      line-height: 1.25 !important;
      hyphens: none !important;
      -webkit-hyphens: none !important;
      break-after: avoid;
      page-break-after: avoid;
    }
    html body :is(figure, img, svg, pre, table) {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    html body img {
      max-width: 100% !important;
      height: auto;
    }
    html body :is(svg, video, canvas) {
      max-width: 100% !important;
    }
    html body hr {
      border: 0;
      border-top: 1px solid ${palette.border} !important;
    }
    html body blockquote {
      border-inline-start: 3px solid ${palette.border};
      padding-inline-start: 1em;
    }
    html body :is(pre, code) {
      background-color: ${palette.surface} !important;
      border-radius: 3px;
      hyphens: none !important;
      -webkit-hyphens: none !important;
    }
    html body pre {
      padding: 0.75em 0.9em;
      overflow-wrap: anywhere;
      white-space: pre-wrap;
    }
    html body :is(table, th, td) {
      border-color: ${palette.border} !important;
    }
    ${font === "publisher" ? "" : `
      html body, ${text}:not(pre, pre *, code, code *, kbd, kbd *, samp, samp *) {
        font-family: ${faces[font].family} !important;
      }`}
    ${size === 100 ? "" : `
      html { font-size: ${size}% !important; }
      html body, html body :is(p, li, dd, dt, blockquote) { font-size: 1rem !important; }`}
  `;
}

// Chapter documents are sandboxed iframes and don't inherit the app's CSS.
// Keep @font-face declarations in their own <style> so theme/size/spacing tweaks
// never re-parse font faces or trigger a font flash.
const chapterSheets = new WeakMap<Document, { theme: HTMLStyleElement; fonts?: HTMLStyleElement }>();

export function setChapterStyles(document: Document, css: string, fontCss?: string) {
  if (!document.head) return;
  let entry = chapterSheets.get(document);
  if (!entry) {
    const theme = document.createElement("style");
    theme.dataset.epubReader = "theme";
    document.head.append(theme);
    entry = { theme };
    chapterSheets.set(document, entry);
  }

  if (fontCss !== undefined) {
    if (fontCss) {
      if (!entry.fonts) {
        entry.fonts = document.createElement("style");
        entry.fonts.dataset.epubReader = "fonts";
        document.head.insertBefore(entry.fonts, entry.theme);
      }
      if (entry.fonts.textContent !== fontCss) entry.fonts.textContent = fontCss;
    } else if (entry.fonts) {
      entry.fonts.remove();
      entry.fonts = undefined;
    }
  }

  if (entry.theme.textContent !== css) entry.theme.textContent = css;
}
