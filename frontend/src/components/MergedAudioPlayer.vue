<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { Pause, Play, Volume2, VolumeX } from "@lucide/vue";

export interface AudioChannel {
  channel: string;
  label: string;
  mediaUri: string;
}

const props = defineProps<{
  channels: AudioChannel[];
}>();

const audioRefs = ref<HTMLAudioElement[]>([]);
const isPlaying = ref(false);
const currentTime = ref(0);
const duration = ref(0);
const volume = ref(1);
const isMuted = ref(false);
const playbackRate = ref(1);
const loadError = ref("");

const rates = [1, 1.25, 1.5, 2];

function setAudioRef(el: unknown, index: number): void {
  if (el instanceof HTMLAudioElement) {
    audioRefs.value[index] = el;
  }
}

const activeAudios = () => audioRefs.value.filter((a): a is HTMLAudioElement => Boolean(a));

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

const progressPercent = computed(() => {
  if (!duration.value || duration.value <= 0) return 0;
  return Math.min(100, Math.max(0, (currentTime.value / duration.value) * 100));
});

function onLoadedMetadata(): void {
  const maxDur = activeAudios().reduce(
    (max, audio) => (Number.isFinite(audio.duration) && audio.duration > max ? audio.duration : max),
    0
  );
  if (maxDur > 0) duration.value = maxDur;
}

function onTimeUpdate(index: number): void {
  if (index !== 0) return;
  const primary = audioRefs.value[0];
  if (!primary) return;
  currentTime.value = primary.currentTime;

  // Keep secondary channels synchronized within 120ms
  for (let i = 1; i < audioRefs.value.length; i++) {
    const secondary = audioRefs.value[i];
    if (!secondary || secondary.ended) continue;
    if (Math.abs(secondary.currentTime - primary.currentTime) > 0.12) {
      secondary.currentTime = primary.currentTime;
    }
  }
}

function onEnded(): void {
  const audios = activeAudios();
  const allEnded = audios.every(
    (audio) => audio.ended || (Number.isFinite(audio.duration) && audio.currentTime >= audio.duration - 0.15)
  );
  if (allEnded) {
    isPlaying.value = false;
  }
}

function onAudioError(): void {
  loadError.value = "No se pudo cargar el audio de la grabación (el enlace puede haber expirado).";
  isPlaying.value = false;
}

async function togglePlay(): Promise<void> {
  const audios = activeAudios();
  if (!audios.length) return;
  loadError.value = "";

  if (isPlaying.value) {
    audios.forEach((audio) => audio.pause());
    isPlaying.value = false;
    return;
  }

  // If already at end, restart from 0
  if (duration.value > 0 && currentTime.value >= duration.value - 0.2) {
    currentTime.value = 0;
    audios.forEach((audio) => {
      audio.currentTime = 0;
    });
  }

  try {
    audios.forEach((audio) => {
      audio.volume = isMuted.value ? 0 : volume.value;
      audio.playbackRate = playbackRate.value;
      if (Math.abs(audio.currentTime - currentTime.value) > 0.12) {
        audio.currentTime = currentTime.value;
      }
    });
    await Promise.all(audios.map((audio) => audio.play()));
    isPlaying.value = true;
  } catch {
    audios.forEach((audio) => audio.pause());
    isPlaying.value = false;
    loadError.value = "No fue posible iniciar la reproducción del audio.";
  }
}

function onSeek(event: Event): void {
  const target = event.target as HTMLInputElement;
  const nextTime = Number(target.value);
  if (!Number.isFinite(nextTime)) return;
  currentTime.value = nextTime;
  activeAudios().forEach((audio) => {
    audio.currentTime = nextTime;
  });
}

function toggleMute(): void {
  isMuted.value = !isMuted.value;
  activeAudios().forEach((audio) => {
    audio.muted = isMuted.value;
  });
}

