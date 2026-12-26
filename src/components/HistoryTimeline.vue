<script setup lang="ts">
defineOptions({
  name: 'HistoryTimeline',
})

interface CalendarDay {
  date: string
  clipCount: number
  durationMs: number
  maxVideo: number | null
  maxAudio: number | null
}

interface CalendarCell {
  key: string
  day: number
  monthIndex: number
}

interface ClipEvent {
  id: string
  type: string
  clipId: string
  sourceId: string
  sourceLabel: string
  startedAt: number
  endedAt: number | null
  durationMs: number
  sizeBytes: number
  status: string
  hasAudio?: boolean
  thumbnailUrl: string | null
  videoUrl: string
}

interface ArchiveJob {
  date: string
  cameraFolder: string
  cameraNumber: number
  status: 'running' | 'done' | 'error'
  phase: string
  index: number
  total: number
  processed: number
  failed: number
  percent: number
  message: string
  error: string | null
  startedAt: number
  finishedAt: number | null
}

interface ArchivePrompt {
  source: string
  date: string
  cameraNumber: number
  label: string
}

const CAL_CELL = 8
const CAL_GAP = 2
const CAL_WEEKDAY_WIDTH = 18
const CAL_WEEKDAY_GAP = 10
const MIN_CAL_CELL = 4
const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const ARCHIVE_TARGETS = [
  { value: 'camera', label: 'Camera', icon: 'i-carbon-camera', activeClass: 'bg-teal-600/15 text-teal-700 dark:text-teal-300' },
  { value: 'computer', label: 'Computer', icon: 'i-carbon-laptop', activeClass: 'bg-blue-600/15 text-blue-700 dark:text-blue-300' },
  { value: 'cloud', label: 'Cloud', icon: 'i-carbon-cloud', activeClass: 'bg-violet-600/15 text-violet-700 dark:text-violet-300', disabled: true },
] as const
const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const CALENDAR_POLL_MS = 30_000
const EVENTS_POLL_MS = 5_000

const store = useStorageStore()
const nowDate = new Date()

const todayKey = ref(localDateKey(nowDate))
const selectedYear = ref(nowDate.getFullYear())
const selectedDateKey = ref(todayKey.value)
const yearMenuOpen = ref(false)
const streamMenuOpen = ref(false)
const filterKey = ref('')
const archiveTarget = ref<typeof ARCHIVE_TARGETS[number]['value']>('camera')
const calendarDays = ref<Record<string, CalendarDay>>({})
const calendarRetentionDays = ref(30)
const calendarError = ref('')
const calendarHover = ref<{ cell: CalendarCell, date: CalendarDay | null, x: number, y: number } | null>(null)
const events = ref<ClipEvent[]>([])
const eventsError = ref('')
const selectedEvent = ref<ClipEvent | null>(null)
const transcodeSelectedEvent = ref(false)
const eventVideoEl = ref<HTMLVideoElement | null>(null)
const thumbFailed = ref<Record<string, boolean>>({})
const deletingIds = ref<Record<string, boolean>>({})
const archiveJob = ref<ArchiveJob | null>(null)
const archivePrompt = ref<ArchivePrompt | null>(null)
const archiveJobError = ref('')
const periodDialogOpen = ref(false)
const periodConfirm = ref(false)
const periodBusy = ref(false)
const periodError = ref('')
const periodFromKey = ref('')
const periodToKey = ref('')
const calendarSectionEl = ref<HTMLElement | null>(null)
const calendarWrapEl = ref<HTMLElement | null>(null)
const yearDropdownEl = ref<HTMLElement | null>(null)
const streamDropdownEl = ref<HTMLElement | null>(null)
const calendarAvailableWidth = ref(0)

let calendarRequest = 0
let eventsRequest = 0
let calendarTimer: ReturnType<typeof setInterval> | null = null
let eventsTimer: ReturnType<typeof setInterval> | null = null
let archiveStatusTimer: ReturnType<typeof setInterval> | null = null
let archiveStatusRequest = 0
let calendarResizeObserver: ResizeObserver | null = null

function pad2(value: number) {
  return String(value).padStart(2, '0')
}

function localDateKey(date: Date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function dateKeyToMs(key: string) {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day, 0, 0, 0, 0).getTime()
}

function nextDateKeyMs(key: string) {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day + 1, 0, 0, 0, 0).getTime()
}

function formatDateLong(key: string) {
  return new Date(dateKeyToMs(key)).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
}

function formatDateWithWeekday(key: string) {
  return new Date(dateKeyToMs(key)).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
}

function formatPromptDate(key: string) {
  const d = new Date(dateKeyToMs(key))
  return `${d.getDate()} ${MONTH_LABELS[d.getMonth()]} ${d.getFullYear()}`
}

function formatTime(ts: number, seconds = true) {
  const d = new Date(ts)
  return seconds
    ? `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
    : `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

function formatDuration(ms: number) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0)
    return `${hours} h ${minutes} m`
  if (minutes > 0)
    return `${minutes} m ${seconds} s`
  return `${seconds} s`
}

const streamOptions = computed(() => {
  const seen = new Set<string>()
  const options: Array<{ value: string, source: string, label: string }> = []
  store.data.streams.forEach((stream, index) => {
    const source = stream.source.trim()
    if (!source || seen.has(source))
      return
    seen.add(source)
    options.push({
      value: String(index),
      source,
      label: stream.title?.trim() || `Stream #${index + 1}`,
    })
  })
  return options
})

const filterStreamOption = computed(() => streamOptions.value.find(option => option.value === filterKey.value) ?? null)
const filterSource = computed(() => filterStreamOption.value?.source ?? '')
const filterLabel = computed(() => {
  return filterStreamOption.value?.label || 'Stream'
})
const archivePromptLabel = computed(() => {
  const prompt = archivePrompt.value
  return prompt ? `request to device on ${formatPromptDate(prompt.date)}` : ''
})
const selectedDayStart = computed(() => dateKeyToMs(selectedDateKey.value))
const selectedDayEnd = computed(() => nextDateKeyMs(selectedDateKey.value))

