<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'
import type { CropRect } from '~/stores/storage'
import StreamSourceUrl from '~/components/StreamSourceUrl.vue'
import { MAX_STREAM_TITLE_LENGTH, normalizeStreamTitle } from '~/stores/storage'
import { maskSourceUrl } from '~/utils/source-url'

defineOptions({
  name: 'StreamsPage',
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
  { value: 'low', label: 'low — up to 640 px, ~400 kbps' },
  { value: 'middle', label: 'middle — up to 960 px, ~1 Mbps' },
  { value: 'high', label: 'high — up to 1280 px, ~2 Mbps' },
]

function qualityInfo(value: string) {
  return QUALITY_OPTIONS.find(option => option.value === value)?.label || value
}

const AUDIO_OPTIONS = ['on', 'off']

const store = useStorageStore()
const { stream, loading, switching, error, videoEl, start: startStream, stop: stopStream, dispose } = useStreamPlayer()

/** Index of the stream opened by clicking its row; null — the player block and Play are hidden */
const editingIndex = ref<number | null>(null)
const sourceInput = ref<HTMLInputElement | null>(null)

/** Add-stream form (opened by the "+" button) */
const formOpen = ref(false)
const newTitle = ref('')
const newSource = ref('')
const newQuality = ref('middle')

/** Index of the stream whose delete confirmation is open */
const confirmDelete = ref<number | null>(null)

/** Quality dropdown in the control panel */
const qualityMenuOpen = ref(false)
const qualityMenuEl = ref<HTMLElement | null>(null)

/** Audio dropdown (on | off) in the control panel */
const audioMenuOpen = ref(false)
const audioMenuEl = ref<HTMLElement | null>(null)

const streams = computed(() => store.data.streams)
const editingStream = computed(() => (editingIndex.value !== null ? streams.value[editingIndex.value] ?? null : null))

/** Crop area handles: 4 corners + side midpoints */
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

// Draft settings of the open stream: Title/Source/Quality/Audio/Crop change here and are applied by the Save button
const draftTitle = ref('')
const draftSource = ref('')
const draftQuality = ref('')
const draftAudio = ref('on')
const draftCrop = ref<CropRect | null>(null)

/** Whether the crop area editor is open over the video */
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
  draftTitle.value = item?.title ?? ''
  draftSource.value = item?.source ?? ''
  draftQuality.value = item?.quality ?? ''
  draftAudio.value = item?.audio === 'off' ? 'off' : 'on'
  draftCrop.value = copyCrop(item?.crop)
  // if the stream already has a saved crop, show the crop frame over the video right away
  cropEditorOpen.value = Boolean(item?.crop)
  endCropDrag()
}

watch(editingIndex, syncDraft, { immediate: true, flush: 'sync' })

// if the stream is stopped/gone, cancel any drag; Crop mode itself stays on and returns on Play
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
  return normalizeStreamTitle(draftTitle.value) !== item.title
    || draftSource.value.trim() !== item.source
    || draftQuality.value !== item.quality
    || draftAudio.value !== (item.audio === 'off' ? 'off' : 'on')
    || !sameCrop(draftCrop.value, item.crop)
})

// the video exists only while the stream is playing; ignore null when the old element unmounts
function setVideoEl(el: Element | ComponentPublicInstance | null) {
  if (el instanceof HTMLVideoElement)
    videoEl.value = el
}

