<template>
  <div
    class="epub-toolbar"
    :class="{ 'is-hidden': hidden }"
    role="group"
    :aria-label="$t('epub.readerControls')"
    @mouseenter="$emit('menuEnter')"
    @mouseleave="$emit('menuLeave')"
  >
    <div v-if="chapterTitle || pageTotal > 0" class="progress-bar">
      <span v-if="chapterTitle" class="chapter-title" :title="chapterTitle">{{ chapterTitle }}</span>
      <span v-if="pageTotal > 0" class="page-counter">{{ `${pageNumber} / ${pageTotal}` }}</span>
    </div>

    <div class="navigation">
      <div class="navigation-spacer" aria-hidden="true" />

      <div class="navigation-main">
        <button
          type="button"
          class="page-nav"
          :aria-label="$t('epub.previousPage')"
          :aria-keyshortcuts="rightToLeft ? 'ArrowRight' : 'ArrowLeft'"
          @click="$emit('previous')"
        >
          <span class="chevron previous" aria-hidden="true" />
        </button>

        <div class="appearance">
          <label>
            <span>{{ $t('epub.pageLayout') }}</span>
            <select v-model="pageLayout">
              <option v-for="option in readerPageLayouts" :key="option" :value="option">
                {{ $t(`epub.layouts.${option}`) }}
              </option>
            </select>
          </label>

          <template v-if="!fixedLayout">
            <label>
              <span>{{ $t('epub.theme') }}</span>
              <select v-model="theme">
                <option v-for="option in readerThemes" :key="option" :value="option">
                  {{ $t(`epub.themes.${option}`) }}
                </option>
              </select>
            </label>
            <label>
              <span>{{ $t('epub.font') }}</span>
              <select v-model="font">
                <option v-for="option in readerFonts" :key="option" :value="option">
                  {{ $t(`epub.fonts.${option}`) }}
                </option>
              </select>
            </label>
            <label>
              <span>{{ $t('epub.textSize') }}</span>
              <select v-model="size">
                <option v-for="option in readerSizes" :key="option" :value="option">
                  {{ `${option}%` }}
                </option>
              </select>
            </label>
            <label>
              <span>{{ $t('epub.lineSpacing') }}</span>
              <select v-model="lineSpacing">
                <option v-for="option in readerLineSpacings" :key="option" :value="option">
                  {{ $t(`epub.lineSpacings.${option}`) }}
                </option>
              </select>
            </label>
          </template>
        </div>

        <button
          type="button"
          class="page-nav"
          :aria-label="$t('epub.nextPage')"
          :aria-keyshortcuts="rightToLeft ? 'ArrowLeft' : 'ArrowRight'"
          @click="$emit('next')"
        >
          <span class="chevron" aria-hidden="true" />
        </button>
      </div>

      <div class="navigation-trailing">
        <button
          type="button"
          class="toc-button"
          :class="{ 'is-active': tocOpen }"
          :aria-label="t('epub.tableOfContents')"
          :aria-expanded="tocOpen"
          aria-controls="epub-toc-drawer"
          :title="t('epub.tableOfContents')"
          @click="$emit('toggleToc')"
        >
          <i class="material-symbols" aria-hidden="true">format_list_bulleted</i>
          <span class="toc-button-label">{{ t("epub.contents") }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from "@/i18n/index.ts";
import {
  readerFonts,
  readerLineSpacings,
  readerPageLayouts,
  readerSizes,
  readerThemes,
  type ReaderAppearance,
} from "./readerAppearance";

const { t } = useI18n();

const theme = defineModel<ReaderAppearance["theme"]>("theme", { required: true });
const font = defineModel<ReaderAppearance["font"]>("font", { required: true });
const size = defineModel<ReaderAppearance["size"]>("size", { required: true });
const lineSpacing = defineModel<ReaderAppearance["lineSpacing"]>("lineSpacing", { required: true });
const pageLayout = defineModel<ReaderAppearance["pageLayout"]>("pageLayout", { required: true });

defineProps<{
  fixedLayout: boolean;
  rightToLeft: boolean;
  hidden: boolean;
  tocOpen: boolean;
  chapterTitle: string;
  pageNumber: number;
  pageTotal: number;
}>();

defineEmits<{
  previous: [];
  next: [];
  toggleToc: [];
  menuEnter: [];
  menuLeave: [];
}>();
</script>

<style scoped>
.epub-toolbar {
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  z-index: 2;
  display: grid;
  gap: 0.3rem;
  padding: 0.4rem 0.65rem calc(0.45rem + var(--safe-area-bottom, 0px));
  background: var(--panel-bg, var(--surfacePrimary));
  backdrop-filter: var(--panel-blur, blur(10px));
  border-top: 1px solid var(--divider);
  color: var(--textPrimary);
  box-shadow: 0 -4px 20px rgb(0 0 0 / 12%);
  transition: transform 0.22s ease, opacity 0.22s ease;
}

.epub-toolbar.is-hidden {
  transform: translateY(100%);
  opacity: 0;
  pointer-events: none;
}

@media (prefers-reduced-motion: reduce) {
  .epub-toolbar {
    transition: none;
  }
}

.progress-bar {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  min-width: 0;
  font-size: 0.78rem;
  color: var(--textSecondary);
}

.chapter-title {
  min-width: 0;
  max-width: min(65vw, 34rem);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.page-counter {
  flex: none;
  font-variant-numeric: tabular-nums;
}

.navigation {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 0.5rem;
}

.navigation-main,
.appearance {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
}

.navigation-main {
  min-width: 0;
}

.navigation-trailing {
  display: flex;
  align-items: center;
  justify-content: flex-end;
}

.appearance {
  flex-wrap: wrap;
}

.appearance label {
  display: grid;
  gap: 0.15rem;
  font-size: 0.75rem;
  color: var(--textSecondary);
}

.navigation button,
.appearance select {
  min-height: 2rem;
  padding: 0.15rem 0.4rem;
  border: 1px solid var(--divider);
  border-radius: var(--borderRadius);
  background: var(--surfacePrimary);
  color: var(--textPrimary);
}

.navigation button.page-nav {
  display: grid;
  place-items: center;
  flex: none;
  width: 2.25rem;
  cursor: pointer;
}

.toc-button {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.2rem 0.6rem;
  font-size: 0.82rem;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.toc-button .material-symbols {
  font-size: 1.15rem;
}

.toc-button.is-active {
  border-color: var(--primaryColor);
  background: color-mix(in srgb, var(--primaryColor) 14%, transparent);
  color: var(--primaryColor);
}

.chevron {
  width: 0.55rem;
  height: 0.55rem;
  border: solid currentcolor;
  border-width: 0.14rem 0.14rem 0 0;
  transform: rotate(45deg);
}

.chevron.previous {
  transform: rotate(-135deg);
}

.navigation button:hover {
  background: var(--hoverOverlay);
}

.toc-button.is-active:hover {
  background: color-mix(in srgb, var(--primaryColor) 20%, transparent);
}

@media (width <= 840px) {
  .navigation {
    grid-template-columns: 1fr auto;
  }

  .navigation-spacer {
    display: none;
  }
}

@media (width <= 540px) {
  .toc-button {
    padding: 0.15rem 0.45rem;
  }

  .toc-button-label {
    display: none;
  }
}
</style>
