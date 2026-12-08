<template>
  <transition name="toc-backdrop">
    <div
      v-if="open"
      class="epub-toc-backdrop"
      aria-hidden="true"
      @click="$emit('close')"
    />
  </transition>

  <transition name="toc-slide">
    <aside
      v-if="open"
      id="epub-toc-drawer"
      ref="drawer"
      class="epub-toc-drawer"
      role="dialog"
      :aria-label="t('epub.tableOfContents')"
      @click.stop
    >
      <div class="toc-header">
        <div class="toc-heading">
          <h2 class="toc-title">{{ t("epub.tableOfContents") }}</h2>
          <p v-if="bookTitle" class="toc-subtitle" :title="bookTitle">{{ bookTitle }}</p>
        </div>
        <button
          ref="closeButton"
          type="button"
          class="toc-close"
          :aria-label="t('general.close')"
          @click="$emit('close')"
        >
          <i class="material-symbols" aria-hidden="true">close</i>
        </button>
      </div>

      <nav v-if="entries.length > 0" class="toc-list" :aria-label="t('epub.tableOfContents')">
        <ul>
          <li
            v-for="entry in entries"
            :key="entry.id"
            class="toc-row"
            :style="{ '--toc-depth': Math.min(entry.depth, 4) }"
          >
            <button
              v-if="entry.href"
              type="button"
              class="toc-item"
              :class="{ 'is-active': entry.id === activeId }"
              :aria-current="entry.id === activeId ? 'location' : undefined"
              :title="entry.label"
              @click="$emit('select', entry)"
            >
              <span class="toc-item-label">{{ entry.label }}</span>
            </button>
            <span v-else class="toc-section-heading" :title="entry.label">
              {{ entry.label }}
            </span>
          </li>
        </ul>
      </nav>

      <div v-else class="toc-empty">
        <p>{{ t("epub.noTableOfContents") }}</p>
      </div>
    </aside>
  </transition>
</template>

<script setup lang="ts">
import { nextTick, useTemplateRef, watch } from "vue";
import { useI18n } from "@/i18n/index.ts";
import type { TocEntry } from "./tocNavigation";

const props = defineProps<{
  open: boolean;
  entries: readonly TocEntry[];
  activeId: string;
  bookTitle?: string;
}>();

defineEmits<{
  select: [entry: TocEntry];
  close: [];
}>();

const { t } = useI18n();
const drawer = useTemplateRef<HTMLElement>("drawer");
const closeButton = useTemplateRef<HTMLButtonElement>("closeButton");

watch(
  () => props.open,
  async (isOpen) => {
    if (!isOpen) return;
    await nextTick();
    const activeEl = drawer.value?.querySelector<HTMLElement>(".toc-item.is-active");
    if (activeEl) {
      activeEl.scrollIntoView({ block: "nearest" });
      activeEl.focus({ preventScroll: true });
    } else {
      closeButton.value?.focus({ preventScroll: true });
    }
  },
);
</script>

<style scoped>
.epub-toc-backdrop {
  position: absolute;
  inset: var(--header-height, 4em) 0 0;
  z-index: 3;
  background: rgb(0 0 0 / 28%);
}

.epub-toc-drawer {
  position: absolute;
  top: var(--header-height, 4em);
  right: 0;
  bottom: 0;
  z-index: 4;
  display: flex;
  flex-direction: column;
  width: min(22rem, 88vw);
  background: var(--panel-bg, var(--surfacePrimary));
  backdrop-filter: var(--panel-blur, blur(10px));
  border-left: 1px solid var(--divider);
  color: var(--textPrimary);
  box-shadow: -8px 0 28px rgb(0 0 0 / 18%);
  padding-right: var(--safe-area-right, 0px);
  padding-bottom: var(--safe-area-bottom, 0px);
}

.toc-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding: 0.85rem 0.9rem 0.75rem 1.05rem;
  border-bottom: 1px solid var(--divider);
  flex: none;
}

.toc-heading {
  min-width: 0;
}

.toc-title {
  margin: 0;
  font-size: 0.98rem;
  font-weight: 600;
  line-height: 1.3;
  color: var(--textPrimary);
}

.toc-subtitle {
  margin: 0.15rem 0 0;
  font-size: 0.78rem;
  color: var(--textSecondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.toc-close {
  display: grid;
  place-items: center;
  flex: none;
  width: 2rem;
  height: 2rem;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--borderRadius);
  background: transparent;
  color: var(--textSecondary);
  cursor: pointer;
}

.toc-close:hover {
  background: var(--hoverOverlay);
  color: var(--textPrimary);
}

.toc-close .material-symbols {
  font-size: 1.25rem;
}

.toc-list {
  flex: 1 1 auto;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0.45rem 0.5rem 0.9rem;
}

.toc-list ul {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.125rem;
}

.toc-row {
  min-width: 0;
}

.toc-item,
.toc-section-heading {
  display: block;
  width: 100%;
  text-align: start;
  padding-block: 0.52rem;
  padding-inline-start: calc(0.65rem + var(--toc-depth, 0) * 0.95rem);
  padding-inline-end: 0.65rem;
  border-radius: calc(var(--borderRadius) * 0.65);
  font-size: 0.88rem;
  line-height: 1.35;
}

.toc-item {
  border: 0;
  border-inline-start: 2px solid transparent;
  background: transparent;
  color: var(--textPrimary);
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.toc-item:hover {
  background: var(--hoverOverlay);
}

.toc-item:focus-visible,
.toc-close:focus-visible {
  outline: 2px solid var(--primaryColor);
  outline-offset: -2px;
}

.toc-item.is-active {
  border-inline-start-color: var(--primaryColor);
  background: color-mix(in srgb, var(--primaryColor) 14%, transparent);
  color: var(--primaryColor);
  font-weight: 600;
}

.toc-item-label {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.toc-section-heading {
  color: var(--textSecondary);
  font-size: 0.78rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  margin-top: 0.35rem;
}

.toc-empty {
  flex: 1 1 auto;
  display: grid;
  place-items: center;
  padding: 1.5rem;
  text-align: center;
  color: var(--textSecondary);
  font-size: 0.9rem;
}

.toc-backdrop-enter-active,
.toc-backdrop-leave-active {
  transition: opacity 0.2s ease;
}

.toc-backdrop-enter-from,
.toc-backdrop-leave-to {
  opacity: 0;
}

.toc-slide-enter-active,
.toc-slide-leave-active {
  transition: transform 0.22s cubic-bezier(0.2, 0, 0, 1);
}

.toc-slide-enter-from,
.toc-slide-leave-to {
  transform: translateX(100%);
}

@media (prefers-reduced-motion: reduce) {
  .toc-backdrop-enter-active,
  .toc-backdrop-leave-active,
  .toc-slide-enter-active,
  .toc-slide-leave-active,
  .toc-item {
    transition: none;
  }
}
</style>
