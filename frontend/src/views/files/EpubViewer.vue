<template>
  <div class="epub-container" :style="containerStyle" @click="onContainerClick">
    <div class="epub-stage" :class="{ 'fixed-layout': fixedLayout }">
      <div
        ref="viewer"
        class="epub-pages"
        :class="{ ready: isReady }"
        :style="{ maxWidth: pageMaxWidth }"
      ></div>
    </div>
    <div v-if="!isReady" class="loading-indicator" role="status">
      <p>{{ loadFailed ? t("epub.openError") : t("general.loading", { suffix: "..." }) }}</p>
    </div>
    <EpubReaderToolbar
      v-if="!loadFailed"
      v-show="isReady"
      v-model:theme="appearance.theme"
      v-model:font="appearance.font"
      v-model:size="appearance.size"
      v-model:line-spacing="appearance.lineSpacing"
      v-model:page-layout="appearance.pageLayout"
      :fixed-layout="fixedLayout"
      :right-to-left="rightToLeft"
      :hidden="menusHidden"
      :chapter-title="chapterTitle"
      :page-number="pageNumber"
      :page-total="pageTotal"
      @previous="prevPage"
      @next="nextPage"
      @menu-enter="autoHide.setMenuHovered(true)"
      @menu-leave="autoHide.setMenuHovered(false)"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";
import type { Book, Location, NavItem, Rendition } from "@likecoin/epub-ts";
import { state, mutations, getters } from "@/store/index.ts";
import { resourcesApi } from "@/api/index.js";
import { ensureViewToken, requestViewIdentity, getCachedViewToken, getRequestViewToken } from "@/api/viewToken.js";
import { useI18n } from "@/i18n/index.ts";
import EpubReaderToolbar from "./epub/EpubReaderToolbar.vue";
import { AutoHideMenus, shouldToggleMenusForClick } from "./epub/autoHideMenus";
import { LazyArchiveResources } from "./epub/lazyArchiveResources";
import { pageTurnForKey } from "./epub/pageTurnShortcut";
import {
  MIN_SPREAD_WIDTH,
  chapterFontStyles,
  chapterStyles,
  pageContainerMaxWidth,
  readReaderAppearance,
  resolvePalette,
  saveReaderAppearance,
  setChapterStyles,
  spreadModeForLayout,
} from "./epub/readerAppearance";

defineOptions({ name: "epubViewer" });

const { t } = useI18n();

/** Hash format: `#epubcfi=<encodeURIComponent(epub-cfi)>` — distinct from listing `#filename` hashes. */
const EPUB_HASH_PREFIX = "epubcfi=";
const POINTER_SAMPLE_INTERVAL_MS = 60;

function parseEpubCfiFromHash(): string | null {
  const h = window.location.hash;
  if (!h || h.length <= 1) return null;
  const raw = h.slice(1);
  if (!raw.startsWith(EPUB_HASH_PREFIX)) return null;
  try {
    return decodeURIComponent(raw.slice(EPUB_HASH_PREFIX.length));
  } catch {
    return null;
  }
}

function replaceUrlHashWithEpubCfi(cfi: string) {
  const newHash = `#${EPUB_HASH_PREFIX}${encodeURIComponent(cfi)}`;
  history.replaceState(null, "", `${window.location.pathname}${window.location.search}${newHash}`);
}

function cfiToString(cfi: unknown): string {
  if (typeof cfi === "string") return cfi;
  if (cfi !== null && typeof (cfi as { toString?: () => string }).toString === "function") {
    return String((cfi as { toString: () => string }).toString());
  }
  return "";
}

function normalizeHref(href: string): string {
  const withoutHash = href.split("#")[0] ?? "";
  try {
    return decodeURIComponent(withoutHash).replace(/^\/+/, "");
  } catch {
    return withoutHash.replace(/^\/+/, "");
  }
}

function findTocLabel(items: NavItem[] | undefined, targetHref: string): string {
  if (!items?.length || !targetHref) return "";
  const normalizedTarget = normalizeHref(targetHref);
  for (const item of items) {
    const normalizedItem = normalizeHref(item.href ?? "");
    if (
      normalizedItem &&
      (normalizedItem === normalizedTarget ||
        normalizedTarget.endsWith(`/${normalizedItem}`) ||
        normalizedItem.endsWith(`/${normalizedTarget}`))
    ) {
      return (item.label ?? "").trim();
    }
    const nested = findTocLabel(item.subitems, targetHref);
    if (nested) return nested;
  }
  return "";
}

