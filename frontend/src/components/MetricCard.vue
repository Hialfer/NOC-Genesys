<script setup lang="ts">
import type { Component } from "vue";

defineProps<{
  label: string;
  value: string | number;
  unit?: string;
  detail?: string;
  icon: Component;
  tone?: "cyan" | "green" | "amber" | "red";
}>();
</script>

<template>
  <article class="metric-card" :class="`tone-${tone ?? 'cyan'}`">
    <div class="metric-heading">
      <span>{{ label }}</span>
      <component :is="icon" :size="17" :stroke-width="1.8" />
    </div>
    <div class="metric-value">{{ value }}<small v-if="unit">{{ unit }}</small></div>
    <div v-if="detail" class="metric-detail">{{ detail }}</div>
  </article>
</template>
