<script setup lang="ts">
import type { ServiceStatus } from "../types";

defineProps<{ status: ServiceStatus }>();
</script>

<template>
  <span class="status-badge" :class="`status-${status.toLocaleLowerCase().replaceAll(' ', '-')}`">
    <span class="status-dot"></span>
    {{ status }}
  </span>
</template>