const isReady = ref(false);
const loadFailed = ref(false);
const fixedLayout = ref(false);
const rightToLeft = ref(false);
const chapterTitle = ref("");
const pageNumber = ref(0);
const pageTotal = ref(0);
const menusHidden = ref(false);
const viewer = useTemplateRef<HTMLElement>("viewer");
const appearance = ref(readReaderAppearance());

const activePalette = computed(() => resolvePalette(appearance.value.theme, getters.isDarkMode()));
const chapterFontCss = computed(() => chapterFontStyles(appearance.value.font, fixedLayout.value));
const chapterCss = computed(() => chapterStyles(appearance.value, getters.isDarkMode(), fixedLayout.value));
const pageMaxWidth = computed(() => pageContainerMaxWidth(appearance.value, fixedLayout.value));
const containerStyle = computed(() =>
  fixedLayout.value
    ? undefined
    : {
        backgroundColor: activePalette.value.background,
        color: activePalette.value.text,
      },
);

const shouldPinMenus = computed(
  () =>
    !isReady.value ||
    loadFailed.value ||
    state.prompts.length > 0 ||
    state.isSearchActive ||
    getters.isSidebarVisible(),
);

const autoHide = new AutoHideMenus({
  onVisibilityChange(visible) {
    menusHidden.value = !visible;
    mutations.setChromeHidden(!visible);
  },
});

watch(
  shouldPinMenus,
  (pinned) => {
    autoHide.setPinned(pinned);
  },
  { immediate: true },
);

watch(appearance, saveReaderAppearance, { deep: true });

watch([chapterCss, chapterFontCss], ([css, fontCss]) => {
  for (const contents of rendition?.getContents() ?? []) {
    setChapterStyles(contents.document, css, fontCss);
  }
});

let book: Book | null = null;
let rendition: Rendition | null = null;
let lazyResources: LazyArchiveResources | null = null;
let epubHashDebounceTimer: number | null = null;
let resizeObserver: ResizeObserver | null = null;
let resizeTimer: number | null = null;
let prefetchHandle: number | null = null;
let prefetchUsesIdle = false;
let lastRenderedWidth = 0;
let lastRenderedHeight = 0;
let lastPointerSample = 0;
let isUnmounted = false;
let onRelocatedHandler: ((loc: Location) => void) | null = null;
let onWindowHashChangeHandler: (() => void) | null = null;

function cancelPrefetch() {
  if (prefetchHandle === null) return;
  if (prefetchUsesIdle && typeof window.cancelIdleCallback === "function") {
    window.cancelIdleCallback(prefetchHandle);
  } else {
    clearTimeout(prefetchHandle);
  }
  prefetchHandle = null;
}

function scheduleNextChapterPrefetch(sectionIndex: number) {
  cancelPrefetch();
  const currentBook = book;
  if (!currentBook || isUnmounted) return;
  const run = () => {
    prefetchHandle = null;
    if (isUnmounted || book !== currentBook) return;
    const nextSection = currentBook.spine.get(sectionIndex)?.next?.();
    if (!nextSection || nextSection.contents) return;
    void nextSection.load(currentBook.load.bind(currentBook)).catch(() => {});
  };
  if (typeof window.requestIdleCallback === "function") {
    prefetchUsesIdle = true;
    prefetchHandle = window.requestIdleCallback(run, { timeout: 2000 });
  } else {
    prefetchUsesIdle = false;
    prefetchHandle = window.setTimeout(run, 400);
  }
}

