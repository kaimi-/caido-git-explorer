<script setup lang="ts">
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import { computed, ref, watch } from "vue";

import DiffView from "./DiffView.vue";
import { shortOid } from "./toolbarModel";

import type { CommitInfo } from "@/git/engine";
import type { RepoStore } from "@/state/repo";

/**
 * File revision history: lists the commits that touched the open file (lazy,
 * path-filtered) and lets the user pick two revisions to diff. Selecting two
 * revisions fetches exactly those two blobs; no blob is fetched just to list
 * history.
 */
const { store, path = "" } = defineProps<{
  store: RepoStore;
  path?: string;
}>();
const visible = defineModel<boolean>("visible", { required: true });

const picked = ref<string[]>([]);

// Load this file's history whenever the dialog opens for a path.
watch(
  () => [visible.value, path] as const,
  ([open, p]) => {
    if (open && p !== "") {
      picked.value = [];
      void store.loadFileHistory(p);
    }
  },
);

const commits = computed(() => store.fileHistory.value);
const diff = computed(() => store.diff.value);

function toggle(oid: string): void {
  const i = picked.value.indexOf(oid);
  if (i >= 0) picked.value = picked.value.filter((o) => o !== oid);
  else if (picked.value.length < 2) picked.value = [...picked.value, oid];
  else picked.value = [picked.value[1]!, oid]; // keep the most recent two
}

function indexOf(oid: string): number {
  return commits.value.findIndex((c) => c.oid === oid);
}

async function runDiff(): Promise<void> {
  if (picked.value.length !== 2 || path === "") return;
  // Older = higher index in the newest-first list → side A; newer → side B.
  const [x, y] = picked.value;
  const older = indexOf(x!) > indexOf(y!) ? x! : y!;
  const newer = older === x! ? y! : x!;
  await store.showDiff(path, older, newer);
}

function when(c: CommitInfo): string {
  return new Date(c.committer.timestamp * 1000).toISOString().slice(0, 10);
}

function close(): void {
  store.clearFileHistory();
  picked.value = [];
  visible.value = false;
}

function onVisible(v: boolean): void {
  if (v) visible.value = true;
  else close();
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :header="path !== '' ? `History — ${path}` : 'History'"
    class="w-4/5 h-4/5"
    content-class="h-full"
    @update:visible="onVisible"
  >
    <div class="flex gap-3 h-full min-h-0 text-caption">
      <!-- Revision list -->
      <div class="flex flex-col min-h-0 w-80 border-r border-line-default">
        <div class="flex items-center gap-2 pb-2">
          <span class="text-fg-subtle">Pick two revisions to diff</span>
          <span class="flex-1" />
          <Button
            label="Diff"
            size="small"
            :disabled="picked.length !== 2"
            @click="runDiff"
          />
        </div>
        <div v-if="commits.length === 0" class="py-2 text-fg-muted">
          No revision history available for this file.
        </div>
        <ul class="overflow-auto min-h-0 flex-1 m-0 p-0 list-none">
          <li
            v-for="c in commits"
            :key="c.oid"
            class="px-2 py-1 cursor-pointer rounded"
            :class="
              picked.includes(c.oid)
                ? 'bg-surface-selected'
                : 'hover:bg-surface-hover'
            "
            @click="toggle(c.oid)"
          >
            <div class="flex items-center gap-2">
              <input
                type="checkbox"
                :checked="picked.includes(c.oid)"
                @click.stop="toggle(c.oid)"
              />
              <code class="text-fg-subtle">{{ shortOid(c.oid) }}</code>
              <span class="text-fg-muted">{{ when(c) }}</span>
            </div>
            <div class="truncate text-fg-subtle">
              {{ c.message.split("\n")[0] }}
            </div>
          </li>
        </ul>
      </div>

      <!-- Diff -->
      <div class="flex-1 min-h-0">
        <div v-if="!diff" class="p-3 text-fg-muted">
          Select two revisions and press Diff.
        </div>
        <DiffView v-else :diff="diff" />
      </div>
    </div>
  </Dialog>
</template>
