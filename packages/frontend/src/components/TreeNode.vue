<script setup lang="ts">
import { computed } from "vue";

import type { TreeNode } from "@/state/repo";

import { availabilityBadge, fileIcon } from "./treeModel";

/**
 * One row of the repository tree: indentation by depth, an expand chevron for
 * directories, a file-type icon, the name, and an availability dot. Purely
 * presentational — all interaction is emitted to the container.
 */
const props = defineProps<{
  node: TreeNode;
  depth: number;
  expanded: boolean;
  selected: boolean;
}>();

const emit = defineEmits<{
  (e: "activate", node: TreeNode): void;
  (e: "contextmenu", payload: { node: TreeNode; event: MouseEvent }): void;
}>();

const badge = computed(() => availabilityBadge(props.node.availability));
const icon = computed(() => fileIcon(props.node));
const indent = computed(() => `${props.depth * 14 + 6}px`);
</script>

<template>
  <div
    class="flex items-center gap-1.5 py-0.5 pr-2 cursor-pointer text-sm select-none"
    :style="{
      paddingLeft: indent,
      background: selected ? 'rgba(74,144,217,0.18)' : 'transparent',
    }"
    @click="emit('activate', node)"
    @contextmenu.prevent="emit('contextmenu', { node, event: $event })"
  >
    <i
      v-if="node.type === 'tree'"
      class="w-3 text-center text-xs"
      :class="expanded ? 'fas fa-chevron-down' : 'fas fa-chevron-right'"
      style="opacity: 0.7"
    />
    <span v-else class="w-3" />
    <i :class="[icon, 'w-4 text-center']" style="opacity: 0.85" />
    <span class="truncate flex-1">{{ node.name }}</span>
    <i
      class="fas fa-circle text-[6px]"
      :style="{ color: badge.color }"
      :title="badge.label"
    />
  </div>
</template>