async function applyPageLayoutChange() {
  const currentRendition = rendition;
  const viewerEl = viewer.value;
  if (!currentRendition || !viewerEl || !isReady.value) return;

  if (resizeTimer !== null) {
    clearTimeout(resizeTimer);
    resizeTimer = null;
  }

  const cfi = cfiToString(currentRendition.location?.start?.cfi);
  await nextTick();
  if (isUnmounted || rendition !== currentRendition) return;

  currentRendition.spread(spreadModeForLayout(appearance.value.pageLayout), MIN_SPREAD_WIDTH);
  const width = viewerEl.clientWidth;
  const height = viewerEl.clientHeight;
  if (width > 0 && height > 0 && (width !== lastRenderedWidth || height !== lastRenderedHeight)) {
    lastRenderedWidth = width;
    lastRenderedHeight = height;
    currentRendition.resize(width, height, cfi || undefined);
  } else if (cfi) {
    void currentRendition.display(cfi).catch(() => {});
  }
}

watch(
  [() => appearance.value.pageLayout, pageMaxWidth],
  () => {
    void applyPageLayoutChange();
  },
);

function nextPage() {
  void rendition?.next();
}

function prevPage() {
  void rendition?.prev();
}

function samplePointerY(viewportY: number) {
  const now = performance.now();
  if (now - lastPointerSample < POINTER_SAMPLE_INTERVAL_MS) return;
  lastPointerSample = now;
  autoHide.handlePointerY(viewportY, window.innerHeight);
}

function onWindowMouseMove(event: MouseEvent) {
  const target = event.target as Element | null;
  if (target?.closest?.("header.flexbar")) {
    autoHide.setEdgeHovered(true);
    return;
  }
  samplePointerY(event.clientY);
}

function onIframeMouseMove(event: MouseEvent) {
  const frameRect = (event.view?.frameElement as Element | null)?.getBoundingClientRect();
  const offsetTop = frameRect?.top ?? viewer.value?.getBoundingClientRect().top ?? 0;
  samplePointerY(offsetTop + event.clientY);
}

function onIframeClick(event: MouseEvent) {
  const selection = event.view?.getSelection?.()?.toString() ?? "";
  if (shouldToggleMenusForClick(event.target, selection)) {
    autoHide.toggle();
  }
}

function onContainerClick(event: MouseEvent) {
  const target = event.target as Element | null;
  if (target?.closest?.(".epub-toolbar")) return;
  const selection = window.getSelection?.()?.toString() ?? "";
  if (shouldToggleMenusForClick(target, selection)) {
    autoHide.toggle();
  }
}

function updateMenuFocusState() {
  const active = document.activeElement;
  const inMenu = Boolean(active?.closest?.("header.flexbar, .epub-toolbar"));
  autoHide.setFocused(inMenu);
}

function onWindowFocusIn() {
  updateMenuFocusState();
}

function onWindowFocusOut() {
  window.setTimeout(() => {
    if (!isUnmounted) updateMenuFocusState();
  }, 0);
}

function turnPageWithKey(event: KeyboardEvent) {
  if (
    !isReady.value ||
    getters.currentView() !== "epubViewer" ||
    state.isSearchActive ||
    state.prompts.length ||
    !viewer.value?.getClientRects().length
  ) {
    return;
  }

  if (
    event.key === "Escape" &&
    !event.defaultPrevented &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey
  ) {
    event.preventDefault();
    autoHide.toggle();
    return;
  }

  const turn = pageTurnForKey(event, rightToLeft.value);
  if (!turn) return;
  event.preventDefault();
  if (event.repeat) return;
  autoHide.hideImmediately();
  if (turn === "next") nextPage();
  else prevPage();
}

