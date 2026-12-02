<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { Pause, Play, Volume2, VolumeX } from "@lucide/vue";

export interface AudioChannel {
  channel: string;
  label: string;
  mediaUri: string;
}

export interface AudioSegment {
  id: string;
  durationSeconds?: number | null;
  channels: AudioChannel[];
}

const props = defineProps<{
  channels?: AudioChannel[];
  segments?: AudioSegment[];
}>();

const normalizedSegments = computed<AudioSegment[]>(() => {
  if (props.segments && props.segments.length > 0) {
    return props.segments.filter((seg) => seg.channels.length > 0);
  }
  if (props.channels && props.channels.length > 0) {
    return [{ id: "default", durationSeconds: null, channels: props.channels }];
  }
  return [];
});

const activeSegmentIndex = ref(0);
const segmentDurations = ref<Record<number, number>>({});
const audioRefs = ref<HTMLAudioElement[]>([]);
const isPlaying = ref(false);
const currentSegmentTime = ref(0);
const pendingSeekInSegment = ref<number | null>(null);
const autoPlayOnLoad = ref(false);
const volume = ref(1);
const isMuted = ref(false);
const playbackRate = ref(1);
const loadError = ref("");

const rates = [1, 1.25, 1.5, 2];

const activeSegment = computed<AudioSegment | null>(
  () => normalizedSegments.value[activeSegmentIndex.value] ?? null
);

const activeChannels = computed<AudioChannel[]>(
  () => activeSegment.value?.channels ?? []
);

function getSegmentDuration(index: number): number {
  const measured = segmentDurations.value[index];
  if (Number.isFinite(measured) && measured > 0) return measured;
  const fallback = normalizedSegments.value[index]?.durationSeconds;
  return typeof fallback === "number" && Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
}

const segmentOffsets = computed<number[]>(() => {
  const offsets: number[] = [];
  let acc = 0;
  for (let i = 0; i < normalizedSegments.value.length; i++) {
    offsets.push(acc);
    acc += getSegmentDuration(i);
  }
  return offsets;
});

const totalDuration = computed<number>(() =>
  normalizedSegments.value.reduce((sum, _, idx) => sum + getSegmentDuration(idx), 0)
);

const globalCurrentTime = computed<number>(() => {
  const offset = segmentOffsets.value[activeSegmentIndex.value] ?? 0;
  return Math.min(totalDuration.value || Number.MAX_SAFE_INTEGER, offset + currentSegmentTime.value);
});

const progressPercent = computed(() => {
  if (!totalDuration.value || totalDuration.value <= 0) return 0;
  return Math.min(100, Math.max(0, (globalCurrentTime.value / totalDuration.value) * 100));
});

const primaryChannels = computed<AudioChannel[]>(() => {
  const first = normalizedSegments.value[0];
  return first ? first.channels : [];
});

const titleText = computed(() => {
  const chCount = primaryChannels.value.length;
  const segCount = normalizedSegments.value.length;
  if (segCount > 1) {
    return chCount > 1
      ? `Audio mezclado (${chCount} canales · ${segCount} tramos)`
      : `Audio unificado (${segCount} tramos)`;
  }
  return chCount > 1
    ? `Audio mezclado (${chCount} canales)`
    : (primaryChannels.value[0]?.label ?? "Audio de llamada");
});

const subtitleText = computed(() => {
  const chNames = primaryChannels.value.map((c) => c.label).join(" + ");
  if (normalizedSegments.value.length > 1) {
    return chNames ? `Reproducción continua · ${chNames}` : "Reproducción continua de la llamada";
  }
  return primaryChannels.value.length > 1 ? chNames : "";
});

const downloadItems = computed(() => {
  const multiSeg = normalizedSegments.value.length > 1;
  return normalizedSegments.value.flatMap((seg, segIdx) =>
    seg.channels.map((ch) => {
      const chName = ch.channel === "0" ? "Canal 0" : ch.channel === "1" ? "Canal 1" : ch.channel;
      const text = multiSeg
        ? `Parte ${segIdx + 1} · ${chName}`
        : seg.channels.length > 1
          ? `Descargar ${chName}`
          : "Descargar audio";
      return {
        key: `dl-${seg.id}-${segIdx}-${ch.channel}`,
        mediaUri: ch.mediaUri,
        text
      };
    })
  );
});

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

