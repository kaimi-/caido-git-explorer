import type { AuthTemplate } from "shared";
import { ref } from "vue";

/**
 * A module-level signal bridging the plugin entry (which registers the Caido
 * context-menu command) and the running Git Explorer app. The command sets a
 * pending open; the app consumes it on mount and whenever it changes, then
 * clears it. This avoids coupling the command registration to the Vue tree.
 */
export type PendingOpen = { baseUrl: string; auth?: AuthTemplate };

export const pendingOpen = ref<PendingOpen>();

export function requestOpen(open: PendingOpen): void {
  pendingOpen.value = open;
}

export function consumePendingOpen(): PendingOpen | undefined {
  const v = pendingOpen.value;
  pendingOpen.value = undefined;
  return v;
}
