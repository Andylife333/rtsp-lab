<script setup lang="ts">
import PendantCameraIcon from '~/components/PendantCameraIcon.vue'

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
  sources?: string[]
}

interface CameraListJob {
  status: 'running' | 'paused' | 'done' | 'error'
  phase: string
  percent: number
  count: number
  cameraNumber: number
  year: number
  activeDate: string | null
  dayPercent: number
  dayCount: number
  processedDays: number
  totalDays: number
  message: string
  error: string | null
  startedAt: number
  finishedAt: number | null
}

interface ComputerDownloadJob {
  status: 'running' | 'paused' | 'done' | 'error'
  phase: string
  percent: number
  activeDate: string | null
  dayTotal: number
  dayIndex: number
  dayProcessed: number
  dayFailed: number
  processedDays: number
  totalDays: number
  cameraNumber: number
  year: number
  message: string
  error: string | null
  startedAt: number
  finishedAt: number | null
}

interface CloudUploadJob {
  status: 'running' | 'paused' | 'done' | 'error'
  phase: string
  percent: number
  activeDate: string | null
  dayTotal: number
  dayIndex: number
  dayProcessed: number
  dayFailed: number
  processedDays: number
  totalDays: number
  cameraNumber: number
  year: number
  message: string
  error: string | null
  startedAt: number
  finishedAt: number | null
}

interface CalendarCacheEntry {
  days: Record<string, CalendarDay>
  totalClips: number
  totalSizeBytes: number
  retentionDays: number
  loaded: boolean
  updatedAt: number
}

const CALENDAR_CACHE_KEY = 'rtsp-lab-calendar-cache-v1'
const ARCHIVE_TARGET_STORAGE_KEY = 'rtsp-lab-archive-target'

function readStoredArchiveTarget(): 'camera' | 'computer' | 'cloud' {
  if (typeof localStorage !== 'undefined') {
    try {
      const value = localStorage.getItem(ARCHIVE_TARGET_STORAGE_KEY)
      if (value === 'camera' || value === 'computer' || value === 'cloud')
        return value
    }
    catch {}
  }
  return 'camera'
}

const CAL_CELL = 8
const CAL_GAP = 2
const CAL_WEEKDAY_WIDTH = 18
const CAL_WEEKDAY_GAP = 10
const MIN_CAL_CELL = 4
const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const ARCHIVE_TARGETS = [
  { value: 'camera', label: 'Camera', icon: '', activeClass: 'bg-green-600/15 text-green-700 dark:text-green-300', color: '34, 197, 94' },
  { value: 'computer', label: 'Computer', icon: 'i-carbon-laptop', activeClass: 'bg-blue-600/15 text-blue-700 dark:text-blue-300', color: '59, 130, 246' },
  { value: 'cloud', label: 'Cloud', icon: 'i-carbon-cloud', activeClass: 'bg-violet-600/15 text-violet-700 dark:text-violet-300', color: '139, 92, 246' },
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
const archiveTarget = ref<typeof ARCHIVE_TARGETS[number]['value']>(readStoredArchiveTarget())
const webdavEndpoint = computed(() => store.data.endpoints.find(endpoint => endpoint.type === 'webdav'))
const cloudEnabled = computed(() => Boolean(webdavEndpoint.value?.enabled && webdavEndpoint.value.url.trim()))
const archiveTargets = computed(() => ARCHIVE_TARGETS.map(target => ({
  ...target,
  disabled: target.value === 'cloud' && !cloudEnabled.value,
})))
const archiveTargetInfo = computed(() => ARCHIVE_TARGETS.find(target => target.value === archiveTarget.value) ?? ARCHIVE_TARGETS[1])
const calendarDays = ref<Record<string, CalendarDay>>({})
const calendarRetentionDays = ref(30)
const calendarError = ref('')
const calendarHover = ref<{ cell: CalendarCell, date: CalendarDay | null, x: number, y: number } | null>(null)
const events = ref<ClipEvent[]>([])
const eventsError = ref('')
const eventsLoading = ref(false)
const selectedEvent = ref<ClipEvent | null>(null)
const transcodeSelectedEvent = ref(false)
const eventVideoEl = ref<HTMLVideoElement | null>(null)
const thumbFailed = ref<Record<string, boolean>>({})
const cameraJob = ref<CameraListJob | null>(null)
const computerJob = ref<ComputerDownloadJob | null>(null)
const cloudJob = ref<CloudUploadJob | null>(null)
const calendarLoaded = ref(false)
const calendarTotalClips = ref(0)
const calendarTotalSizeBytes = ref(0)
const periodDialogOpen = ref(false)
const periodConfirm = ref(false)
const periodBusy = ref(false)
const periodError = ref('')
const periodTarget = ref<'computer' | 'cloud'>('computer')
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
let cameraStatusTimer: ReturnType<typeof setInterval> | null = null
let jobsStatusTimer: ReturnType<typeof setInterval> | null = null
let calendarCacheSaveTimer: ReturnType<typeof setTimeout> | null = null
const calendarFetchInFlight = new Set<string>()
let jobsStatusFetching = false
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

function formatTooltipDate(key: string) {
  const d = new Date(dateKeyToMs(key))
  const weekday = d.toLocaleDateString('en-US', { weekday: 'short' })
  return `${d.getDate()} ${MONTH_LABELS[d.getMonth()]} ${d.getFullYear()}, ${weekday}`
}

function formatShortDate(key: string) {
  const d = new Date(dateKeyToMs(key))
  return `${d.getDate()} ${MONTH_LABELS[d.getMonth()]} ${d.getFullYear()}`
}

function stableSourceHash(value: string) {
  let hash = 5381
  for (let i = 0; i < value.length; i++)
    hash = ((hash * 33) ^ value.charCodeAt(i)) >>> 0
  return hash.toString(36)
}

function calendarCacheKey(source: string, year: number, target: string) {
  return `${stableSourceHash(source)}:${year}:${target}`
}

function readCalendarCache() {
  if (typeof localStorage === 'undefined')
    return {}
  try {
    const parsed = JSON.parse(localStorage.getItem(CALENDAR_CACHE_KEY) || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, CalendarCacheEntry> : {}
  }
  catch {
    return {}
  }
}

let calendarCache = readCalendarCache()

function persistCalendarCache() {
  if (typeof localStorage === 'undefined')
    return
  try {
    const entries = Object.entries(calendarCache)
      .sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0))
      .slice(0, 18)
    calendarCache = Object.fromEntries(entries)
    localStorage.setItem(CALENDAR_CACHE_KEY, JSON.stringify(calendarCache))
  }
  catch {}
}

