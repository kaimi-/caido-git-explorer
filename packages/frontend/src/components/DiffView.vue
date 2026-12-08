<script setup lang="ts">
import type { DiffState } from "@/state/repo";

/**
 * Renders a two-revision diff: an error, a "binary differs" notice, or a
 * unified line diff with per-side line numbers and add/delete colouring.
 * Content is text-only (no raw-HTML binding), so a line cannot inject markup.
 */
defineProps<{ diff: DiffState }>();

function sign(type: "ctx" | "add" | "del"): string {
  return type === "add" ? "+" : type === "del" ? "-" : " ";
}
function rowStyle(type: "ctx" | "add" | "del"): string {
  if (type === "add") return "background: rgba(63, 185, 80, 0.15)";
  if (type === "del") return "background: rgba(248, 81, 73, 0.15)";
  return "";
}
</script>

<template>
  <div class="h-full min-h-0 overflow-auto font-mono text-xs">
    <div v-if="diff.error" class="p-3" style="color: #d9534f">
      Diff failed: {{ diff.error }}
    </div>
    <div v-else-if="!diff.result" class="p-3" style="opacity: 0.6">
      Computing diff…
    </div>
    <div v-else-if="diff.result.binary" class="p-3" style="opacity: 0.8">
      Binary file — contents differ (not shown).
    </div>
    <table v-else class="w-full border-collapse">
      <tbody>
        <tr
          v-for="(row, i) in diff.result.rows"
          :key="i"
          :style="rowStyle(row.type)"
        >
          <td
            class="px-2 text-right select-none"
            style="opacity: 0.4; width: 3rem"
          >
            {{ row.aLine ?? "" }}
          </td>
          <td
            class="px-2 text-right select-none"
            style="opacity: 0.4; width: 3rem"
          >
            {{ row.bLine ?? "" }}
          </td>
          <td
            class="px-1 text-center select-none"
            style="width: 1rem; opacity: 0.7"
          >
            {{ sign(row.type) }}
          </td>
          <td class="px-2 whitespace-pre-wrap break-all">{{ row.text }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
