<script setup lang="ts">
import Button from "primevue/button";
import Dialog from "primevue/dialog";
import { ref } from "vue";

import type { RepoStore } from "@/state/repo";

/**
 * Export the current revision's working tree as a compressed ZIP (spec §8).
 * Export is an explicit, confirmed, user-initiated bulk action: the button
 * first walks the tree (no blob fetches) to count files, the dialog asks for
 * confirmation, and only then are the blobs fetched and zipped. Unavailable
 * objects are skipped (a partial repository still exports what it has). The
 * archive is delivered as a browser download.
 */
const props = defineProps<{ store: RepoStore }>();
const store = props.store;

type Phase = "idle" | "counting" | "ready" | "building" | "done" | "error";
const phase = ref<Phase>("idle");
const visible = ref(false);
const files = ref<{ path: string; oid: string }[]>([]);
const truncated = ref(false);
const result = ref<{ included: number; skipped: string[] } | null>(null);
const message = ref("");

const connected = () => store.connection.value.status === "connected";

async function openDialog(): Promise<void> {
  if (!connected()) return;
  phase.value = "counting";
  visible.value = true;
  result.value = null;
  try {
    const collected = await store.collectExportFiles();
    files.value = collected.files;
    truncated.value = collected.truncated;
    phase.value = "ready";
  } catch (e) {
    phase.value = "error";
    message.value = e instanceof Error ? e.message : String(e);
  }
}

function filename(): string {
  const base = store.repo.value?.baseUrl ?? "repository";
  let host = "repository";
  try {
    host = new URL(base).hostname || host;
  } catch {
    /* keep default */
  }
  const ref = (store.currentRef.value ?? "HEAD").replace(
    /[^a-zA-Z0-9._-]+/g,
    "-",
  );
  return `${host}-${ref}.zip`;
}

function triggerDownload(zip: Uint8Array): void {
  const blob = new Blob([zip], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename();
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function confirmExport(): Promise<void> {
  phase.value = "building";
  try {
    const built = await store.buildExportZip(files.value);
    triggerDownload(built.zip);
    if (built.truncated) truncated.value = true; // hit the byte cap while zipping
    result.value = { included: built.included, skipped: built.skipped };
    phase.value = "done";
  } catch (e) {
    phase.value = "error";
    message.value = e instanceof Error ? e.message : String(e);
  }
}
</script>

<template>
  <span>
    <Button
      label="Export ZIP"
      icon="fas fa-file-zipper"
      severity="secondary"
      size="small"
      :disabled="!connected()"
      @click="openDialog"
    />

    <Dialog
      v-model:visible="visible"
      modal
      header="Export repository"
      :style="{ width: '28rem' }"
    >
      <div class="flex flex-col gap-3 text-sm">
        <p v-if="phase === 'counting'">Scanning the working tree…</p>

        <template v-else-if="phase === 'ready'">
          <p>
            Export <strong>{{ files.length }}</strong> file(s) from
            <code>{{ store.currentRef.value ?? "HEAD" }}</code> as a compressed
            ZIP.
          </p>
          <p style="opacity: 0.7">
            This fetches each file on demand. Objects that are unavailable will
            be skipped, not fail the export.
          </p>
          <p v-if="truncated" style="color: #d0a640">
            Note: the file list was capped; the archive will be partial.
          </p>
        </template>

        <p v-else-if="phase === 'building'">Fetching and compressing files…</p>

        <template v-else-if="phase === 'done' && result">
          <p>
            <i class="fas fa-check-circle" style="color: #3fae5a" />
            Exported <strong>{{ result.included }}</strong> file(s).
          </p>
          <p v-if="result.skipped.length > 0" style="opacity: 0.75">
            Skipped {{ result.skipped.length }} unavailable object(s).
          </p>
        </template>

        <p v-else-if="phase === 'error'" style="color: #d9534f">
          {{ message }}
        </p>
      </div>

      <template #footer>
        <Button
          v-if="phase === 'ready'"
          label="Cancel"
          text
          severity="secondary"
          @click="visible = false"
        />
        <Button
          v-if="phase === 'ready'"
          label="Export"
          icon="fas fa-download"
          :disabled="files.length === 0"
          @click="confirmExport"
        />
        <Button
          v-if="phase === 'done' || phase === 'error'"
          label="Close"
          @click="visible = false"
        />
      </template>
    </Dialog>
  </span>
</template>