function scheduleCalendarCachePersist() {
  if (calendarCacheSaveTimer)
    clearTimeout(calendarCacheSaveTimer)
  calendarCacheSaveTimer = setTimeout(() => {
    calendarCacheSaveTimer = null
    persistCalendarCache()
  }, 300)
}

function saveCalendarCache(key: string, entry: CalendarCacheEntry) {
  calendarCache[key] = entry
  scheduleCalendarCachePersist()
}

function applyCalendarCache(key: string) {
  const entry = calendarCache[key]
  if (entry?.days && typeof entry.days === 'object') {
    calendarDays.value = { ...entry.days }
    calendarRetentionDays.value = Number(entry.retentionDays) || 30
    calendarTotalClips.value = Number(entry.totalClips) || 0
    calendarTotalSizeBytes.value = Number(entry.totalSizeBytes) || 0
    calendarLoaded.value = entry.loaded === true
    return
  }
  calendarDays.value = {}
  calendarRetentionDays.value = 30
  calendarTotalClips.value = 0
  calendarTotalSizeBytes.value = 0
  calendarLoaded.value = false
}

function formatDurationCompact(ms: number) {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0)
    return `${hours}h ${minutes}m`
  if (minutes > 0)
    return `${minutes}m ${seconds}s`
  return `${seconds}s`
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

