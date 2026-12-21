<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'
import type { CropRect } from '~/stores/storage'

defineOptions({
  name: 'EditorPage',
})

const VIDEO_CODEC_NAMES: Record<string, string> = {
  h264: 'H.264',
  hevc: 'H.265 (HEVC)',
  mpeg4: 'MPEG-4 Part 2',
  mpeg2video: 'MPEG-2',
  mpeg1video: 'MPEG-1',
  mjpeg: 'MJPEG',
  h263: 'H.263',
  vp8: 'VP8',
  vp9: 'VP9',
  av1: 'AV1',
}

const AUDIO_CODEC_NAMES: Record<string, string> = {
  aac: 'AAC',
  mp2: 'MP2',
  mp3: 'MP3',
  ac3: 'AC-3',
  opus: 'Opus',
  vorbis: 'Vorbis',
  pcm_alaw: 'G.711 A-law (PCMA)',
  pcm_mulaw: 'G.711 µ-law (PCMU)',
  pcm_s16le: 'PCM',
  adpcm_g726: 'G.726',
  adpcm_g726le: 'G.726',
}

const QUALITY_OPTIONS = [
  { value: 'low', label: 'low — до 640 px, ~400 кбит/с' },
  { value: 'middle', label: 'middle — до 960 px, ~1 Мбит/с' },
  { value: 'high', label: 'high — до 1280 px, ~2 Мбит/с' },
]

const AUDIO_OPTIONS = ['on', 'off']

const store = useStorageStore()
const { stream, loading, switching, error, videoEl, start: startStream, stop: stopStream, dispose } = useStreamPlayer()

/** Индекс потока, открытого кнопкой Edit (✎); null — блок с плеером и Play скрыт */
const editingIndex = ref<number | null>(null)
const sourceInput = ref<HTMLInputElement | null>(null)

/** Форма добавления нового потока (открывается кнопкой «+») */
const formOpen = ref(false)
const newSource = ref('')
const newQuality = ref('middle')

/** Индекс потока, для которого открыто подтверждение удаления */
const confirmDelete = ref<number | null>(null)

/** Выпадающий список выбора качества в панели управления */
const qualityMenuOpen = ref(false)
const qualityMenuEl = ref<HTMLElement | null>(null)

/** Выпадающий список Audio: on | off в панели управления */
const audioMenuOpen = ref(false)
const audioMenuEl = ref<HTMLElement | null>(null)

const streams = computed(() => store.data.streams)
const editingStream = computed(() => (editingIndex.value !== null ? streams.value[editingIndex.value] ?? null : null))

/** Маркеры области кадрирования: 4 угла + середины сторон (как на макете) */
const CROP_HANDLES = [
  { name: 'nw', left: '0%', top: '0%', cursor: 'nwse-resize' },
  { name: 'n', left: '50%', top: '0%', cursor: 'ns-resize' },
  { name: 'ne', left: '100%', top: '0%', cursor: 'nesw-resize' },
  { name: 'e', left: '100%', top: '50%', cursor: 'ew-resize' },
  { name: 'se', left: '100%', top: '100%', cursor: 'nwse-resize' },
  { name: 's', left: '50%', top: '100%', cursor: 'ns-resize' },
  { name: 'sw', left: '0%', top: '100%', cursor: 'nesw-resize' },
  { name: 'w', left: '0%', top: '50%', cursor: 'ew-resize' },
] as const

const CROP_MIN = 0.05
const CROP_DEFAULT: CropRect = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }

// Черновик настроек открытого потока: Source/Quality/Audio/Crop меняются здесь и применяются кнопкой Save
const draftSource = ref('')
const draftQuality = ref('')
const draftAudio = ref('on')
const draftCrop = ref<CropRect | null>(null)

/** Открыт ли редактор области кадрирования поверх видео */
const cropEditorOpen = ref(false)
const cropOverlayEl = ref<HTMLElement | null>(null)

type CropDragMode = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

let cropDrag: { mode: CropDragMode, startX: number, startY: number, rect: CropRect, bounds: DOMRect } | null = null

