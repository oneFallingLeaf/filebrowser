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
      :toc-open="tocOpen"
      :chapter-title="chapterTitle"
      :page-number="pageNumber"
      :page-total="pageTotal"
      @previous="prevPage"
      @next="nextPage"
      @toggle-toc="toggleToc"
      @menu-enter="autoHide.setMenuHovered(true)"
      @menu-leave="autoHide.setMenuHovered(false)"
    />
    <EpubTocDrawer
      v-if="!loadFailed && isReady"
      :open="tocOpen"
      :entries="tocEntries"
      :active-id="activeTocId"
      :book-title="bookTitle"
      @select="onSelectTocEntry"
      @close="tocOpen = false"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from "vue";
import type { Book, Location, Rendition } from "@likecoin/epub-ts";
import { state, mutations, getters } from "@/store/index.ts";
import { resourcesApi } from "@/api/index.js";
import { ensureViewToken, requestViewIdentity, getCachedViewToken, getRequestViewToken } from "@/api/viewToken.js";
import { useI18n } from "@/i18n/index.ts";
import EpubReaderToolbar from "./epub/EpubReaderToolbar.vue";
import EpubTocDrawer from "./epub/EpubTocDrawer.vue";
import { AutoHideMenus, shouldToggleMenusForClick } from "./epub/autoHideMenus";
import {
  forceRelayoutRendition,
  snapPaginatedScroll,
  snapStageDimensions,
  snapStageHeight,
  snapStageWidth,
  syncSpreadSetting,
} from "./epub/layoutSync";
import { LazyArchiveResources } from "./epub/lazyArchiveResources";
import { pageTurnForKey } from "./epub/pageTurnShortcut";
import {
  findActiveTocEntry,
  flattenToc,
  resolveTocTarget,
  type TocEntry,
} from "./epub/tocNavigation";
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

const isReady = ref(false);
const loadFailed = ref(false);
const fixedLayout = ref(false);
const rightToLeft = ref(false);
const chapterTitle = ref("");
const bookTitle = ref("");
const tocOpen = ref(false);
const tocEntries = ref<TocEntry[]>([]);
const currentHref = ref("");
const selectedTocId = ref("");
const pageNumber = ref(0);
const pageTotal = ref(0);
const menusHidden = ref(false);
const viewer = useTemplateRef<HTMLElement>("viewer");
const appearance = ref(readReaderAppearance());

const activeTocEntry = computed(() =>
  findActiveTocEntry(tocEntries.value, currentHref.value, selectedTocId.value),
);
const activeTocId = computed(() => activeTocEntry.value?.id ?? "");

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

const hasExternalOverlay = computed(
  () => state.prompts.length > 0 || state.isSearchActive || getters.isSidebarVisible(),
);

const shouldPinMenus = computed(
  () => !isReady.value || loadFailed.value || tocOpen.value || hasExternalOverlay.value,
);

watch(hasExternalOverlay, (active) => {
  if (active) tocOpen.value = false;
});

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
let lastDevicePixelRatio = window.devicePixelRatio || 1;
let lastPointerSample = 0;
let isUnmounted = false;
let onRelocatedHandler: ((loc: Location) => void) | null = null;
let onResizedHandler: ((size: { width: number; height: number }) => void) | null = null;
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

  const size = snapStageDimensions(viewerEl.getBoundingClientRect());
  if (size.width > 0 && size.height > 0) {
    lastRenderedWidth = size.width;
    lastRenderedHeight = size.height;
    lastDevicePixelRatio = window.devicePixelRatio || 1;
    forceRelayoutRendition(
      currentRendition,
      size,
      spreadModeForLayout(appearance.value.pageLayout),
      MIN_SPREAD_WIDTH,
      cfi || undefined,
    );
  }
}

function scheduleViewportRelayout() {
  const viewerEl = viewer.value;
  if (!viewerEl || !isReady.value) return;
  const size = snapStageDimensions(viewerEl.getBoundingClientRect());
  const dpr = window.devicePixelRatio || 1;
  if (
    !size.width ||
    !size.height ||
    (size.width === lastRenderedWidth &&
      size.height === lastRenderedHeight &&
      dpr === lastDevicePixelRatio)
  ) {
    return;
  }
  if (resizeTimer !== null) {
    clearTimeout(resizeTimer);
  }
  resizeTimer = window.setTimeout(() => {
    resizeTimer = null;
    const currentRendition = rendition;
    const el = viewer.value;
    if (isUnmounted || !currentRendition || !el) return;
    const current = snapStageDimensions(el.getBoundingClientRect());
    const currentDpr = window.devicePixelRatio || 1;
    if (
      current.width > 0 &&
      current.height > 0 &&
      (current.width !== lastRenderedWidth ||
        current.height !== lastRenderedHeight ||
        currentDpr !== lastDevicePixelRatio)
    ) {
      const cfi = cfiToString(currentRendition.location?.start?.cfi);
      lastRenderedWidth = current.width;
      lastRenderedHeight = current.height;
      lastDevicePixelRatio = currentDpr;
      forceRelayoutRendition(
        currentRendition,
        current,
        spreadModeForLayout(appearance.value.pageLayout),
        MIN_SPREAD_WIDTH,
        cfi || undefined,
      );
    }
  }, 100);
}