function validateSource(value: string): string {
  if (!value) {
    error.value = 'Enter an RTSP stream URL'
    return ''
  }
  if (!/^rtsps?:\/\//i.test(value)) {
    error.value = 'The URL must start with rtsp:// or rtsps://'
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

// Clicking a stream in the list opens the editor block and starts Play right away;
// clicking the open stream again closes the block and stops playback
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
    // when adding a stream, everything below the form (the editor block) is hidden
    if (stream.value || loading.value)
      stop()
    editingIndex.value = null
    newTitle.value = ''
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
  store.addStream({ title: normalizeStreamTitle(newTitle.value), source: link, quality: newQuality.value, audio: 'on', crop: null })
  formOpen.value = false
  newTitle.value = ''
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
    // the stream open in the editor was removed — close the player block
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

// Quality and Audio only change the draft; they are applied to the stream and storage by the Save button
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

// Save: applies the draft (Title/Source/Quality/Audio/Crop) to storage and to the playing stream
function saveEdits() {
  const item = editingStream.value
  if (!item)
    return
  const link = validateSource(draftSource.value.trim())
  if (!link)
    return
  error.value = ''
  const nextTitle = normalizeStreamTitle(draftTitle.value)
  const nextQuality = draftQuality.value
  const nextAudio = draftAudio.value === 'off' ? 'off' : 'on'
  const nextCrop = copyCrop(draftCrop.value)
  draftTitle.value = nextTitle
  draftSource.value = link
  const streamChanged = link !== item.source
    || nextQuality !== item.quality
    || nextAudio !== (item.audio === 'off' ? 'off' : 'on')
    || !sameCrop(nextCrop, item.crop)
  const changed = nextTitle !== item.title || streamChanged
  if (!changed)
    return
  const active = Boolean(stream.value || loading.value)
  item.title = nextTitle
  item.source = link
  item.quality = nextQuality
  item.audio = nextAudio
  item.crop = nextCrop
  if (active && streamChanged) {
    // new stream values are applied to the playing stream via a seamless restart
    startStream(link, nextQuality, nextAudio, true)
  }
}

// ── Crop: select the crop area over the video (for the slider on the home page) ──
function removeCrop() {
  endCropDrag()
  draftCrop.value = null
  cropEditorOpen.value = false
  // releasing Crop / removing the frame drops cropping at once: crop: null in JSON
  if (editingStream.value && editingStream.value.crop !== null)
    editingStream.value.crop = null
}

function toggleCropEditor() {
  if (!editingStream.value)
    return
  if (cropEditorOpen.value) {
    // releasing the Crop button removes cropping, and the slider shows the whole frame again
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
    return `${(bps / 1_000_000).toFixed(2)} Mbps`
  return `${Math.round(bps / 1000)} kbps`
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
    return 'mono'
  if (channels === 2)
    return 'stereo'
  return `${channels} ch`
}

const infoRows = computed(() => {
  const info = stream.value
  if (!info)
    return []

  const v = info.video
  const rows: { label: string, value: string }[] = []
  if (editingStream.value?.title)
    rows.push({ label: 'Title', value: editingStream.value.title })

  const sourceSize = v.width && v.height ? `${v.width} × ${v.height}` : '—'
  const out = v.output
  rows.push({
    label: 'Resolution',
    value: out && v.width && v.height && (out.width !== v.width || out.height !== v.height)
      ? `${sourceSize} → ${out.width} × ${out.height}`
      : sourceSize,
  })

  const videoCodec = `${VIDEO_CODEC_NAMES[v.codec] ?? v.codec.toUpperCase()}${v.profile ? ` (${v.profile})` : ''}`
  rows.push({
    label: 'Video codec',
    value: v.transcoded ? `${videoCodec} → H.264 (transcoded)` : videoCodec,
  })

  rows.push({
    label: 'Frame rate',
    value: formatFps(v.fps) || '—',
  })

  const audioDisabled = info.audio?.enabled === false
  const qualityProfile = info.quality?.profile
  let qualityText: string
  if (!v.transcoded)
    qualityText = 'not applied (H.264 is copied)'
  else if (qualityProfile)
    qualityText = `${qualityProfile.name}: up to ${qualityProfile.maxWidth} px, ~${formatBitrate(qualityProfile.videoBitrate)}${info.audio && !audioDisabled ? ` (AAC ${qualityProfile.audioBitrate})` : ''}`
  else
    qualityText = 'default (no bitrate limit)'
  rows.push({ label: 'Quality', value: qualityText })

  const liveBitrate = formatBitrate(info.stats?.bitrate)
  const sourceBitrate = formatBitrate(info.format?.bitrate)
  let bitrate = '—'
  if (liveBitrate && sourceBitrate && v.transcoded)
    bitrate = `≈ ${liveBitrate} (HLS), source ${sourceBitrate}`
  else if (liveBitrate)
    bitrate = `≈ ${liveBitrate} (HLS measured)`
  else if (sourceBitrate)
    bitrate = `${sourceBitrate} (ffprobe)`
  rows.push({ label: 'Bitrate', value: bitrate })

  if (info.audio) {
    const parts = [AUDIO_CODEC_NAMES[info.audio.codec] ?? info.audio.codec.toUpperCase()]
    if (info.audio.sampleRate)
      parts.push(`${info.audio.sampleRate} Hz`)
    const channels = formatChannels(info.audio.channels)
    if (channels)
      parts.push(channels)
    rows.push({
      label: 'Audio',
      value: audioDisabled ? `disabled (source: ${parts.join(', ')})` : parts.join(', '),
    })
  }
  else {
    rows.push({ label: 'Audio', value: 'none' })
  }

  rows.push({
    label: 'Transport',
    value: `RTSP (${(info.transport || 'tcp').toUpperCase()}) → HLS`,
  })

  return rows
})
</script>

<template>
  <div class="mx-auto max-w-2xl p-6">
    <section class="border border-gray-200 p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="flex flex-wrap items-baseline gap-x-2 font-medium">
          <span>
            Streams
            <span class="ml-1 text-gray-500 font-normal dark:text-gray-400">{{ streams.length }}</span>
          </span>
          <span v-if="streams.length && editingIndex === null" class="text-xs text-gray-500 font-normal dark:text-gray-400">
            Select a stream to edit
          </span>
        </h2>
        <button
          type="button"
          class="h-7 w-7 flex shrink-0 cursor-pointer items-center justify-center text-teal-600 hover:bg-teal-600/15 dark:text-teal-400"
          :aria-expanded="formOpen"
          aria-label="Add stream"
          data-tooltip="Add stream"
          @click="toggleForm"
        >
          <span class="i-carbon-add block text-base" />
        </button>
      </div>

      <ul v-if="streams.length" class="mt-3 space-y-1">
        <li v-for="(item, index) in streams" :key="index">
          <div
            v-if="confirmDelete === index"
            class="flex flex-wrap items-center justify-between gap-2 bg-red-500/10 px-2 py-1.5"
          >
            <span class="text-red-600 dark:text-red-400">Are you sure?</span>
            <span class="flex items-center gap-1">
              <button
                type="button"
                class="cursor-pointer border border-red-500/50 px-3 py-1 text-red-600 hover:bg-red-500/15 dark:text-red-400"
                @click="confirmRemove(index)"
              >
                Yes
              </button>
              <button
                type="button"
                class="cursor-pointer border border-gray-300 px-3 py-1 dark:border-gray-600 hover:bg-gray-500/10"
                @click="cancelRemove()"
              >
                No
              </button>
            </span>
          </div>
          <div v-else class="flex items-center gap-1">
            <!-- Clicking a row opens the stream editor and starts Play right away -->
            <button
              type="button"
              class="min-w-0 flex flex-1 cursor-pointer items-center gap-2 px-2 py-1.5 text-left"
              :class="index === editingIndex ? 'bg-teal-600/15 text-teal-700 dark:text-teal-300' : 'hover:bg-gray-500/10'"
              :aria-pressed="index === editingIndex"
              :data-tooltip="index === editingIndex ? 'Close stream editor' : 'Open stream and start Play'"
              @click="clickStream(index)"
            >
              <span class="w-5 shrink-0 text-xs text-gray-500 dark:text-gray-400">{{ index + 1 }}.</span>
              <span class="min-w-0 flex-1">
                <span v-if="item.title" class="block truncate text-xs font-medium" :data-tooltip="item.title">{{ item.title }}</span>
                <span
                  class="block truncate text-xs text-gray-500 font-mono dark:text-gray-400"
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
                :data-tooltip="item.quality ? qualityInfo(item.quality) : 'Quality profile'"
              >{{ item.quality || '—' }}</span>
              <span
                class="shrink-0 px-1 text-base leading-none"
                role="img"
                :aria-label="`Audio: ${item.audio === 'off' ? 'off' : 'on'}`"
                :data-tooltip="`Audio: ${item.audio === 'off' ? 'off' : 'on'}`"
              >{{ item.audio === 'off' ? '🔇' : '🔈' }}</span>
            </button>
            <button
              type="button"
              class="h-7 w-7 flex shrink-0 cursor-pointer items-center justify-center text-red-500 hover:bg-red-500/15"
              :aria-label="`Remove stream ${index + 1}`"
              data-tooltip="Remove stream"
              @click="askRemove(index)"
            >
              <span class="i-carbon-close block text-base" />
            </button>
          </div>
        </li>
      </ul>
      <p v-else class="mt-3 text-gray-500 dark:text-gray-400">
        No streams yet. Click "+" to add one.
      </p>
    </section>

    <div v-if="formOpen" class="mt-4 text-sm space-y-2">
      <div class="flex items-center gap-2">
        <label for="new-title" class="w-16 shrink-0 text-gray-500 dark:text-gray-400">Title</label>
        <input
          id="new-title"
          v-model="newTitle"
          type="text"
          :maxlength="MAX_STREAM_TITLE_LENGTH"
          placeholder="Stream title (optional)"
          spellcheck="false"
          class="min-w-0 flex-1 border border-gray-300 bg-transparent px-3 py-2 outline-none dark:border-gray-700 focus:border-teal-600 placeholder-gray-400"
          @keydown.enter.prevent="addNewStream"
        >
      </div>
      <div class="flex items-center gap-2">
        <label for="new-source" class="w-16 shrink-0 text-gray-500 dark:text-gray-400">Source</label>
        <input
          id="new-source"
          ref="sourceInput"
          v-model="newSource"
          type="text"
          placeholder="rtsp://nnnnn:xxxxx@192.168.0.138:554/..."
          spellcheck="false"
          class="min-w-0 flex-1 border border-gray-300 bg-transparent px-3 py-2 outline-none dark:border-gray-700 focus:border-teal-600 placeholder-gray-400"
          @keydown.enter.prevent="addNewStream"
        >
      </div>
      <div class="flex items-center gap-2">
        <label for="new-quality" class="w-16 shrink-0 text-gray-500 dark:text-gray-400">Quality</label>
        <select
          id="new-quality"
          v-model="newQuality"
          class="min-w-0 flex-1 border border-gray-300 bg-transparent px-3 py-2 outline-none dark:border-gray-700 focus:border-teal-600"
        >
          <option v-for="option in QUALITY_OPTIONS" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
        <button
          type="button"
          class="shrink-0 cursor-pointer border border-transparent bg-teal-700 px-4 py-2 text-white active:bg-teal-900 hover:bg-teal-800"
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
        class="w-full flex items-center justify-center border border-gray-200 bg-black/80 py-24 text-sm text-gray-200 dark:border-gray-700"
      >
        Connecting to stream…
      </div>
      <div v-else-if="stream" class="relative w-full overflow-hidden border border-gray-200 bg-black dark:border-gray-700">
        <video
          :ref="setVideoEl"
          class="block h-auto max-w-full w-full"
          controls
          autoplay
          playsinline
        />
        <!-- Seamless quality/audio switch: the old stream is still visible while the new one is prepared -->
        <div
          v-if="switching"
          class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40"
        >
          <span class="flex items-center gap-2 bg-black/65 px-3 py-1 text-xs text-white">
            <span class="i-carbon-renew block animate-spin text-sm" aria-hidden="true" />
            Switching…
          </span>
        </div>
        <!-- Crop: editable crop area over the video (coordinates are frame fractions 0..1) -->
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
              class="absolute h-3.5 w-3.5 border-2 border-white bg-blue-500 shadow -translate-x-1/2 -translate-y-1/2"
              :style="{ left: handle.left, top: handle.top, cursor: handle.cursor }"
              @pointerdown.stop.prevent="startCropDrag(handle.name, $event)"
            />
          </div>
          <button
            type="button"
            class="absolute right-2 top-2 h-7 w-7 flex cursor-pointer items-center justify-center bg-black/70 text-white hover:bg-black/90"
            data-tooltip="Remove crop"
            aria-label="Remove crop"
            @pointerdown.stop
            @click="clearCrop"
          >
            <span class="i-carbon-close block text-sm" />
          </button>
        </div>
      </div>
      <div
        v-else
        class="w-full flex items-center justify-center border border-gray-200 bg-black/60 py-24 text-sm text-gray-300 dark:border-gray-700"
      >
        Stream is not showing — press Play
      </div>
    </div>

    <!-- Control panel: Play / Stop, Quality and other buttons — new buttons go here too -->
    <div
      v-if="editingStream"
      class="mt-4 flex flex-wrap items-center justify-center gap-2"
      role="group"
      aria-label="Control panel"
    >
      <button
        v-if="stream"
        type="button"
        class="min-w-28 shrink-0 cursor-pointer border border-red-500/50 px-5 py-2 text-red-600 active:bg-red-500/15 hover:bg-red-500/10 dark:text-red-400"
        aria-label="Stop"
        data-tooltip="Stop"
        @click="stop"
      >
        ⏹︎
      </button>
      <button
        v-else
        type="button"
        :disabled="loading"
        class="min-w-28 shrink-0 cursor-pointer border border-transparent bg-teal-700 px-5 py-2 text-white disabled:cursor-default active:bg-teal-900 hover:bg-teal-800 disabled:opacity-60"
        aria-label="Play"
        data-tooltip="Play"
        @click="play"
      >
        ▶︎
      </button>

      <!-- Quality: profile selection (draft, applied by the Save button); available whenever the block is open -->
      <div ref="qualityMenuEl" class="relative">
        <button
          type="button"
          class="min-w-28 flex shrink-0 cursor-pointer items-center justify-center gap-1.5 border border-gray-300 px-4 py-2 dark:border-gray-600 hover:bg-gray-500/10"
          :aria-expanded="qualityMenuOpen"
          aria-haspopup="listbox"
          :aria-label="`Quality: ${draftQuality || '—'}`"
          :data-tooltip="`Quality: ${draftQuality || '—'}`"
          @click="toggleQualityMenu"
        >
          {{ draftQualityLabel }}
          <span class="i-carbon-chevron-down text-xs transition" :class="qualityMenuOpen ? 'rotate-180' : ''" />
        </button>
        <div
          v-if="qualityMenuOpen"
          role="listbox"
          aria-label="Stream quality"
          class="absolute left-0 top-full z-10 mt-1 min-w-full overflow-hidden border border-gray-200 bg-white shadow-lg dark:border-gray-700 dark:bg-gray-900"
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

      <!-- Audio: on | off — whether to include audio (draft, applied by the Save button); available whenever the block is open -->
      <div ref="audioMenuEl" class="relative">
        <button
          type="button"
          class="min-w-28 flex shrink-0 cursor-pointer items-center justify-center gap-1.5 border border-gray-300 px-4 py-2 dark:border-gray-600 hover:bg-gray-500/10"
          :aria-expanded="audioMenuOpen"
          aria-haspopup="listbox"
          :aria-label="`Audio: ${draftAudio}`"
          :data-tooltip="`Audio: ${draftAudio}`"
          @click="toggleAudioMenu"
        >
          {{ draftAudio === 'off' ? '🔇' : '🔈' }}
          <span class="i-carbon-chevron-down text-xs transition" :class="audioMenuOpen ? 'rotate-180' : ''" />
        </button>
        <div
          v-if="audioMenuOpen"
          role="listbox"
          aria-label="Stream audio"
          class="absolute left-0 top-full z-10 mt-1 min-w-full overflow-hidden border border-gray-200 bg-white shadow-lg dark:border-gray-700 dark:bg-gray-900"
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

      <!-- Crop: crop the stream area for the slider (available during playback) -->
      <button
        type="button"
        class="min-w-28 flex shrink-0 cursor-pointer items-center justify-center gap-1.5 border border-gray-300 px-4 py-2 disabled:cursor-default dark:border-gray-600 hover:bg-gray-500/10 disabled:opacity-40"
        :class="cropEditorOpen ? 'bg-teal-600/15 text-teal-700 dark:text-teal-300' : ''"
        :disabled="!stream"
        :aria-pressed="cropEditorOpen"
        aria-label="Crop"
        :data-tooltip="cropEditorOpen ? 'Remove crop (crop: null)' : (stream ? 'Crop: select the area for the slider' : 'Crop is available during playback')"
        @click="toggleCropEditor"
      >
        <span class="i-carbon-crop block text-base" aria-hidden="true" />
        Crop
      </button>
    </div>

    <!-- Editing the open stream: Title + Source + Save (applies Title/Source/Quality/Audio/Crop) -->
    <div v-if="editingStream" class="mt-4 text-sm space-y-2">
      <div class="flex items-center gap-2">
        <label for="edit-title" class="w-16 shrink-0 text-gray-500 dark:text-gray-400">Title</label>
        <input
          id="edit-title"
          v-model="draftTitle"
          type="text"
          :maxlength="MAX_STREAM_TITLE_LENGTH"
          placeholder="Stream title (optional)"
          spellcheck="false"
          class="min-w-0 flex-1 border border-gray-300 bg-transparent px-3 py-2 outline-none dark:border-gray-700 focus:border-teal-600 placeholder-gray-400"
          @keydown.enter.prevent="saveEdits"
        >
      </div>
      <div class="flex items-center gap-2">
        <label for="edit-source" class="w-16 shrink-0 text-gray-500 dark:text-gray-400">Source</label>
        <input
          id="edit-source"
          v-model="draftSource"
          type="text"
          placeholder="rtsp://nnnnn:xxxxx@192.168.0.138:554/..."
          spellcheck="false"
          class="min-w-0 flex-1 border border-gray-300 bg-transparent px-3 py-2 outline-none dark:border-gray-700 focus:border-teal-600 placeholder-gray-400"
          @keydown.enter.prevent="saveEdits"
        >
        <button
          type="button"
          class="shrink-0 cursor-pointer border border-transparent bg-teal-700 px-4 py-2 text-white disabled:cursor-default active:bg-teal-900 hover:bg-teal-800 disabled:opacity-50"
          :disabled="!hasDraftChanges"
          data-tooltip="Apply changes"
          @click="saveEdits"
        >
          Save
        </button>
      </div>
    </div>

    <section
      v-if="stream"
      class="mt-4 border border-gray-200 p-4 text-sm transition-opacity dark:border-gray-700"
      :class="switching ? 'opacity-60' : ''"
    >
      <h2 class="font-medium">
        Stream info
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
name: Streams
</route>
