<script setup lang="ts">
import Diagnostics from "@/components/Diagnostics.vue";

// Phase 1: the plugin surface is the Diagnostics panel used for the live
// runtime checkpoint. The repository browser (toolbar / tree / viewer) replaces
// this body in Phase 3.
</script>

<template>
  <div class="h-full w-full overflow-auto">
    <Diagnostics />
  </div>
</template>
