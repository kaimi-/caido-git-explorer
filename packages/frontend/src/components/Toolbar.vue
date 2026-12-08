<script setup lang="ts">
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import Select from "primevue/select";
import Tag from "primevue/tag";
import { computed, ref, watch } from "vue";

import {
  connectDisabled,
  headSummary,
  normalizeBaseUrl,
  statusChip,
} from "./toolbarModel";

import type { RepoStore } from "@/state/repo";

/**
 * Repository toolbar: editable `.git/` base URL, connect/disconnect, a
 * branch/tag/commit selector, the HEAD ref + short oid, a status chip, and
 * refresh / clear-cache controls. All behavior lives in `toolbarModel.ts`
 * (unit-tested); this file only binds it to PrimeVue widgets and the store.
 */
const props = defineProps<{ store: RepoStore }>();
const store = props.store;

const urlInput = ref(store.repo.value?.baseUrl ?? "");

// Reflect a connection initiated elsewhere (e.g. the "open from request" menu).
watch(
  () => store.repo.value?.baseUrl,
  (b) => {
    if (b) urlInput.value = b;
  },
);

const status = computed(() => store.connection.value.status);
const disabled = computed(() =>
  connectDisabled(status.value, normalizeBaseUrl(urlInput.value)),
);
const chip = computed(() => statusChip(store.connection.value));
const head = computed(() => headSummary(store.repo.value));
const isConnected = computed(() => status.value === "connected");

type RefOption = { label: string; value: string };
const refOptions = computed<RefOption[]>(() => {
  const r = store.refs.value;
  return [
    ...r.branches.map((b) => ({ label: b, value: `refs/heads/${b}` })),
    ...r.tags.map((t) => ({ label: `${t} (tag)`, value: `refs/tags/${t}` })),
  ];
});

async function onConnect(): Promise<void> {
  const base = normalizeBaseUrl(urlInput.value);
  urlInput.value = base;
  await store.connect(base);
}

function onSelectRef(value: string): void {
  if (value) void store.selectRef(value);
}
</script>

<template>
  <div
    class="flex flex-col gap-2 p-3"
    style="border-bottom: 1px solid rgba(128, 128, 128, 0.25)"
  >
    <div class="flex gap-2 items-center flex-wrap">
      <InputText
        v-model="urlInput"
        class="flex-1 min-w-64"
        placeholder="https://target.test/.git/"
        :disabled="status === 'connecting'"
        @keyup.enter="onConnect"
      />
      <Button
        v-if="!isConnected"
        :label="status === 'connecting' ? 'Connecting…' : 'Connect'"
        icon="fas fa-plug"
        :disabled="disabled"
        @click="onConnect"
      />
      <template v-else>
        <Select
          :model-value="store.currentRef.value ?? undefined"
          :options="refOptions"
          option-label="label"
          option-value="value"
          placeholder="Select ref"
          class="min-w-40"
          @update:model-value="onSelectRef"
        />
        <Button
          label="Refresh"
          icon="fas fa-rotate"
          severity="secondary"
          @click="store.refresh()"
        />
        <Button
          label="Clear cache"
          icon="fas fa-trash"
          severity="secondary"
          @click="store.clearCache()"
        />
        <Button
          label="Disconnect"
          icon="fas fa-xmark"
          severity="secondary"
          @click="store.disconnect()"
        />
      </template>
    </div>

    <div class="flex gap-3 items-center text-xs" style="opacity: 0.85">
      <Tag :value="chip.label" :severity="chip.severity" />
      <span v-if="head" class="flex gap-2 items-center">
        <i class="fas fa-code-branch" />
        <span class="font-medium">{{ head.ref }}</span>
        <code v-if="head.shortOid">{{ head.shortOid }}</code>
      </span>
    </div>
  </div>
</template>