function round4(value: number) {
  return Math.round(value * 10000) / 10000
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function sameCrop(a: CropRect | null | undefined, b: CropRect | null | undefined) {
  if (!a && !b)
    return true
  if (!a || !b)
    return false
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
}

function copyCrop(crop: CropRect | null | undefined): CropRect | null {
  return crop ? { x: crop.x, y: crop.y, w: crop.w, h: crop.h } : null
}

function syncDraft() {
  const item = editingStream.value
  draftSource.value = item?.source ?? ''
  draftQuality.value = item?.quality ?? ''
  draftAudio.value = item?.audio === 'off' ? 'off' : 'on'
  draftCrop.value = copyCrop(item?.crop)
  // если у потока уже сохранён crop — рамка кадрирования сразу показывается поверх видео
  cropEditorOpen.value = Boolean(item?.crop)
  endCropDrag()
}

watch(editingIndex, syncDraft, { immediate: true, flush: 'sync' })

// если поток остановлен/пропал — прерываем перетаскивание; сам режим Crop остаётся включённым и вернётся при Play
watch(stream, (value) => {
  if (!value)
    endCropDrag()
})

const draftQualityLabel = computed(() => {
  const value = draftQuality.value.trim()
  return value ? value[0].toUpperCase() + value.slice(1) : '—'
})

const hasDraftChanges = computed(() => {
  const item = editingStream.value
  if (!item)
    return false
  return draftSource.value.trim() !== item.source
    || draftQuality.value !== item.quality
    || draftAudio.value !== (item.audio === 'off' ? 'off' : 'on')
    || !sameCrop(draftCrop.value, item.crop)
})

// видео есть только когда поток играет; null при размонтировании старого элемента игнорируем
function setVideoEl(el: Element | ComponentPublicInstance | null) {
  if (el instanceof HTMLVideoElement)
    videoEl.value = el
}

function validateSource(value: string): string {
  if (!value) {
    error.value = 'Укажите ссылку на RTSP-поток'
    return ''
  }
  if (!/^rtsps?:\/\//i.test(value)) {
    error.value = 'Ссылка должна начинаться с rtsp:// или rtsps://'
    return ''
  }
  return value
}

function play() {
  const link = validateSource(editingStream.value?.source.trim() ?? '')
  if (!link)
    return
  if (loading.value)
    return
  startStream(link, editingStream.value?.quality ?? '', editingStream.value?.audio === 'off' ? 'off' : 'on')
}

function stop() {
  error.value = ''
  stopStream()
}

// Клик по потоку в списке: открывает блок редактора и сразу запускает Play;
// повторный клик по открытому потоку закрывает блок и останавливает воспроизведение
function clickStream(index: number) {
  formOpen.value = false
  confirmDelete.value = null
  error.value = ''
  if (stream.value || loading.value)
    stop()
  if (editingIndex.value === index) {
    editingIndex.value = null
    return
  }
  editingIndex.value = index
  play()
}

function toggleForm() {
  formOpen.value = !formOpen.value
  error.value = ''
  confirmDelete.value = null
  if (formOpen.value) {
    // при добавлении потока всё, что ниже формы (блок редактора), скрывается
    if (stream.value || loading.value)
      stop()
    editingIndex.value = null
    newSource.value = ''
    newQuality.value = 'middle'
    nextTick(() => sourceInput.value?.focus())
  }
}

function addNewStream() {
  const link = validateSource(newSource.value.trim())
  if (!link)
    return
  error.value = ''
  store.addStream({ source: link, quality: newQuality.value, audio: 'on', crop: null })
  formOpen.value = false
  newSource.value = ''
  newQuality.value = 'middle'
}

function askRemove(index: number) {
  confirmDelete.value = index
  error.value = ''
}

function cancelRemove() {
  confirmDelete.value = null
}

function confirmRemove(index: number) {
  confirmDelete.value = null
  error.value = ''
  const prevEditing = editingIndex.value
  store.removeStream(index)
  if (prevEditing === null)
    return
  if (prevEditing === index) {
    // удалили открытый в редакторе поток — закрываем блок с плеером
    if (stream.value || loading.value)
      stop()
    editingIndex.value = null
  }
  else if (prevEditing > index) {
    editingIndex.value = prevEditing - 1
  }
}

function toggleQualityMenu() {
  qualityMenuOpen.value = !qualityMenuOpen.value
  if (qualityMenuOpen.value)
    audioMenuOpen.value = false
}

function toggleAudioMenu() {
  audioMenuOpen.value = !audioMenuOpen.value
  if (audioMenuOpen.value)
    qualityMenuOpen.value = false
}

// Quality и Audio меняют только черновик; к потоку и хранилищу применяются по кнопке Save
function chooseQuality(value: string) {
  qualityMenuOpen.value = false
  draftQuality.value = value
  error.value = ''
}

function chooseAudio(value: string) {
  audioMenuOpen.value = false
  draftAudio.value = value
  error.value = ''
}

// Save: применяет черновик (Source/Quality/Audio/Crop) к хранилищу и к играющему потоку
function saveEdits() {
  const item = editingStream.value
  if (!item)
    return
  const link = validateSource(draftSource.value.trim())
  if (!link)
    return
  error.value = ''
  const nextQuality = draftQuality.value
  const nextAudio = draftAudio.value === 'off' ? 'off' : 'on'
  const nextCrop = copyCrop(draftCrop.value)
  draftSource.value = link
  const changed = link !== item.source
    || nextQuality !== item.quality
    || nextAudio !== (item.audio === 'off' ? 'off' : 'on')
    || !sameCrop(nextCrop, item.crop)
  if (!changed)
    return
  const active = Boolean(stream.value || loading.value)
  item.source = link
  item.quality = nextQuality
  item.audio = nextAudio
  item.crop = nextCrop
  if (active) {
    // новые значения применяются к играющему потоку плавным перезапуском
    startStream(link, nextQuality, nextAudio, true)
  }
}

// ── Crop: выделение области кадрирования поверх видео (для слайдера на главной) ──
function removeCrop() {
  endCropDrag()
  draftCrop.value = null
  cropEditorOpen.value = false
  // отжали Crop / убрали рамку — кадрирование сразу снимается: в JSON crop: null
  if (editingStream.value && editingStream.value.crop !== null)
    editingStream.value.crop = null
}

function toggleCropEditor() {
  if (!editingStream.value)
    return
  if (cropEditorOpen.value) {
    // отжимаем кнопку Crop — кадрирование убирается, в слайдере снова весь кадр
    removeCrop()
    return
  }
  if (!stream.value)
    return
  cropEditorOpen.value = true
  if (!draftCrop.value)
    draftCrop.value = { ...CROP_DEFAULT }
  error.value = ''
}

function clearCrop() {
  removeCrop()
}

function startCropDrag(mode: CropDragMode, event: PointerEvent) {
  const overlay = cropOverlayEl.value
  if (!draftCrop.value || !overlay)
    return
  event.preventDefault()
  cropDrag = {
    mode,
    startX: event.clientX,
    startY: event.clientY,
    rect: { ...draftCrop.value },
    bounds: overlay.getBoundingClientRect(),
  }
  window.addEventListener('pointermove', onCropPointerMove)
  window.addEventListener('pointerup', endCropDrag)
  window.addEventListener('pointercancel', endCropDrag)
}

function onCropPointerMove(event: PointerEvent) {
  if (!cropDrag)
    return
  const { mode, startX, startY, rect, bounds } = cropDrag
  if (!bounds.width || !bounds.height)
    return
  const dx = (event.clientX - startX) / bounds.width
  const dy = (event.clientY - startY) / bounds.height
  if (mode === 'move') {
    draftCrop.value = {
      ...rect,
      x: round4(clamp(rect.x + dx, 0, 1 - rect.w)),
      y: round4(clamp(rect.y + dy, 0, 1 - rect.h)),
    }
    return
  }
  let left = rect.x
  let top = rect.y
  let right = rect.x + rect.w
  let bottom = rect.y + rect.h
  if (mode.includes('w'))
    left = clamp(rect.x + dx, 0, right - CROP_MIN)
  if (mode.includes('e'))
    right = clamp(rect.x + rect.w + dx, left + CROP_MIN, 1)
  if (mode.includes('n'))
    top = clamp(rect.y + dy, 0, bottom - CROP_MIN)
  if (mode.includes('s'))
    bottom = clamp(rect.y + rect.h + dy, top + CROP_MIN, 1)
  draftCrop.value = {
    x: round4(left),
    y: round4(top),
    w: round4(right - left),
    h: round4(bottom - top),
  }
}

function endCropDrag() {
  cropDrag = null
  window.removeEventListener('pointermove', onCropPointerMove)
  window.removeEventListener('pointerup', endCropDrag)
  window.removeEventListener('pointercancel', endCropDrag)
}

function onDocumentClick(event: MouseEvent) {
  const target = event.target
  if (!(target instanceof Node))
    return
  if (qualityMenuOpen.value && qualityMenuEl.value && !qualityMenuEl.value.contains(target))
    qualityMenuOpen.value = false
  if (audioMenuOpen.value && audioMenuEl.value && !audioMenuEl.value.contains(target))
    audioMenuOpen.value = false
}

function onDocumentKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    qualityMenuOpen.value = false
    audioMenuOpen.value = false
  }
}