function onVolumeChange(event: Event): void {
  const target = event.target as HTMLInputElement;
  const nextVol = Number(target.value);
  if (!Number.isFinite(nextVol)) return;
  volume.value = nextVol;
  isMuted.value = nextVol === 0;
  activeAudios().forEach((audio) => {
    audio.volume = nextVol;
    audio.muted = isMuted.value;
  });
}

function cyclePlaybackRate(): void {
  const currentIdx = rates.indexOf(playbackRate.value);
  const nextRate = rates[(currentIdx + 1) % rates.length] ?? 1;
  playbackRate.value = nextRate;
  activeAudios().forEach((audio) => {
    audio.playbackRate = nextRate;
  });
}

function stopAll(): void {
  activeAudios().forEach((audio) => {
    audio.pause();
    audio.currentTime = 0;
  });
  isPlaying.value = false;
  currentTime.value = 0;
  duration.value = 0;
  loadError.value = "";
}

watch(() => props.channels, () => {
  audioRefs.value = [];
  stopAll();
});

onBeforeUnmount(() => {
  stopAll();
});
</script>

<template>
  <div class="merged-player">
    <audio
      v-for="(ch, index) in channels"
      :key="`${ch.channel}-${ch.mediaUri}`"
      :ref="(el) => setAudioRef(el, index)"
      :src="ch.mediaUri"
      preload="metadata"
      @loadedmetadata="onLoadedMetadata"
      @timeupdate="onTimeUpdate(index)"
      @ended="onEnded"
      @error="onAudioError"
    />

    <div class="merged-player-top">
      <div class="merged-player-title">
        <strong>
          {{ channels.length > 1 ? `Audio mezclado (${channels.length} canales)` : (channels[0]?.label ?? "Audio de llamada") }}
        </strong>
        <span v-if="channels.length > 1" class="merged-player-subtitle">
          {{ channels.map((c) => c.label).join(" + ") }}
        </span>
      </div>
      <div class="merged-player-downloads">
        <a
          v-for="ch in channels"
          :key="`dl-${ch.channel}`"
          :href="ch.mediaUri"
          target="_blank"
          rel="noopener noreferrer"
          download
          class="recording-download-link"
        >
          {{ channels.length > 1 ? `Descargar ${ch.channel === "0" ? "Canal 0" : ch.channel === "1" ? "Canal 1" : ch.channel}` : "Descargar audio" }}
        </a>
      </div>
    </div>

    <div class="merged-player-controls">
      <button
        type="button"
        class="merged-play-btn"
        :aria-label="isPlaying ? 'Pausar grabación' : 'Reproducir grabación'"
        @click="togglePlay"
      >
        <Pause v-if="isPlaying" :size="16" />
        <Play v-else :size="16" />
      </button>

      <span class="merged-time">{{ formatClock(currentTime) }} / {{ formatClock(duration) }}</span>

      <input
        type="range"
        class="merged-seek"
        min="0"
        :max="duration || 0"
        step="0.1"
        :value="currentTime"
        :style="{ '--progress': `${progressPercent}%` }"
        aria-label="Posición de reproducción"
        @input="onSeek"
      />

      <button type="button" class="merged-rate-btn" title="Velocidad de reproducción" @click="cyclePlaybackRate">
        {{ playbackRate }}x
      </button>

      <div class="merged-volume">
        <button type="button" class="merged-icon-btn" :aria-label="isMuted ? 'Activar sonido' : 'Silenciar'" @click="toggleMute">
          <VolumeX v-if="isMuted || volume === 0" :size="15" />
          <Volume2 v-else :size="15" />
        </button>
        <input
          type="range"
          class="merged-volume-slider"
          min="0"
          max="1"
          step="0.05"
          :value="isMuted ? 0 : volume"
          aria-label="Volumen"
          @input="onVolumeChange"
        />
      </div>
    </div>

    <div v-if="loadError" class="table-message table-error">{{ loadError }}</div>
  </div>
</template>