const currentJob = computed(() => {
  if (archiveTarget.value === 'camera')
    return cameraJob.value
  if (archiveTarget.value === 'computer')
    return computerJob.value
  if (archiveTarget.value === 'cloud')
    return cloudJob.value
  return null
})
const currentJobPaused = computed(() => currentJob.value?.status === 'paused')
const currentJobActive = computed(() => currentJob.value?.status === 'running' || currentJob.value?.status === 'paused')
const jobToggleButtonClass = computed(() => {
  if (!currentJobPaused.value)
    return 'border-red-500/50 text-red-600 hover:bg-red-500/10 dark:text-red-400'
  if (archiveTarget.value === 'computer')
    return 'border-blue-600/50 text-blue-700 hover:bg-blue-600/10 dark:text-blue-300'
  if (archiveTarget.value === 'cloud')
    return 'border-violet-600/50 text-violet-700 hover:bg-violet-600/10 dark:text-violet-300'
  return 'border-teal-600/50 text-teal-700 hover:bg-teal-600/10 dark:text-teal-300'
})
const calendarProgressPercent = computed(() => {
  const job = currentJob.value
  if (job)
    return job.status === 'error' ? 0 : Math.min(100, Math.max(0, Math.round(job.percent || 0)))
  if (calendarLoaded.value && !calendarError.value)
    return 100
  return 0
})
const calendarProgressFill = computed(() => currentJobActive.value ? `rgb(${archiveTargetInfo.value.color})` : 'rgba(148, 163, 184, 0.38)')
const showCalendarProgressText = computed(() => Boolean(currentJob.value && (currentJobActive.value || currentJob.value.status === 'error')))
const calendarProgressText = computed(() => {
  const job = currentJob.value
  if (job)
    return job.message
  if (calendarError.value)
    return `${archiveTargetInfo.value.label} data unavailable`
  if (calendarLoaded.value) {
    const label = archiveTargetInfo.value.label
    const count = calendarTotalClips.value
    const unit = archiveTarget.value === 'camera' ? 'recording' : archiveTarget.value === 'cloud' ? 'file' : 'clip'
    return `${label}: ${count} ${unit}${count === 1 ? '' : 's'} for ${selectedYear.value}`
  }
  return 'Ready'
})
const calendarDoneSummary = computed(() => {
  if (!calendarLoaded.value)
    return 'Jobs done'
  const dates = Object.keys(calendarDays.value)
    .filter(date => (calendarDays.value[date]?.clipCount || 0) > 0)
    .sort()
  const total = calendarTotalClips.value || dates.reduce((sum, date) => sum + (calendarDays.value[date]?.clipCount || 0), 0)
  const sizeGb = (Number(calendarTotalSizeBytes.value || 0) / (1024 ** 3)).toFixed(2)
  if (!dates.length)
    return `Jobs done · 0 recordings · 0.00 GB for ${selectedYear.value}`
  const first = formatShortDate(dates[0])
  const last = formatShortDate(dates[dates.length - 1])
  const period = first === last ? first : `${first} – ${last}`
  return `Jobs done · ${total} recording${total === 1 ? '' : 's'} · ${sizeGb} GB · ${period}`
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
  const rgb = archiveTargetInfo.value.color
  return {
    backgroundImage: `linear-gradient(0deg, rgba(${rgb}, ${alpha.toFixed(2)}), rgba(${rgb}, ${alpha.toFixed(2)}))`,
  }
}

function calendarCellProcessingState(cell: CalendarCell) {
  const camera = cameraJob.value
  if (archiveTarget.value === 'camera' && camera && camera.activeDate === cell.key && (camera.status === 'running' || camera.status === 'paused'))
    return camera.status
  const computer = computerJob.value
  if (archiveTarget.value === 'computer' && computer && computer.activeDate === cell.key && (computer.status === 'running' || computer.status === 'paused'))
    return computer.status
  const cloud = cloudJob.value
  if (archiveTarget.value === 'cloud' && cloud && cloud.activeDate === cell.key && (cloud.status === 'running' || cloud.status === 'paused'))
    return cloud.status
  return null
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
  const maxVideo = typeof day?.maxVideo === 'number' ? ` · max video ${day.maxVideo.toFixed(1)}%` : ''
  return `${formatDateWithWeekday(cell.key)} · ${clips} clip${clips === 1 ? '' : 's'} on ${archiveTargetInfo.value.label} · ${duration}${archiveTarget.value === 'computer' ? maxVideo : ''}`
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

function selectDay(cell: CalendarCell) {
  calendarHover.value = null
  yearMenuOpen.value = false
  streamMenuOpen.value = false
  if (isFutureCell(cell))
    return
  if (cell.key !== selectedDateKey.value)
    selectedDateKey.value = cell.key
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
  const source = filterSource.value
  const year = selectedYear.value
  const requestTarget = archiveTarget.value
  const requestKey = calendarCacheKey(source, year, requestTarget)
  if (calendarFetchInFlight.has(requestKey))
    return
  calendarFetchInFlight.add(requestKey)
  const my = ++calendarRequest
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
        target: requestTarget,
      }),
    })
    if (!res.ok)
      throw new Error(`HTTP ${res.status}`)
    const data = await res.json()
    if (my !== calendarRequest)
      return
    if (requestTarget === 'camera') {
      const nextJob = data?.cameraJob || null
      if (JSON.stringify(nextJob) !== JSON.stringify(cameraJob.value))
        cameraJob.value = nextJob
    }
    else if (requestTarget === 'computer') {
      const nextDownloadJob = data?.downloadJob || null
      if (JSON.stringify(nextDownloadJob) !== JSON.stringify(computerJob.value))
        computerJob.value = nextDownloadJob
    }
    else if (requestTarget === 'cloud') {
      const nextUploadJob = data?.uploadJob || null
      if (JSON.stringify(nextUploadJob) !== JSON.stringify(cloudJob.value))
        cloudJob.value = nextUploadJob
    }
    const map: Record<string, CalendarDay> = {}
    for (const day of data?.days || []) {
      if (day?.date)
        map[day.date] = day
    }
    if (JSON.stringify(map) !== JSON.stringify(calendarDays.value))
      calendarDays.value = map
    calendarRetentionDays.value = Number(data?.retentionDays) || 30
    calendarTotalClips.value = Number(data?.totalClips) || 0
    calendarTotalSizeBytes.value = Number(data?.totalSizeBytes) || 0
    const loaded = data?.pending !== true && data?.cameraJob?.status !== 'error'
    calendarLoaded.value = loaded
    calendarError.value = ''
    saveCalendarCache(requestKey, {
      days: map,
      totalClips: calendarTotalClips.value,
      totalSizeBytes: calendarTotalSizeBytes.value,
      retentionDays: calendarRetentionDays.value,
      loaded,
      updatedAt: Date.now(),
    })
  }
  catch (e) {
    if (my !== calendarRequest)
      return
    calendarLoaded.value = Object.keys(calendarDays.value).length > 0
    calendarError.value = `Failed to load calendar: ${e instanceof Error ? e.message : 'Request failed'}`
  }
  finally {
    calendarFetchInFlight.delete(requestKey)
  }
}

