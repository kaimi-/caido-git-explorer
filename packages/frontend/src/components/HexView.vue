<script setup lang="ts">
import { computed } from "vue";

import { hexRows } from "@/git/bytes";

/**
 * Hexadecimal dump of a binary blob. Each row shows the offset, the bytes in
 * hex, and the printable-ASCII rendering. All values are bound as text nodes;
 * no raw HTML is ever injected.
 */
const { bytes } = defineProps<{ bytes: Uint8Array }>();

// Cap the rendered rows so a very large blob cannot freeze the UI.
const MAX_ROWS = 4096;
const rows = computed(() => hexRows(bytes).slice(0, MAX_ROWS));
const truncated = computed(() => bytes.length > MAX_ROWS * 16);
</script>

<template>
  <div class="font-mono text-caption overflow-auto h-full p-2 leading-5">
    <div
      v-for="row in rows"
      :key="row.offset"
      class="whitespace-pre flex gap-4"
    >
      <span class="text-fg-muted">{{ row.offset }}</span>
      <span class="flex-1">{{ row.hex }}</span>
      <span class="text-fg-subtle">{{ row.ascii }}</span>
    </div>
    <p v-if="truncated" class="py-2 text-fg-muted">
      … output truncated (showing the first {{ MAX_ROWS * 16 }} bytes).
    </p>
  </div>
</template>
