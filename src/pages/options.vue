<script setup lang="ts">
import {
  DEFAULT_CLIP_HOLD_SEC,
  DEFAULT_CLIP_MIN_SEC,
  DEFAULT_CLIP_RELEASE_THRESHOLD,
  DEFAULT_CLIP_RETENTION_DAYS,
  DEFAULT_CLIP_STORAGE_LIMIT_GB,
  DEFAULT_CLIP_THRESHOLD,
  DEFAULT_SENSITIVITY,
  DEFAULT_SOUND_THRESHOLD,
  MAX_CLIP_HOLD_SEC,
  MAX_CLIP_MIN_SEC,
  MAX_CLIP_RETENTION_DAYS,
  MAX_CLIP_STORAGE_LIMIT_GB,
  MAX_SENSITIVITY,
  MIN_SENSITIVITY,
} from '~/stores/storage'

defineOptions({
  name: 'OptionsPage',
})

useHead({
  title: 'Options — rtsp-lab',
})

const store = useStorageStore()

const sensitivity = computed({
  get: () => store.data.sensitivity,
  set: (value: number | string) => store.setSensitivity(Number(value)),
})

const soundThreshold = computed({
  get: () => store.data.soundThreshold,
  set: (value: number | string) => store.setSoundThreshold(Number(value)),
})

const clipThreshold = computed({
  get: () => store.data.clipThreshold,
  set: (value: number | string) => store.setClipThreshold(Number(value)),
})

const clipReleaseThreshold = computed({
  get: () => store.data.clipReleaseThreshold,
  set: (value: number | string) => store.setClipReleaseThreshold(Number(value)),
})

const clipHoldSec = computed({
  get: () => store.data.clipHoldSec,
  set: (value: number | string) => store.setClipHoldSec(Number(value)),
})

const clipMinSec = computed({
  get: () => store.data.clipMinSec,
  set: (value: number | string) => store.setClipMinSec(Number(value)),
})

const clipRetentionDays = computed({
  get: () => store.data.clipRetentionDays,
  set: (value: number | string) => store.setClipRetentionDays(Number(value)),
})

const clipStorageLimitGb = computed({
  get: () => store.data.clipStorageLimitGb,
  set: (value: number | string) => store.setClipStorageLimitGb(Number(value)),
})

function resetSensitivity() {
  store.setSensitivity(DEFAULT_SENSITIVITY)
}

function resetSoundThreshold() {
  store.setSoundThreshold(DEFAULT_SOUND_THRESHOLD)
}

function resetClipThreshold() {
  store.setClipThreshold(DEFAULT_CLIP_THRESHOLD)
}

function resetClipReleaseThreshold() {
  store.setClipReleaseThreshold(DEFAULT_CLIP_RELEASE_THRESHOLD)
}

function resetClipHoldSec() {
  store.setClipHoldSec(DEFAULT_CLIP_HOLD_SEC)
}

function resetClipMinSec() {
  store.setClipMinSec(DEFAULT_CLIP_MIN_SEC)
}

function resetClipRetentionDays() {
  store.setClipRetentionDays(DEFAULT_CLIP_RETENTION_DAYS)
}

function resetClipStorageLimitGb() {
  store.setClipStorageLimitGb(DEFAULT_CLIP_STORAGE_LIMIT_GB)
}

onMounted(() => {
  store.hydrate()
})
</script>

