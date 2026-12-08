<script setup lang="ts">
import Button from "primevue/button";
import Tag from "primevue/tag";
import { computed, ref, watch } from "vue";

import FileHistoryDialog from "./FileHistoryDialog.vue";
import HexView from "./HexView.vue";
// NOTE: imported statically on purpose. The Caido packager (caido-dev) ships a
// single frontend/index.js and does not carry sibling chunks, so a dynamic
// import() of SourceView would emit a chunk that 404s at runtime in Caido.
// CodeMirror therefore stays in the entry bundle.
import SourceView from "./SourceView.vue";
import { shortOid } from "./toolbarModel";
import {
  availableViews,
  downloadName,
  languageFor,
  prettyJson,
  type ViewMode,
} from "./viewerModel";

import { decodeText, isBinary } from "@/git/bytes";
import type { RepoStore } from "@/state/repo";

/**
 * File viewer. Shows the open blob's path, object id, size, source and status,
 * then its content in one of several views: a read-only CodeMirror source view
 * (highlight, line numbers, in-file search, word-wrap toggle), raw text, a hex
 * dump, or pretty-printed JSON. Copy and download act on the decoded bytes.
 * Content is only ever displayed as text, never as HTML and never executed.
 */
const props = defineProps<{ store: RepoStore }>();
const file = computed(() => props.store.openFile.value);

const binary = computed(() => {
  const b = file.value?.bytes;
  return b ? isBinary(b) : false;
});
const text = computed(() => {
  const b = file.value?.bytes;
  return b ? decodeText(b) : "";
});
const views = computed(() => availableViews(binary.value));
const mode = ref<ViewMode>("source");
const wrap = ref(false);

// Reset the view mode whenever a new file opens (binary → hex, text → source).
watch(
  () => [file.value?.path, binary.value] as const,
  () => {
    mode.value = views.value[0] ?? "raw";
  },
);

const json = computed(() => prettyJson(text.value));
const historyOpen = ref(false);
const oidShort = computed(() => shortOid(file.value?.oid ?? null));
const sourceLabel = computed(() =>
  file.value?.source === "index" ? "from index" : "from commit",
);
const language = computed(() => languageFor(file.value?.path ?? ""));

async function copy(): Promise<void> {
  const content = mode.value === "json" ? json.value.text : text.value;
  try {
    await navigator.clipboard.writeText(content);
  } catch {
    /* clipboard denied — no-op */
  }
}

function download(): void {
  const bytes = file.value?.bytes;
  if (!bytes) return;
  const blob = new Blob([bytes], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = downloadName(file.value.path);
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const viewLabel: Record<ViewMode, string> = {
  source: "Source",
  raw: "Raw",
  hex: "Hex",
  json: "JSON",
};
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

      <div
        v-if="file.status !== 'unavailable'"
        class="flex items-center gap-1 px-3 py-1 text-xs"
        style="border-bottom: 1px solid rgba(128, 128, 128, 0.15)"
      >
        <Button
          v-for="v in views"
          :key="v"
          :label="viewLabel[v]"
          size="small"
          :text="mode !== v"
          :severity="mode === v ? 'primary' : 'secondary'"
          @click="mode = v"
        />
        <span class="flex-1" />
        <Button
          label="History"
          icon="fas fa-clock-rotate-left"
          size="small"
          text
          severity="secondary"
          :disabled="file.source === 'index'"
          @click="historyOpen = true"
        />
        <Button
          v-if="mode === 'source' || mode === 'raw' || mode === 'json'"
          :label="wrap ? 'No wrap' : 'Wrap'"
          icon="fas fa-text-width"
          size="small"
          text
          severity="secondary"
          @click="wrap = !wrap"
        />
        <Button
          label="Copy"
          icon="fas fa-copy"
          size="small"
          text
          severity="secondary"
          :disabled="binary && mode !== 'json'"
          @click="copy"
        />
        <Button
          label="Download"
          icon="fas fa-download"
          size="small"
          text
          severity="secondary"
          @click="download"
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
        <HexView v-else-if="mode === 'hex' && file.bytes" :bytes="file.bytes" />
        <SourceView
          v-else-if="mode === 'source'"
          :text="text"
          :language="language"
          :wrap="wrap"
        />
        <pre
          v-else-if="mode === 'json'"
          class="font-mono text-xs overflow-auto h-full p-3"
          :class="wrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'"
          >{{ json.text }}</pre>
        <pre
          v-else
          class="font-mono text-xs overflow-auto h-full p-3"
          :class="wrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'"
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

    <FileHistoryDialog
      v-model:visible="historyOpen"
      :store="store"
      :path="file?.path ?? null"
    />
  </div>
</template>
