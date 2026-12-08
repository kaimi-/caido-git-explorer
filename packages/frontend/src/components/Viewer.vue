<script setup lang="ts">
import Tag from "primevue/tag";
import { computed } from "vue";

import { decodeText, isBinary } from "@/git/bytes";
import type { RepoStore } from "@/state/repo";

import HexView from "./HexView.vue";
import { shortOid } from "./toolbarModel";

/**
 * File viewer. Shows the open blob's path, object id, size, and retrieval
 * status, then its content: a hex dump for binary blobs, otherwise decoded
 * UTF-8 text. Content is rendered only as text nodes (never as a raw-HTML
 * binding), so a malicious file cannot inject markup or script. A richer
 * CodeMirror view, raw/JSON modes, copy and download land in Phase 7.
 */
const props = defineProps<{ store: RepoStore }>();
const file = computed(() => props.store.openFile.value);

const binary = computed(() => {
  const b = file.value?.bytes;
  return b ? isBinary(b) : false;
});
const text = computed(() => {
  const b = file.value?.bytes;
  return b && !binary.value ? decodeText(b) : "";
});
const oidShort = computed(() => shortOid(file.value?.oid ?? null));
const sourceLabel = computed(() =>
  file.value?.source === "index" ? "from index" : "from commit",
);
</script>

<template>
  <div class="flex flex-col h-full min-h-0">
    <template v-if="file">
      <div
        class="flex items-center gap-3 px-3 py-2 text-xs flex-wrap"
        style="border-bottom: 1px solid rgba(128, 128, 128, 0.2)"
      >
        <span class="font-medium truncate">{{ file.path }}</span>
        <code v-if="oidShort" style="opacity: 0.7">{{ oidShort }}</code>
        <span style="opacity: 0.7">{{ file.size }} bytes</span>
        <span style="opacity: 0.6">{{ sourceLabel }}</span>
        <Tag v-if="binary" value="binary" severity="secondary" />
        <Tag
          v-if="file.status === 'unavailable'"
          value="unavailable"
          severity="danger"
        />
      </div>

      <div class="flex-1 min-h-0 overflow-hidden">
        <div
          v-if="file.status === 'unavailable'"
          class="p-4 text-sm"
          style="color: #d9534f"
        >
          Object could not be retrieved.
          <span v-if="file.error" style="opacity: 0.8">({{ file.error }})</span>
        </div>
        <HexView v-else-if="binary && file.bytes" :bytes="file.bytes" />
        <pre
          v-else
          class="font-mono text-xs overflow-auto h-full p-3 whitespace-pre"
        >{{ text }}</pre>
      </div>
    </template>

    <div
      v-else
      class="flex items-center justify-center h-full text-sm"
      style="opacity: 0.55"
    >
      Select a file to view its contents.
    </div>
  </div>
</template>
