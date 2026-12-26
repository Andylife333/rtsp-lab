<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'
import StreamSourceUrl from '~/components/StreamSourceUrl.vue'
import { maskSourceUrl } from '~/utils/source-url'

defineOptions({
  name: 'MainPage',
})

const store = useStorageStore()
const { stream, loading, error, videoEl, start, stop, dispose: disposePlayer } = useStreamPlayer()

/** Index of the current slide */
const current = ref(0)

const QUALITY_INFO: Record<string, string> = {
  low: 'low — up to 640 px, ~400 kbps',
  middle: 'middle — up to 960 px, ~1 Mbps',
  high: 'high — up to 1280 px, ~2 Mbps',
}

const streams = computed(() => store.data.streams)
const currentStream = computed(() => streams.value[current.value] ?? null)
const playlistKey = computed(() =>
  streams.value.map(item => `${item.source.trim()}\u0000${item.quality}\u0000${item.audio}`).join('\u0001'),
)

const supportsObjectViewBox = typeof CSS !== 'undefined' && CSS.supports('object-view-box', 'inset(0px)')

// Cropping of the active slide: the box gets the aspect ratio of the crop area,
// and the <video> itself stays width: 100% of that box.
// Chromium crops the video content via object-view-box; other browsers get a
// transform-based fallback (the layout width of the video is still 100%).
const activeCropStyle = computed(() => {
  const crop = currentStream.value?.crop
  const info = stream.value
  if (!crop || !info?.video.width || !info.video.height)
    return null
  const vw = info.video.width
  const vh = info.video.height
  const top = crop.y * 100
  const right = (1 - crop.x - crop.w) * 100
  const bottom = (1 - crop.y - crop.h) * 100
  const left = crop.x * 100
  return {
    box: { aspectRatio: `${(crop.w * vw) / (crop.h * vh)}` },
    video: supportsObjectViewBox
      ? {
          height: '100%',
          objectViewBox: `inset(${top}% ${right}% ${bottom}% ${left}%)`,
        }
      : {
          height: 'auto',
          transformOrigin: '0 0',
          transform: `translate(${-(crop.x / crop.w) * 100}%, ${-(crop.y / crop.w) * 100}%) scale(${1 / crop.w})`,
        },
  }
})

// the video exists only in the active slide; ignore null when an old slide unmounts
function setVideoEl(el: Element | ComponentPublicInstance | null) {
  if (el instanceof HTMLVideoElement)
    videoEl.value = el
}

function playCurrent() {
  // always stop the previous slide/attempt first (even if the new one has an invalid source)
  stop()
  error.value = ''
  const item = currentStream.value
  if (!item)
    return
  start(item.source, item.quality ?? '', item.audio === 'off' ? 'off' : 'on')
}

function stopPlayback() {
  stop()
  error.value = ''
}

function formatStreamNumber(index: number) {
  return `#${String(index + 1).padStart(3, '0')}`
}

function resetPlayback() {
  stop()
  error.value = ''
}

function goTo(index: number) {
  const count = streams.value.length
  if (!count)
    return
  current.value = ((index % count) + count) % count
}

function prev() {
  goTo(current.value - 1)
}

function next() {
  goTo(current.value + 1)
}

// changing the slide or the stream list/settings stops playback and returns to the Play button;
// the stream is started only after pressing Play (saves server/RTSP resources)
watch([current, playlistKey], () => {
  resetPlayback()
}, { immediate: true })

onMounted(() => {
  store.hydrate()
})

onBeforeUnmount(() => {
  disposePlayer()
})
</script>