watch(
  [
    () => appearance.value.pageLayout,
    pageMaxWidth,
    () => appearance.value.font,
    () => appearance.value.size,
    () => appearance.value.lineSpacing,
  ],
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

function toggleToc() {
  tocOpen.value = !tocOpen.value;
}

function onSelectTocEntry(entry: TocEntry) {
  if (!entry.href) return;
  selectedTocId.value = entry.id;
  chapterTitle.value = entry.label;
  tocOpen.value = false;

  const spineHrefs = (book?.spine?.items ?? [])
    .map((item) => item.href)
    .filter((href): href is string => Boolean(href));
  const navPath = book?.packaging?.navPath || book?.packaging?.ncxPath || undefined;
  const target = resolveTocTarget(entry.href, spineHrefs, navPath);
  if (target) {
    void rendition?.display(target).catch(() => {});
  }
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
  if (target?.closest?.(".epub-toolbar, .epub-toc-drawer, .epub-toc-backdrop")) return;
  const selection = window.getSelection?.()?.toString() ?? "";
  if (shouldToggleMenusForClick(target, selection)) {
    autoHide.toggle();
  }
}

function updateMenuFocusState() {
  const active = document.activeElement;
  const inMenu = Boolean(active?.closest?.("header.flexbar, .epub-toolbar, .epub-toc-drawer"));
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

  if (tocOpen.value) {
    if (
      event.key === "Escape" &&
      !event.defaultPrevented &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault();
      tocOpen.value = false;
    }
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
    newRendition.hooks.content.register((contents: { document: Document; expand?: () => void }) => {
      setChapterStyles(contents.document, chapterCss.value, chapterFontCss.value);
      const fonts = contents.document.fonts;
      if (appearance.value.font !== "publisher" && fonts?.ready) {
        void fonts.ready.then(() => {
          if (isUnmounted || rendition !== newRendition) return;
          contents.expand?.();
          snapPaginatedScroll(newRendition, rightToLeft.value);
        });
      }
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
              created.size = (width, height) => {
                const measured = snapStageDimensions(viewerEl.getBoundingClientRect());
                const nextWidth =
                  typeof width === "number" && width > 0
                    ? snapStageWidth(width)
                    : measured.width || width || "100%";
                const nextHeight =
                  typeof height === "number" && height > 0
                    ? snapStageHeight(height)
                    : measured.height || height || "100%";
                return size(nextWidth, nextHeight);
              };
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
    bookTitle.value = (newBook.packaging?.metadata?.title ?? "").trim();
    tocEntries.value = flattenToc(newBook.navigation?.toc);
    syncSpreadSetting(newRendition, spreadModeForLayout(appearance.value.pageLayout), MIN_SPREAD_WIDTH);

    onResizedHandler = (size: { width: number; height: number }) => {
      if (size.width > 0 && size.height > 0) {
        lastRenderedWidth = size.width;
        lastRenderedHeight = size.height;
      }
    };
    newRendition.on("resized", onResizedHandler);

    // Wait for Vue to apply any fixedLayout maxWidth update before attachTo/display measures viewerEl.
    await nextTick();
    if (isUnmounted) return;
    const initialSize = snapStageDimensions(viewerEl.getBoundingClientRect());
    lastRenderedWidth = initialSize.width;
    lastRenderedHeight = initialSize.height;
    lastDevicePixelRatio = window.devicePixelRatio || 1;

    onRelocatedHandler = (loc: Location) => {
      snapPaginatedScroll(newRendition, rightToLeft.value);
      const start = loc?.start;
      if (start?.displayed) {
        pageNumber.value = start.displayed.page ?? 0;
        pageTotal.value = start.displayed.total ?? 0;
      }
      if (start?.href) {
        currentHref.value = start.href;
        const active = findActiveTocEntry(tocEntries.value, start.href, selectedTocId.value);
        if (active) {
          chapterTitle.value = active.label;
          if (selectedTocId.value && active.id !== selectedTocId.value) {
            selectedTocId.value = "";
          }
        } else {
          selectedTocId.value = "";
        }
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

    resizeObserver = new ResizeObserver(scheduleViewportRelayout);
    resizeObserver.observe(viewerEl);
    window.addEventListener("resize", scheduleViewportRelayout);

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
  window.removeEventListener("resize", scheduleViewportRelayout);
  rendition?.off("keydown", turnPageWithKey);
  rendition?.off("mousemove", onIframeMouseMove);
  rendition?.off("click", onIframeClick);
  if (rendition && onResizedHandler) {
    rendition.off("resized", onResizedHandler);
    onResizedHandler = null;
  }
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
  display: flex;
  justify-content: center;
  width: 100%;
  height: 100%;
  min-width: 0;
  visibility: hidden;
}

.epub-pages.ready {
  visibility: visible;
}
</style>
