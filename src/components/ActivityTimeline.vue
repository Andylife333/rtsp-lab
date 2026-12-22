<script setup lang="ts">
defineOptions({
  name: 'ActivityTimeline',
})

const props = defineProps<{
  source: string
}>()

const WINDOW_OPTIONS = [5, 15, 60] as const
const PX_PER_SECOND = 2
const HEAT_HEIGHT = 48
const ROW_GAP = 6
const AUDIO_Y = HEAT_HEIGHT + ROW_GAP
const AXIS_HEIGHT = 22
const CANVAS_HEIGHT = HEAT_HEIGHT + ROW_GAP + HEAT_HEIGHT + AXIS_HEIGHT

const store = useStorageStore()

const windowMinutes = ref<number>(15)
const points = ref<Array<[number, number]>>([])
const audioPoints = ref<Array<[number, number]>>([])
const monitorStatus = ref<'inactive' | 'connecting' | 'running' | 'error'>('inactive')
const audioStatus = ref<'inactive' | 'connecting' | 'running' | 'error' | 'none' | 'disabled'>('inactive')
const monitorError = ref('')
const serverOffset = ref(0)
const followLive = ref(true)

const scrollEl = ref<HTMLElement | null>(null)
const canvasEl = ref<HTMLCanvasElement | null>(null)
const wrapperEl = ref<HTMLElement | null>(null)

const hover = ref({ visible: false, x: 0, y: 0, time: '', videoText: '', audioText: '' })

let pollTimer: ReturnType<typeof setInterval> | null = null
let tickTimer: ReturnType<typeof setInterval> | null = null
let requestId = 0

const threshold = computed(() => store.data.sensitivity)
const soundThreshold = computed(() => store.data.soundThreshold)
const windowSeconds = computed(() => windowMinutes.value * 60)
const canvasWidth = computed(() => windowSeconds.value * PX_PER_SECOND)

function toSecondsMap(list: Array<[number, number]>) {
  const map = new Map<number, number>()
  for (const [t, v] of list)
    map.set(Math.floor(t / 1000), v)
  return map
}

const videoBySecond = computed(() => toSecondsMap(points.value))
const audioBySecond = computed(() => toSecondsMap(audioPoints.value))

const statusLabel = computed(() => {
  switch (monitorStatus.value) {
    case 'running': return 'Monitoring'
    case 'connecting': return 'Connecting…'
    case 'error': return 'Monitor offline'
    default: return 'Not monitored'
  }
})

const statusDotClass = computed(() => {
  switch (monitorStatus.value) {
    case 'running': return 'bg-teal-500'
    case 'connecting': return 'bg-amber-400 animate-pulse'
    case 'error': return 'bg-red-500'
    default: return 'bg-gray-400'
  }
})

const audioLabelTitle = computed(() => {
  switch (audioStatus.value) {
    case 'disabled': return 'Audio is turned off for this stream in Editor'
    case 'none': return 'No audio track in the source'
    case 'inactive': return 'Audio monitor is not active'
    case 'error': return 'Audio monitor offline'
    case 'connecting': return 'Connecting to audio…'
    default: return 'Sound level'
  }
})

function heatColor(score: number, limit: number, baseHue: number) {
  if (score >= limit)
    return 'hsl(0, 85%, 56%)'
  const t = limit > 0 ? Math.min(1, score / limit) : 0
  const hue = baseHue - (baseHue - 50) * t
  const light = 30 + 24 * t
  return `hsl(${hue.toFixed(1)}, 78%, ${light.toFixed(1)}%)`
}

function scoreToDb(score: number) {
  return Math.round((score / 100) * 60 - 60)
}

function nowSeconds() {
  return Math.floor((Date.now() + serverOffset.value) / 1000)
}