async function fetchEvents(showLoading = false) {
  if (!showLoading && eventsLoading.value)
    return
  const my = ++eventsRequest
  const source = filterSource.value
  const from = selectedDayStart.value
  const to = selectedDayEnd.value
  if (showLoading) {
    eventsLoading.value = true
    eventsError.value = ''
    events.value = []
  }
  try {
    const res = await fetch('/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: source || undefined, from, to, date: selectedDateKey.value }),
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
    eventsLoading.value = false
  }
  catch (e) {
    if (my !== eventsRequest)
      return
    eventsError.value = e instanceof Error ? e.message : 'Failed to load events'
    eventsLoading.value = false
  }
}

function targetJob(target: string) {
  if (target === 'camera')
    return cameraJob.value
  if (target === 'computer')
    return computerJob.value
  if (target === 'cloud')
    return cloudJob.value
  return null
}

function targetJobDot(target: string) {
  const job = targetJob(target)
  if (job?.status === 'running')
    return 'running'
  if (job?.status === 'paused')
    return 'paused'
  return ''
}

async function refreshJobsStatus() {
  const source = filterSource.value
  if (!source || jobsStatusFetching)
    return
  const year = selectedYear.value
  jobsStatusFetching = true
  try {
    const res = await fetch('/api/archive/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, year }),
    })
    if (!res.ok)
      return
    const data = await res.json()
    if (source !== filterSource.value || year !== selectedYear.value)
      return
    const nextCamera = data?.camera || null
    if (JSON.stringify(nextCamera) !== JSON.stringify(cameraJob.value))
      cameraJob.value = nextCamera
    const nextComputer = data?.computer || null
    if (JSON.stringify(nextComputer) !== JSON.stringify(computerJob.value))
      computerJob.value = nextComputer
    const nextCloud = data?.cloud || null
    if (JSON.stringify(nextCloud) !== JSON.stringify(cloudJob.value))
      cloudJob.value = nextCloud
  }
  catch {}
  finally {
    jobsStatusFetching = false
  }
}

async function cancelActiveJob() {
  const source = filterSource.value
  const target = archiveTarget.value
  if (!source || !['camera', 'computer', 'cloud'].includes(target))
    return
  const year = selectedYear.value
  const endpoint = target === 'camera'
    ? '/api/archive/camera/control'
    : target === 'computer'
      ? '/api/archive/computer/control'
      : '/api/archive/cloud/control'
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, year, action: 'cancel' }),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok)
      throw new Error(data?.error || `HTTP ${res.status}`)
    if (source !== filterSource.value || year !== selectedYear.value || archiveTarget.value !== target)
      return
    if (target === 'camera')
      cameraJob.value = null
    else if (target === 'computer')
      computerJob.value = null
    else
      cloudJob.value = null
    calendarError.value = ''
    void fetchCalendar()
    void refreshJobsStatus()
    void fetchEvents()
  }
  catch (e) {
    calendarError.value = e instanceof Error ? e.message : 'Cancel failed'
  }
}