onMounted(async () => {
  mutations.setChromeHidden(false);
  mutations.resetSelected();
  mutations.addSelected({
    name: state.req.name ?? "",
    path: state.req.path ?? "",
    size: state.req.size,
    type: state.req.type,
    source: state.req.source,
    modified: state.req.modified,
    created: state.req.created,
    hasPreview: state.req.hasPreview,
  });

  window.addEventListener("mousemove", onWindowMouseMove, { passive: true });
  window.addEventListener("focusin", onWindowFocusIn);
  window.addEventListener("focusout", onWindowFocusOut);

  try {
    const viewIdentity = requestViewIdentity(state.req);
    let viewToken: string | undefined =
      getRequestViewToken(state.req) ?? getCachedViewToken(state.req.source ?? "");

    // Load the EPUB engine chunk in parallel with refreshing the view token.
    const [{ default: ePub }, refreshed] = await Promise.all([
      import("@likecoin/epub-ts"),
      ensureViewToken(state.req.source ?? "").catch((err) => {
        console.warn("Failed to refresh view token for EPUB preview:", err);
        return undefined;
      }),
    ]);

    if (refreshed) {
      viewToken = refreshed;
      if (requestViewIdentity(state.req) === viewIdentity) {
        mutations.setRequestViewToken(refreshed);
      }
    }

    const epubUrl = getters.isShare()
      ? resourcesApi.getViewURL(
          state.req.source,
          state.req.path,
          viewToken,
          {
            path: state.shareInfo.subPath,
            hash: state.shareInfo.hash,
          },
          false,
          state.req.type || state.req.name,
        )
      : resourcesApi.getViewURL(
          state.req.source,
          state.req.path,
          viewToken,
          null,
          false,
          state.req.type || state.req.name,
        );

    const viewerEl = viewer.value;
    if (isUnmounted || !viewerEl) return;

    // Skip eager whole-archive blob unpacking; resolve each chapter's assets lazily on demand.
    const newBook = ePub(epubUrl, { openAs: "epub", replacements: "none" });
    book = newBook;
    newBook.on("openFailed", () => {
      loadFailed.value = true;
    });

    newBook.spine.hooks.content.register(async (doc: Document, section: { url?: string }) => {
      if (isUnmounted || !newBook.archive || !section?.url) return;
      if (!lazyResources) {
        lazyResources = new LazyArchiveResources(newBook.archive);
      }
      await lazyResources.rewriteDocument(doc, section.url);
    });

    // Pass this instance's element; the file view may mount multiple preview panes.
    const newRendition = newBook.renderTo(viewerEl, {
      width: "100%",
      height: "100%",
      spread: spreadModeForLayout(appearance.value.pageLayout),
      minSpreadWidth: MIN_SPREAD_WIDTH,
      flow: "paginated",
    });
    rendition = newRendition;
    newRendition.hooks.content.register((contents: { document: Document }) => {
      setChapterStyles(contents.document, chapterCss.value, chapterFontCss.value);
    });

    let manager: object | undefined;
    Object.defineProperty(newRendition, "manager", {
      configurable: true,
      get: () => manager,
      set: (value?: object) => {
        manager = value;
        if (!value) return;
        let stage: { size: (width?: string | number | null, height?: string | number | null) => unknown } | undefined;
        Object.defineProperty(value, "stage", {
          configurable: true,
          get: () => stage,
          set: (created: typeof stage) => {
            if (created) {
              const size = created.size.bind(created);
              created.size = (width, height) => size(width ?? "100%", height ?? "100%");
            }
            stage = created;
          },
        });
      },
    });

    await newRendition.started;
    if (isUnmounted) return;
    fixedLayout.value = newRendition.layout()?.name === "pre-paginated";
    rightToLeft.value = newBook.packaging?.metadata.direction === "rtl";

    // Re-apply layout width if fixed-layout changed container constraints before initial display.
    await nextTick();
    if (isUnmounted) return;
    lastRenderedWidth = viewerEl.clientWidth;
    lastRenderedHeight = viewerEl.clientHeight;

    onRelocatedHandler = (loc: Location) => {
      const start = loc?.start;
      if (start?.displayed) {
        pageNumber.value = start.displayed.page ?? 0;
        pageTotal.value = start.displayed.total ?? 0;
      }
      if (start?.href) {
        const label = findTocLabel(newBook.navigation?.toc, start.href);
        if (label) chapterTitle.value = label;
      }
      if (typeof start?.index === "number") {
        scheduleNextChapterPrefetch(start.index);
      }

      if (!isReady.value) return;
      const cfi = cfiToString(start?.cfi);
      if (!cfi) return;
      if (epubHashDebounceTimer !== null) {
        clearTimeout(epubHashDebounceTimer);
      }
      epubHashDebounceTimer = window.setTimeout(() => {
        epubHashDebounceTimer = null;
        replaceUrlHashWithEpubCfi(cfi);
      }, 300);
    };
    newRendition.on("relocated", onRelocatedHandler);

    // Restore from `#epubcfi=...` if present, else first linear chapter.
    const initialCfi = parseEpubCfiFromHash();
    try {
      if (initialCfi) {
        await newRendition.display(initialCfi);
      } else {
        await newRendition.display();
      }
    } catch {
      await newRendition.display();
    }
    if (isUnmounted) return;

    onWindowHashChangeHandler = () => {
      const cfi = parseEpubCfiFromHash();
      if (!cfi) return;
      newRendition.display(cfi).catch(() => {});
    };
    window.addEventListener("hashchange", onWindowHashChangeHandler);

    resizeObserver = new ResizeObserver(() => {
      const width = viewerEl.clientWidth;
      const height = viewerEl.clientHeight;
      if (!width || !height || (width === lastRenderedWidth && height === lastRenderedHeight)) {
        return;
      }
      if (resizeTimer !== null) {
        clearTimeout(resizeTimer);
      }
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        const currentWidth = viewerEl.clientWidth;
        const currentHeight = viewerEl.clientHeight;
        if (
          currentWidth > 0 &&
          currentHeight > 0 &&
          (currentWidth !== lastRenderedWidth || currentHeight !== lastRenderedHeight)
        ) {
          lastRenderedWidth = currentWidth;
          lastRenderedHeight = currentHeight;
          rendition?.resize(currentWidth, currentHeight);
        }
      }, 100);
    });
    resizeObserver.observe(viewerEl);

    isReady.value = true;
    window.addEventListener("keydown", turnPageWithKey);
    // epub-ts forwards DOM events from each chapter iframe as it is rendered.
    newRendition.on("keydown", turnPageWithKey);
    newRendition.on("mousemove", onIframeMouseMove);
    newRendition.on("click", onIframeClick);
  } catch (error) {
    if (!isUnmounted) {
      loadFailed.value = true;
      console.error("Error loading EPUB file:", error);
    }
  }
});

