<script setup lang="ts">
import Button from "primevue/button";
import Splitter from "primevue/splitter";
import SplitterPanel from "primevue/splitterpanel";
import { onMounted, onUnmounted, ref, watch } from "vue";

import Diagnostics from "@/components/Diagnostics.vue";
import ExportDialog from "@/components/ExportDialog.vue";
import History from "@/components/History.vue";
import Metadata from "@/components/Metadata.vue";
import RequestLog from "@/components/RequestLog.vue";
import Toolbar from "@/components/Toolbar.vue";
import Tree from "@/components/Tree.vue";
import Viewer from "@/components/Viewer.vue";
import { consumePendingOpen, pendingOpen } from "@/integration/openSignal";
import { useSDK } from "@/plugins/sdk";
import { createRepoStore } from "@/state/repo";
import { createRepoBackend } from "@/state/repoBackend";

/**
 * Git Explorer page. A repository toolbar; a view switch (Explorer / History /
 * Metadata) with an Export action; then the active view, and a collapsible
 * request log mirroring every backend fetch. The store owns all repository
 * state and is created once here.
 */
const sdk = useSDK();
const store = createRepoStore(createRepoBackend(sdk));

type View = "explorer" | "history" | "metadata";
const view = ref<View>("explorer");
const showLog = ref(true);
const showDiag = ref(false);

/**
 * Explorer splitter. Caido's Classic preset draws a transparent gutter with a
 * short floating grip, which reads as a stray line between these flat panels.
 * Draw a full-height divider instead (brighter on hover, like a VS Code sash)
 * and hide the grip, keeping it focusable so keyboard resizing still works.
 * `mergeProps` adds these classes to the preset's instead of replacing them.
 */
const splitterPt = {
  gutter: { class: "border-l border-line-default hover:border-line-strong" },
  gutterHandle: { class: "opacity-0 focus-visible:opacity-100" },
};
const splitterPtOptions = { mergeProps: true };

function setView(v: View): void {
  view.value = v;
}

function browseCommit(oid: string): void {
  void store.selectRef(oid);
  view.value = "explorer";
}

/** Act on an "open from request" signal: connect to the derived repository. */
function openPending(): void {
  const open = consumePendingOpen();
  if (!open) return;
  view.value = "explorer";
  void store.connect(open.baseUrl, open.auth);
}

let subscription: { stop: () => void } | undefined;
onMounted(() => {
  subscription = sdk.backend.onEvent("fetch:log", (payload) =>
    store.logFetch(payload),
  );
  openPending(); // a command may have set this before the page mounted
});
// And while the page is already open, react to a later command.
watch(pendingOpen, (v) => {
  if (v) openPending();
});
onUnmounted(() => subscription?.stop());
</script>

<template>
  <div class="flex flex-col h-full w-full">
    <Toolbar :store="store" />

    <div
      class="flex items-center gap-1 px-3 py-1 text-caption border-b border-line-default"
    >
      <Button
        label="Explorer"
        icon="fas fa-folder-tree"
        size="small"
        :text="view !== 'explorer'"
        :severity="view === 'explorer' ? 'primary' : 'secondary'"
        @click="setView('explorer')"
      />
      <Button
        label="History"
        icon="fas fa-clock-rotate-left"
        size="small"
        :text="view !== 'history'"
        :severity="view === 'history' ? 'primary' : 'secondary'"
        :disabled="store.connection.value.status !== 'connected'"
        @click="setView('history')"
      />
      <Button
        label="Metadata"
        icon="fas fa-gears"
        size="small"
        :text="view !== 'metadata'"
        :severity="view === 'metadata' ? 'primary' : 'secondary'"
        :disabled="store.connection.value.status !== 'connected'"
        @click="setView('metadata')"
      />
      <span
        v-if="store.reconstructedFromIndex.value"
        class="px-2 py-0.5 rounded bg-surface-warn text-fg-warn"
        title="No commit was resolvable; the tree was reconstructed from .git/index"
      >
        <i class="fas fa-triangle-exclamation" /> Reconstructed from index
      </span>
      <span class="flex-1" />
      <ExportDialog :store="store" />
    </div>

    <div v-if="showDiag" class="flex-1 min-h-0 overflow-auto">
      <Diagnostics />
    </div>

    <div v-else class="flex-1 min-h-0">
      <Splitter
        v-if="view === 'explorer'"
        :gutter-size="6"
        class="h-full border-none"
        :pt="splitterPt"
        :pt-options="splitterPtOptions"
      >
        <SplitterPanel :size="32" :min-size="15" class="min-w-0">
          <Tree :store="store" />
        </SplitterPanel>
        <SplitterPanel :size="68" :min-size="30" class="min-w-0">
          <Viewer :store="store" />
        </SplitterPanel>
      </Splitter>
      <History
        v-else-if="view === 'history'"
        :store="store"
        @browse="browseCommit"
      />
      <Metadata v-else :store="store" />
    </div>

    <div v-if="showLog && !showDiag" class="h-50 border-t border-line-default">
      <RequestLog :store="store" />
    </div>

    <div
      class="flex items-center gap-2 px-3 py-1 text-caption border-t border-line-default"
    >
      <Button
        :label="showLog ? 'Hide log' : 'Show log'"
        :icon="showLog ? 'fas fa-chevron-down' : 'fas fa-chevron-up'"
        severity="secondary"
        size="small"
        text
        :disabled="showDiag"
        @click="showLog = !showLog"
      />
      <span class="flex-1" />
      <Button
        :label="showDiag ? 'Close diagnostics' : 'Diagnostics'"
        icon="fas fa-stethoscope"
        severity="secondary"
        size="small"
        text
        @click="showDiag = !showDiag"
      />
    </div>
  </div>
</template>