onMounted(() => {
  document.addEventListener('click', onDocumentClick)
  document.addEventListener('keydown', onDocumentKeydown)
  store.hydrate()
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick)
  document.removeEventListener('keydown', onDocumentKeydown)
  endCropDrag()
  dispose()
})

function formatBitrate(bps: number | null | undefined) {
  if (!bps || bps <= 0)
    return ''
  if (bps >= 1_000_000)
    return `${(bps / 1_000_000).toFixed(2)} Мбит/с`
  return `${Math.round(bps / 1000)} кбит/с`
}

function formatFps(fps: number | null | undefined) {
  if (!fps)
    return ''
  return Number.isInteger(fps) ? String(fps) : fps.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')
}

function formatChannels(channels: number | null | undefined) {
  if (!channels)
    return ''
  if (channels === 1)
    return 'моно'
  if (channels === 2)
    return 'стерео'
  return `${channels} кан.`
}

const infoRows = computed(() => {
  const info = stream.value
  if (!info)
    return []

  const v = info.video
  const rows: { label: string, value: string }[] = []

  const sourceSize = v.width && v.height ? `${v.width} × ${v.height}` : '—'
  const out = v.output
  rows.push({
    label: 'Разрешение',
    value: out && v.width && v.height && (out.width !== v.width || out.height !== v.height)
      ? `${sourceSize} → ${out.width} × ${out.height}`
      : sourceSize,
  })

  const videoCodec = `${VIDEO_CODEC_NAMES[v.codec] ?? v.codec.toUpperCase()}${v.profile ? ` (${v.profile})` : ''}`
  rows.push({
    label: 'Видеокодек',
    value: v.transcoded ? `${videoCodec} → H.264 (перекодирование)` : videoCodec,
  })

  rows.push({
    label: 'Кадров/с',
    value: formatFps(v.fps) || '—',
  })

  const audioDisabled = info.audio?.enabled === false
  const qualityProfile = info.quality?.profile
  let qualityText: string
  if (!v.transcoded)
    qualityText = 'не применяется (H.264 идёт копией)'
  else if (qualityProfile)
    qualityText = `${qualityProfile.name}: до ${qualityProfile.maxWidth} px, ~${formatBitrate(qualityProfile.videoBitrate)}${info.audio && !audioDisabled ? ` (AAC ${qualityProfile.audioBitrate})` : ''}`
  else
    qualityText = 'по умолчанию (без ограничения битрейта)'
  rows.push({ label: 'Качество', value: qualityText })

  const liveBitrate = formatBitrate(info.stats?.bitrate)
  const sourceBitrate = formatBitrate(info.format?.bitrate)
  let bitrate = '—'
  if (liveBitrate && sourceBitrate && v.transcoded)
    bitrate = `≈ ${liveBitrate} (HLS), исходный ${sourceBitrate}`
  else if (liveBitrate)
    bitrate = `≈ ${liveBitrate} (замер HLS)`
  else if (sourceBitrate)
    bitrate = `${sourceBitrate} (ffprobe)`
  rows.push({ label: 'Битрейт', value: bitrate })

  if (info.audio) {
    const parts = [AUDIO_CODEC_NAMES[info.audio.codec] ?? info.audio.codec.toUpperCase()]
    if (info.audio.sampleRate)
      parts.push(`${info.audio.sampleRate} Гц`)
    const channels = formatChannels(info.audio.channels)
    if (channels)
      parts.push(channels)
    rows.push({
      label: 'Аудио',
      value: audioDisabled ? `отключено (в источнике: ${parts.join(', ')})` : parts.join(', '),
    })
  }
  else {
    rows.push({ label: 'Аудио', value: 'нет' })
  }

  rows.push({
    label: 'Транспорт',
    value: `RTSP (${(info.transport || 'tcp').toUpperCase()}) → HLS`,
  })

  return rows
})
</script>