async function startActiveAudios(seekTime?: number): Promise<void> {
  const audios = activeAudios();
  if (!audios.length) return;
  try {
    audios.forEach((audio) => {
      audio.volume = isMuted.value ? 0 : volume.value;
      audio.muted = isMuted.value;
      audio.playbackRate = playbackRate.value;
      if (typeof seekTime === "number" && Number.isFinite(seekTime)) {
        audio.currentTime = seekTime;
      } else if (Math.abs(audio.currentTime - currentSegmentTime.value) > 0.12) {
        audio.currentTime = currentSegmentTime.value;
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

async function onLoadedMetadata(): Promise<void> {
  const maxDur = activeAudios().reduce(
    (max, audio) => (Number.isFinite(audio.duration) && audio.duration > max ? audio.duration : max),
    0
  );
  if (maxDur > 0) {
    segmentDurations.value = { ...segmentDurations.value, [activeSegmentIndex.value]: maxDur };
  }

  if (pendingSeekInSegment.value !== null) {
    const target = Math.min(pendingSeekInSegment.value, maxDur || pendingSeekInSegment.value);
    pendingSeekInSegment.value = null;
    currentSegmentTime.value = target;
    activeAudios().forEach((audio) => {
      audio.currentTime = target;
    });
  }

  if (autoPlayOnLoad.value) {
    autoPlayOnLoad.value = false;
    await startActiveAudios(currentSegmentTime.value);
  }
}

function onTimeUpdate(index: number): void {
  if (index !== 0) return;
  const primary = audioRefs.value[0];
  if (!primary) return;
  currentSegmentTime.value = primary.currentTime;

  // Keep secondary channels synchronized within 120ms
  for (let i = 1; i < audioRefs.value.length; i++) {
    const secondary = audioRefs.value[i];
    if (!secondary || secondary.ended) continue;
    if (Math.abs(secondary.currentTime - primary.currentTime) > 0.12) {
      secondary.currentTime = primary.currentTime;
    }
  }
}

async function switchToSegment(nextIndex: number, seekInSeg: number, shouldPlay: boolean): Promise<void> {
  activeAudios().forEach((audio) => audio.pause());
  audioRefs.value = [];
  activeSegmentIndex.value = nextIndex;
  currentSegmentTime.value = seekInSeg;
  pendingSeekInSegment.value = seekInSeg > 0 ? seekInSeg : null;
  autoPlayOnLoad.value = shouldPlay;
  await nextTick();
  if (shouldPlay && activeAudios().every((a) => a.readyState >= 1)) {
    autoPlayOnLoad.value = false;
    await startActiveAudios(seekInSeg);
  }
}

async function onEnded(): Promise<void> {
  const audios = activeAudios();
  const allEnded = audios.every(
    (audio) => audio.ended || (Number.isFinite(audio.duration) && audio.currentTime >= audio.duration - 0.15)
  );
  if (!allEnded) return;

  if (activeSegmentIndex.value < normalizedSegments.value.length - 1) {
    await switchToSegment(activeSegmentIndex.value + 1, 0, true);
  } else {
    isPlaying.value = false;
  }
}

function onAudioError(): void {
  loadError.value = "No se pudo cargar el audio de la grabación (el enlace puede haber expirado).";
  isPlaying.value = false;
  autoPlayOnLoad.value = false;
}

async function togglePlay(): Promise<void> {
  if (!normalizedSegments.value.length) return;
  loadError.value = "";

  if (isPlaying.value) {
    activeAudios().forEach((audio) => audio.pause());
    isPlaying.value = false;
    return;
  }

  // If already at end of entire call, restart from segment 0
  if (totalDuration.value > 0 && globalCurrentTime.value >= totalDuration.value - 0.25) {
    if (activeSegmentIndex.value !== 0) {
      await switchToSegment(0, 0, true);
      return;
    }
    currentSegmentTime.value = 0;
    activeAudios().forEach((audio) => {
      audio.currentTime = 0;
    });
  }

  await startActiveAudios();
}

async function onSeek(event: Event): Promise<void> {
  const target = event.target as HTMLInputElement;
  const nextGlobal = Number(target.value);
  if (!Number.isFinite(nextGlobal)) return;

  let targetSeg = 0;
  for (let i = 0; i < normalizedSegments.value.length; i++) {
    const start = segmentOffsets.value[i] ?? 0;
    const dur = getSegmentDuration(i);
    if (nextGlobal <= start + dur || i === normalizedSegments.value.length - 1) {
      targetSeg = i;
      break;
    }
  }

  const segOffset = segmentOffsets.value[targetSeg] ?? 0;
  const timeInSeg = Math.max(0, nextGlobal - segOffset);

  if (targetSeg !== activeSegmentIndex.value) {
    await switchToSegment(targetSeg, timeInSeg, isPlaying.value);
    return;
  }

  currentSegmentTime.value = timeInSeg;
  activeAudios().forEach((audio) => {
    audio.currentTime = timeInSeg;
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
  autoPlayOnLoad.value = false;
  pendingSeekInSegment.value = null;
  activeSegmentIndex.value = 0;
  currentSegmentTime.value = 0;
  segmentDurations.value = {};
  loadError.value = "";
}

watch(
  () => [props.segments, props.channels],
  () => {
    stopAll();
    audioRefs.value = [];
  }
);

onBeforeUnmount(() => {
  stopAll();
});
</script>

<template>
  <div class="merged-player">
    <audio
      v-for="(ch, index) in activeChannels"
      :key="`${activeSegment?.id ?? 'seg'}-${ch.channel}-${ch.mediaUri}`"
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
        <strong>{{ titleText }}</strong>
        <span v-if="subtitleText" class="merged-player-subtitle">{{ subtitleText }}</span>
      </div>
      <div class="merged-player-downloads">
        <a
          v-for="dl in downloadItems"
          :key="dl.key"
          :href="dl.mediaUri"
          target="_blank"
          rel="noopener noreferrer"
          download
          class="recording-download-link"
        >
          {{ dl.text }}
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

      <span class="merged-time">{{ formatClock(globalCurrentTime) }} / {{ formatClock(totalDuration) }}</span>

      <input
        type="range"
        class="merged-seek"
        min="0"
        :max="totalDuration || 0"
        step="0.1"
        :value="globalCurrentTime"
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
