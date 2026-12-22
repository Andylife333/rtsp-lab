<script setup lang="ts">
import {
  DEFAULT_SENSITIVITY,
  DEFAULT_SOUND_THRESHOLD,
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

function resetSensitivity() {
  store.setSensitivity(DEFAULT_SENSITIVITY)
}

function resetSoundThreshold() {
  store.setSoundThreshold(DEFAULT_SOUND_THRESHOLD)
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
  </div>
</template>

<route lang="yaml">
name: Options
</route>
