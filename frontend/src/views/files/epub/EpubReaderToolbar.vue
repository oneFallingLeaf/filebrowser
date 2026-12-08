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
      <button
        type="button"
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
        :aria-label="$t('epub.nextPage')"
        :aria-keyshortcuts="rightToLeft ? 'ArrowLeft' : 'ArrowRight'"
        @click="$emit('next')"
      >
        <span class="chevron" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  readerFonts,
  readerLineSpacings,
  readerPageLayouts,
  readerSizes,
  readerThemes,
  type ReaderAppearance,
} from "./readerAppearance";

const theme = defineModel<ReaderAppearance["theme"]>("theme", { required: true });
const font = defineModel<ReaderAppearance["font"]>("font", { required: true });
const size = defineModel<ReaderAppearance["size"]>("size", { required: true });
const lineSpacing = defineModel<ReaderAppearance["lineSpacing"]>("lineSpacing", { required: true });
const pageLayout = defineModel<ReaderAppearance["pageLayout"]>("pageLayout", { required: true });

defineProps<{
  fixedLayout: boolean;
  rightToLeft: boolean;
  hidden: boolean;
  chapterTitle: string;
  pageNumber: number;
  pageTotal: number;
}>();

defineEmits<{
  previous: [];
  next: [];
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

.navigation,
.appearance {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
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

.navigation button {
  display: grid;
  place-items: center;
  flex: none;
  width: 2.25rem;
  cursor: pointer;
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
</style>
