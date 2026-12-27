<script setup lang="ts">
defineOptions({
  name: 'ActivityTimeline',
})

const props = defineProps<{
  source: string
  cameraNumber?: number
}>()

const DEFAULT_PX_PER_MINUTE = 2
const MIN_PX_PER_MINUTE = 0.5
const MAX_PX_PER_MINUTE = 8
const MAX_CANVAS_BACKING_WIDTH = 16384
const TICK_MINUTES = [1, 2, 5, 10, 15, 30, 60, 120, 180, 240, 360, 720]
const MINUTES_PER_DAY = 24 * 60
const DAY_MS = 24 * 60 * 60 * 1000
const HEAT_HEIGHT = 48
const ROW_GAP = 6
const CLIP_STRIP_HEIGHT = 8
const CLIP_Y = HEAT_HEIGHT + ROW_GAP
const AUDIO_Y = CLIP_Y + CLIP_STRIP_HEIGHT + ROW_GAP
const AXIS_HEIGHT = 22
const CANVAS_HEIGHT = AUDIO_Y + HEAT_HEIGHT + AXIS_HEIGHT
const OVERVIEW_HEIGHT = 10
const POLL_MS = 5000

interface ClipInterval {
  id: string
  startedAt: number
  endedAt: number | null
  durationMs: number
  sizeBytes: number
  status: string
  videoUrl?: string
}

const store = useStorageStore()

const points = ref<Array<[number, number]>>([])
const audioPoints = ref<Array<[number, number]>>([])
const clips = ref<ClipInterval[]>([])
const selectedClip = ref<ClipInterval | null>(null)
const transcodeSelectedClip = ref(false)
const clipVideoEl = ref<HTMLVideoElement | null>(null)
const monitorStatus = ref<'inactive' | 'connecting' | 'running' | 'paused' | 'error'>('inactive')
const monitorStopped = ref(false)
const monitorBusy = ref(false)
const audioStatus = ref<'inactive' | 'connecting' | 'running' | 'error' | 'none' | 'disabled'>('inactive')
const monitorError = ref('')
const serverOffset = ref(0)
const followLive = ref(true)
const dayStart = ref(startOfDay())
const pxPerMinute = ref(DEFAULT_PX_PER_MINUTE)
const canvasWidth = computed(() => MINUTES_PER_DAY * pxPerMinute.value)

const scrollEl = ref<HTMLElement | null>(null)
const canvasEl = ref<HTMLCanvasElement | null>(null)
const overviewCanvasEl = ref<HTMLCanvasElement | null>(null)
const wrapperEl = ref<HTMLElement | null>(null)
const overviewMetrics = ref({ leftPct: 0, widthPct: 100 })

const hover = ref({ visible: false, x: 0, y: 0, time: '', videoText: '', audioText: '' })

let pollTimer: ReturnType<typeof setInterval> | null = null
let tickTimer: ReturnType<typeof setInterval> | null = null
let requestId = 0
let contentDrag: { startX: number, startLeft: number, moved: boolean } | null = null
let overviewDrag = false
let zoomFrame: number | null = null
let suppressCanvasClick = false

const threshold = computed(() => store.data.sensitivity)
const soundThreshold = computed(() => store.data.soundThreshold)
const dayEnd = computed(() => dayStart.value + DAY_MS)