async function startCloudUpload() {
  const source = filterSource.value
  if (!source || archiveTarget.value !== 'cloud')
    return
  const year = selectedYear.value
  try {
    const res = await fetch('/api/archive/cloud/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, year, action: 'start', today: selectedDateKey.value }),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok)
      throw new Error(data?.error || `HTTP ${res.status}`)
    if (source !== filterSource.value || year !== selectedYear.value || archiveTarget.value !== 'cloud')
      return
    calendarError.value = ''
    if (data?.job)
      cloudJob.value = data.job
    void fetchCalendar()
  }
  catch (e) {
    calendarError.value = e instanceof Error ? e.message : 'Cannot start cloud upload'
  }
}

async function toggleCloudUpload() {
  const job = cloudJob.value
  const source = filterSource.value
  if (!job || !source || (job.status !== 'running' && job.status !== 'paused'))
    return
  const year = selectedYear.value
  const action = job.status === 'paused' ? 'resume' : 'pause'
  try {
    const res = await fetch('/api/archive/cloud/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, year, action }),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok)
      throw new Error(data?.error || `HTTP ${res.status}`)
    if (source !== filterSource.value || year !== selectedYear.value || archiveTarget.value !== 'cloud')
      return
    if (data?.job)
      cloudJob.value = data.job
  }
  catch (e) {
    calendarError.value = e instanceof Error ? e.message : 'Cloud upload control failed'
  }
}

async function rescanCamera() {
  const source = filterSource.value
  if (!source || archiveTarget.value !== 'camera')
    return
  const year = selectedYear.value
  try {
    const res = await fetch('/api/archive/camera/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, year, action: 'rescan', today: selectedDateKey.value }),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok)
      throw new Error(data?.error || `HTTP ${res.status}`)
    if (source !== filterSource.value || year !== selectedYear.value || archiveTarget.value !== 'camera')
      return
    calendarError.value = ''
    calendarLoaded.value = false
    if (data?.job)
      cameraJob.value = data.job
    void fetchCalendar()
  }
  catch (e) {
    calendarError.value = e instanceof Error ? e.message : 'Camera rescan failed'
  }
}

async function startComputerDownload() {
  const source = filterSource.value
  if (!source || archiveTarget.value !== 'computer')
    return
  const year = selectedYear.value
  try {
    const res = await fetch('/api/archive/computer/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, year, action: 'start', today: selectedDateKey.value }),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok)
      throw new Error(data?.error || `HTTP ${res.status}`)
    if (source !== filterSource.value || year !== selectedYear.value || archiveTarget.value !== 'computer')
      return
    calendarError.value = ''
    if (data?.job)
      computerJob.value = data.job
    void fetchCalendar()
  }
  catch (e) {
    calendarError.value = e instanceof Error ? e.message : 'Cannot start download'
  }
}

async function toggleComputerDownload() {
  const job = computerJob.value
  const source = filterSource.value
  if (!job || !source || (job.status !== 'running' && job.status !== 'paused'))
    return
  const year = selectedYear.value
  const action = job.status === 'paused' ? 'resume' : 'pause'
  try {
    const res = await fetch('/api/archive/computer/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, year, action }),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok)
      throw new Error(data?.error || `HTTP ${res.status}`)
    if (source !== filterSource.value || year !== selectedYear.value || archiveTarget.value !== 'computer')
      return
    if (data?.job)
      computerJob.value = data.job
  }
  catch (e) {
    calendarError.value = e instanceof Error ? e.message : 'Download control failed'
  }
}

async function toggleCameraListing() {
  const job = cameraJob.value
  const source = filterSource.value
  if (!job || !source || (job.status !== 'running' && job.status !== 'paused'))
    return
  const year = selectedYear.value
  const action = job.status === 'paused' ? 'resume' : 'pause'
  try {
    const res = await fetch('/api/archive/camera/control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, year, action }),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok)
      throw new Error(data?.error || `HTTP ${res.status}`)
    if (source !== filterSource.value || year !== selectedYear.value || archiveTarget.value !== 'camera')
      return
    if (data?.job)
      cameraJob.value = data.job
  }
  catch (e) {
    calendarError.value = e instanceof Error ? e.message : 'Camera listing control failed'
  }
}

function openEvent(event: ClipEvent) {
  if (!event.videoUrl)
    return
  transcodeSelectedEvent.value = false
  selectedEvent.value = event
}

function closeEventModal() {
  transcodeSelectedEvent.value = false
  selectedEvent.value = null
}

function eventSourceLabel(source: string) {
  if (source === 'camera')
    return 'Camera'
  if (source === 'cloud')
    return 'Cloud'
  return 'Computer'
}

function eventSourceClass(source: string) {
  if (source === 'camera')
    return 'text-green-600 dark:text-green-400'
  if (source === 'cloud')
    return 'text-violet-600 dark:text-violet-400'
  return 'text-blue-600 dark:text-blue-400'
}

function openPeriodDialog() {
  periodTarget.value = archiveTarget.value === 'cloud' ? 'cloud' : 'computer'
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
      body: JSON.stringify({
        source: filterSource.value || undefined,
        from,
        to,
        target: periodTarget.value,
        fromKey: periodFromKey.value,
        toKey: periodToKey.value,
      }),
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
  calendarHover.value = null
  cameraJob.value = null
  computerJob.value = null
  cloudJob.value = null
  applyCalendarCache(calendarCacheKey(filterSource.value, selectedYear.value, archiveTarget.value))
  fetchCalendar()
  void refreshJobsStatus()
})

watch(archiveTarget, () => {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(ARCHIVE_TARGET_STORAGE_KEY, archiveTarget.value)
    }
    catch {}
  }
  calendarHover.value = null
  calendarError.value = ''
  applyCalendarCache(calendarCacheKey(filterSource.value, selectedYear.value, archiveTarget.value))
  fetchCalendar()
})

watch(cloudEnabled, (enabled) => {
  if (!enabled && archiveTarget.value === 'cloud')
    archiveTarget.value = 'camera'
})

watch([filterSource, selectedDateKey], () => {
  calendarHover.value = null
  selectedEvent.value = null
  fetchEvents(true)
})

onMounted(() => {
  store.hydrate()
  applyCalendarCache(calendarCacheKey(filterSource.value, selectedYear.value, archiveTarget.value))
  fetchCalendar()
  fetchEvents(true)
  void refreshJobsStatus()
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
  cameraStatusTimer = setInterval(() => {
    if (document.hidden)
      return
    const activeJob = archiveTarget.value === 'computer'
      ? computerJob.value
      : archiveTarget.value === 'cloud'
        ? cloudJob.value
        : cameraJob.value
    if (activeJob?.status === 'running')
      void fetchCalendar()
  }, 500)
  jobsStatusTimer = setInterval(() => {
    if (!document.hidden && filterSource.value)
      void refreshJobsStatus()
  }, 1000)
  document.addEventListener('visibilitychange', onDocumentVisibilityChange)
})

function onDocumentVisibilityChange() {
  if (document.hidden)
    return
  void fetchCalendar()
  void fetchEvents()
  void refreshJobsStatus()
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
  if (cameraStatusTimer)
    clearInterval(cameraStatusTimer)
  if (jobsStatusTimer)
    clearInterval(jobsStatusTimer)
  if (calendarCacheSaveTimer) {
    clearTimeout(calendarCacheSaveTimer)
    calendarCacheSaveTimer = null
  }
  persistCalendarCache()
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
              <PendantCameraIcon class="block text-sm" />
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

        <div class="inline-flex items-end border-b border-gray-300 -mb-px dark:border-gray-600" role="tablist" aria-label="Archive target">
          <button
            v-for="target in archiveTargets"
            :key="target.value"
            type="button"
            role="tab"
            class="inline-flex cursor-pointer items-center gap-1 border-b-2 px-2.5 py-1 text-[10px] disabled:cursor-not-allowed disabled:opacity-40"
            :class="archiveTarget === target.value ? target.activeClass : 'border-transparent text-gray-500 enabled:hover:bg-gray-500/10 dark:text-gray-400'"
            :style="archiveTarget === target.value ? { borderBottomColor: `rgb(${target.color})` } : undefined"
            :disabled="target.disabled"
            :aria-selected="archiveTarget === target.value"
            :data-tooltip="target.disabled ? `${target.label} (not configured)` : target.label"
            @click="archiveTarget = target.value"
          >
            <PendantCameraIcon v-if="target.value === 'camera'" class="block text-xs" />
            <span v-else :class="target.icon" class="block text-xs" aria-hidden="true" />
            <span class="inline-flex items-center">
              {{ target.label }}
              <sup
                v-if="targetJobDot(target.value)"
                class="ml-0.5 inline-flex align-super leading-none"
                :style="{ color: `rgb(${target.color})` }"
                aria-hidden="true"
              >
                <span
                  class="block h-1 w-1 rounded-full bg-current"
                  :class="targetJobDot(target.value) === 'paused' ? 'opacity-40' : ''"
                />
              </sup>
            </span>
          </button>
        </div>
      </div>

      <p v-if="calendarError" class="mt-2 text-red-600 dark:text-red-400">
        {{ calendarError }}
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
                      v-if="calendarCellProcessingState(cell)"
                      class="calendar-cell-progress"
                      aria-hidden="true"
                    >
                      <span class="calendar-cell-dot" />
                    </span>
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

      <!-- Calendar recording listing progress -->
      <div class="mt-2 h-2.5 flex items-center gap-2">
        <div
          class="relative h-2.5 flex-1 select-none"
          role="progressbar"
          aria-label="Calendar recording listing progress"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-valuenow="Math.round(calendarProgressPercent)"
        >
          <div class="h-full w-full overflow-hidden" style="background: rgba(148, 163, 184, 0.12);">
            <div
              class="h-full transition-all duration-300"
              :style="{ width: `${calendarProgressPercent}%`, background: calendarProgressFill }"
            />
          </div>
        </div>
        <span v-if="currentJobActive" class="relative top-[7px] inline-flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            class="h-6 inline-flex shrink-0 cursor-pointer items-center gap-1.5 border px-2.5 text-xs leading-none"
            :class="jobToggleButtonClass"
            :data-tooltip="currentJobPaused ? 'Continue' : 'Stop'"
            @click="archiveTarget === 'computer' ? toggleComputerDownload() : archiveTarget === 'cloud' ? toggleCloudUpload() : toggleCameraListing()"
          >
            <span v-if="currentJobPaused" class="i-carbon-play-filled block text-xs" aria-hidden="true" />
            <span v-else class="block h-2.5 w-2.5 bg-current" aria-hidden="true" />
            {{ currentJobPaused ? 'Continue' : 'Stop' }}
          </button>
          <button
            type="button"
            class="h-6 inline-flex shrink-0 cursor-pointer items-center gap-1 border border-gray-300 px-2.5 text-xs text-gray-500 leading-none dark:border-gray-600 hover:bg-gray-500/10 dark:text-gray-400"
            data-tooltip="Cancel job"
            @click="cancelActiveJob"
          >
            <span class="i-carbon-close block text-xs" aria-hidden="true" />
            Cancel
          </button>
        </span>
        <button
          v-else-if="archiveTarget === 'camera' && (calendarLoaded || cameraJob)"
          type="button"
          class="relative top-[7px] h-6 inline-flex shrink-0 cursor-pointer items-center gap-1.5 border border-green-600/50 px-2.5 text-xs text-green-700 leading-none hover:bg-green-600/10 dark:text-green-300"
          data-tooltip="Rescan camera"
          @click="rescanCamera"
        >
          <span class="i-carbon-renew block text-xs" aria-hidden="true" />
          Rescan
        </button>
        <button
          v-else-if="archiveTarget === 'computer'"
          type="button"
          class="relative top-[7px] h-6 inline-flex shrink-0 cursor-pointer items-center gap-1.5 border border-blue-600/50 px-2.5 text-xs text-blue-700 leading-none hover:bg-blue-600/10 dark:text-blue-300"
          data-tooltip="Download missing recordings from camera"
          @click="startComputerDownload"
        >
          <span class="i-carbon-download block text-xs" aria-hidden="true" />
          Download
        </button>
        <button
          v-else-if="archiveTarget === 'cloud'"
          type="button"
          class="relative top-[7px] h-6 inline-flex shrink-0 cursor-pointer items-center gap-1.5 border border-violet-600/50 px-2.5 text-xs text-violet-700 leading-none hover:bg-violet-600/10 dark:text-violet-300"
          data-tooltip="Upload local recordings to cloud"
          @click="startCloudUpload"
        >
          <span class="i-carbon-cloud-upload block text-xs" aria-hidden="true" />
          Upload
        </button>
      </div>
      <p
        class="mt-1 text-left text-[9px] leading-tight"
        :class="cameraJob?.status === 'error' ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'"
      >
        {{ showCalendarProgressText ? calendarProgressText : calendarDoneSummary }}
      </p>

      <div
        v-if="calendarHover"
        class="pointer-events-none absolute z-30 w-40 bg-gray-900/95 px-2 py-1 text-[11px] text-white shadow-lg"
        :style="{ left: `${calendarHover.x}px`, top: `${calendarHover.y + 12}px`, transform: 'translateX(-50%)' }"
      >
        <div class="font-medium">
          {{ formatTooltipDate(calendarHover.cell.key) }}
        </div>
        <div>
          {{ calendarHover.date?.clipCount ?? 0 }} video{{ (calendarHover.date?.clipCount ?? 0) === 1 ? '' : 's' }}, {{ formatDurationCompact(calendarHover.date?.durationMs ?? 0) }}
        </div>
      </div>
    </section>

    <section class="relative mt-3 border border-gray-200 p-3 dark:border-gray-700">
      <div>
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <span class="text-sm font-medium">Events · {{ formatDateLong(selectedDateKey) }}</span>
          <span class="text-gray-500 dark:text-gray-400">{{ eventsLoading ? '…' : events.length }}</span>
        </div>

        <div v-if="eventsLoading" class="mt-3 space-y-3" aria-busy="true" aria-label="Loading events">
          <div v-for="placeholder in 2" :key="placeholder" class="flex animate-pulse gap-3">
            <div class="h-14 w-24 shrink-0 bg-gray-500/15" />
            <div class="min-w-0 flex-1 pt-1">
              <div class="h-2.5 max-w-full w-40 bg-gray-500/15" />
              <div class="mt-2 h-2 w-24 bg-gray-500/10" />
            </div>
          </div>
        </div>

        <p v-else-if="eventsError" class="mt-3 text-red-600 dark:text-red-400">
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
                class="relative h-14 w-24 shrink-0 overflow-hidden border border-gray-200 bg-gray-500/10 dark:border-gray-700"
                :class="event.videoUrl ? 'cursor-pointer' : 'cursor-default'"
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
                  <span class="inline-flex shrink-0 items-center gap-0.5">
                    <span
                      v-for="source in event.sources || []"
                      :key="source"
                      class="h-6 w-6 inline-flex items-center justify-center"
                      :class="eventSourceClass(source)"
                      :data-tooltip="eventSourceLabel(source)"
                    >
                      <PendantCameraIcon v-if="source === 'camera'" class="block text-sm" />
                      <span v-else-if="source === 'computer'" class="i-carbon-laptop block text-sm" aria-hidden="true" />
                      <span v-else-if="source === 'cloud'" class="i-carbon-cloud block text-sm" aria-hidden="true" />
                    </span>
                  </span>
                </div>
              </div>
            </div>
          </li>
        </ol>

        <div v-if="archiveTarget !== 'camera'" class="mt-3 flex justify-end border-t border-gray-200 pt-3 dark:border-gray-700">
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
              Choose where and the date range to delete clips for {{ filterLabel }}:
            </p>
            <div class="mt-3">
              <span class="block text-[10px] text-gray-500 dark:text-gray-400">Delete from</span>
              <div class="mt-1 inline-flex border border-gray-300 dark:border-gray-600">
                <button
                  type="button"
                  class="cursor-pointer px-3 py-1 text-xs"
                  :class="periodTarget === 'computer' ? 'bg-blue-600/15 text-blue-700 dark:text-blue-300' : 'text-gray-500 hover:bg-gray-500/10 dark:text-gray-400'"
                  @click="periodTarget = 'computer'"
                >
                  Computer
                </button>
                <button
                  type="button"
                  class="cursor-pointer border-l border-gray-300 px-3 py-1 text-xs dark:border-gray-600"
                  :class="periodTarget === 'cloud' ? 'bg-violet-600/15 text-violet-700 dark:text-violet-300' : 'text-gray-500 hover:bg-gray-500/10 dark:text-gray-400'"
                  @click="periodTarget = 'cloud'"
                >
                  Cloud
                </button>
              </div>
            </div>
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
              Delete all clips from {{ periodTarget === 'cloud' ? 'Cloud' : 'Computer' }} for {{ filterLabel }} from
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
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.calendar-cell-dot {
  display: block;
  width: 3px;
  height: 3px;
  border-radius: 9999px;
  background-color: #121212;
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