<template>
  <div class="mx-auto max-w-2xl p-6">
    <h1 class="text-lg font-medium">
      Options
    </h1>

    <section class="mt-4 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="sensitivity" class="font-medium">
          Motion sensitivity threshold
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ sensitivity }}%</span>
      </div>

      <input
        id="sensitivity"
        v-model="sensitivity"
        type="range"
        :min="MIN_SENSITIVITY"
        :max="MAX_SENSITIVITY"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>{{ MIN_SENSITIVITY }}% — more sensitive</span>
        <span>{{ MAX_SENSITIVITY }}% — less sensitive</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        Frame activity is the share of pixels that visibly change between frames. Scores at or above this threshold
        are highlighted as motion on the Main timeline. The value is saved to the storage JSON as
        <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">sensitivity</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetSensitivity"
      >
        Reset to default ({{ DEFAULT_SENSITIVITY }}%)
      </button>
    </section>

    <section class="mt-4 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="sound-threshold" class="font-medium">
          Sound threshold
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ soundThreshold }}%</span>
      </div>

      <input
        id="sound-threshold"
        v-model="soundThreshold"
        type="range"
        :min="MIN_SENSITIVITY"
        :max="MAX_SENSITIVITY"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>{{ MIN_SENSITIVITY }}% — quieter sounds count</span>
        <span>{{ MAX_SENSITIVITY }}% — only loud sounds count</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        Sound level is measured once per second from the audio track: 0% is the silence floor (−60 dBFS) and 100% is
        full scale (0 dBFS). Scores at or above this threshold are highlighted as sound on the Main timeline. The value
        is saved to the storage JSON as
        <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">soundThreshold</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetSoundThreshold"
      >
        Reset to default ({{ DEFAULT_SOUND_THRESHOLD }}%)
      </button>
    </section>

    <h2 class="mt-6 text-base font-medium">
      Clip recording
    </h2>

    <section class="mt-3 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="clip-threshold" class="font-medium">
          Recording start threshold
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ clipThreshold }}%</span>
      </div>

      <input
        id="clip-threshold"
        v-model="clipThreshold"
        type="range"
        :min="MIN_SENSITIVITY"
        :max="MAX_SENSITIVITY"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>{{ MIN_SENSITIVITY }}% — record almost any motion</span>
        <span>{{ MAX_SENSITIVITY }}% — only strong motion</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        A background recording starts when video activity reaches this threshold. The cropped area (or the whole
        frame when no crop is set) is saved as an MP4 clip; audio is included when it is turned on for the stream.
        Saved as <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">clipThreshold</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetClipThreshold"
      >
        Reset to default ({{ DEFAULT_CLIP_THRESHOLD }}%)
      </button>
    </section>

    <section class="mt-4 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="clip-release-threshold" class="font-medium">
          Recording stop threshold
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ clipReleaseThreshold }}%</span>
      </div>

      <input
        id="clip-release-threshold"
        v-model="clipReleaseThreshold"
        type="range"
        :min="0"
        :max="clipThreshold"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>0% — stop only on full calm</span>
        <span>{{ clipThreshold }}% — cannot exceed start threshold</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        Once activity drops below this threshold the hold timer starts; the clip is closed when the timer runs out.
        This lower stop threshold gives recording its hysteresis. Saved as
        <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">clipReleaseThreshold</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetClipReleaseThreshold"
      >
        Reset to default ({{ DEFAULT_CLIP_RELEASE_THRESHOLD }}%)
      </button>
    </section>

    <section class="mt-4 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="clip-hold-sec" class="font-medium">
          Hold recording after drop
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ clipHoldSec }} s</span>
      </div>

      <input
        id="clip-hold-sec"
        v-model="clipHoldSec"
        type="range"
        min="0"
        :max="MAX_CLIP_HOLD_SEC"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>0 s — stop right at the drop</span>
        <span>{{ MAX_CLIP_HOLD_SEC }} s</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        How long the current clip keeps recording after activity falls below the stop threshold. If activity rises
        again during this time, the same clip continues. Saved as
        <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">clipHoldSec</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetClipHoldSec"
      >
        Reset to default ({{ DEFAULT_CLIP_HOLD_SEC }} s)
      </button>
    </section>

    <section class="mt-4 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="clip-min-sec" class="font-medium">
          Minimum clip duration
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ clipMinSec }} s</span>
      </div>

      <input
        id="clip-min-sec"
        v-model="clipMinSec"
        type="range"
        min="0"
        :max="MAX_CLIP_MIN_SEC"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>0 s — keep every clip</span>
        <span>{{ MAX_CLIP_MIN_SEC }} s</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        Clips shorter than this are discarded together with their files and timeline marks. Saved as
        <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">clipMinSec</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetClipMinSec"
      >
        Reset to default ({{ DEFAULT_CLIP_MIN_SEC }} s)
      </button>
    </section>

    <h2 class="mt-6 text-base font-medium">
      Clip storage
    </h2>

    <section class="mt-3 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="clip-retention-days" class="font-medium">
          Clip retention
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ clipRetentionDays }} days</span>
      </div>

      <input
        id="clip-retention-days"
        v-model="clipRetentionDays"
        type="range"
        min="1"
        :max="MAX_CLIP_RETENTION_DAYS"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>1 day</span>
        <span>{{ MAX_CLIP_RETENTION_DAYS }} days</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        Clips older than this are deleted automatically (metadata and files). One value applies to all streams.
        Saved as <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">clipRetentionDays</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetClipRetentionDays"
      >
        Reset to default ({{ DEFAULT_CLIP_RETENTION_DAYS }} days)
      </button>
    </section>

    <section class="mt-4 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="clip-storage-limit" class="font-medium">
          Clip storage limit
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ clipStorageLimitGb }} GB</span>
      </div>

      <input
        id="clip-storage-limit"
        v-model="clipStorageLimitGb"
        type="range"
        min="1"
        :max="MAX_CLIP_STORAGE_LIMIT_GB"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>1 GB</span>
        <span>{{ MAX_CLIP_STORAGE_LIMIT_GB }} GB</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        Total size limit for clip files; when it is exceeded, the oldest clips are removed until the folder fits.
        Saved as <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">clipStorageLimitGb</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetClipStorageLimitGb"
      >
        Reset to default ({{ DEFAULT_CLIP_STORAGE_LIMIT_GB }} GB)
      </button>
    </section>
  </div>
</template>

<route lang="yaml">
name: Options
</route>
