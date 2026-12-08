<template>
  <div class="navigation" role="group" :aria-label="$t('epub.readerControls')">
    <button type="button" :aria-label="$t('epub.previousPage')"
      :aria-keyshortcuts="rightToLeft ? 'ArrowRight' : 'ArrowLeft'" @click="$emit('previous')">
      <span class="chevron previous" aria-hidden="true" />
    </button>
    <template v-if="!fixedLayout">
      <div class="appearance">
        <label>
          <span>{{ $t('epub.theme') }}</span>
          <select v-model="theme">
            <option v-for="option in readerThemes" :key="option" :value="option">{{ $t(`epub.themes.${option}`) }}</option>
          </select>
        </label>
        <label>
          <span>{{ $t('epub.font') }}</span>
          <select v-model="font">
            <option v-for="option in readerFonts" :key="option" :value="option">{{ $t(`epub.fonts.${option}`) }}</option>
          </select>
        </label>
        <label>
          <span>{{ $t('epub.textSize') }}</span>
          <select v-model="size">
            <option v-for="option in readerSizes" :key="option" :value="option">{{ `${option}%` }}</option>
          </select>
        </label>
      </div>
    </template>
    <button type="button" :aria-label="$t('epub.nextPage')"
      :aria-keyshortcuts="rightToLeft ? 'ArrowLeft' : 'ArrowRight'" @click="$emit('next')">
      <span class="chevron" aria-hidden="true" />
    </button>
  </div>
</template>

<script setup lang="ts">
import { readerFonts, readerSizes, readerThemes, type ReaderAppearance } from "./readerAppearance";

defineProps<{ fixedLayout: boolean; rightToLeft: boolean }>();
defineEmits<{ previous: []; next: [] }>();
const theme = defineModel<ReaderAppearance["theme"]>("theme", { required: true });
const font = defineModel<ReaderAppearance["font"]>("font", { required: true });
const size = defineModel<ReaderAppearance["size"]>("size", { required: true });
</script>

<style scoped>
.navigation, .appearance {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
}

.navigation {
  padding: 0.35rem 0.5rem;
  background: var(--surfacePrimary);
  color: var(--textPrimary);
}

.appearance {
  flex-wrap: wrap;
}

.appearance label {
  display: grid;
  gap: 0.15rem;
  font-size: 0.8rem;
}

.navigation button, .appearance select {
  min-height: 2rem;
  padding: 0.15rem 0.35rem;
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
  border: solid currentColor;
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