const yearOptions = computed(() => {
  const current = nowDate.getFullYear()
  return Array.from({ length: 3 }, (_, index) => current - index)
})

const calendarMaxClipCount = computed(() => {
  let max = 0
  for (const day of Object.values(calendarDays.value))
    max = Math.max(max, day.clipCount)
  return max
})

const calendarWeeks = computed(() => {
  const year = selectedYear.value
  const firstDay = new Date(year, 0, 1)
  const start = new Date(year, 0, 1)
  start.setDate(1 - ((firstDay.getDay() + 6) % 7))
  const lastDay = new Date(year, 11, 31)
  const totalDays = Math.floor((lastDay.getTime() - start.getTime()) / 86400000) + 1
  const weekCount = Math.ceil(totalDays / 7)
  const weeks: Array<Array<CalendarCell | null>> = []
  for (let week = 0; week < weekCount; week++) {
    const days: Array<CalendarCell | null> = []
    for (let day = 0; day < 7; day++) {
      const d = new Date(start)
      d.setDate(start.getDate() + week * 7 + day)
      if (d.getFullYear() !== year) {
        days.push(null)
        continue
      }
      days.push({
        key: localDateKey(d),
        day: d.getDate(),
        monthIndex: d.getMonth(),
      })
    }
    weeks.push(days)
  }
  return weeks
})

const calendarCellSize = computed(() => {
  const count = calendarWeeks.value.length
  const available = calendarAvailableWidth.value
  if (!count || available <= 0)
    return CAL_CELL
  const gapTotal = (count - 1) * CAL_GAP
  const size = (available - CAL_WEEKDAY_WIDTH - CAL_WEEKDAY_GAP - gapTotal) / count
  return Math.max(MIN_CAL_CELL, Math.floor(size))
})

const calendarMonthLabels = computed(() => {
  const weeks = calendarWeeks.value
  const cell = calendarCellSize.value
  const labels: Array<{ label: string, right: number, monthIndex: number }> = []
  for (let month = 0; month < 12; month++) {
    let lastColumn = -1
    weeks.forEach((week, column) => {
      if (week.some(day => day && day.monthIndex === month))
        lastColumn = column
    })
    if (lastColumn < 0)
      continue
    labels.push({
      label: MONTH_LABELS[month],
      right: CAL_WEEKDAY_WIDTH + CAL_WEEKDAY_GAP + (lastColumn + 1) * (cell + CAL_GAP) - CAL_GAP,
      monthIndex: month,
    })
  }
  return labels
})

const calendarCellsWidth = computed(() =>
  calendarWeeks.value.length * calendarCellSize.value
  + (calendarWeeks.value.length - 1) * CAL_GAP,
)

const calendarGridWidth = computed(() =>
  CAL_WEEKDAY_WIDTH + CAL_WEEKDAY_GAP + calendarCellsWidth.value,
)

// const calendarGridWidth = computed(() => CAL_WEEKDAY_WIDTH + CAL_WEEKDAY_GAP + calendarWeeks.value.length * (calendarCellSize.value + CAL_GAP) - CAL_GAP)

// const calendarGridStyle = computed(() => ({
//   gridTemplateColumns: `repeat(${calendarWeeks.value.length}, ${calendarCellSize.value}px)`,
//   gridTemplateRows: `repeat(7, ${calendarCellSize.value}px)`,
//   columnGap: `${CAL_GAP}px`,
//   rowGap: `${CAL_GAP}px`,
//   width: `${calendarWeeks.value.length * (calendarCellSize.value + CAL_GAP) - CAL_GAP}px`,
// }))

const calendarGridStyle = computed(() => ({
  display: 'grid',
  gridTemplateColumns: `repeat(${calendarWeeks.value.length}, ${calendarCellSize.value}px)`,
  gridTemplateRows: `repeat(7, ${calendarCellSize.value}px)`,
  gap: `${CAL_GAP}px`,
  width: 'max-content',
  flexShrink: 0,
}))

function updateCalendarWidth() {
  const el = calendarWrapEl.value
  if (el && el.clientWidth > 0)
    calendarAvailableWidth.value = el.clientWidth
}

const eventRangeText = computed(() => {
  const event = selectedEvent.value
  if (!event)
    return ''
  const end = event.endedAt ?? Date.now()
  return `${formatTime(event.startedAt)} – ${formatTime(end)} · ${formatDuration(event.durationMs)}`
})

const selectedEventUrl = computed(() => {
  if (!selectedEvent.value)
    return ''
  const base = selectedEvent.value.videoUrl || `/api/clips/${selectedEvent.value.clipId}/file`
  return transcodeSelectedEvent.value ? `${base}${base.includes('?') ? '&' : '?'}transcode=1` : base
})

function onSelectedEventVideoError() {
  if (!transcodeSelectedEvent.value)
    transcodeSelectedEvent.value = true
}

async function playSelectedEventVideo() {
  await nextTick()
  const video = eventVideoEl.value
  if (!video)
    return
  try {
    await video.play()
  }
  catch {}
}

watch([() => selectedEvent.value?.clipId, transcodeSelectedEvent], () => {
  if (selectedEvent.value)
    void playSelectedEventVideo()
})

function calendarCellStyle(cell: CalendarCell) {
  const day = calendarDays.value[cell.key]
  if (!day || day.clipCount <= 0)
    return {}
  const max = Math.max(1, calendarMaxClipCount.value)
  const ratio = Math.min(1, day.clipCount / max)
  const alpha = 0.3 + ratio * 0.7
  return {
    backgroundImage: `linear-gradient(0deg, rgba(20, 184, 166, ${alpha.toFixed(2)}), rgba(20, 184, 166, ${alpha.toFixed(2)}))`,
  }
}

function calendarCellProgress(cell: CalendarCell) {
  const job = archiveJob.value
  if (!job || job.status !== 'running' || job.date !== cell.key)
    return null
  return Math.min(100, Math.max(0, job.percent))
}