function startOfDay() {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function toMinuteMap(list: Array<[number, number]>) {
  const map = new Map<number, number>()
  for (const [t, v] of list) {
    const index = Math.floor((t - dayStart.value) / 60000)
    if (index >= 0 && index < MINUTES_PER_DAY)
      map.set(index, v)
  }
  return map
}

const videoByMinute = computed(() => toMinuteMap(points.value))
const audioByMinute = computed(() => toMinuteMap(audioPoints.value))

const cameraLabel = computed(() => props.cameraNumber ? `Camera #${String(props.cameraNumber).padStart(3, '0')}` : '')
const activityTitle = computed(() => cameraLabel.value ? `Activity timeline · ${cameraLabel.value}` : 'Activity timeline')
const monitorAction = computed<'start' | 'stop'>(() => (monitorStopped.value || monitorStatus.value === 'inactive' ? 'start' : 'stop'))

const statusLabel = computed(() => {
  switch (monitorStatus.value) {
    case 'running': return 'Monitoring'
    case 'connecting': return 'Connecting…'
    case 'paused': return monitorStopped.value ? 'Stopped' : 'Paused while viewing'
    case 'error': return 'Monitor offline'
    default: return 'Not monitored'
  }
})

const statusDotClass = computed(() => {
  switch (monitorStatus.value) {
    case 'running': return 'bg-teal-500'
    case 'connecting': return 'bg-amber-400 animate-pulse'
    case 'paused': return monitorStopped.value ? 'bg-gray-400' : 'bg-amber-400'
    case 'error': return 'bg-red-500'
    default: return 'bg-gray-400'
  }
})

const audioLabelTitle = computed(() => {
  switch (audioStatus.value) {
    case 'disabled': return 'Audio is turned off for this stream in Streams'
    case 'none': return 'No audio track in the source'
    case 'inactive': return 'Audio monitor is not active'
    case 'error': return 'Audio monitor offline'
    case 'connecting': return 'Connecting to audio…'
    default: return 'Audio level'
  }
})

const hintLines = computed(() => {
  const lines = [
    'Today',
    'Ctrl + wheel zoom · scroll or drag timeline',
    `Video ≥ ${threshold.value}% · Audio ≥ ${soundThreshold.value}%`,
    'Color scale: gray = no data · teal = low → green → yellow = high · red = threshold',
  ]
  if (audioStatus.value === 'disabled')
    lines.push('Audio off')
  else if (audioStatus.value === 'none')
    lines.push('No audio')
  lines.push('Click a recorded interval under Video to play')
  return lines
})

const hintText = computed(() => hintLines.value.join('\n'))

function heatColor(score: number, limit: number, baseHue: number) {
  if (score >= limit)
    return 'hsl(0, 85%, 56%)'
  const t = limit > 0 ? Math.min(1, score / limit) : 0
  const hue = baseHue - (baseHue - 50) * t
  const light = 30 + 24 * t
  return `hsl(${hue.toFixed(1)}, 78%, ${light.toFixed(1)}%)`
}

function overviewColor(ratio: number) {
  if (ratio >= 1)
    return 'hsl(0, 85%, 56%)'
  const t = Math.min(1, Math.max(0, ratio))
  const hue = 190 - 140 * t
  const light = 30 + 24 * t
  return `hsl(${hue.toFixed(1)}, 78%, ${light.toFixed(1)}%)`
}

function scoreToDb(score: number) {
  return Math.round((score / 100) * 60 - 60)
}

function nowMs() {
  return Date.now() + serverOffset.value
}

function pad2(value: number) {
  return String(value).padStart(2, '0')
}

const timelineDateLabel = computed(() => {
  const d = new Date(dayStart.value)
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()}`
})

const currentTimeLabel = ref('')
function updateCurrentTime() {
  const d = new Date(nowMs())
  currentTimeLabel.value = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

function clipEndMs(clip: ClipInterval) {
  if (clip.status === 'recording' || clip.endedAt === null)
    return nowMs()
  return clip.endedAt
}

function clipBounds(clip: ClipInterval) {
  const start = Math.max(dayStart.value, clip.startedAt)
  const end = Math.min(dayEnd.value, Math.max(start, clipEndMs(clip)))
  return { start, end }
}

function formatTimeOfDay(ts: number) {
  const d = new Date(ts)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

function clipRangeText(clip: ClipInterval) {
  const end = clipEndMs(clip)
  const seconds = Math.max(0, Math.round((end - clip.startedAt) / 1000))
  return `${formatTimeOfDay(clip.startedAt)} – ${formatTimeOfDay(end)} · ${seconds} s`
}

const selectedClipUrl = computed(() => {
  if (!selectedClip.value)
    return ''
  const base = selectedClip.value.videoUrl || `/api/clips/${encodeURIComponent(selectedClip.value.id)}/file`
  return transcodeSelectedClip.value ? `${base}${base.includes('?') ? '&' : '?'}transcode=1` : base
})

function onSelectedClipVideoError() {
  if (!transcodeSelectedClip.value)
    transcodeSelectedClip.value = true
}

async function playSelectedClip() {
  await nextTick()
  const video = clipVideoEl.value
  if (!video)
    return
  try {
    await video.play()
  }
  catch {}
}

watch([() => selectedClip.value?.id, transcodeSelectedClip], () => {
  if (selectedClip.value)
    void playSelectedClip()
})

function closeClipModal() {
  transcodeSelectedClip.value = false
  selectedClip.value = null
}

function onWindowKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && selectedClip.value)
    closeClipModal()
}

function findClipAt(ts: number) {
  const tolerance = (3 / Math.max(1, canvasWidth.value)) * DAY_MS
  return clips.value.find((clip) => {
    const { start, end } = clipBounds(clip)
    return ts >= start - tolerance && ts <= end + tolerance
  }) ?? null
}

function tryOpenClipAt(clientX: number, clientY: number) {
  const canvas = canvasEl.value
  if (!canvas)
    return
  const rect = canvas.getBoundingClientRect()
  const localX = clientX - rect.left
  const localY = clientY - rect.top
  if (localX < 0 || localX > rect.width || localY < CLIP_Y || localY > CLIP_Y + CLIP_STRIP_HEIGHT)
    return
  const ts = dayStart.value + (localX / Math.max(1, rect.width)) * DAY_MS
  const clip = findClipAt(ts)
  if (!clip)
    return
  hover.value.visible = false
  transcodeSelectedClip.value = false
  selectedClip.value = clip
}

function onCanvasClick(event: MouseEvent) {
  if (suppressCanvasClick) {
    suppressCanvasClick = false
    return
  }
  tryOpenClipAt(event.clientX, event.clientY)
}

function drawOverview() {
  const canvas = overviewCanvasEl.value
  if (!canvas)
    return
  const dpr = window.devicePixelRatio || 1
  const cssW = canvas.clientWidth
  const cssH = OVERVIEW_HEIGHT
  if (!cssW)
    return
  const pixelW = Math.max(1, Math.round(cssW * dpr))
  const pixelH = Math.max(1, Math.round(cssH * dpr))
  if (canvas.width !== pixelW || canvas.height !== pixelH) {
    canvas.width = pixelW
    canvas.height = pixelH
  }
  const ctx = canvas.getContext('2d')
  if (!ctx)
    return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, cssW, cssH)
  ctx.fillStyle = 'rgba(148, 163, 184, 0.12)'
  ctx.fillRect(0, 0, cssW, cssH)

  const videoMap = videoByMinute.value
  const audioMap = audioByMinute.value
  const videoLimit = Math.max(1, threshold.value)
  const audioLimit = Math.max(1, soundThreshold.value)
  const ratios = new Float32Array(MINUTES_PER_DAY)
  const hasData = new Uint8Array(MINUTES_PER_DAY)
  for (let i = 0; i < MINUTES_PER_DAY; i++) {
    let ratio = -1
    const videoValue = videoMap.get(i)
    if (videoValue !== undefined)
      ratio = Math.max(ratio, videoValue / videoLimit)
    const audioValue = audioMap.get(i)
    if (audioValue !== undefined)
      ratio = Math.max(ratio, audioValue / audioLimit)
    if (ratio >= 0) {
      hasData[i] = 1
      ratios[i] = Math.min(2, ratio)
    }
  }

  for (let x = 0; x < cssW; x++) {
    const m0 = Math.floor(x / cssW * MINUTES_PER_DAY)
    const m1 = Math.min(MINUTES_PER_DAY, Math.max(m0 + 1, Math.ceil((x + 1) / cssW * MINUTES_PER_DAY)))
    let best = -1
    for (let m = m0; m < m1; m++) {
      if (hasData[m] && ratios[m] > best)
        best = ratios[m]
    }
    if (best < 0)
      continue
    ctx.fillStyle = overviewColor(best)
    ctx.fillRect(x, 0, 1, cssH)
  }
}

function draw() {
  const canvas = canvasEl.value
  if (!canvas)
    return
  const cssW = canvasWidth.value
  const cssH = CANVAS_HEIGHT
  const columnW = pxPerMinute.value
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_CANVAS_BACKING_WIDTH / cssW)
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

  const videoMap = videoByMinute.value
  const audioMap = audioByMinute.value
  const videoLimit = threshold.value
  const soundLimit = soundThreshold.value

  ctx.fillStyle = 'rgba(148, 163, 184, 0.10)'
  ctx.fillRect(0, 0, cssW, HEAT_HEIGHT)
  ctx.fillRect(0, CLIP_Y, cssW, CLIP_STRIP_HEIGHT)
  ctx.fillRect(0, AUDIO_Y, cssW, HEAT_HEIGHT)

  for (let i = 0; i < MINUTES_PER_DAY; i++) {
    const x = i * columnW
    const videoValue = videoMap.get(i)
    if (videoValue !== undefined) {
      ctx.fillStyle = heatColor(videoValue, videoLimit, 190)
      ctx.fillRect(x, 0, columnW, HEAT_HEIGHT)
    }
    const audioValue = audioMap.get(i)
    if (audioValue !== undefined) {
      ctx.fillStyle = heatColor(audioValue, soundLimit, 220)
      ctx.fillRect(x, AUDIO_Y, columnW, HEAT_HEIGHT)
    }
  }

  // Recorded clip intervals (clickable): thin strip directly under the Video row
  for (const clip of clips.value) {
    const { start, end } = clipBounds(clip)
    if (end < dayStart.value || start > dayEnd.value || end <= start)
      continue
    const x1 = ((start - dayStart.value) / DAY_MS) * cssW
    const x2 = ((end - dayStart.value) / DAY_MS) * cssW
    const width = Math.max(2, x2 - x1)
    ctx.fillStyle = clip.status === 'recording' ? 'hsla(0, 85%, 58%, 0.85)' : 'hsl(0, 78%, 52%)'
    ctx.fillRect(x1, CLIP_Y, width, CLIP_STRIP_HEIGHT)
  }

  // Time axis: adaptive ticks depending on zoom (labels stay ~70px+ apart)
  const axisTop = AUDIO_Y + HEAT_HEIGHT
  const tickMinutes = TICK_MINUTES.find(minutes => minutes * columnW >= 70) ?? 720
  ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.textBaseline = 'top'
  for (let minute = 0; minute < MINUTES_PER_DAY; minute += tickMinutes) {
    const x = minute * columnW
    ctx.fillStyle = 'rgba(148, 163, 184, 0.3)'
    ctx.fillRect(x, axisTop, 1, 4)
    const d = new Date(dayStart.value + minute * 60000)
    const label = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
    const w = ctx.measureText(label).width
    let tx = x + 4
    if (tx + w > cssW)
      tx = cssW - w - 4
    ctx.fillStyle = 'rgba(156, 163, 175, 0.9)'
    ctx.fillText(label, tx, axisTop + 7)
  }

  // "Now" marker
  const now = nowMs()
  if (now >= dayStart.value && now <= dayEnd.value) {
    const nowX = Math.min(cssW - 1, Math.max(0, ((now - dayStart.value) / DAY_MS) * cssW))
    ctx.fillStyle = 'rgba(20, 184, 166, 0.9)'
    ctx.fillRect(nowX, 0, 1, axisTop)
  }

  drawOverview()
}

function updateScrollMetrics() {
  const el = scrollEl.value
  if (!el)
    return
  const sw = el.scrollWidth || 1
  overviewMetrics.value = {
    leftPct: (el.scrollLeft / sw) * 100,
    widthPct: Math.min(100, (el.clientWidth / sw) * 100),
  }
}

function scrollToNow() {
  const el = scrollEl.value
  if (!el)
    return
  const ratio = Math.min(1, Math.max(0, (nowMs() - dayStart.value) / DAY_MS))
  const nowX = ratio * el.scrollWidth
  const max = el.scrollWidth - el.clientWidth
  el.scrollLeft = Math.max(0, Math.min(max, nowX - el.clientWidth + 70))
  updateScrollMetrics()
}

function onScroll() {
  updateScrollMetrics()
}

function applyZoom(next: number, clientX: number) {
  const el = scrollEl.value
  if (!el)
    return
  const rect = el.getBoundingClientRect()
  const localX = Math.max(0, Math.min(el.clientWidth, clientX - rect.left))
  const minuteAtCursor = (el.scrollLeft + localX) / pxPerMinute.value
  followLive.value = false
  pxPerMinute.value = next
  // Update the canvas CSS width synchronously so scrollWidth/scrollLeft are correct right away
  const canvas = canvasEl.value
  if (canvas)
    canvas.style.width = `${MINUTES_PER_DAY * next}px`
  const target = minuteAtCursor * next - localX
  const max = el.scrollWidth - el.clientWidth
  el.scrollLeft = Math.max(0, Math.min(max, target))
  updateScrollMetrics()
  if (zoomFrame === null) {
    zoomFrame = requestAnimationFrame(() => {
      zoomFrame = null
      draw()
      updateScrollMetrics()
    })
  }
}

function onWheel(event: WheelEvent) {
  const el = scrollEl.value
  if (!el)
    return
  if (event.ctrlKey || event.metaKey) {
    if (!event.deltaY)
      return
    const next = Math.min(MAX_PX_PER_MINUTE, Math.max(MIN_PX_PER_MINUTE, pxPerMinute.value * Math.exp(-event.deltaY * 0.0015)))
    if (Math.abs(next - pxPerMinute.value) > 0.0001)
      applyZoom(next, event.clientX)
    return
  }
  if (el.scrollWidth <= el.clientWidth)
    return
  const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
  if (!delta)
    return
  el.scrollLeft += delta
  followLive.value = false
}

function onContentPointerDown(event: PointerEvent) {
  if (event.pointerType !== 'mouse' || event.button !== 0)
    return
  const el = scrollEl.value
  if (!el || el.scrollWidth <= el.clientWidth)
    return
  contentDrag = { startX: event.clientX, startLeft: el.scrollLeft, moved: false }
  try {
    el.setPointerCapture(event.pointerId)
  }
  catch {}
}

function onContentPointerMove(event: PointerEvent) {
  if (!contentDrag)
    return
  const el = scrollEl.value
  if (!el)
    return
  const dx = event.clientX - contentDrag.startX
  if (!contentDrag.moved && Math.abs(dx) < 3)
    return
  contentDrag.moved = true
  hover.value.visible = false
  followLive.value = false
  el.scrollLeft = contentDrag.startLeft - dx
}

function onContentPointerUp(event: PointerEvent) {
  if (!contentDrag)
    return
  const el = scrollEl.value
  try {
    if (el?.hasPointerCapture?.(event.pointerId))
      el.releasePointerCapture(event.pointerId)
  }
  catch {}
  const moved = contentDrag.moved
  contentDrag = null
  if (moved) {
    suppressCanvasClick = true
    setTimeout(() => {
      suppressCanvasClick = false
    }, 0)
  }
  else {
    tryOpenClipAt(event.clientX, event.clientY)
  }
}

function scrollFromOverview(clientX: number) {
  const canvas = overviewCanvasEl.value
  const el = scrollEl.value
  if (!canvas || !el)
    return
  const rect = canvas.getBoundingClientRect()
  const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
  const targetX = ratio * el.scrollWidth
  const max = el.scrollWidth - el.clientWidth
  el.scrollLeft = Math.max(0, Math.min(max, targetX - el.clientWidth / 2))
  followLive.value = false
  updateScrollMetrics()
}

function onOverviewPointerMove(event: PointerEvent) {
  if (overviewDrag)
    scrollFromOverview(event.clientX)
}

function stopOverviewDrag() {
  overviewDrag = false
  window.removeEventListener('pointermove', onOverviewPointerMove)
  window.removeEventListener('pointerup', stopOverviewDrag)
  window.removeEventListener('pointercancel', stopOverviewDrag)
}

function onOverviewPointerDown(event: PointerEvent) {
  if (event.button !== 0)
    return
  event.preventDefault()
  overviewDrag = true
  scrollFromOverview(event.clientX)
  window.addEventListener('pointermove', onOverviewPointerMove)
  window.addEventListener('pointerup', stopOverviewDrag)
  window.addEventListener('pointercancel', stopOverviewDrag)
}

function onCanvasMove(event: MouseEvent) {
  const canvas = canvasEl.value
  const wrapper = wrapperEl.value
  if (!canvas || !wrapper)
    return
  const rect = canvas.getBoundingClientRect()
  const x = Math.max(0, Math.min(canvasWidth.value - 1, event.clientX - rect.left))
  const index = Math.min(MINUTES_PER_DAY - 1, Math.floor(x / pxPerMinute.value))
  const ts = dayStart.value + index * 60000
  const d = new Date(ts)
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`

  const videoValue = videoByMinute.value.get(index)
  let videoText = 'no data'
  if (videoValue !== undefined)
    videoText = `${videoValue.toFixed(1)}% · ${videoValue >= threshold.value ? 'motion' : 'below threshold'}`

  const audioValue = audioByMinute.value.get(index)
  let audioText = 'no data'
  if (audioValue !== undefined) {
    audioText = `${audioValue.toFixed(1)}% (${scoreToDb(audioValue)} dB) · ${audioValue >= soundThreshold.value ? 'sound' : 'below threshold'}`
  }
  else if (audioStatus.value === 'disabled') {
    audioText = 'audio off'
  }
  else if (audioStatus.value === 'none') {
    audioText = 'no audio'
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

async function fetchClips(source: string, my: number) {
  try {
    const res = await fetch('/api/clips', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, from: dayStart.value, to: dayEnd.value }),
    })
    if (!res.ok)
      return
    const data = await res.json()
    if (my !== requestId)
      return
    clips.value = Array.isArray(data?.clips) ? data.clips : []
    if (selectedClip.value) {
      const updated = clips.value.find(clip => clip.id === selectedClip.value?.id)
      selectedClip.value = updated ?? null
    }
    draw()
  }
  catch {}
}

