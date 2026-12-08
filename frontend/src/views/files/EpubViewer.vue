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
  snapStageDimensions,
  syncSpreadSetting,
} from "./epub/layoutSync";
import { LazyArchiveResources } from "./epub/lazyArchiveResources";
import { pageTurnForKey } from "./epub/pageTurnShortcut";
import { createReaderChapterView } from "./epub/readerChapterView";
import { createReaderManager } from "./epub/readerPagination";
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
  if (window.location.hash !== newHash) history.replaceState(history.state, "", newHash);
}

function cancelHashSave() {
  if (epubHashDebounceTimer !== null) {
    clearTimeout(epubHashDebounceTimer);
    epubHashDebounceTimer = null;
  }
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

// Only recolor live pages. Font and spacing changes are applied on relayout,
// after the existing reading anchor has been captured.
watch(activePalette, () => {
  for (const contents of rendition?.getContents() ?? []) {
    setChapterStyles(contents.document, chapterCss.value);
  }
});

let book: Book | null = null;
let rendition: Rendition | null = null;
let lazyResources: LazyArchiveResources | null = null;
let epubHashDebounceTimer: number | null = null;
let resizeObserver: ResizeObserver | null = null;
let resizeTimer: number | null = null;
let readerActions = Promise.resolve();
let lastRenderedWidth = 0;
let lastRenderedHeight = 0;
let lastDevicePixelRatio = window.devicePixelRatio || 1;
let lastPointerSample = 0;
let isUnmounted = false;
let onRelocatedHandler: ((loc: Location) => void) | null = null;
let onWindowHashChangeHandler: (() => void) | null = null;

function queueReaderAction(action: (current: Rendition) => Promise<unknown>) {
  readerActions = readerActions.then(async () => {
    const current = rendition;
    if (!current || isUnmounted || !isReady.value) return;
    const previousCfi = current.location?.start?.cfi;
    try {
      await action(current);
    } catch (error) {
      if (isUnmounted) return;
      console.warn("EPUB navigation failed:", error);
      if (!current.manager.views.displayed().length) {
        // A corrupt chapter can fail after epub-ts has already removed the old view.
        try {
          await current.display(previousCfi);
        } catch {
          if (!isUnmounted) {
            isReady.value = false;
            loadFailed.value = true;
          }
        }
      }
    }
    if (isUnmounted) return;
    // epub-ts reports location on a frame, after display resolves. Let that
    // report settle before another action captures the reading anchor.
    await current.q.enqueue(() => {});
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  });
}

function queueRelayout(force = false) {
  queueReaderAction(async (current) => {
    await nextTick();
    const el = viewer.value;
    if (isUnmounted || !el) return;
    const { width, height } = snapStageDimensions(el.getBoundingClientRect());
    const dpr = window.devicePixelRatio || 1;
    if (!width || !height) return;
    if (!force && width === lastRenderedWidth && height === lastRenderedHeight && dpr === lastDevicePixelRatio) {
      return;
    }

    lastRenderedWidth = width;
    lastRenderedHeight = height;
    lastDevicePixelRatio = dpr;
    forceRelayoutRendition(
      current,
      { width, height },
      spreadModeForLayout(appearance.value.pageLayout),
      MIN_SPREAD_WIDTH,
      current.location?.start?.cfi,
    );
  });
}

function scheduleViewportRelayout() {
  if (!isReady.value) return;
  if (resizeTimer !== null) clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    resizeTimer = null;
    queueRelayout();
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
    queueRelayout(true);
  },
);

function nextPage() {
  queueReaderAction((current) => current.next());
}

function prevPage() {
  queueReaderAction((current) => current.prev());
}

function toggleToc() {
  tocOpen.value = !tocOpen.value;
}

