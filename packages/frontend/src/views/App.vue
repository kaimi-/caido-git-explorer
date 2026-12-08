<script setup lang="ts">
import Splitter from "primevue/splitter";
import SplitterPanel from "primevue/splitterpanel";

import Toolbar from "@/components/Toolbar.vue";
import Tree from "@/components/Tree.vue";
import { useSDK } from "@/plugins/sdk";
import { createRepoStore } from "@/state/repo";
import { createRepoBackend } from "@/state/repoBackend";

/**
 * Git Explorer page: a repository toolbar above a resizable split of the lazy
 * tree (left) and the file viewer (right). The store owns all repository state;
 * it is created once here and passed to the panels. (The viewer and request log
 * are wired in Tasks 3.4–3.5.)
 */
const sdk = useSDK();
const store = createRepoStore(createRepoBackend(sdk));
</script>

<template>
  <div class="flex flex-col h-full w-full">
    <Toolbar :store="store" />
    <div class="flex-1 min-h-0">
      <Splitter class="h-full" :gutter-size="6" style="border: none">
        <SplitterPanel :size="32" :min-size="15" class="min-w-0">
          <Tree :store="store" />
        </SplitterPanel>
        <SplitterPanel :size="68" :min-size="30" class="min-w-0">
          <div class="flex items-center justify-center h-full text-sm" style="opacity: 0.55">
            <span v-if="store.openFile.value">{{ store.openFile.value.path }}</span>
            <span v-else>Select a file to view its contents.</span>
          </div>
        </SplitterPanel>
      </Splitter>
    </div>
  </div>
</template>
