<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'

defineOptions({
  name: 'MainPage',
})

const store = useStorageStore()
const { stream, loading, error, videoEl, start, stop, dispose: disposePlayer } = useStreamPlayer()

/** Индекс текущего слайда */
const current = ref(0)

const streams = computed(() => store.data.streams)
const currentStream = computed(() => streams.value[current.value] ?? null)
const playlistKey = computed(() =>
  streams.value.map(item => `${item.source.trim()}\u0000${item.quality}\u0000${item.audio}`).join('\u0001'),
)

// Кадрирование активного слайда: контейнер получает пропорции области, видео масштабируется и сдвигается
const activeCropStyle = computed(() => {
  const crop = currentStream.value?.crop
  const info = stream.value
  if (!crop || !info?.video.width || !info.video.height)
    return null
  const vw = info.video.width
  const vh = info.video.height
  return {
    box: { aspectRatio: `${(crop.w * vw) / (crop.h * vh)}` },
    video: {
      width: `${100 / crop.w}%`,
      left: `${-(crop.x / crop.w) * 100}%`,
      top: `${-(crop.y / crop.h) * 100}%`,
    },
  }
})

// видео есть только в активном слайде; null при размонтировании старого слайда игнорируем
function setVideoEl(el: Element | ComponentPublicInstance | null) {
  if (el instanceof HTMLVideoElement)
    videoEl.value = el
}

function playCurrent() {
  // сначала гарантированно останавливаем предыдущий слайд (даже если у нового некорректный source)
  stop()
  error.value = ''
  const item = currentStream.value
  if (!item)
    return
  start(item.source, item.quality ?? '', item.audio === 'off' ? 'off' : 'on')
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

// смена слайда или состава/настроек потоков перезапускает воспроизведение;
// immediate — чтобы запустить поток сразу при заходе с уже загруженным хранилищем
watch([current, playlistKey], () => {
  playCurrent()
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
      <div class="overflow-hidden border border-gray-200 rounded dark:border-gray-700">
        <div
          class="flex transition-transform duration-300 ease-out"
          :style="{ transform: `translateX(-${current * 100}%)` }"
        >
          <div
            v-for="(item, index) in streams"
            :key="index"
            class="w-full shrink-0"
            :aria-hidden="index !== current"
          >
            <div class="relative w-full flex items-center justify-center overflow-hidden bg-black" :style="activeCropStyle?.box">
              <template v-if="index === current">
                <div v-if="loading" class="py-24 text-sm text-gray-200">
                  Подключение к потоку…
                </div>
                <div v-else-if="error" class="px-6 py-16 text-center text-sm text-red-400">
                  {{ error }}
                </div>
                <video
                  v-else-if="stream"
                  :ref="setVideoEl"
                  :class="activeCropStyle ? 'absolute max-w-none' : 'block h-auto w-full'"
                  :style="activeCropStyle?.video"
                  controls
                  autoplay
                  playsinline
                />
                <div v-else class="py-24 text-sm text-gray-300">
                  Поток не запущен
                </div>
              </template>
            </div>

            <div class="flex flex-wrap items-center gap-2 p-3 text-sm">
              <span class="w-5 shrink-0 text-xs text-gray-500 dark:text-gray-400">{{ index + 1 }}.</span>
              <span class="min-w-0 flex-1 truncate text-xs font-mono" :title="item.source">{{ item.source || '— ссылка не задана —' }}</span>
              <span class="shrink-0 rounded-full bg-gray-500/15 px-2 py-0.5 text-xs">{{ item.quality || '—' }}</span>
              <span
                class="shrink-0 px-1 text-base leading-none"
                role="img"
                :aria-label="`Audio: ${item.audio === 'off' ? 'off' : 'on'}`"
                :title="`Audio: ${item.audio === 'off' ? 'off' : 'on'}`"
              >{{ item.audio === 'off' ? '🔇' : '🔈' }}</span>
            </div>
          </div>
        </div>
      </div>

      <div class="mt-3 flex items-center justify-center gap-3 text-sm">
        <button
          type="button"
          class="h-7 w-7 flex cursor-pointer items-center justify-center rounded text-teal-600 disabled:cursor-default hover:bg-teal-600/15 dark:text-teal-400 disabled:opacity-40"
          aria-label="Предыдущий поток"
          :disabled="streams.length < 2"
          @click="prev"
        >
          <span class="i-carbon-chevron-left block text-base" />
        </button>

        <div class="flex items-center gap-1.5" role="tablist" aria-label="Слайды потоков">
          <button
            v-for="count in streams.length"
            :key="count"
            type="button"
            role="tab"
            class="h-2.5 w-2.5 cursor-pointer rounded-full transition"
            :class="count - 1 === current ? 'bg-teal-600' : 'bg-gray-400/50 hover:bg-gray-400'"
            :aria-selected="count - 1 === current"
            :aria-label="`Поток ${count}`"
            @click="goTo(count - 1)"
          />
        </div>

        <button
          type="button"
          class="h-7 w-7 flex cursor-pointer items-center justify-center rounded text-teal-600 disabled:cursor-default hover:bg-teal-600/15 dark:text-teal-400 disabled:opacity-40"
          aria-label="Следующий поток"
          :disabled="streams.length < 2"
          @click="next"
        >
          <span class="i-carbon-chevron-right block text-base" />
        </button>
      </div>
    </template>

    <p v-else class="text-sm text-gray-500 dark:text-gray-400">
      Потоков пока нет. Добавьте их в
      <RouterLink to="/editor" class="text-teal-600 dark:text-teal-400 hover:underline">
        Editor
      </RouterLink>.
    </p>
  </div>
</template>

<route lang="yaml">
name: Main
</route>