function onSelectTocEntry(entry: TocEntry) {
  if (!entry.href) return;
  tocOpen.value = false;

  const spineHrefs = (book?.spine?.items ?? [])
    .map((item) => item.href)
    .filter((href): href is string => Boolean(href));
  const navPath = book?.packaging?.navPath || book?.packaging?.ncxPath || undefined;
  const target = resolveTocTarget(entry.href, spineHrefs, navPath);
  if (target) {
    queueReaderAction(async (current) => {
      if (await current.display(target)) selectedTocId.value = entry.id;
    });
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
    const [{ Book: EngineBook, Rendition: EngineRendition, Navigation, PageList }, refreshed] = await Promise.all([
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

    // A missing optional navigation document should not block opening the spine.
    const newBook = new EngineBook({ replacements: "none" });
    const loadNavigation = newBook.loadNavigation.bind(newBook);
    newBook.loadNavigation = async (packaging) => {
      try {
        return await loadNavigation(packaging);
      } catch {
        newBook.pageList = new PageList();
        newBook.navigation = new Navigation();
        return newBook.navigation;
      }
    };
    try {
      await newBook.open(epubUrl, "epub");
      await newBook.opened;
    } catch (error) {
      newBook.destroy();
      throw error;
    }
    if (isUnmounted) {
      newBook.destroy();
      return;
    }
    book = newBook;

    // Resolve assets on demand, without racing a separate prefetch against
    // epub-ts's async document hooks and cache.
    newBook.spine.hooks.content.register(async (doc: Document, section: { url?: string }) => {
      if (isUnmounted || !newBook.archive || !section?.url) return;
      if (!lazyResources) {
        lazyResources = new LazyArchiveResources(newBook.archive);
      }
      await lazyResources.rewriteDocument(doc, section.url);
    });

    const { metadata } = newBook.packaging;
    fixedLayout.value = metadata.layout === "pre-paginated" || newBook.displayOptions?.fixedLayout === "true";
    rightToLeft.value = metadata.direction === "rtl";
    bookTitle.value = (metadata.title ?? "").trim();
    tocEntries.value = flattenToc(newBook.navigation?.toc);

    await nextTick();
    if (isUnmounted) return;
    const initialSize = snapStageDimensions(viewerEl.getBoundingClientRect());
    lastRenderedWidth = initialSize.width;
    lastRenderedHeight = initialSize.height;
    lastDevicePixelRatio = window.devicePixelRatio || 1;

    // Explicit sizes prevent the engine's window-resize handler from racing
    // the reader's ResizeObserver and navigation queue.
    rendition = newBook.renderTo(viewerEl, {
      width: initialSize.width || "100%",
      height: initialSize.height || "100%",
      spread: spreadModeForLayout(appearance.value.pageLayout),
      minSpreadWidth: MIN_SPREAD_WIDTH,
      flow: "paginated",
      resizeOnOrientationChange: false,
      manager: createReaderManager(EngineRendition),
      view: createReaderChapterView(EngineRendition, (doc) => {
        setChapterStyles(doc, chapterCss.value, chapterFontCss.value);
      }),
    });
    const newRendition = rendition;
    await newRendition.started;
    if (isUnmounted) return;
    syncSpreadSetting(newRendition, spreadModeForLayout(appearance.value.pageLayout), MIN_SPREAD_WIDTH);

    onRelocatedHandler = (loc: Location) => {
      const start = loc.start;
      if (start?.displayed) {
        pageNumber.value = start.displayed.page ?? 0;
        pageTotal.value = start.displayed.total ?? 0;
      }
      if (start?.href) {
        currentHref.value = start.href;
        const active = findActiveTocEntry(tocEntries.value, start.href, selectedTocId.value);
        chapterTitle.value = active?.label ?? "";
        if (active?.id !== selectedTocId.value) selectedTocId.value = "";
      }

      const cfi = start?.cfi;
      if (!cfi) return;
      cancelHashSave();
      epubHashDebounceTimer = window.setTimeout(() => {
        epubHashDebounceTimer = null;
        replaceUrlHashWithEpubCfi(cfi);
      }, 300);
    };
    newRendition.on("relocated", onRelocatedHandler);

    // Restore from `#epubcfi=...` if present, else first linear chapter.
    const initialCfi = parseEpubCfiFromHash();
    if (initialCfi && newRendition.epubcfi.isCfiString(initialCfi)) {
      try {
        await newRendition.display(initialCfi);
      } catch {
        if (!isUnmounted) await newRendition.display();
      }
    } else {
      await newRendition.display();
    }
    if (isUnmounted) return;

    onWindowHashChangeHandler = () => {
      cancelHashSave();
      const cfi = parseEpubCfiFromHash();
      if (cfi && newRendition.epubcfi.isCfiString(cfi)) {
        queueReaderAction((current) => current.display(cfi));
      }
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
  window.removeEventListener("keydown", turnPageWithKey);
  window.removeEventListener("mousemove", onWindowMouseMove);
  window.removeEventListener("focusin", onWindowFocusIn);
  window.removeEventListener("focusout", onWindowFocusOut);
  window.removeEventListener("resize", scheduleViewportRelayout);
  rendition?.off("keydown", turnPageWithKey);
  rendition?.off("mousemove", onIframeMouseMove);
  rendition?.off("click", onIframeClick);
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (resizeTimer !== null) {
    clearTimeout(resizeTimer);
    resizeTimer = null;
  }
  cancelHashSave();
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
  overflow: hidden;
  visibility: hidden;
}

.epub-pages :deep(.epub-container) {
  flex-shrink: 0;
}

.epub-pages.ready {
  visibility: visible;
}
</style>
