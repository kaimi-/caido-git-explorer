<script setup lang="ts">
import Button from "primevue/button";
import Splitter from "primevue/splitter";
import SplitterPanel from "primevue/splitterpanel";
import { onMounted, onUnmounted, ref } from "vue";

import Diagnostics from "@/components/Diagnostics.vue";
import RequestLog from "@/components/RequestLog.vue";
import Toolbar from "@/components/Toolbar.vue";
import Tree from "@/components/Tree.vue";
import Viewer from "@/components/Viewer.vue";
import { useSDK } from "@/plugins/sdk";
import { createRepoStore } from "@/state/repo";
import { createRepoBackend } from "@/state/repoBackend";

/**
 * Git Explorer page: a repository toolbar above a resizable split of the lazy
 * tree (left) and the file viewer (right), with a collapsible request log that
 * mirrors every backend fetch. The store owns all repository state and is
 * created once here. A Diagnostics toggle keeps the Phase-1 runtime self-checks
 * reachable inside Caido.
 */
const sdk = useSDK();
const store = createRepoStore(createRepoBackend(sdk));

const showLog = ref(true);
const showDiag = ref(false);

let subscription: { stop: () => void } | null = null;
onMounted(() => {
  subscription = sdk.backend.onEvent("fetch:log", (payload) => store.logFetch(payload));
});
onUnmounted(() => subscription?.stop());
</script>

<template>
  <div class="flex flex-col h-full w-full">
    <Toolbar :store="store" />

    <div v-if="showDiag" class="flex-1 min-h-0 overflow-auto">
      <Diagnostics />
    </div>

    <div v-else class="flex-1 min-h-0">
      <Splitter class="h-full" :gutter-size="6" style="border: none">
        <SplitterPanel :size="32" :min-size="15" class="min-w-0">
          <Tree :store="store" />
        </SplitterPanel>
        <SplitterPanel :size="68" :min-size="30" class="min-w-0">
          <Viewer :store="store" />
        </SplitterPanel>
      </Splitter>
    </div>

    <div
      v-if="showLog && !showDiag"
      style="height: 200px; border-top: 1px solid rgba(128, 128, 128, 0.25)"
    >
      <RequestLog :store="store" />
    </div>

    <div
      class="flex items-center gap-2 px-3 py-1 text-xs"
      style="border-top: 1px solid rgba(128, 128, 128, 0.25)"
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
