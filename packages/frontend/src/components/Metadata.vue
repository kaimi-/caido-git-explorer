<script setup lang="ts">
import Button from "primevue/button";
import { computed, onMounted, ref, watch } from "vue";

import HexView from "./HexView.vue";

import type { RepoStore } from "@/state/repo";

/**
 * Raw git metadata viewer (spec §7): HEAD, config, index, packed-refs,
 * description, info/refs, logs/HEAD. A file list on the left; on the right a
 * structured view (config parsed into sections) with a toggle to the raw text,
 * a hex dump for binary files (index), and an "unavailable" note for files the
 * target does not expose. Everything is rendered as text — never raw HTML.
 */
const { store } = defineProps<{ store: RepoStore }>();

const selected = ref<string>();
const showRaw = ref(false);

onMounted(() => {
  if (store.metadata.value.length === 0) void store.loadMetadata();
});

watch(
  () => store.metadata.value,
  (list) => {
    if (selected.value === undefined && list.length > 0)
      selected.value = list[0]!.path;
  },
  { immediate: true },
);

const current = computed(() =>
  store.metadata.value.find((m) => m.path === selected.value),
);
const loading = computed(() => store.metadataLoading.value);
</script>

<template>
  <div class="flex h-full min-h-0">
    <div class="w-44 overflow-auto border-r border-line-default">
      <div
        v-for="m in store.metadata.value"
        :key="m.path"
        class="px-3 py-1.5 cursor-pointer text-caption flex items-center gap-2"
        :class="[
          m.path === selected
            ? 'bg-surface-selected'
            : 'hover:bg-surface-hover',
          m.status === 'unavailable' ? 'text-fg-muted' : '',
        ]"
        @click="selected = m.path"
      >
        <i class="fas fa-file-lines w-4 text-center text-fg-subtle" />
        <span class="truncate">{{ m.label }}</span>
      </div>
      <div
        v-if="loading && store.metadata.value.length === 0"
        class="px-3 py-2 text-caption text-fg-muted"
      >
        <i class="fas fa-spinner fa-spin" /> Loading…
      </div>
    </div>

    <div class="flex-1 min-h-0 flex flex-col">
      <div
        class="flex items-center gap-2 px-3 py-1.5 text-caption border-b border-line-default"
      >
        <code v-if="current">{{ current.path }}</code>
        <span class="flex-1" />
        <Button
          v-if="current && current.config"
          :label="showRaw ? 'Structured' : 'Raw'"
          size="small"
          text
          severity="secondary"
          @click="showRaw = !showRaw"
        />
      </div>

      <div class="flex-1 min-h-0 overflow-auto">
        <div v-if="loading && !current" class="p-4 text-caption text-fg-muted">
          <i class="fas fa-spinner fa-spin" /> Loading metadata…
        </div>
        <div v-else-if="!current" class="p-4 text-caption text-fg-muted">
          No file selected.
        </div>
        <div
          v-else-if="current.status === 'unavailable'"
          class="p-4 text-caption text-fg-subtle"
        >
          <i class="fas fa-circle-minus" /> {{ current.label }} is not available
          on this target.
        </div>
        <HexView
          v-else-if="current.binary && current.bytes"
          :bytes="current.bytes"
        />
        <table
          v-else-if="current.config && !showRaw"
          class="text-caption w-full border-collapse"
        >
          <tbody>
            <template v-for="section in current.config" :key="section.name">
              <tr>
                <td colspan="2" class="px-3 pt-3 pb-1 font-bold text-fg-subtle">
                  [{{ section.name }}]
                </td>
              </tr>
              <tr v-for="entry in section.entries" :key="entry.key">
                <td class="px-3 py-0.5 align-top w-2/5 text-fg-subtle">
                  {{ entry.key }}
                </td>
                <td class="px-3 py-0.5 font-mono break-all">
                  {{ entry.value }}
                </td>
              </tr>
            </template>
          </tbody>
        </table>
        <pre
          v-else
          class="font-mono text-caption p-3 whitespace-pre-wrap break-all"
          >{{ current.text }}</pre>
      </div>
    </div>
  </div>
</template>
