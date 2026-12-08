<script setup lang="ts">
import ContextMenu from "primevue/contextmenu";
import InputText from "primevue/inputtext";
import { computed, reactive, ref } from "vue";

import { flatten } from "./treeModel";
import TreeNodeRow from "./TreeNode.vue";

import type { RepoStore, TreeNode } from "@/state/repo";

/**
 * Lazy working-tree browser. Directories expand on demand (one `store.expandDir`
 * per directory; re-expanding is served from the store, no refetch). A path
 * filter narrows the visible set. The tree shows the logical working tree, not
 * the physical `.git/` layout. A context menu exposes file/dir operations
 * (copy path/oid now; download, export, raw object, Replay wired in later
 * phases, present here so the surface is complete).
 */
const props = defineProps<{ store: RepoStore }>();
const store = props.store;

const filter = ref("");
const expanded = reactive(new Set<string>());

const rows = computed(() => flatten(store.tree, expanded, filter.value));
const selectedPath = computed(() => store.openFile.value?.path ?? null);

function activate(node: TreeNode): void {
  if (node.type === "tree") {
    if (expanded.has(node.path)) {
      expanded.delete(node.path);
    } else {
      expanded.add(node.path);
      void store.expandDir(node.path);
    }
  } else {
    void store.openPath(node.path);
  }
}

// Context menu ------------------------------------------------------------
const menu = ref<InstanceType<typeof ContextMenu> | null>(null);
const menuNode = ref<TreeNode | null>(null);

async function copy(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    /* clipboard unavailable */
  }
}

const menuItems = computed(() => {
  const n = menuNode.value;
  const isFile = n?.type === "blob";
  return [
    {
      label: "Open",
      icon: "fas fa-up-right-from-square",
      visible: isFile,
      command: () => n && store.openPath(n.path),
    },
    {
      label: "Copy path",
      icon: "fas fa-copy",
      command: () => n && copy(n.path),
    },
    {
      label: "Copy object ID",
      icon: "fas fa-fingerprint",
      command: () => n && copy(n.oid),
    },
    { separator: true },
    {
      label: "Download file",
      icon: "fas fa-download",
      visible: isFile,
      disabled: true,
    },
    {
      label: "Export directory",
      icon: "fas fa-folder-tree",
      visible: !isFile,
      disabled: true,
    },
    { label: "View raw object", icon: "fas fa-file-code", disabled: true },
    {
      label: "Send object request to Replay",
      icon: "fas fa-paper-plane",
      disabled: true,
    },
  ];
});

function onContextMenu(payload: { node: TreeNode; event: MouseEvent }): void {
  menuNode.value = payload.node;
  menu.value?.show(payload.event);
}
</script>

<template>
  <div class="flex flex-col h-full min-h-0">
    <div class="p-2" style="border-bottom: 1px solid rgba(128, 128, 128, 0.2)">
      <InputText
        v-model="filter"
        class="w-full"
        placeholder="Filter paths…"
        :disabled="store.connection.value.status !== 'connected'"
      />
    </div>

    <div class="flex-1 min-h-0 overflow-auto py-1">
      <TreeNodeRow
        v-for="row in rows"
        :key="row.node.path"
        :node="row.node"
        :depth="row.depth"
        :expanded="expanded.has(row.node.path)"
        :selected="selectedPath === row.node.path"
        @activate="activate"
        @contextmenu="onContextMenu"
      />
      <p
        v-if="rows.length === 0"
        class="text-xs px-3 py-2"
        style="opacity: 0.6"
      >
        {{
          store.connection.value.status === "connected"
            ? "No matching paths."
            : "Not connected."
        }}
      </p>
    </div>

    <ContextMenu ref="menu" :model="menuItems" />
  </div>
</template>