function draw() {
  const canvas = canvasEl.value
  if (!canvas)
    return
  const dpr = window.devicePixelRatio || 1
  const cssW = canvasWidth.value
  const cssH = CANVAS_HEIGHT
  const pixelW = Math.round(cssW * dpr)
  const pixelH = Math.round(cssH * dpr)
  if (canvas.width !== pixelW || canvas.height !== pixelH) {
    canvas.width = pixelW
    canvas.height = pixelH
  }
  const ctx = canvas.getContext('2d')
  if (!ctx)
    return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, cssW, cssH)

  const totalSec = windowSeconds.value
  const now = nowSeconds()
  const startSec = now - totalSec
  const videoMap = videoBySecond.value
  const audioMap = audioBySecond.value
  const videoLimit = threshold.value
  const soundLimit = soundThreshold.value

  // Missing seconds: subtle neutral background for both strips
  ctx.fillStyle = 'rgba(148, 163, 184, 0.10)'
  ctx.fillRect(0, 0, cssW, HEAT_HEIGHT)
  ctx.fillRect(0, AUDIO_Y, cssW, HEAT_HEIGHT)

  for (let i = 0; i < totalSec; i++) {
    const sec = startSec + i
    const x = i * PX_PER_SECOND
    const videoValue = videoMap.get(sec)
    if (videoValue !== undefined) {
      ctx.fillStyle = heatColor(videoValue, videoLimit, 190)
      ctx.fillRect(x, 0, PX_PER_SECOND, HEAT_HEIGHT)
    }
    const audioValue = audioMap.get(sec)
    if (audioValue !== undefined) {
      ctx.fillStyle = heatColor(audioValue, soundLimit, 220)
      ctx.fillRect(x, AUDIO_Y, PX_PER_SECOND, HEAT_HEIGHT)
    }
  }

  // Time axis
  const axisTop = AUDIO_Y + HEAT_HEIGHT
  const tickInterval = windowMinutes.value === 5 ? 60 : windowMinutes.value === 15 ? 180 : 600
  const firstTick = Math.ceil((startSec + 1) / tickInterval) * tickInterval
  ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.textBaseline = 'top'
  for (let sec = firstTick; sec <= now; sec += tickInterval) {
    const x = (sec - startSec) * PX_PER_SECOND
    ctx.fillStyle = 'rgba(148, 163, 184, 0.3)'
    ctx.fillRect(x, axisTop, 1, 4)
    const d = new Date(sec * 1000)
    const label = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    const w = ctx.measureText(label).width
    let tx = x + 4
    if (tx + w > cssW)
      tx = Math.max(2, x - w - 4)
    ctx.fillStyle = 'rgba(156, 163, 175, 0.9)'
    ctx.fillText(label, tx, axisTop + 7)
  }

  // "Now" marker
  ctx.fillStyle = 'rgba(20, 184, 166, 0.9)'
  ctx.fillRect(cssW - 1, 0, 1, axisTop)
}

function scrollToEnd() {
  const el = scrollEl.value
  if (el)
    el.scrollLeft = el.scrollWidth
}

function onScroll() {
  const el = scrollEl.value
  if (!el)
    return
  followLive.value = el.scrollLeft + el.clientWidth >= el.scrollWidth - 4
}

function onWheel(event: WheelEvent) {
  const el = scrollEl.value
  if (!el || el.scrollWidth <= el.clientWidth)
    return
  const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
  el.scrollLeft += delta
}

function jumpToNow() {
  followLive.value = true
  scrollToEnd()
  fetchActivity()
}

function setWindow(minutes: number) {
  if (windowMinutes.value === minutes)
    return
  windowMinutes.value = minutes
  followLive.value = true
  hover.value.visible = false
}