function calendarCellProgressStyle(cell: CalendarCell) {
  const progress = calendarCellProgress(cell)
  if (progress === null)
    return null
  return {
    background: `conic-gradient(#14b8a6 ${progress}%, rgba(148, 163, 184, 0.35) 0%)`,
  }
}

function isFutureCell(cell: CalendarCell) {
  return dateKeyToMs(cell.key) > Date.now()
}

function isCellDim(cell: CalendarCell) {
  const dayEnd = nextDateKeyMs(cell.key)
  const cutoff = Date.now() - calendarRetentionDays.value * 24 * 60 * 60 * 1000
  return dayEnd <= cutoff
}

function calendarCellClasses(cell: CalendarCell) {
  return {
    'cal-cell-alt': cell.monthIndex % 2 === 1,
    'cal-cell-selected': cell.key === selectedDateKey.value,
    'cal-cell-today': cell.key === todayKey.value,
    'cal-cell-dim': isCellDim(cell),
    'cal-cell-future': isFutureCell(cell),
  }
}

function calendarCellTitle(cell: CalendarCell) {
  const day = calendarDays.value[cell.key]
  const clips = day?.clipCount ?? 0
  const duration = formatDuration(day?.durationMs ?? 0)
  const maxVideo = typeof day?.maxVideo === 'number' ? `${day.maxVideo.toFixed(1)}%` : 'no data'
  return `${formatDateWithWeekday(cell.key)} · ${clips} clip${clips === 1 ? '' : 's'} · ${duration} · max video ${maxVideo}`
}

function onCalendarCellEnter(cell: CalendarCell, event: MouseEvent | FocusEvent) {
  const section = calendarSectionEl.value
  if (!section)
    return
  const rect = section.getBoundingClientRect()
  let clientX: number
  let clientY: number
  if ('clientX' in event && typeof event.clientX === 'number') {
    clientX = event.clientX
    clientY = event.clientY
  }
  else {
    const targetRect = (event.target as HTMLElement | null)?.getBoundingClientRect?.()
    clientX = targetRect ? targetRect.left + targetRect.width / 2 : rect.left
    clientY = targetRect ? targetRect.bottom : rect.top
  }
  const x = Math.min(rect.width - 170, Math.max(8, clientX - rect.left))
  const y = clientY - rect.top
  calendarHover.value = { cell, date: calendarDays.value[cell.key] ?? null, x, y }
}

function onCalendarCellLeave() {
  calendarHover.value = null
}

function restoreArchivePromptForCurrent() {
  if (!filterSource.value || !filterStreamOption.value)
    return
  archivePrompt.value = {
    source: filterSource.value,
    date: selectedDateKey.value,
    cameraNumber: Number(filterStreamOption.value.value) + 1,
    label: filterStreamOption.value.label,
  }
}

function selectDay(cell: CalendarCell) {
  calendarHover.value = null
  yearMenuOpen.value = false
  streamMenuOpen.value = false
  if (isFutureCell(cell))
    return
  if (cell.key !== selectedDateKey.value)
    selectedDateKey.value = cell.key
  if (filterSource.value && filterStreamOption.value) {
    archiveJob.value = null
    archiveJobError.value = ''
    archivePrompt.value = {
      source: filterSource.value,
      date: cell.key,
      cameraNumber: Number(filterStreamOption.value.value) + 1,
      label: filterStreamOption.value.label,
    }
  }
}

function toggleYearMenu() {
  yearMenuOpen.value = !yearMenuOpen.value
  streamMenuOpen.value = false
}

function toggleStreamMenu() {
  streamMenuOpen.value = !streamMenuOpen.value
  yearMenuOpen.value = false
}

function setFilter(value: string) {
  streamMenuOpen.value = false
  if (filterKey.value === value)
    return
  calendarHover.value = null
  filterKey.value = value
}

function setYear(year: number) {
  yearMenuOpen.value = false
  streamMenuOpen.value = false
  if (year === selectedYear.value)
    return
  calendarHover.value = null
  selectedYear.value = year
  if (selectedDateKey.value.slice(0, 4) !== String(year)) {
    const currentYear = new Date().getFullYear()
    selectedDateKey.value = year === currentYear ? todayKey.value : `${year}-01-01`
  }
}

function onDocumentClick(event: MouseEvent) {
  const target = event.target as Node | null
  if (!target)
    return
  if (yearMenuOpen.value && !yearDropdownEl.value?.contains(target))
    yearMenuOpen.value = false
  if (streamMenuOpen.value && !streamDropdownEl.value?.contains(target))
    streamMenuOpen.value = false
}

async function fetchCalendar() {
  const my = ++calendarRequest
  const source = filterSource.value
  const year = selectedYear.value
  const from = new Date(year, 0, 1).getTime()
  const to = new Date(year + 1, 0, 1).getTime()
  const tzOffset = new Date(year, 6, 1).getTimezoneOffset()
  try {
    const res = await fetch('/api/calendar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: source || undefined,
        from,
        to,
        tzOffset,
      }),
    })
    if (!res.ok)
      throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    if (my !== calendarRequest)
      return
    const map: Record<string, CalendarDay> = {}
    for (const day of data?.days || []) {
      if (day?.date)
        map[day.date] = day
    }
    if (JSON.stringify(map) !== JSON.stringify(calendarDays.value))
      calendarDays.value = map
    calendarRetentionDays.value = Number(data?.retentionDays) || 30
    calendarError.value = ''
  }
  catch (e) {
    if (my !== calendarRequest)
      return
    calendarError.value = e instanceof Error ? e.message : 'Request failed'
    calendarDays.value = {}
  }
}

async function fetchEvents() {
  const my = ++eventsRequest
  const source = filterSource.value
  const from = selectedDayStart.value
  const to = selectedDayEnd.value
  try {
    const res = await fetch('/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: source || undefined, from, to }),
    })
    if (!res.ok)
      throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    if (my !== eventsRequest)
      return
    const nextEvents = Array.isArray(data?.events) ? data.events : []
    if (JSON.stringify(nextEvents) !== JSON.stringify(events.value))
      events.value = nextEvents
    eventsError.value = ''
  }
  catch (e) {
    if (my !== eventsRequest)
      return
    eventsError.value = e instanceof Error ? e.message : 'Failed to load events'
  }
}

