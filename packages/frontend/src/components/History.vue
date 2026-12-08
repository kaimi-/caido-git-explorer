<script setup lang="ts">
import Button from "primevue/button";
import Tag from "primevue/tag";
import { computed, onMounted, ref } from "vue";

import type { CommitInfo } from "@/git/engine";
import type { ReflogRow, RepoStore } from "@/state/repo";

/**
 * Repository history. Two modes:
 *  - Commits: lazy ancestry walk of the current ref (first page on open, "Load
 *    more" extends it; reads only commit objects, no trees/blobs).
 *  - Reflog: recovered commits mined from `logs/HEAD` (+ branch logs). These
 *    include commits unreachable from any current ref — reset/rebased/amended/
 *    force-pushed work the ancestry walk can't reach. Each is browseable.
 */
const props = defineProps<{ store: RepoStore }>();
const emit = defineEmits<{ (e: "browse", oid: string): void }>();

type Mode = "commits" | "reflog";
const mode = ref<Mode>("commits");

onMounted(() => {
  if (props.store.history.value.length === 0) void props.store.loadHistory();
});

function showReflog(): void {
  mode.value = "reflog";
  if (props.store.reflog.value.length === 0) void props.store.loadReflog();
}

const commits = computed(() => props.store.history.value);
const reflog = computed(() => props.store.reflog.value);
const recovered = computed(() => props.store.recovered.value);
const historicalCount = computed(
  () => recovered.value.filter((r) => !r.live).length,
);

function firstLine(message: string): string {
  const nl = message.indexOf("\n");
  return nl < 0 ? message : message.slice(0, nl);
}

function when(ts: number): string {
  try {
    return new Date(ts * 1000).toISOString().replace("T", " ").slice(0, 16);
  } catch {
    return "";
  }
}

function isLive(oid: string): boolean {
  return recovered.value.find((r) => r.oid === oid)?.live ?? false;
}

const zero = (oid: string): boolean => /^0{40}$/.test(oid);

function rowClass(entry: ReflogRow): string {
  return isLive(entry.newOid) ? "" : "reflog-historical";
}
</script>

<template>
  <div class="flex flex-col h-full min-h-0">
    <div
      class="flex items-center gap-1 px-2 py-1 text-xs"
      style="border-bottom: 1px solid rgba(128, 128, 128, 0.2)"
    >
      <Button
        label="Commits"
        icon="fas fa-code-commit"
        size="small"
        :text="mode !== 'commits'"
        :severity="mode === 'commits' ? 'primary' : 'secondary'"
        @click="mode = 'commits'"
      />
      <Button
        label="Reflog"
        icon="fas fa-clock-rotate-left"
        size="small"
        :text="mode !== 'reflog'"
        :severity="mode === 'reflog' ? 'primary' : 'secondary'"
        @click="showReflog"
      />
      <span v-if="mode === 'reflog'" class="ml-2" style="opacity: 0.6">
        {{ recovered.length }} commits · {{ historicalCount }} not on any
        current ref
      </span>
    </div>

    <!-- Commits (ancestry) -->
    <div
      v-if="mode === 'commits'"
      class="flex-1 min-h-0 overflow-auto p-2 flex flex-col gap-1"
    >
      <div
        v-for="commit in commits"
        :key="commit.oid"
        class="flex flex-col gap-0.5 px-3 py-2 rounded"
        style="border: 1px solid rgba(128, 128, 128, 0.2)"
      >
        <div class="flex items-center gap-2 text-sm">
          <code style="opacity: 0.7">{{ commit.oid.slice(0, 7) }}</code>
          <span class="font-medium truncate flex-1">{{
            firstLine(commit.message)
          }}</span>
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
          <span>{{ when((commit as CommitInfo).author.timestamp) }}</span>
          <span v-if="commit.parents.length > 1"
            >{{ commit.parents.length }} parents (merge)</span
          >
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
        <span
          v-if="store.historyDone.value && commits.length > 0"
          class="text-xs"
          style="opacity: 0.5"
        >
          End of history ({{ commits.length }} commits).
        </span>
        <span
          v-if="store.historyLoading.value && commits.length === 0"
          class="text-xs"
          style="opacity: 0.6"
        >
          <i class="fas fa-spinner fa-spin" /> Loading history…
        </span>
        <span
          v-else-if="commits.length === 0"
          class="text-xs"
          style="opacity: 0.6"
        >
          No commit history available.
        </span>
      </div>
    </div>

    <!-- Reflog (recovered commits) -->
    <div v-else class="flex-1 min-h-0 overflow-auto p-2 flex flex-col gap-1">
      <p class="text-xs px-1 pb-1" style="opacity: 0.6">
        Commits mentioned by the reflog. "historical" entries are not on any
        current branch or tag — often reset/rebased/amended work. Browse any to
        inspect it.
      </p>
      <div
        v-for="(entry, i) in reflog"
        :key="i"
        class="flex flex-col gap-0.5 px-3 py-2 rounded"
        :class="rowClass(entry)"
        style="border: 1px solid rgba(128, 128, 128, 0.2)"
      >
        <div class="flex items-center gap-2 text-sm">
          <code style="opacity: 0.7">{{ entry.newOid.slice(0, 7) }}</code>
          <Tag
            :value="isLive(entry.newOid) ? 'live' : 'historical'"
            :severity="isLive(entry.newOid) ? 'success' : 'warn'"
          />
          <span class="truncate flex-1">{{ entry.message }}</span>
          <Button
            icon="fas fa-folder-open"
            label="Browse"
            size="small"
            text
            severity="secondary"
            @click="emit('browse', entry.newOid)"
          />
        </div>
        <div class="flex gap-3 text-xs items-center" style="opacity: 0.65">
          <span style="opacity: 0.8">
            <code>{{
              zero(entry.oldOid) ? "∅" : entry.oldOid.slice(0, 7)
            }}</code>
            →
            <code>{{ entry.newOid.slice(0, 7) }}</code>
          </span>
          <span>{{ entry.name }}</span>
          <span>{{ when(entry.timestamp) }}</span>
          <span style="opacity: 0.5">{{ entry.source }}</span>
        </div>
      </div>
      <span
        v-if="store.reflogLoading.value && reflog.length === 0"
        class="text-xs px-1"
        style="opacity: 0.6"
      >
        <i class="fas fa-spinner fa-spin" /> Loading reflog…
      </span>
      <span
        v-else-if="reflog.length === 0"
        class="text-xs px-1"
        style="opacity: 0.6"
      >
        No reflog available (the server may not expose <code>logs/</code>).
      </span>
    </div>
  </div>
</template>

<style scoped>
.reflog-historical {
  background: rgba(208, 166, 64, 0.08);
}
</style>