function onCanvasMove(event: MouseEvent) {
  const canvas = canvasEl.value
  const wrapper = wrapperEl.value
  if (!canvas || !wrapper)
    return
  const rect = canvas.getBoundingClientRect()
  const x = Math.max(0, Math.min(canvasWidth.value - 1, event.clientX - rect.left))
  const index = Math.floor(x / PX_PER_SECOND)
  const now = nowSeconds()
  const sec = now - windowSeconds.value + index
  const d = new Date(sec * 1000)
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`

  const videoValue = videoBySecond.value.get(sec)
  let videoText = 'no data'
  if (videoValue !== undefined)
    videoText = `${videoValue.toFixed(1)}% · ${videoValue >= threshold.value ? 'motion' : 'below threshold'}`

  const audioValue = audioBySecond.value.get(sec)
  let audioText = 'no data'
  if (audioStatus.value === 'disabled') {
    audioText = 'audio off'
  }
  else if (audioStatus.value === 'none') {
    audioText = 'no audio'
  }
  else if (audioValue !== undefined) {
    audioText = `${audioValue.toFixed(1)}% (${scoreToDb(audioValue)} dB) · ${audioValue >= soundThreshold.value ? 'sound' : 'below threshold'}`
  }

  const wr = wrapper.getBoundingClientRect()
  hover.value = {
    visible: true,
    x: Math.max(100, Math.min(wr.width - 100, event.clientX - wr.left)),
    y: event.clientY - wr.top,
    time,
    videoText,
    audioText,
  }
}

async function fetchActivity() {
  const source = props.source.trim()
  const my = ++requestId
  if (!source) {
    points.value = []
    audioPoints.value = []
    monitorStatus.value = 'inactive'
    audioStatus.value = 'inactive'
    monitorError.value = ''
    draw()
    return
  }
  try {
    const res = await fetch('/api/activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, window: windowSeconds.value }),
    })
    if (!res.ok)
      throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    if (my !== requestId)
      return
    if (typeof data?.now === 'number')
      serverOffset.value = data.now - Date.now()
    points.value = Array.isArray(data?.points) ? data.points : []
    audioPoints.value = Array.isArray(data?.audio) ? data.audio : []
    monitorStatus.value = data?.status || 'inactive'
    audioStatus.value = data?.audioStatus || 'inactive'
    monitorError.value = data?.error || ''
  }
  catch (e) {
    if (my !== requestId)
      return
    monitorStatus.value = 'error'
    monitorError.value = e instanceof Error ? e.message : 'Request failed'
  }
  draw()
  if (followLive.value)
    scrollToEnd()
}

watch(() => props.source, () => {
  followLive.value = true
  hover.value.visible = false
  points.value = []
  audioPoints.value = []
  fetchActivity()
})

watch([windowMinutes, threshold, soundThreshold], async () => {
  await nextTick()
  hover.value.visible = false
  draw()
  if (followLive.value)
    scrollToEnd()
})

watch(windowMinutes, () => {
  fetchActivity()
})

onMounted(() => {
  store.hydrate()
  nextTick(() => {
    draw()
    scrollToEnd()
  })
  fetchActivity()
  pollTimer = setInterval(fetchActivity, 2500)
  tickTimer = setInterval(() => {
    draw()
    if (followLive.value)
      scrollToEnd()
  }, 1000)
})

onBeforeUnmount(() => {
  requestId++
  if (pollTimer)
    clearInterval(pollTimer)
  if (tickTimer)
    clearInterval(tickTimer)
})
</script>

<template>
  <div ref="wrapperEl" class="relative mt-3 border border-gray-200 rounded p-3 text-xs dark:border-gray-700">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-sm font-medium">Activity timeline</span>
        <span
          class="inline-flex items-center gap-1 text-gray-500 dark:text-gray-400"
          :title="monitorError || statusLabel"
        >
          <span class="h-1.5 w-1.5 shrink-0 rounded-full" :class="statusDotClass" />
          {{ statusLabel }}
        </span>
      </div>

      <div class="flex items-center gap-2">
        <button
          v-if="!followLive"
          type="button"
          class="cursor-pointer rounded bg-teal-600/15 px-2 py-0.5 text-teal-700 font-medium hover:bg-teal-600/20 dark:text-teal-300"
          @click="jumpToNow"
        >
          Now →
        </button>
        <div class="flex items-center gap-1" role="group" aria-label="Timeline window">
          <button
            v-for="minutes in WINDOW_OPTIONS"
            :key="minutes"
            type="button"
            class="cursor-pointer rounded px-2 py-0.5"
            :class="windowMinutes === minutes
              ? 'bg-teal-600/15 font-medium text-teal-700 dark:text-teal-300'
              : 'text-gray-500 hover:bg-gray-500/10 dark:text-gray-400'"
            :aria-pressed="windowMinutes === minutes"
            @click="setWindow(minutes)"
          >
            {{ minutes }}m
          </button>
        </div>
      </div>
    </div>

    <div class="mt-2 flex gap-2">
      <div class="w-10 shrink-0 select-none text-[10px] text-gray-500 tracking-wide uppercase dark:text-gray-400">
        <div class="flex items-center" :style="{ height: `${HEAT_HEIGHT}px` }">
          Video
        </div>
        <div :style="{ height: `${ROW_GAP}px` }" />
        <div class="flex items-center" :style="{ height: `${HEAT_HEIGHT}px` }" :title="audioLabelTitle">
          Sound
        </div>
        <div :style="{ height: `${AXIS_HEIGHT}px` }" />
      </div>

      <div
        ref="scrollEl"
        class="min-w-0 flex-1 cursor-grab overflow-x-auto overflow-y-hidden"
        @scroll="onScroll"
        @wheel.prevent="onWheel"
      >
        <canvas
          ref="canvasEl"
          class="block touch-pan-x select-none"
          :style="{ width: `${canvasWidth}px`, height: `${CANVAS_HEIGHT}px` }"
          @mousemove="onCanvasMove"
          @mouseleave="hover.visible = false"
        />
      </div>
    </div>

    <div class="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-500 dark:text-gray-400">
      <span>
        Last {{ windowMinutes }} min · scroll or use mouse wheel · video ≥ {{ threshold }}% · sound ≥ {{ soundThreshold }}%<template v-if="audioStatus === 'disabled'"> · audio off</template><template v-else-if="audioStatus === 'none'"> · no audio</template>
      </span>
      <span class="inline-flex items-center gap-1">
        low
        <span
          class="inline-block h-2 w-14 rounded-sm"
          style="background: linear-gradient(90deg, hsl(220, 78%, 30%), hsl(120, 78%, 42%), hsl(50, 78%, 54%), hsl(0, 85%, 56%));"
        />
        high
      </span>
    </div>

    <div
      v-if="hover.visible"
      class="pointer-events-none absolute z-20 rounded bg-gray-900/95 px-2 py-1 text-[11px] text-white shadow-lg"
      :style="{ left: `${hover.x}px`, top: `${hover.y}px`, transform: 'translate(-50%, -120%)' }"
    >
      <div class="font-mono">
        {{ hover.time }}
      </div>
      <div class="whitespace-nowrap">
        Video: {{ hover.videoText }}
      </div>
      <div class="whitespace-nowrap">
        Sound: {{ hover.audioText }}
      </div>
    </div>
  </div>
</template>
