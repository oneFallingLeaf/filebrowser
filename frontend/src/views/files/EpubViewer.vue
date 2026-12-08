<template>
  <div class="epub-container">
    <div ref="viewer" class="epub-pages" :class="{ ready: isReady }"></div>
    <div v-if="!isReady" class="loading-indicator" role="status">
      <p>{{ loadFailed ? $t("epub.openError") : $t("general.loading", { suffix: "..." }) }}</p>
    </div>
    <EpubReaderToolbar
      v-if="!loadFailed"
      v-show="isReady"
      v-model:theme="appearance.theme"
      v-model:font="appearance.font"
      v-model:size="appearance.size"
      :fixed-layout="fixedLayout"
      :right-to-left="rightToLeft"
      @previous="prevPage"
      @next="nextPage"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { Book, Rendition } from "@likecoin/epub-ts";
import { state, mutations, getters } from "@/store";
import { resourcesApi } from "@/api";
import { ensureViewToken, requestViewIdentity, getCachedViewToken, getRequestViewToken } from "@/api/viewToken.js";
import EpubReaderToolbar from "./epub/EpubReaderToolbar.vue";
import { pageTurnForKey } from "./epub/pageTurnShortcut";
import { chapterStyles, readReaderAppearance, saveReaderAppearance, setChapterStyles } from "./epub/readerAppearance";

defineOptions({ name: "epubViewer" });

/** Hash format: `#epubcfi=<encodeURIComponent(epub-cfi)>` — distinct from listing `#filename` hashes. */
const EPUB_HASH_PREFIX = "epubcfi=";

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
const viewer = ref<HTMLElement | null>(null);
const appearance = ref(readReaderAppearance());
const chapterCss = computed(() => chapterStyles(appearance.value, getters.isDarkMode(), fixedLayout.value));

watch(appearance, saveReaderAppearance, { deep: true });
watch(chapterCss, (css) => {
  for (const contents of rendition?.getContents() ?? []) {
    setChapterStyles(contents.document, css);
  }
});

let book: Book | null = null;
let rendition: Rendition | null = null;
let epubHashDebounceTimer: number | null = null;
let resizeObserver: ResizeObserver | null = null;
let resizeTimer: number | null = null;
let isUnmounted = false;
let onRelocatedHandler: ((loc: unknown) => void) | null = null;
let onWindowHashChangeHandler: (() => void) | null = null;

function nextPage() {
  void rendition?.next();
}

function prevPage() {
  void rendition?.prev();
}

function turnPageWithKey(event: KeyboardEvent) {
  if (!isReady.value || getters.currentView() !== "epubViewer" ||
    state.isSearchActive || state.prompts.length || !viewer.value?.getClientRects().length) return;

  const turn = pageTurnForKey(event, rightToLeft.value);
  if (!turn) return;
  event.preventDefault();
  if (event.repeat) return;
  if (turn === "next") nextPage();
  else prevPage();
}

onMounted(async () => {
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
  try {
    const viewIdentity = requestViewIdentity(state.req);
    let viewToken: string | undefined =
      getRequestViewToken(state.req) ?? getCachedViewToken(state.req.source ?? "");
    try {
      const refreshed = await ensureViewToken(state.req.source ?? "");
      if (refreshed) {
        viewToken = refreshed;
        if (requestViewIdentity(state.req) === viewIdentity) {
          mutations.setRequestViewToken(refreshed);
        }
      }
    } catch (err) {
      console.warn("Failed to refresh view token for EPUB preview:", err);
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

    // Initialize the EPUB book (async)
    const { default: ePub } = await import("@likecoin/epub-ts");
    const viewerEl = viewer.value;
    if (isUnmounted || !viewerEl) return;
    const newBook = ePub(epubUrl, { openAs: "epub" });
    book = newBook;
    newBook.on("openFailed", () => { loadFailed.value = true; });

    // Pass this instance's element; the file view may mount multiple preview panes.
    const newRendition = newBook.renderTo(viewerEl, {
      width: "100%",
      height: "100%",
      spread: "auto",
      flow: "paginated",
    });
    rendition = newRendition;
    newRendition.hooks.content.register((contents: { document: Document }) => {
      setChapterStyles(contents.document, chapterCss.value);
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

    // restore from `#epubcfi=...` if present, else first linear chapter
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

    onRelocatedHandler = (loc: unknown) => {
      const start = (loc as { start?: { cfi?: unknown } })?.start;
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

    onWindowHashChangeHandler = () => {
      const cfi = parseEpubCfiFromHash();
      if (!cfi) return;
      newRendition.display(cfi).catch(() => {});
    };
    window.addEventListener("hashchange", onWindowHashChangeHandler);

    resizeObserver = new ResizeObserver(() => {
      if (resizeTimer !== null) {
        clearTimeout(resizeTimer);
      }
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        if (viewerEl.clientWidth && viewerEl.clientHeight) {
          rendition?.resize(viewerEl.clientWidth, viewerEl.clientHeight);
        }
      }, 100);
    });
    resizeObserver.observe(viewerEl);

    isReady.value = true;
    window.addEventListener("keydown", turnPageWithKey);
    // epub-ts forwards key events from each chapter iframe as it is rendered.
    newRendition.on("keydown", turnPageWithKey);
  } catch (error) {
    if (!isUnmounted) {
      loadFailed.value = true;
      console.error("Error loading EPUB file:", error);
    }
  }
});

onBeforeUnmount(() => {
  isUnmounted = true;
  window.removeEventListener("keydown", turnPageWithKey);
  rendition?.off("keydown", turnPageWithKey);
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
  if (book) {
    book.destroy();
  }
});
</script>

<style scoped>
.epub-container {
  position: relative;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  width: 100%;
  height: 100%;
  background-color: var(--background);
  z-index: 1000;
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
  min-width: 0;
  visibility: hidden;
}

.epub-pages.ready {
  visibility: visible;
}
</style>