async function fetchActivity() {
  const source = props.source.trim()
  const my = ++requestId
  if (!source) {
    points.value = []
    audioPoints.value = []
    clips.value = []
    selectedClip.value = null
    monitorStatus.value = 'inactive'
    monitorStopped.value = false
    audioStatus.value = 'inactive'
    monitorError.value = ''
    draw()
    return
  }
  const today = startOfDay()
  if (today !== dayStart.value) {
    dayStart.value = today
    points.value = []
    audioPoints.value = []
    clips.value = []
  }
  const clipsPromise = fetchClips(source, my)
  try {
    const res = await fetch('/api/activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, from: dayStart.value, to: dayEnd.value, bucket: 60 }),
    })
    if (!res.ok)
      throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    if (my !== requestId)
      return
    if (typeof data?.now === 'number')
      serverOffset.value = data.now - Date.now()
    monitorStatus.value = data?.status || 'inactive'
    monitorStopped.value = data?.userStopped === true
    points.value = monitorStopped.value || !Array.isArray(data?.points) ? [] : data.points
    audioPoints.value = monitorStopped.value || !Array.isArray(data?.audio) ? [] : data.audio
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
    scrollToNow()
  updateScrollMetrics()
  await clipsPromise
}

async function toggleMonitor() {
  if (monitorBusy.value)
    return
  const source = props.source.trim()
  if (!source)
    return
  monitorBusy.value = true
  monitorError.value = ''
  try {
    const res = await fetch('/api/monitor/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, action: monitorAction.value }),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok)
      throw new Error(data?.error || `HTTP ${res.status}`)
    if (typeof data?.userStopped === 'boolean')
      monitorStopped.value = data.userStopped
    if (data?.status)
      monitorStatus.value = data.status
    if (monitorStopped.value) {
      points.value = []
      audioPoints.value = []
      draw()
    }
    await fetchActivity()
  }
  catch (e) {
    monitorError.value = e instanceof Error ? e.message : 'Failed to update monitor'
  }
  finally {
    monitorBusy.value = false
  }
}

watch(() => props.source, () => {
  followLive.value = true
  hover.value.visible = false
  points.value = []
  audioPoints.value = []
  clips.value = []
  selectedClip.value = null
  fetchActivity()
})

watch([threshold, soundThreshold, dayStart], async () => {
  await nextTick()
  hover.value.visible = false
  draw()
  updateScrollMetrics()
  if (followLive.value)
    scrollToNow()
})

function onWindowResize() {
  draw()
  updateScrollMetrics()
}

function onDocumentVisibilityChange() {
  if (document.hidden)
    return
  fetchActivity()
  updateCurrentTime()
  draw()
  if (followLive.value)
    scrollToNow()
  updateScrollMetrics()
}

onMounted(() => {
  store.hydrate()
  nextTick(() => {
    draw()
    scrollToNow()
    updateScrollMetrics()
    updateCurrentTime()
  })
  fetchActivity()
  window.addEventListener('resize', onWindowResize)
  window.addEventListener('keydown', onWindowKeydown)
  document.addEventListener('visibilitychange', onDocumentVisibilityChange)
  pollTimer = setInterval(() => {
    if (!document.hidden)
      fetchActivity()
  }, POLL_MS)
  tickTimer = setInterval(() => {
    if (document.hidden)
      return
    updateCurrentTime()
    draw()
    if (followLive.value)
      scrollToNow()
  }, 1000)
})

onBeforeUnmount(() => {
  requestId++
  stopOverviewDrag()
  if (zoomFrame !== null) {
    cancelAnimationFrame(zoomFrame)
    zoomFrame = null
  }
  window.removeEventListener('resize', onWindowResize)
  window.removeEventListener('keydown', onWindowKeydown)
  document.removeEventListener('visibilitychange', onDocumentVisibilityChange)
  if (pollTimer)
    clearInterval(pollTimer)
  if (tickTimer)
    clearInterval(tickTimer)
})
</script>

<template>
  <div ref="wrapperEl" class="relative mt-3 border border-gray-200 p-3 text-xs dark:border-gray-700">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-sm font-medium">{{ activityTitle }}</span>
        <span
          class="px-2 py-0.5 font-medium font-mono"
          :class="monitorStopped ? 'bg-gray-500/15 text-gray-500 dark:text-gray-400' : 'bg-teal-600/15 text-teal-700 dark:text-teal-300'"
          aria-label="Date and current time"
        >{{ timelineDateLabel }} {{ currentTimeLabel }}</span>
        <span
          class="inline-flex items-center gap-1 text-gray-500 dark:text-gray-400"
          :data-tooltip="monitorError || statusLabel"
        >
          <span class="h-1.5 w-1.5 shrink-0" :class="statusDotClass" />
          {{ statusLabel }}
        </span>
        <button
          type="button"
          class="h-5 inline-flex shrink-0 cursor-pointer items-center border px-2 text-[11px] leading-none disabled:cursor-not-allowed disabled:opacity-40"
          :class="monitorAction === 'start' ? 'border-teal-600/50 text-teal-700 hover:bg-teal-600/10 dark:text-teal-300' : 'border-red-500/50 text-red-600 hover:bg-red-500/10 dark:text-red-400'"
          :disabled="monitorBusy"
          :data-tooltip="monitorAction === 'start' ? 'Start monitoring' : 'Stop monitoring'"
          @click="toggleMonitor"
        >
          {{ monitorAction === 'start' ? 'Start' : 'Stop' }}
        </button>
      </div>

      <div class="flex items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400">
        <span class="group relative inline-flex">
          <span
            class="h-4 w-4 inline-flex shrink-0 cursor-help items-center justify-center border border-gray-300 text-[10px] text-gray-500 dark:border-gray-600 dark:text-gray-400"
            role="img"
            tabindex="0"
            :aria-label="hintText"
          >?</span>
          <span class="pointer-events-none invisible absolute right-0 top-full z-30 mt-1 w-max bg-gray-900/95 px-2 py-1 text-left text-[11px] text-white normal-case shadow-lg group-focus-within:visible group-hover:visible">
            <span v-for="(line, index) in hintLines" :key="index" class="block whitespace-nowrap">{{ line }}</span>
          </span>
        </span>
      </div>
    </div>

    <div class="relative mt-2">
      <div
        ref="scrollEl"
        class="timeline-scroll w-full cursor-grab select-none overflow-x-auto overflow-y-hidden active:cursor-grabbing"
        @scroll="onScroll"
        @wheel.prevent="onWheel"
        @pointerdown="onContentPointerDown"
        @pointermove="onContentPointerMove"
        @pointerup="onContentPointerUp"
        @pointercancel="onContentPointerUp"
      >
        <canvas
          ref="canvasEl"
          class="block touch-pan-x select-none"
          :style="{ width: `${canvasWidth}px`, height: `${CANVAS_HEIGHT}px` }"
          @mousemove="onCanvasMove"
          @mouseleave="hover.visible = false"
          @click="onCanvasClick"
        />
      </div>

      <!-- Labels overlay the strips; the heatmaps continue underneath them -->
      <div class="pointer-events-none absolute inset-y-0 left-2 flex flex-col select-none">
        <div class="flex items-center" :style="{ height: `${HEAT_HEIGHT}px` }">
          <span class="bg-gray-900/60 px-1 py-0.5 text-[10px] text-gray-100 tracking-wide uppercase">Video</span>
        </div>
        <div :style="{ height: `${ROW_GAP}px` }" />
        <div :style="{ height: `${CLIP_STRIP_HEIGHT}px` }" />
        <div :style="{ height: `${ROW_GAP}px` }" />
        <div class="flex items-center" :style="{ height: `${HEAT_HEIGHT}px` }" :data-tooltip="audioLabelTitle">
          <span class="bg-gray-900/60 px-1 py-0.5 text-[10px] text-gray-100 tracking-wide uppercase">Audio</span>
        </div>
        <div :style="{ height: `${AXIS_HEIGHT}px` }" />
      </div>
    </div>

    <div class="relative mt-2" data-tooltip="Day overview — click or drag to scroll the timeline">
      <canvas
        ref="overviewCanvasEl"
        class="block h-2.5 w-full cursor-pointer touch-none"
        aria-label="Day overview — click or drag to scroll the timeline"
        @pointerdown="onOverviewPointerDown"
      />
      <div
        class="pointer-events-none absolute inset-y-0 border border-teal-300/80 bg-white/10"
        :style="{ left: `${overviewMetrics.leftPct}%`, width: `${overviewMetrics.widthPct}%` }"
      />
    </div>

    <div
      v-if="hover.visible"
      class="pointer-events-none absolute z-20 bg-gray-900/95 px-2 py-1 text-[11px] text-white shadow-lg"
      :style="{ left: `${hover.x}px`, top: `${hover.y}px`, transform: 'translate(-50%, -120%)' }"
    >
      <div class="font-mono">
        {{ hover.time }}
      </div>
      <div class="whitespace-nowrap">
        Video: {{ hover.videoText }}
      </div>
      <div class="whitespace-nowrap">
        Audio: {{ hover.audioText }}
      </div>
    </div>

    <Teleport to="body">
      <div
        v-if="selectedClip"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Clip playback"
        @click.self="closeClipModal"
      >
        <div class="max-w-3xl w-full overflow-hidden border border-gray-300 bg-white shadow-xl dark:border-gray-700 dark:bg-gray-900">
          <div class="flex items-center justify-between gap-3 border-b border-gray-200 px-3 py-2 text-xs dark:border-gray-700">
            <span class="font-mono">{{ clipRangeText(selectedClip) }}</span>
            <button
              type="button"
              class="h-6 w-6 inline-flex shrink-0 cursor-pointer items-center justify-center text-gray-500 hover:bg-gray-500/10 dark:text-gray-400"
              aria-label="Close"
              data-tooltip="Close"
              @click="closeClipModal"
            >
              ✕
            </button>
          </div>
          <video
            :key="`${selectedClip.id}-${transcodeSelectedClip ? 'transcoded' : 'direct'}`"
            ref="clipVideoEl"
            :src="selectedClipUrl"
            controls
            autoplay
            playsinline
            class="block max-h-[75vh] w-full bg-black"
            @error="onSelectedClipVideoError"
          />
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.timeline-scroll {
  scrollbar-width: none;
}

.timeline-scroll::-webkit-scrollbar {
  display: none;
}
</style>
