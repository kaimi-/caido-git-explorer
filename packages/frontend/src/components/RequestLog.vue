<script setup lang="ts">
import Button from "primevue/button";
import { computed } from "vue";

import {
  buildRawRequest,
  connectionInfoFor,
} from "@/integration/requestSource";
import { useSDK } from "@/plugins/sdk";
import type { LogRow, RepoStore } from "@/state/repo";

/**
 * Network-transparency panel (spec §5): one row per underlying `fetchGitPath`
 * resolution — URL, status, size, cache hit/miss, duration — enriched by the
 * store with the object id, type, and logical path of the user action it served.
 * Newest first. All values are bound as text; nothing is interpreted as HTML.
 * Each row can be sent to Replay to inspect the underlying object request.
 */
const props = defineProps<{ store: RepoStore }>();
const sdk = useSDK();

const rows = computed(() => props.store.requestLog.value.slice().reverse());

function canReplay(row: LogRow): boolean {
  return typeof row.url === "string" && /^https?:\/\//.test(row.url);
}

async function sendToReplay(row: LogRow): Promise<void> {
  if (!canReplay(row)) return;
  try {
    const raw = buildRawRequest(row.url, props.store.authTemplate.value);
    await sdk.replay.createSession({
      type: "Raw",
      raw,
      connectionInfo: connectionInfoFor(row.url),
    });
    sdk.window?.showToast?.("Sent to Replay", { variant: "success" });
  } catch (e) {
    sdk.window?.showToast?.(
      `Replay failed: ${e instanceof Error ? e.message : String(e)}`,
      {
        variant: "error",
      },
    );
  }
}

function statusColor(status: number, error?: string): string {
  if (error || status === 0) return "#d9534f";
  if (status >= 200 && status < 300) return "#3fae5a";
  if (status >= 300 && status < 400) return "#d0a640";
  return "#d9534f";
}
</script>

<template>
  <div class="flex flex-col h-full min-h-0 text-xs">
    <div
      class="flex items-center gap-2 px-3 py-1"
      style="border-bottom: 1px solid rgba(128, 128, 128, 0.2)"
    >
      <span class="font-medium">Request log</span>
      <span style="opacity: 0.6">{{ rows.length }}</span>
      <span class="flex-1" />
      <Button
        label="Clear"
        icon="fas fa-eraser"
        severity="secondary"
        size="small"
        text
        @click="store.requestLog.value = []"
      />
    </div>

    <div class="flex-1 min-h-0 overflow-auto font-mono">
      <div
        v-for="(row, i) in rows"
        :key="i"
        class="flex items-center gap-3 px-3 py-0.5 whitespace-nowrap"
        style="border-bottom: 1px solid rgba(128, 128, 128, 0.08)"
      >
        <i
          class="w-4 text-center"
          :class="row.cacheHit ? 'fas fa-database' : 'fas fa-cloud-arrow-down'"
          :style="{ opacity: row.cacheHit ? 0.6 : 0.9 }"
          :title="row.cacheHit ? 'cache hit' : 'server'"
        />
        <span
          class="w-10"
          :style="{ color: statusColor(row.status, row.error) }"
        >
          {{ row.status || "ERR" }}
        </span>
        <span class="w-16 text-right" style="opacity: 0.7"
          >{{ row.byteLength }} B</span
        >
        <span class="w-14 text-right" style="opacity: 0.6"
          >{{ row.durationMs }} ms</span
        >
        <span v-if="row.fromRange" class="w-12" style="opacity: 0.6"
          >range</span
        >
        <span class="truncate flex-1" :title="row.url">
          <span v-if="row.logicalPath" class="font-medium">{{
            row.logicalPath
          }}</span>
          <span v-else style="opacity: 0.8">{{ row.url }}</span>
          <span v-if="row.objectType" style="opacity: 0.5">
            · {{ row.objectType }}</span
          >
          <span v-if="row.oid" style="opacity: 0.5">
            · {{ row.oid.slice(0, 7) }}</span
          >
        </span>
        <span v-if="row.error" style="color: #d9534f; opacity: 0.85">{{
          row.error
        }}</span>
        <Button
          v-if="canReplay(row)"
          icon="fas fa-paper-plane"
          severity="secondary"
          size="small"
          text
          title="Send this object request to Replay"
          @click="sendToReplay(row)"
        />
      </div>
      <p v-if="rows.length === 0" class="px-3 py-2" style="opacity: 0.6">
        No requests yet.
      </p>
    </div>
  </div>
</template>