onBeforeUnmount(() => {
  isUnmounted = true;
  autoHide.dispose();
  mutations.setChromeHidden(false);
  cancelPrefetch();
  window.removeEventListener("keydown", turnPageWithKey);
  window.removeEventListener("mousemove", onWindowMouseMove);
  window.removeEventListener("focusin", onWindowFocusIn);
  window.removeEventListener("focusout", onWindowFocusOut);
  rendition?.off("keydown", turnPageWithKey);
  rendition?.off("mousemove", onIframeMouseMove);
  rendition?.off("click", onIframeClick);
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (resizeTimer !== null) {
    clearTimeout(resizeTimer);
    resizeTimer = null;
  }
  if (epubHashDebounceTimer !== null) {
    clearTimeout(epubHashDebounceTimer);
    epubHashDebounceTimer = null;
  }
  if (onWindowHashChangeHandler) {
    window.removeEventListener("hashchange", onWindowHashChangeHandler);
    onWindowHashChangeHandler = null;
  }
  if (rendition && onRelocatedHandler) {
    rendition.off("relocated", onRelocatedHandler);
    onRelocatedHandler = null;
  }
  lazyResources?.destroy();
  lazyResources = null;
  if (book) {
    book.destroy();
    book = null;
  }
  rendition = null;
});
</script>

<style scoped>
.epub-container {
  position: relative;
  isolation: isolate;
  width: 100%;
  height: 100%;
  background-color: var(--background);
  transition: background-color 0.2s ease;
}

.epub-stage {
  display: flex;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding-top: calc(clamp(0.75rem, 2.5vh, 2rem) + var(--safe-area-top, 0px));
  padding-bottom: calc(clamp(0.75rem, 2.5vh, 2rem) + var(--safe-area-bottom, 0px));
  padding-inline: clamp(0.5rem, 2vw, 2rem);
}

.epub-stage.fixed-layout {
  padding: var(--safe-area-top, 0) 0 var(--safe-area-bottom, 0);
}

.loading-indicator {
  position: absolute;
  inset: 0;
  display: flex;
  justify-content: center;
  align-items: center;
  height: 100%;
  font-size: 1.2em;
  color: var(--textSecondary);
}

.epub-pages {
  width: 100%;
  height: 100%;
  min-width: 0;
  visibility: hidden;
}

.epub-pages.ready {
  visibility: visible;
}
</style>
