<script setup lang="ts">
import { computed } from "vue";

import { availabilityBadge, fileIcon } from "./treeModel";

import type { TreeNode } from "@/state/repo";

/**
 * One row of the repository tree: indentation by depth, an expand chevron for
 * directories, a file-type icon, the name, and an availability dot. Purely
 * presentational — all interaction is emitted to the container.
 */
const { node, depth, expanded, selected } = defineProps<{
  node: TreeNode;
  depth: number;
  expanded: boolean;
  selected: boolean;
}>();

const emit = defineEmits<{
  (e: "activate", node: TreeNode): void;
  (e: "contextmenu", payload: { node: TreeNode; event: MouseEvent }): void;
}>();

const badge = computed(() => availabilityBadge(node.availability));
const icon = computed(() => fileIcon(node));
const indent = computed(() => `${depth * 14 + 6}px`);
</script>

<template>
  <div
    class="flex items-center gap-1.5 py-0.5 pr-2 cursor-pointer text-caption select-none"
    :class="selected ? 'bg-surface-selected' : 'hover:bg-surface-hover'"
    :style="{ paddingLeft: indent }"
    @click="emit('activate', node)"
    @contextmenu.prevent="emit('contextmenu', { node, event: $event })"
  >
    <i
      v-if="node.type === 'tree'"
      class="w-3 text-center text-caption text-fg-subtle"
      :class="expanded ? 'fas fa-chevron-down' : 'fas fa-chevron-right'"
    />
    <span v-else class="w-3" />
    <i :class="[icon, 'w-4 text-center text-fg-subtle']" />
    <span class="truncate flex-1">{{ node.name }}</span>
    <span
      class="inline-block size-1.5 shrink-0 rounded-full bg-current"
      :class="badge.cls"
      :title="badge.label"
    />
  </div>
</template>