async function fetchArchiveStatus() {
  const source = filterSource.value
  const date = selectedDateKey.value
  const my = ++archiveStatusRequest
  if (!source) {
    archiveJob.value = null
    archiveJobError.value = ''
    return
  }
  try {
    const params = new URLSearchParams({ source, date })
    const res = await fetch(`/api/archive/status?${params.toString()}`)
    if (!res.ok)
      return
    const data = await res.json()
    if (my !== archiveStatusRequest || source !== filterSource.value || date !== selectedDateKey.value)
      return
    const wasRunning = archiveJob.value?.status === 'running'
    const job = data?.job || null
    if (!job) {
      if (wasRunning) {
        await Promise.all([fetchCalendar(), fetchEvents()])
        restoreArchivePromptForCurrent()
      }
      archiveJob.value = null
      archiveJobError.value = ''
      return
    }
    if (job.status === 'running') {
      if (JSON.stringify(job) !== JSON.stringify(archiveJob.value))
        archiveJob.value = job
      archiveJobError.value = ''
      return
    }
    if (wasRunning) {
      await Promise.all([fetchCalendar(), fetchEvents()])
      restoreArchivePromptForCurrent()
    }
    archiveJob.value = null
    archiveJobError.value = job.status === 'error' ? (job.error || 'Archive download failed') : ''
  }
  catch {}
}

async function stopArchiveDownload() {
  const source = filterSource.value
  const date = selectedDateKey.value
  if (!source)
    return
  archiveJobError.value = ''
  try {
    const res = await fetch('/api/archive/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, date }),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok)
      throw new Error(data?.error || `HTTP ${res.status}`)
    if (source !== filterSource.value || date !== selectedDateKey.value)
      return
    const job = data?.job || null
    if (job && job.status === 'running') {
      archiveJob.value = job
    }
    else {
      archiveJob.value = null
      await Promise.all([fetchCalendar(), fetchEvents()])
      restoreArchivePromptForCurrent()
    }
  }
  catch (e) {
    archiveJobError.value = e instanceof Error ? e.message : 'Failed to stop archive download'
  }
}

async function triggerArchiveDownload() {
  const prompt = archivePrompt.value
  if (!prompt)
    return
  const source = prompt.source
  const dateKey = prompt.date
  archivePrompt.value = null
  archiveStatusRequest++
  archiveJobError.value = ''
  try {
    const res = await fetch('/api/archive/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, date: dateKey }),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok)
      throw new Error(data?.error || `HTTP ${res.status}`)
    if (source !== filterSource.value || dateKey !== selectedDateKey.value)
      return
    const job = data?.job || null
    if (job && job.status === 'running') {
      archiveJob.value = job
    }
    else if (job && job.status === 'error') {
      archiveJob.value = null
      archiveJobError.value = job.error || 'Archive download failed'
      restoreArchivePromptForCurrent()
    }
    else {
      archiveJob.value = null
      restoreArchivePromptForCurrent()
    }
  }
  catch (e) {
    archiveJob.value = null
    archiveJobError.value = e instanceof Error ? e.message : 'Failed to start archive download'
    restoreArchivePromptForCurrent()
  }
}

function openEvent(event: ClipEvent) {
  transcodeSelectedEvent.value = false
  selectedEvent.value = event
}

function closeEventModal() {
  transcodeSelectedEvent.value = false
  selectedEvent.value = null
}

async function deleteEvent(event: ClipEvent) {
  if (event.status === 'recording' || deletingIds.value[event.clipId])
    return
  deletingIds.value = { ...deletingIds.value, [event.clipId]: true }
  try {
    const res = await fetch(`/api/clips/${event.clipId}`, { method: 'DELETE' })
    if (!res.ok) {
      const data = await res.json().catch(() => null)
      throw new Error(data?.error || `HTTP ${res.status}`)
    }
    events.value = events.value.filter(item => item.clipId !== event.clipId)
    if (selectedEvent.value?.clipId === event.clipId)
      selectedEvent.value = null
    await fetchCalendar()
  }
  catch (e) {
    eventsError.value = e instanceof Error ? e.message : 'Delete failed'
  }
  finally {
    const next = { ...deletingIds.value }
    delete next[event.clipId]
    deletingIds.value = next
  }
}

function openPeriodDialog() {
  periodFromKey.value = selectedDateKey.value
  periodToKey.value = selectedDateKey.value
  periodConfirm.value = false
  periodError.value = ''
  periodDialogOpen.value = true
}

function closePeriodDialog() {
  if (periodBusy.value)
    return
  periodDialogOpen.value = false
  periodConfirm.value = false
  periodError.value = ''
}

function goPeriodConfirm() {
  periodError.value = ''
  if (!periodFromKey.value || !periodToKey.value) {
    periodError.value = 'Choose both dates'
    return
  }
  const from = dateKeyToMs(periodFromKey.value)
  const to = nextDateKeyMs(periodToKey.value)
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
    periodError.value = 'The end date must not be earlier than the start date'
    return
  }
  periodConfirm.value = true
}

async function confirmPeriodDelete() {
  if (periodBusy.value)
    return
  periodBusy.value = true
  periodError.value = ''
  try {
    const from = dateKeyToMs(periodFromKey.value)
    const to = nextDateKeyMs(periodToKey.value)
    const res = await fetch('/api/clips/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: filterSource.value || undefined, from, to }),
    })
    if (!res.ok) {
      const data = await res.json().catch(() => null)
      throw new Error(data?.error || `HTTP ${res.status}`)
    }
    if (selectedEvent.value && selectedEvent.value.startedAt >= from && selectedEvent.value.startedAt < to)
      selectedEvent.value = null
    periodDialogOpen.value = false
    periodConfirm.value = false
    await Promise.all([fetchCalendar(), fetchEvents()])
  }
  catch (e) {
    periodError.value = e instanceof Error ? e.message : 'Delete failed'
  }
  finally {
    periodBusy.value = false
  }
}

function onWindowKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape')
    return
  if (periodDialogOpen.value)
    closePeriodDialog()
  else if (selectedEvent.value)
    closeEventModal()
}

function onThumbError(clipId: string) {
  thumbFailed.value = { ...thumbFailed.value, [clipId]: true }
}

function hasThumb(event: ClipEvent) {
  return Boolean(event.thumbnailUrl) && !thumbFailed.value[event.clipId]
}

watch(streamOptions, (options) => {
  if (options.length && !options.some(option => option.value === filterKey.value))
    filterKey.value = options[0].value
  else if (!options.length && filterKey.value)
    filterKey.value = ''
}, { immediate: true })

watch([filterSource, selectedYear], () => {
  calendarDays.value = {}
  calendarHover.value = null
  fetchCalendar()
})

watch([filterSource, selectedDateKey], () => {
  calendarHover.value = null
  selectedEvent.value = null
  if (archivePrompt.value && (archivePrompt.value.source !== filterSource.value || archivePrompt.value.date !== selectedDateKey.value))
    archivePrompt.value = null
  fetchEvents()
  void fetchArchiveStatus()
})

onMounted(() => {
  store.hydrate()
  fetchCalendar()
  fetchEvents()
  void fetchArchiveStatus()
  window.addEventListener('keydown', onWindowKeydown)
  document.addEventListener('click', onDocumentClick)
  nextTick(() => {
    updateCalendarWidth()
    if (typeof ResizeObserver !== 'undefined' && calendarWrapEl.value) {
      calendarResizeObserver = new ResizeObserver(() => updateCalendarWidth())
      calendarResizeObserver.observe(calendarWrapEl.value)
    }
  })
  calendarTimer = setInterval(() => {
    if (!document.hidden)
      fetchCalendar()
  }, CALENDAR_POLL_MS)
  eventsTimer = setInterval(() => {
    if (!document.hidden)
      fetchEvents()
  }, EVENTS_POLL_MS)
  archiveStatusTimer = setInterval(() => {
    if (!document.hidden && archiveJob.value?.status === 'running')
      void fetchArchiveStatus()
  }, 1000)
  document.addEventListener('visibilitychange', onDocumentVisibilityChange)
})

function onDocumentVisibilityChange() {
  if (document.hidden)
    return
  void fetchCalendar()
  void fetchEvents()
  void fetchArchiveStatus()
}

onBeforeUnmount(() => {
  calendarRequest++
  eventsRequest++
  calendarResizeObserver?.disconnect()
  calendarResizeObserver = null
  if (calendarTimer)
    clearInterval(calendarTimer)
  if (eventsTimer)
    clearInterval(eventsTimer)
  if (archiveStatusTimer)
    clearInterval(archiveStatusTimer)
  window.removeEventListener('keydown', onWindowKeydown)
  document.removeEventListener('click', onDocumentClick)
  document.removeEventListener('visibilitychange', onDocumentVisibilityChange)
})
</script>

