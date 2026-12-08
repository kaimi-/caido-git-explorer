<script setup lang="ts">
import type { DiffState } from "@/state/repo";

/**
 * Renders a two-revision diff: an error, a "binary differs" notice, or a
 * unified line diff with per-side line numbers and add/delete colouring.
 * Content is text-only (no raw-HTML binding), so a line cannot inject markup.
 */
const { diff } = defineProps<{ diff: DiffState }>();

function sign(type: "ctx" | "add" | "del"): string {
  return type === "add" ? "+" : type === "del" ? "-" : " ";
}
/** Row tint as a Caido surface token (follows the light/dark theme). */
function rowClass(type: "ctx" | "add" | "del"): string {
  if (type === "add") return "bg-surface-success";
  if (type === "del") return "bg-surface-danger";
  return "";
}
</script>

<template>
  <div class="h-full min-h-0 overflow-auto font-mono text-caption">
    <div v-if="diff.error" class="p-3 text-fg-danger">
      Diff failed: {{ diff.error }}
    </div>
    <div v-else-if="!diff.result" class="p-3 text-fg-muted">
      Computing diff…
    </div>
    <div v-else-if="diff.result.binary" class="p-3 text-fg-subtle">
      Binary file — contents differ (not shown).
    </div>
    <table v-else class="w-full border-collapse">
      <tbody>
        <tr
          v-for="(row, i) in diff.result.rows"
          :key="i"
          :class="rowClass(row.type)"
        >
          <td class="px-2 text-right select-none w-12 text-fg-muted">
            {{ row.aLine ?? "" }}
          </td>
          <td class="px-2 text-right select-none w-12 text-fg-muted">
            {{ row.bLine ?? "" }}
          </td>
          <td class="px-1 text-center select-none w-4 text-fg-subtle">
            {{ sign(row.type) }}
          </td>
          <td class="px-2 whitespace-pre-wrap break-all">{{ row.text }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