<template>
  <div class="mx-auto max-w-2xl p-6">
    <template v-if="streams.length">
      <!-- Slider controls above the slide -->
      <div class="mb-3 flex items-center justify-center gap-3 text-sm">
        <button
          type="button"
          class="h-7 w-7 flex cursor-pointer items-center justify-center text-teal-600 disabled:cursor-default hover:bg-teal-600/15 dark:text-teal-400 disabled:opacity-40"
          aria-label="Previous stream"
          :disabled="streams.length < 2"
          @click="prev"
        >
          <span class="i-carbon-chevron-left block text-base" />
        </button>

        <div class="flex items-center gap-1.5" role="tablist" aria-label="Stream slides">
          <button
            v-for="count in streams.length"
            :key="count"
            type="button"
            role="tab"
            class="h-2.5 w-2.5 cursor-pointer transition"
            :class="count - 1 === current ? 'bg-teal-600' : 'bg-gray-400/50 hover:bg-gray-400'"
            :aria-selected="count - 1 === current"
            :aria-label="`Stream ${count}`"
            @click="goTo(count - 1)"
          />
        </div>

        <button
          type="button"
          class="h-7 w-7 flex cursor-pointer items-center justify-center text-teal-600 disabled:cursor-default hover:bg-teal-600/15 dark:text-teal-400 disabled:opacity-40"
          aria-label="Next stream"
          :disabled="streams.length < 2"
          @click="next"
        >
          <span class="i-carbon-chevron-right block text-base" />
        </button>
      </div>

      <div class="overflow-hidden border border-gray-200 dark:border-gray-700">
        <div
          class="flex items-start transition-transform duration-300 ease-out"
          :style="{ transform: `translateX(-${current * 100}%)` }"
        >
          <div
            v-for="(item, index) in streams"
            :key="index"
            class="min-w-0 w-full shrink-0"
            :aria-hidden="index !== current"
          >
            <!-- Only the active slide has height, so the slider height jumps to the active stream -->
            <div
              class="relative w-full overflow-hidden bg-black"
              :style="index === current ? activeCropStyle?.box : undefined"
            >
              <template v-if="index === current">
                <div v-if="loading" class="py-24 text-center text-sm text-gray-200">
                  Connecting to stream…
                </div>
                <div v-else-if="error" class="px-6 py-16 text-center text-sm text-red-400">
                  {{ error }}
                </div>
                <video
                  v-else-if="stream"
                  :ref="setVideoEl"
                  :class="activeCropStyle ? 'block max-w-full w-full' : 'block h-auto max-w-full w-full'"
                  :style="activeCropStyle?.video"
                  controls
                  autoplay
                  playsinline
                />
                <div v-else class="py-24 text-center text-sm text-gray-300">
                  Stream is not showing
                </div>
              </template>
            </div>

            <div class="flex flex-wrap items-start gap-2 p-3 text-sm">
              <span class="mt-0.5 w-9 shrink-0 text-xs text-gray-500 leading-4 font-mono dark:text-gray-400">{{ formatStreamNumber(index) }}</span>
              <span class="min-w-0 flex-1">
                <span class="flex items-center gap-1.5">
                  <span class="i-carbon-camera block shrink-0 text-sm" aria-hidden="true" />
                  <span v-if="item.title" class="block truncate text-sm font-medium leading-5" :data-tooltip="item.title">{{ item.title }}</span>
                </span>
                <span
                  class="mt-0.5 block truncate text-[10px] text-gray-400 leading-tight font-mono dark:text-gray-500"
                  :data-tooltip="item.source ? maskSourceUrl(item.source) : undefined"
                >
                  <StreamSourceUrl v-if="item.source" :source="item.source" />
                  <template v-else>
                    — no source —
                  </template>
                </span>
              </span>
              <span
                class="shrink-0 cursor-help bg-gray-500/15 px-2 py-0.5 text-xs"
                :data-tooltip="QUALITY_INFO[item.quality] || 'Quality profile'"
              >{{ item.quality || '—' }}</span>
              <span
                class="shrink-0 px-1 text-base leading-none"
                role="img"
                :aria-label="`Audio: ${item.audio === 'off' ? 'off' : 'on'}`"
                :data-tooltip="`Audio: ${item.audio === 'off' ? 'off' : 'on'}`"
              >{{ item.audio === 'off' ? '🔇' : '🔈' }}</span>
              <button
                v-if="index === current && (stream || loading)"
                type="button"
                class="shrink-0 cursor-pointer bg-red-600 px-2.5 py-1 text-xs text-white font-medium hover:bg-red-700"
                aria-label="Stop"
                data-tooltip="Stop"
                @click="stopPlayback"
              >
                ⏹︎ Stop
              </button>
              <button
                v-else-if="index === current"
                type="button"
                class="shrink-0 cursor-pointer bg-teal-600 px-2.5 py-1 text-xs text-white font-medium hover:bg-teal-700"
                aria-label="Play"
                data-tooltip="Play"
                @click="playCurrent"
              >
                ▶︎ Play
              </button>
            </div>
          </div>
        </div>
      </div>

      <ActivityTimeline v-if="currentStream" :source="currentStream.source" />
      <HistoryTimeline />
    </template>

    <p v-else class="text-sm text-gray-500 dark:text-gray-400">
      No streams yet. Add them in
      <RouterLink to="/streams" class="text-teal-600 dark:text-teal-400 hover:underline">
        Streams
      </RouterLink>.
    </p>
  </div>
</template>

<route lang="yaml">
name: Main
</route>