<template>
  <div class="mx-auto max-w-2xl p-6">
    <section class="border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-medium">
          Потоки
          <span class="ml-1 text-gray-500 font-normal dark:text-gray-400">{{ streams.length }}</span>
        </h2>
        <button
          type="button"
          class="h-7 w-7 flex shrink-0 cursor-pointer items-center justify-center rounded text-teal-600 hover:bg-teal-600/15 dark:text-teal-400"
          :aria-expanded="formOpen"
          aria-label="Добавить поток"
          title="Добавить поток"
          @click="toggleForm"
        >
          <span class="i-carbon-add block text-base" />
        </button>
      </div>

      <ul v-if="streams.length" class="mt-3 space-y-1">
        <li v-for="(item, index) in streams" :key="index">
          <div
            v-if="confirmDelete === index"
            class="flex flex-wrap items-center justify-between gap-2 rounded bg-red-500/10 px-2 py-1.5"
          >
            <span class="text-red-600 dark:text-red-400">Вы уверены?</span>
            <span class="flex items-center gap-1">
              <button
                type="button"
                class="cursor-pointer border border-red-500/50 rounded px-3 py-1 text-red-600 hover:bg-red-500/15 dark:text-red-400"
                @click="confirmRemove(index)"
              >
                Да
              </button>
              <button
                type="button"
                class="cursor-pointer border border-gray-300 rounded px-3 py-1 dark:border-gray-600 hover:bg-gray-500/10"
                @click="cancelRemove()"
              >
                Нет
              </button>
            </span>
          </div>
          <div v-else class="flex items-center gap-1">
            <!-- Клик по строке открывает редактор потока и сразу запускает Play -->
            <button
              type="button"
              class="min-w-0 flex flex-1 cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-left"
              :class="index === editingIndex ? 'bg-teal-600/15 text-teal-700 dark:text-teal-300' : 'hover:bg-gray-500/10'"
              :aria-pressed="index === editingIndex"
              :title="index === editingIndex ? 'Закрыть редактор потока' : 'Открыть поток и запустить Play'"
              @click="clickStream(index)"
            >
              <span class="w-5 shrink-0 text-xs text-gray-500 dark:text-gray-400">{{ index + 1 }}.</span>
              <span class="min-w-0 flex-1 truncate text-xs font-mono" :title="item.source || undefined">{{ item.source || '— ссылка не задана —' }}</span>
              <span class="shrink-0 rounded-full bg-gray-500/15 px-2 py-0.5 text-xs">{{ item.quality || '—' }}</span>
              <span
                class="shrink-0 px-1 text-base leading-none"
                role="img"
                :aria-label="`Audio: ${item.audio === 'off' ? 'off' : 'on'}`"
                :title="`Audio: ${item.audio === 'off' ? 'off' : 'on'}`"
              >{{ item.audio === 'off' ? '🔇' : '🔈' }}</span>
            </button>
            <button
              type="button"
              class="h-7 w-7 flex shrink-0 cursor-pointer items-center justify-center rounded text-red-500 hover:bg-red-500/15"
              :aria-label="`Удалить поток ${index + 1}`"
              title="Удалить поток"
              @click="askRemove(index)"
            >
              <span class="i-carbon-close block text-base" />
            </button>
          </div>
        </li>
      </ul>
      <p v-else class="mt-3 text-gray-500 dark:text-gray-400">
        Потоков пока нет. Нажмите «+», чтобы добавить.
      </p>
    </section>

    <div v-if="formOpen" class="mt-4 text-sm space-y-2">
      <div class="flex items-center gap-2">
        <label for="new-source" class="w-16 shrink-0 text-gray-500 dark:text-gray-400">Source</label>
        <input
          id="new-source"
          ref="sourceInput"
          v-model="newSource"
          type="text"
          placeholder="rtsp://nnnnn:xxxxx@192.168.0.138:554/..."
          spellcheck="false"
          class="min-w-0 flex-1 border border-gray-300 rounded bg-transparent px-3 py-2 outline-none dark:border-gray-700 focus:border-teal-600 placeholder-gray-400"
          @keydown.enter.prevent="addNewStream"
        >
      </div>
      <div class="flex items-center gap-2">
        <label for="new-quality" class="w-16 shrink-0 text-gray-500 dark:text-gray-400">Quality</label>
        <select
          id="new-quality"
          v-model="newQuality"
          class="min-w-0 flex-1 border border-gray-300 rounded bg-transparent px-3 py-2 outline-none dark:border-gray-700 focus:border-teal-600"
        >
          <option v-for="option in QUALITY_OPTIONS" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
        <button
          type="button"
          class="shrink-0 cursor-pointer border border-transparent rounded bg-teal-700 px-4 py-2 text-white active:bg-teal-900 hover:bg-teal-800"
          @click="addNewStream"
        >
          Add
        </button>
      </div>
    </div>

    <p v-if="error" class="mt-3 text-sm text-red-600 dark:text-red-400">
      {{ error }}
    </p>

    <div v-if="editingStream" class="mt-4">
      <div
        v-if="loading"
        class="w-full flex items-center justify-center border border-gray-200 rounded bg-black/80 py-24 text-sm text-gray-200 dark:border-gray-700"
      >
        Подключение к потоку…
      </div>
      <div v-else-if="stream" class="relative w-full overflow-hidden border border-gray-200 rounded bg-black dark:border-gray-700">
        <video
          :ref="setVideoEl"
          class="block h-auto w-full"
          controls
          autoplay
          playsinline
        />
        <!-- Плавное переключение качества/звука: старый поток ещё виден, новый готовится -->
        <div
          v-if="switching"
          class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40"
        >
          <span class="flex items-center gap-2 rounded-full bg-black/65 px-3 py-1 text-xs text-white">
            <span class="i-carbon-renew block animate-spin text-sm" aria-hidden="true" />
            Переключение…
          </span>
        </div>
        <!-- Crop: изменяемая область кадрирования поверх видео (координаты — доли кадра 0..1) -->
        <div
          v-if="cropEditorOpen && draftCrop"
          ref="cropOverlayEl"
          class="absolute inset-0 z-10 touch-none select-none"
          @pointerdown.prevent
        >
          <div
            class="absolute cursor-move border-2 border-blue-500"
            :style="{
              left: `${draftCrop.x * 100}%`,
              top: `${draftCrop.y * 100}%`,
              width: `${draftCrop.w * 100}%`,
              height: `${draftCrop.h * 100}%`,
              boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.45)',
            }"
            @pointerdown.stop.prevent="startCropDrag('move', $event)"
          >
            <span
              v-for="handle in CROP_HANDLES"
              :key="handle.name"
              class="absolute h-3.5 w-3.5 border-2 border-white rounded-full bg-blue-500 shadow -translate-x-1/2 -translate-y-1/2"
              :style="{ left: handle.left, top: handle.top, cursor: handle.cursor }"
              @pointerdown.stop.prevent="startCropDrag(handle.name, $event)"
            />
          </div>
          <button
            type="button"
            class="absolute right-2 top-2 h-7 w-7 flex cursor-pointer items-center justify-center rounded-full bg-black/70 text-white hover:bg-black/90"
            title="Убрать кадрирование"
            aria-label="Убрать кадрирование"
            @pointerdown.stop
            @click="clearCrop"
          >
            <span class="i-carbon-close block text-sm" />
          </button>
        </div>
      </div>
      <div
        v-else
        class="w-full flex items-center justify-center border border-gray-200 rounded bg-black/60 py-24 text-sm text-gray-300 dark:border-gray-700"
      >
        Поток не запущен — нажмите Play
      </div>
    </div>

    <!-- Панель управления: кнопки Play / Stop, Quality и другие — сюда же добавляются новые кнопки -->
    <div
      v-if="editingStream"
      class="mt-4 flex flex-wrap items-center justify-center gap-2"
      role="group"
      aria-label="Панель управления"
    >
      <button
        v-if="stream"
        type="button"
        class="min-w-28 shrink-0 cursor-pointer border border-red-500/50 rounded px-5 py-2 text-red-600 active:bg-red-500/15 hover:bg-red-500/10 dark:text-red-400"
        aria-label="Stop"
        title="Stop"
        @click="stop"
      >
        ⏹︎
      </button>
      <button
        v-else
        type="button"
        :disabled="loading"
        class="min-w-28 shrink-0 cursor-pointer border border-transparent rounded bg-teal-700 px-5 py-2 text-white disabled:cursor-default active:bg-teal-900 hover:bg-teal-800 disabled:opacity-60"
        aria-label="Play"
        title="Play"
        @click="play"
      >
        ▶︎
      </button>

      <!-- Quality: выбор профиля (черновик, применяется кнопкой Save); доступен всё время, пока открыт блок -->
      <div ref="qualityMenuEl" class="relative">
        <button
          type="button"
          class="min-w-28 flex shrink-0 cursor-pointer items-center justify-center gap-1.5 border border-gray-300 rounded px-4 py-2 dark:border-gray-600 hover:bg-gray-500/10"
          :aria-expanded="qualityMenuOpen"
          aria-haspopup="listbox"
          :aria-label="`Quality: ${draftQuality || '—'}`"
          :title="`Quality: ${draftQuality || '—'}`"
          @click="toggleQualityMenu"
        >
          {{ draftQualityLabel }}
          <span class="i-carbon-chevron-down text-xs transition" :class="qualityMenuOpen ? 'rotate-180' : ''" />
        </button>
        <div
          v-if="qualityMenuOpen"
          role="listbox"
          aria-label="Качество потока"
          class="absolute left-0 top-full z-10 mt-1 min-w-full overflow-hidden border border-gray-200 rounded bg-white shadow-lg dark:border-gray-700 dark:bg-gray-900"
        >
          <button
            v-for="option in QUALITY_OPTIONS"
            :key="option.value"
            type="button"
            role="option"
            :aria-selected="draftQuality === option.value"
            class="block w-full cursor-pointer px-4 py-2 text-left text-sm hover:bg-gray-500/10"
            :class="draftQuality === option.value ? 'bg-teal-600/15 text-teal-700 dark:text-teal-300' : ''"
            @click="chooseQuality(option.value)"
          >
            {{ option.value }}
          </button>
        </div>
      </div>

      <!-- Audio: on | off — включать ли звук (черновик, применяется кнопкой Save); доступен всё время, пока открыт блок -->
      <div ref="audioMenuEl" class="relative">
        <button
          type="button"
          class="min-w-28 flex shrink-0 cursor-pointer items-center justify-center gap-1.5 border border-gray-300 rounded px-4 py-2 dark:border-gray-600 hover:bg-gray-500/10"
          :aria-expanded="audioMenuOpen"
          aria-haspopup="listbox"
          :aria-label="`Audio: ${draftAudio}`"
          :title="`Audio: ${draftAudio}`"
          @click="toggleAudioMenu"
        >
          {{ draftAudio === 'off' ? '🔇' : '🔈' }}
          <span class="i-carbon-chevron-down text-xs transition" :class="audioMenuOpen ? 'rotate-180' : ''" />
        </button>
        <div
          v-if="audioMenuOpen"
          role="listbox"
          aria-label="Звук потока"
          class="absolute left-0 top-full z-10 mt-1 min-w-full overflow-hidden border border-gray-200 rounded bg-white shadow-lg dark:border-gray-700 dark:bg-gray-900"
        >
          <button
            v-for="option in AUDIO_OPTIONS"
            :key="option"
            type="button"
            role="option"
            :aria-selected="draftAudio === option"
            class="block w-full cursor-pointer px-4 py-2 text-left text-sm hover:bg-gray-500/10"
            :class="draftAudio === option ? 'bg-teal-600/15 text-teal-700 dark:text-teal-300' : ''"
            @click="chooseAudio(option)"
          >
            {{ option }}
          </button>
        </div>
      </div>

      <!-- Crop: кадрирование области потока для слайдера (доступно при воспроизведении) -->
      <button
        type="button"
        class="min-w-28 flex shrink-0 cursor-pointer items-center justify-center gap-1.5 border border-gray-300 rounded px-4 py-2 disabled:cursor-default dark:border-gray-600 hover:bg-gray-500/10 disabled:opacity-40"
        :class="cropEditorOpen ? 'bg-teal-600/15 text-teal-700 dark:text-teal-300' : ''"
        :disabled="!stream"
        :aria-pressed="cropEditorOpen"
        aria-label="Crop"
        :title="cropEditorOpen ? 'Убрать кадрирование (crop: null)' : (stream ? 'Кадрирование: выделить область для слайдера' : 'Кадрирование доступно при воспроизведении')"
        @click="toggleCropEditor"
      >
        <span class="i-carbon-crop block text-base" aria-hidden="true" />
        Crop
      </button>
    </div>

    <!-- Редактирование открытого потока: Source + Save (применяет Source/Quality/Audio/Crop) -->
    <div v-if="editingStream" class="mt-4 flex items-center gap-2 text-sm">
      <label for="edit-source" class="w-16 shrink-0 text-gray-500 dark:text-gray-400">Source</label>
      <input
        id="edit-source"
        v-model="draftSource"
        type="text"
        placeholder="rtsp://nnnnn:xxxxx@192.168.0.138:554/..."
        spellcheck="false"
        class="min-w-0 flex-1 border border-gray-300 rounded bg-transparent px-3 py-2 outline-none dark:border-gray-700 focus:border-teal-600 placeholder-gray-400"
        @keydown.enter.prevent="saveEdits"
      >
      <button
        type="button"
        class="shrink-0 cursor-pointer border border-transparent rounded bg-teal-700 px-4 py-2 text-white disabled:cursor-default active:bg-teal-900 hover:bg-teal-800 disabled:opacity-50"
        :disabled="!hasDraftChanges"
        title="Применить изменения"
        @click="saveEdits"
      >
        Save
      </button>
    </div>

    <section
      v-if="stream"
      class="mt-4 border border-gray-200 rounded p-4 text-sm transition-opacity dark:border-gray-700"
      :class="switching ? 'opacity-60' : ''"
    >
      <h2 class="font-medium">
        Информация о потоке
      </h2>

      <dl class="mt-4 space-y-1.5">
        <div v-for="row in infoRows" :key="row.label" class="flex gap-3">
          <dt class="w-28 shrink-0 text-gray-500 dark:text-gray-400">
            {{ row.label }}
          </dt>
          <dd class="min-w-0 break-words">
            {{ row.value }}
          </dd>
        </div>
      </dl>
    </section>
  </div>
</template>

<route lang="yaml">
name: Editor
</route>
