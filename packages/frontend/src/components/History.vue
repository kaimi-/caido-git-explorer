<script setup lang="ts">
import Button from "primevue/button";
import { computed, onMounted } from "vue";

import type { CommitInfo } from "@/git/engine";
import type { RepoStore } from "@/state/repo";

/**
 * Lazy commit history for the current ref. The first page loads on open; "Load
 * more" extends it. History never triggers a full-graph walk or tree/blob
 * fetches (the engine reads only the commit objects it returns).
 */
const props = defineProps<{ store: RepoStore }>();
const emit = defineEmits<{ (e: "browse", oid: string): void }>();

onMounted(() => {
  if (props.store.history.value.length === 0) void props.store.loadHistory();
});

const commits = computed(() => props.store.history.value);

function firstLine(message: string): string {
  const nl = message.indexOf("\n");
  return nl < 0 ? message : message.slice(0, nl);
}

function when(commit: CommitInfo): string {
  try {
    return new Date(commit.author.timestamp * 1000).toISOString().replace("T", " ").slice(0, 16);
  } catch {
    return "";
  }
}
</script>

<template>
  <div class="flex flex-col h-full min-h-0 overflow-auto p-2 gap-1">
    <div
      v-for="commit in commits"
      :key="commit.oid"
      class="flex flex-col gap-0.5 px-3 py-2 rounded"
      style="border: 1px solid rgba(128, 128, 128, 0.2)"
    >
      <div class="flex items-center gap-2 text-sm">
        <code style="opacity: 0.7">{{ commit.oid.slice(0, 7) }}</code>
        <span class="font-medium truncate flex-1">{{ firstLine(commit.message) }}</span>
        <Button
          icon="fas fa-folder-open"
          label="Browse"
          size="small"
          text
          severity="secondary"
          @click="emit('browse', commit.oid)"
        />
      </div>
      <div class="flex gap-3 text-xs" style="opacity: 0.65">
        <span>{{ commit.author.name }}</span>
        <span>{{ when(commit) }}</span>
        <span v-if="commit.parents.length > 1">{{ commit.parents.length }} parents (merge)</span>
      </div>
    </div>

    <div class="flex items-center gap-2 py-2">
      <Button
        v-if="!store.historyDone.value && commits.length > 0"
        label="Load more"
        icon="fas fa-angles-down"
        size="small"
        severity="secondary"
        @click="store.loadMoreHistory()"
      />
      <span v-if="store.historyDone.value && commits.length > 0" class="text-xs" style="opacity: 0.5">
        End of history ({{ commits.length }} commits).
      </span>
      <span v-if="commits.length === 0" class="text-xs" style="opacity: 0.6">
        No commit history available.
      </span>
    </div>
  </div>
</template>
