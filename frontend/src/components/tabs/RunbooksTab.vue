<script setup lang="ts">
import { BookOpen, Network } from "@lucide/vue";
import type { RunbooksData } from "../../types";

defineProps<{
  runbooks: RunbooksData | null;
  loading: boolean;
  error: string;
}>();
</script>

<template>
  <div class="section-title">
    <div><span class="eyebrow">OPERACIONES · ESCALAMIENTO</span><h2>Runbooks</h2></div>
  </div>
  <div v-if="loading" class="table-message">Consultando runbooks…</div>
  <div v-else-if="error" class="table-message table-error">{{ error }}</div>
  <div v-else-if="runbooks" class="content-grid runbook-grid">
    <article class="panel">
      <div class="panel-heading"><div><span class="eyebrow">ACCIONES RÁPIDAS</span><h3>Runbooks</h3></div><BookOpen :size="18" /></div>
      <div v-for="runbook in runbooks.runbooks" :key="runbook.title" class="runbook-item">
        <strong>{{ runbook.title }}</strong>
        <span>{{ runbook.trigger }}</span>
        <ol><li v-for="step in runbook.steps" :key="step">{{ step }}</li></ol>
      </div>
    </article>
    <article class="panel">
      <div class="panel-heading"><div><span class="eyebrow">CONTACTO · CUENTA · PROVEEDOR</span><h3>Matriz de escalamiento</h3></div><Network :size="18" /></div>
      <div class="escalation-list">
        <div><span>Contactos técnicos</span><strong>{{ runbooks.escalation.technicalContacts.join(", ") }}</strong></div>
        <div><span>Proveedor SIP</span><strong>{{ runbooks.escalation.sipProvider ?? "Sin datos" }}</strong></div>
        <div><span>ID de soporte</span><strong>{{ runbooks.escalation.supportAccountId ?? "Sin datos" }}</strong></div>
        <div><span>Notas</span><strong>{{ runbooks.escalation.notes ?? "Sin datos" }}</strong></div>
      </div>
    </article>
  </div>
</template>