<template>
  <div class="mt-3 text-xs">
    <section ref="calendarSectionEl" class="relative border border-gray-200 p-3 dark:border-gray-700">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1">
          <span class="py-0.5 text-sm font-medium">Calendar</span>
          <div ref="yearDropdownEl" class="relative ml-3">
            <button
              type="button"
              class="inline-flex cursor-pointer items-center gap-1 px-1.5 py-0.5 text-sm font-medium hover:bg-gray-500/10"
              :aria-expanded="yearMenuOpen"
              aria-haspopup="listbox"
              aria-label="Year"
              @click="toggleYearMenu"
            >
              {{ selectedYear }}
              <span class="text-[10px] text-gray-500 dark:text-gray-400">▾</span>
            </button>
            <div
              v-if="yearMenuOpen"
              class="absolute left-0 top-full z-20 mt-1 min-w-24 overflow-hidden border border-gray-300 bg-white shadow-lg dark:border-gray-600 dark:bg-gray-900"
              role="listbox"
              aria-label="Year"
            >
              <button
                v-for="year in yearOptions"
                :key="year"
                type="button"
                role="option"
                class="block w-full cursor-pointer px-3 py-1 text-left text-xs"
                :class="year === selectedYear ? 'bg-teal-600/15 font-medium text-teal-700 dark:text-teal-300' : 'hover:bg-gray-500/10'"
                :aria-selected="year === selectedYear"
                @click="setYear(year)"
              >
                {{ year }}
              </button>
            </div>
          </div>

          <div ref="streamDropdownEl" class="relative">
            <button
              type="button"
              class="inline-flex cursor-pointer items-center gap-1 px-1.5 py-0.5 text-sm font-medium hover:bg-gray-500/10"
              :aria-expanded="streamMenuOpen"
              aria-haspopup="listbox"
              @click="toggleStreamMenu"
            >
              <span class="i-carbon-camera block text-sm" aria-hidden="true" />
              {{ filterLabel }}
              <span class="text-[10px] text-gray-500 dark:text-gray-400">▾</span>
            </button>
            <div
              v-if="streamMenuOpen"
              class="absolute left-0 top-full z-20 mt-1 min-w-24 overflow-hidden border border-gray-300 bg-white shadow-lg dark:border-gray-600 dark:bg-gray-900"
              role="listbox"
              aria-label="Stream filter"
            >
              <button
                v-for="option in streamOptions"
                :key="option.value"
                type="button"
                role="option"
                class="block w-full cursor-pointer px-3 py-1 text-left text-xs"
                :class="option.value === filterKey ? 'bg-teal-600/15 font-medium text-teal-700 dark:text-teal-300' : 'hover:bg-gray-500/10'"
                :aria-selected="option.value === filterKey"
                @click="setFilter(option.value)"
              >
                {{ option.label }}
              </button>
            </div>
          </div>
        </div>

        <div class="inline-flex border border-gray-300 dark:border-gray-600" role="group" aria-label="Archive target">
          <button
            v-for="target in ARCHIVE_TARGETS"
            :key="target.value"
            type="button"
            class="inline-flex cursor-pointer items-center gap-1 border-r border-gray-300 px-2 py-0.5 text-[10px] disabled:cursor-not-allowed last:border-r-0 dark:border-gray-600 disabled:opacity-40"
            :class="archiveTarget === target.value ? target.activeClass : 'text-gray-500 enabled:hover:bg-gray-500/10 dark:text-gray-400'"
            :disabled="'disabled' in target && target.disabled"
            :aria-pressed="archiveTarget === target.value"
            :data-tooltip="'disabled' in target && target.disabled ? `${target.label} (not configured)` : target.label"
            @click="archiveTarget = target.value"
          >
            <span :class="target.icon" class="block text-xs" aria-hidden="true" />
            {{ target.label }}
          </button>
        </div>
      </div>

      <p v-if="calendarError" class="mt-2 text-red-600 dark:text-red-400">
        Failed to load calendar: {{ calendarError }}
      </p>

      <div ref="calendarWrapEl" class="mt-3 overflow-x-auto pb-1">
        <div class="relative mx-auto" :style="{ width: `${calendarGridWidth}px`, paddingTop: '15px' }">
          <span
            v-for="month in calendarMonthLabels"
            :key="month.monthIndex"
            class="absolute top-0 text-[9px] text-gray-500 leading-none dark:text-gray-400"
            :class="month.monthIndex % 2 === 0 ? 'opacity-80' : 'opacity-50'"
            :style="{ left: `${month.right}px`, transform: 'translateX(-100%)' }"
          >{{ month.label }}</span>

          <div class="flex items-start">
            <div
              class="calendar-weekdays shrink-0"
              :style="{ width: `${CAL_WEEKDAY_WIDTH}px`, marginRight: `${CAL_WEEKDAY_GAP}px`, gridTemplateRows: `repeat(7, ${calendarCellSize}px)`, rowGap: `${CAL_GAP}px` }"
            >
              <div
                v-for="(label, dayIndex) in WEEKDAY_LABELS"
                :key="dayIndex"
                class="text-right text-[8px] text-gray-500 leading-none dark:text-gray-400"
              >
                {{ label }}
              </div>
            </div>

            <div class="calendar-grid" :style="calendarGridStyle">
              <template v-for="(week, weekIndex) in calendarWeeks" :key="weekIndex">
                <template v-for="(cell, dayIndex) in week" :key="dayIndex">
                  <button
                    v-if="cell"
                    type="button"
                    class="cal-cell"
                    :class="calendarCellClasses(cell)"
                    :style="[calendarCellStyle(cell), { gridColumn: `${weekIndex + 1}`, gridRow: `${dayIndex + 1}`, width: `${calendarCellSize}px`, height: `${calendarCellSize}px` }]"
                    :aria-label="calendarCellTitle(cell)"
                    :aria-pressed="cell.key === selectedDateKey"
                    :aria-disabled="isFutureCell(cell) ? 'true' : undefined"
                    :tabindex="isFutureCell(cell) ? -1 : undefined"
                    :data-date="cell.key"
                    @click="selectDay(cell)"
                    @mouseenter="onCalendarCellEnter(cell, $event)"
                    @focus="onCalendarCellEnter(cell, $event)"
                    @mouseleave="onCalendarCellLeave"
                    @blur="onCalendarCellLeave"
                  >
                    <span
                      v-if="calendarCellProgress(cell) !== null"
                      class="calendar-cell-progress"
                      :style="calendarCellProgressStyle(cell)"
                    />
                  </button>
                  <span
                    v-else
                    class="block"
                    :style="{ gridColumn: `${weekIndex + 1}`, gridRow: `${dayIndex + 1}`, width: `${calendarCellSize}px`, height: `${calendarCellSize}px` }"
                  />
                </template>
              </template>
            </div>
          </div>
        </div>
      </div>

      <!-- Decorative progress scale styled after the Activity timeline overview slider -->
      <div class="mt-2 h-2.5 flex items-center gap-2">
        <div class="relative h-2.5 flex-1 select-none" aria-hidden="true">
          <div class="h-full w-full overflow-hidden" style="background: rgba(148, 163, 184, 0.12);">
            <div class="h-full" style="width: 62%; background: rgba(148, 163, 184, 0.38);" />
          </div>
        </div>
        <button
          type="button"
          class="relative top-[7px] h-6 inline-flex shrink-0 cursor-pointer items-center gap-1.5 border border-red-500/50 px-2.5 text-xs text-red-600 leading-none disabled:cursor-not-allowed hover:bg-red-500/10 dark:text-red-400 disabled:opacity-40 disabled:hover:bg-transparent"
          disabled
          data-tooltip="Stop"
        >
          <span class="block h-2.5 w-2.5 bg-current" aria-hidden="true" />
          Stop
        </button>
      </div>
      <p class="mt-1 text-left text-[9px] text-gray-500 leading-tight dark:text-gray-400">
        Some text here ...
      </p>

      <div
        v-if="calendarHover"
        class="pointer-events-none absolute z-30 w-40 bg-gray-900/95 px-2 py-1 text-[11px] text-white shadow-lg"
        :style="{ left: `${calendarHover.x}px`, top: `${calendarHover.y + 12}px`, transform: 'translateX(-50%)' }"
      >
        <div class="font-medium">
          {{ formatDateWithWeekday(calendarHover.cell.key) }}
        </div>
        <div>Clips: {{ calendarHover.date?.clipCount ?? 0 }}</div>
        <div>Duration: {{ formatDuration(calendarHover.date?.durationMs ?? 0) }}</div>
        <div>Max video: {{ typeof calendarHover.date?.maxVideo === 'number' ? `${calendarHover.date.maxVideo.toFixed(1)}%` : 'no data' }}</div>
      </div>

      <div
        v-if="filterSource && (archivePrompt || archiveJob || archiveJobError)"
        class="mt-3 border-y border-gray-200 py-2 dark:border-gray-700"
      >
        <div class="h-10 flex items-center justify-center">
          <div v-if="archiveJob" class="w-full">
            <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] leading-none">
              <span class="truncate font-medium">{{ archiveJob.message || 'Preparing archive download…' }}</span>
              <span class="text-gray-500 font-mono dark:text-gray-400">{{ archiveJob.percent }}%</span>
            </div>
            <div class="mt-1 flex items-center gap-1">
              <div class="h-2 flex-1 overflow-hidden bg-gray-500/15">
                <div
                  class="h-full bg-teal-600 transition-all duration-300"
                  :class="{ 'animate-pulse': archiveJob.status === 'running' }"
                  :style="{ width: `${archiveJob.percent}%` }"
                />
              </div>
              <button
                type="button"
                class="h-5 shrink-0 cursor-pointer border border-red-500/50 px-2 text-[11px] text-red-600 leading-none hover:bg-red-500/10 dark:text-red-400"
                @click="stopArchiveDownload"
              >
                Stop
              </button>
            </div>
          </div>
          <button
            v-else-if="archivePrompt"
            type="button"
            class="h-10 w-full cursor-pointer border border-teal-600/50 px-4 text-xs text-teal-700 font-medium hover:bg-teal-600/10 dark:text-teal-300"
            @click="triggerArchiveDownload"
          >
            {{ archivePromptLabel }}
          </button>
        </div>
        <p v-if="archiveJobError" class="mt-1 text-red-600 dark:text-red-400">
          {{ archiveJobError }}
        </p>
      </div>
    </section>

    <section class="relative mt-3 border border-gray-200 p-3 dark:border-gray-700">
      <div>
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <span class="text-sm font-medium">Events · {{ formatDateLong(selectedDateKey) }}</span>
          <span class="text-gray-500 dark:text-gray-400">{{ events.length }}</span>
        </div>

        <p v-if="eventsError" class="mt-3 text-red-600 dark:text-red-400">
          {{ eventsError }}
        </p>
        <p v-else-if="!events.length" class="mt-3 text-gray-500 dark:text-gray-400">
          No events on this day.
        </p>

        <ol v-else class="relative ml-1 mt-3 border-l border-gray-200 pl-4 dark:border-gray-700">
          <li v-for="event in events" :key="event.id" class="relative pb-4 last:pb-0">
            <span class="absolute top-0 h-2 w-2 bg-teal-500 -left-[21px]" />
            <div class="flex gap-3">
              <button
                type="button"
                class="relative h-14 w-24 shrink-0 cursor-pointer overflow-hidden border border-gray-200 bg-gray-500/10 dark:border-gray-700"
                :data-tooltip="hasThumb(event) ? 'Play clip' : (event.status === 'recording' ? 'Recording…' : 'No preview')"
                :aria-label="`Play video clip at ${formatTime(event.startedAt)}`"
                @click="openEvent(event)"
              >
                <img
                  v-if="hasThumb(event)"
                  :src="event.thumbnailUrl || undefined"
                  alt="Clip preview"
                  class="block h-full w-full object-cover"
                  loading="lazy"
                  @error="onThumbError(event.clipId)"
                >
                <span
                  v-else
                  class="h-full w-full flex items-center justify-center text-[10px] text-gray-500 dark:text-gray-400"
                >
                  {{ event.status === 'recording' ? 'REC' : 'No preview' }}
                </span>
                <span class="pointer-events-none absolute right-1 top-1 h-5 w-5 inline-flex items-center justify-center bg-black/60 text-white">
                  <span class="i-carbon-video block text-sm" />
                </span>
                <span
                  v-if="event.hasAudio"
                  class="pointer-events-none absolute bottom-1 right-1 h-5 w-5 inline-flex items-center justify-center bg-black/60 text-white"
                >
                  <span class="i-carbon-volume-up block text-sm" />
                </span>
              </button>
              <div class="min-w-0 flex-1">
                <div class="flex items-center justify-between gap-2">
                  <div class="min-w-0 flex flex-wrap items-baseline gap-1 text-gray-500 dark:text-gray-400">
                    <span class="text-gray-900 font-medium dark:text-gray-100">{{ event.sourceLabel }}</span>
                    <span>·</span>
                    <span class="font-mono">{{ formatTime(event.startedAt) }}</span>
                    <span>·</span>
                    <span>{{ formatDuration(event.durationMs) }}</span>
                    <span v-if="event.status === 'recording'"> · recording…</span>
                  </div>
                  <button
                    type="button"
                    class="h-6 w-6 inline-flex shrink-0 cursor-pointer items-center justify-center text-gray-400 disabled:cursor-default hover:bg-red-500/10 hover:text-red-500 disabled:opacity-40"
                    :disabled="event.status === 'recording' || deletingIds[event.clipId]"
                    :data-tooltip="event.status === 'recording' ? 'Recording in progress' : 'Delete clip'"
                    :aria-label="`Delete video clip at ${formatTime(event.startedAt)}`"
                    @click="deleteEvent(event)"
                  >
                    <span class="i-carbon-trash-can block text-sm" />
                  </button>
                </div>
              </div>
            </div>
          </li>
        </ol>

        <div class="mt-3 flex justify-end border-t border-gray-200 pt-3 dark:border-gray-700">
          <button
            type="button"
            class="inline-flex cursor-pointer items-center gap-1.5 border border-red-500/50 px-3 py-1 text-xs text-red-600 hover:bg-red-500/10 dark:text-red-400"
            @click="openPeriodDialog"
          >
            <span class="i-carbon-trash-can block text-sm" />
            Delete for period…
          </button>
        </div>
      </div>
    </section>

    <Teleport to="body">
      <div
        v-if="selectedEvent"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Clip playback"
        @click.self="closeEventModal"
      >
        <div class="max-w-3xl w-full overflow-hidden border border-gray-300 bg-white shadow-xl dark:border-gray-700 dark:bg-gray-900">
          <div class="flex items-center justify-between gap-3 border-b border-gray-200 px-3 py-2 text-xs dark:border-gray-700">
            <span class="font-mono">{{ eventRangeText }}</span>
            <button
              type="button"
              class="h-6 w-6 inline-flex shrink-0 cursor-pointer items-center justify-center text-gray-500 hover:bg-gray-500/10 dark:text-gray-400"
              aria-label="Close"
              data-tooltip="Close"
              @click="closeEventModal"
            >
              ✕
            </button>
          </div>
          <video
            :key="`${selectedEvent.clipId}-${transcodeSelectedEvent ? 'transcoded' : 'direct'}`"
            ref="eventVideoEl"
            :src="selectedEventUrl"
            controls
            autoplay
            playsinline
            class="block max-h-[75vh] w-full bg-black"
            @error="onSelectedEventVideoError"
          />
        </div>
      </div>
    </Teleport>

    <Teleport to="body">
      <div
        v-if="periodDialogOpen"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Delete clips for period"
        @click.self="closePeriodDialog"
      >
        <div class="max-w-md w-full overflow-hidden border border-gray-300 bg-white text-xs shadow-xl dark:border-gray-700 dark:bg-gray-900">
          <div class="flex items-center justify-between gap-3 border-b border-gray-200 px-3 py-2 dark:border-gray-700">
            <span class="text-sm font-medium">Delete clips for period</span>
            <button
              type="button"
              class="h-6 w-6 inline-flex shrink-0 cursor-pointer items-center justify-center text-gray-500 disabled:cursor-default hover:bg-gray-500/10 dark:text-gray-400 disabled:opacity-40"
              aria-label="Close"
              data-tooltip="Close"
              :disabled="periodBusy"
              @click="closePeriodDialog"
            >
              ✕
            </button>
          </div>

          <div v-if="!periodConfirm" class="p-4">
            <p class="text-gray-600 dark:text-gray-300">
              Choose the date range to delete clips for {{ filterLabel }}:
            </p>
            <div class="mt-3 flex flex-wrap gap-3">
              <label class="min-w-0 flex-1">
                <span class="block text-[10px] text-gray-500 dark:text-gray-400">From</span>
                <input
                  v-model="periodFromKey"
                  type="date"
                  class="mt-1 w-full cursor-pointer border border-gray-300 bg-transparent px-2 py-1 text-xs outline-none dark:border-gray-600 focus:border-teal-600"
                >
              </label>
              <label class="min-w-0 flex-1">
                <span class="block text-[10px] text-gray-500 dark:text-gray-400">To</span>
                <input
                  v-model="periodToKey"
                  type="date"
                  class="mt-1 w-full cursor-pointer border border-gray-300 bg-transparent px-2 py-1 text-xs outline-none dark:border-gray-600 focus:border-teal-600"
                >
              </label>
            </div>
            <p v-if="periodError" class="mt-3 text-red-600 dark:text-red-400">
              {{ periodError }}
            </p>
            <div class="mt-4 flex justify-end gap-2">
              <button
                type="button"
                class="cursor-pointer border border-gray-300 px-3 py-1 dark:border-gray-600 hover:bg-gray-500/10"
                @click="closePeriodDialog"
              >
                Cancel
              </button>
              <button
                type="button"
                class="cursor-pointer bg-red-600 px-3 py-1 text-white font-medium hover:bg-red-700"
                @click="goPeriodConfirm"
              >
                Delete…
              </button>
            </div>
          </div>

          <div v-else class="p-4">
            <p class="text-gray-700 dark:text-gray-200">
              Delete all clips for {{ filterLabel }} from
              <span class="font-mono">{{ formatDateLong(periodFromKey) }}</span>
              to
              <span class="font-mono">{{ formatDateLong(periodToKey) }}</span>?
            </p>
            <p class="mt-2 text-gray-500 dark:text-gray-400">
              This cannot be undone.
            </p>
            <p v-if="periodError" class="mt-3 text-red-600 dark:text-red-400">
              {{ periodError }}
            </p>
            <div class="mt-4 flex justify-end gap-2">
              <button
                type="button"
                class="cursor-pointer border border-gray-300 px-3 py-1 disabled:cursor-default dark:border-gray-600 hover:bg-gray-500/10 disabled:opacity-40"
                :disabled="periodBusy"
                @click="closePeriodDialog"
              >
                Cancel
              </button>
              <button
                type="button"
                class="cursor-pointer bg-red-600 px-3 py-1 text-white font-medium disabled:cursor-default hover:bg-red-700 disabled:opacity-40"
                :disabled="periodBusy"
                @click="confirmPeriodDelete"
              >
                {{ periodBusy ? 'Deleting…' : 'Yes, delete' }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.calendar-weekdays,
.calendar-grid {
  display: grid;
  align-items: stretch;
  justify-items: stretch;
  grid-auto-flow: row;
}

.cal-cell {
  position: relative;
  display: block;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  margin: 0;
  padding: 0;
  border: 0;
  background-color: rgba(148, 163, 184, 0.16);
  cursor: pointer;
}

.calendar-cell-progress {
  position: absolute;
  inset: 20%;
  pointer-events: none;
}

/* .calendar-grid {
  display: grid;
  align-items: stretch;
  justify-items: stretch;
}

.cal-cell {
  padding: 0;
  border: 0;
  background-color: rgba(148, 163, 184, 0.16);
  cursor: pointer;
} */

.cal-cell-alt {
  background-color: rgba(148, 163, 184, 0.32);
}

:global(.dark) .cal-cell {
  background-color: rgba(148, 163, 184, 0.14);
}

:global(.dark) .cal-cell-alt {
  background-color: rgba(148, 163, 184, 0.28);
}

.cal-cell-selected {
  /* outline: 2px solid #14b8a6;
  outline-offset: -2px; */

  border: 0.5px solid #14b8a6;
}

.cal-cell-today {
  /* box-shadow: inset 0 0 0 1px #f59e0b; */
  border: 0.5px solid #f59e0b;
}

.cal-cell-dim {
  opacity: 0.35;
}

.cal-cell {
  transition: filter 0.12s ease;
}

.cal-cell:not(.cal-cell-future):hover {
  filter: brightness(1.35);
}

.cal-cell-future {
  cursor: default;
}

.cal-cell:focus-visible {
  outline: 2px solid #14b8a6;
  outline-offset: -2px;
}
</style>
