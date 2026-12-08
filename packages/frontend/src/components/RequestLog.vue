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
const { store } = defineProps<{ store: RepoStore }>();
const sdk = useSDK();

const rows = computed(() => store.requestLog.value.slice().reverse());

function canReplay(row: LogRow): boolean {
  return typeof row.url === "string" && /^https?:\/\//.test(row.url);
}

async function sendToReplay(row: LogRow): Promise<void> {
  if (!canReplay(row)) return;
  try {
    const raw = buildRawRequest(row.url, store.authTemplate.value);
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

/** Status colour as a Caido token utility (follows the light/dark theme). */
function statusClass(status: number, error?: string): string {
  if ((error !== undefined && error !== "") || status === 0)
    return "text-fg-danger";
  if (status >= 200 && status < 300) return "text-fg-success";
  if (status >= 300 && status < 400) return "text-fg-warn";
  return "text-fg-danger";
}
</script>

<template>
  <div class="flex flex-col h-full min-h-0 text-caption">
    <div class="flex items-center gap-2 px-3 py-1 border-b border-line-default">
      <span class="font-medium">Request log</span>
      <span class="text-fg-muted">{{ rows.length }}</span>
      <span class="flex-1" />
      <Button
        label="Clear"
        icon="fas fa-eraser"
        severity="secondary"
        size="small"
        text
        @click="store.clearRequestLog()"
      />
    </div>

    <div class="flex-1 min-h-0 overflow-auto font-mono">
      <div
        v-for="(row, i) in rows"
        :key="i"
        class="flex items-center gap-3 px-3 py-0.5 whitespace-nowrap border-b border-line-subtle"
      >
        <i
          class="w-4 text-center"
          :class="
            row.cacheHit
              ? 'fas fa-database text-fg-muted'
              : 'fas fa-cloud-arrow-down'
          "
          :title="row.cacheHit ? 'cache hit' : 'server'"
        />
        <span class="w-10" :class="statusClass(row.status, row.error)">
          {{ row.status || "ERR" }}
        </span>
        <span class="w-16 text-right text-fg-subtle"
          >{{ row.byteLength }} B</span
        >
        <span class="w-14 text-right text-fg-muted"
          >{{ row.durationMs }} ms</span
        >
        <span v-if="row.fromRange" class="w-12 text-fg-muted">range</span>
        <span class="truncate flex-1" :title="row.url">
          <span v-if="row.logicalPath" class="font-medium">{{
            row.logicalPath
          }}</span>
          <span v-else class="text-fg-subtle">{{ row.url }}</span>
          <span v-if="row.objectType" class="text-fg-muted">
            · {{ row.objectType }}</span
          >
          <span v-if="row.oid" class="text-fg-muted">
            · {{ row.oid.slice(0, 7) }}</span
          >
        </span>
        <span v-if="row.error" class="text-fg-danger">{{ row.error }}</span>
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
      <p v-if="rows.length === 0" class="px-3 py-2 text-fg-muted">
        No requests yet.
      </p>
    </div>
  </div>
</template>
