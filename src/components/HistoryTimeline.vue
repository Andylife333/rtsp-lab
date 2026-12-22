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
  clipId: number
  sourceId: string
  sourceLabel: string
  startedAt: number
  endedAt: number | null
  durationMs: number
  sizeBytes: number
  status: string
  thumbnailUrl: string | null
  videoUrl: string
}

const CAL_CELL = 8
const CAL_GAP = 2
const CAL_WEEKDAY_WIDTH = 20
const WEEKDAY_LABELS = ['Mon', '', 'Wed', '', 'Fri', '', '']
const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MINUTES_PER_DAY = 24 * 60
const V_LANE_WIDTH = 28
const V_GAP = 6
const V_WIDTH = V_LANE_WIDTH * 2 + V_GAP
const V_HEIGHT = 384
const CALENDAR_POLL_MS = 30_000
const DAY_POLL_MS = 5_000

const store = useStorageStore()
const nowDate = new Date()

const filterKey = ref('')
const todayKey = ref(localDateKey(nowDate))
const selectedYear = ref(nowDate.getFullYear())
const selectedDateKey = ref(todayKey.value)
const calendarDays = ref<Record<string, CalendarDay>>({})
const calendarRetentionDays = ref(30)
const calendarError = ref('')
const calendarHover = ref<{ cell: CalendarCell, date: CalendarDay | null, x: number, y: number } | null>(null)
const dayPoints = ref<Array<[number, number]>>([])
const dayAudio = ref<Array<[number, number]>>([])
const events = ref<ClipEvent[]>([])
const eventsError = ref('')
const verticalHover = ref({ visible: false, x: 0, y: 0, time: '', videoText: '', audioText: '' })
const selectedEvent = ref<ClipEvent | null>(null)
const thumbFailed = ref<Record<number, boolean>>({})
const calendarSectionEl = ref<HTMLElement | null>(null)
const verticalWrapEl = ref<HTMLElement | null>(null)
const verticalCanvasEl = ref<HTMLCanvasElement | null>(null)

let calendarRequest = 0
let dayRequest = 0
let calendarTimer: ReturnType<typeof setInterval> | null = null
let dayTimer: ReturnType<typeof setInterval> | null = null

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
    options.push({ value: String(index), source, label: `Stream #${index + 1}` })
  })
  return options
})

const filterSource = computed(() => streamOptions.value.find(option => option.value === filterKey.value)?.source ?? '')

const selectedDayStart = computed(() => dateKeyToMs(selectedDateKey.value))
const selectedDayEnd = computed(() => nextDateKeyMs(selectedDateKey.value))

const yearOptions = computed(() => {
  const current = nowDate.getFullYear()
  return Array.from({ length: 6 }, (_, index) => current - index)
})

const calendarMaxClipCount = computed(() => {
  let max = 0
  for (const day of Object.values(calendarDays.value))
    max = Math.max(max, day.clipCount)
  return max
})

const calendarTotalClips = computed(() => {
  let total = 0
  for (const day of Object.values(calendarDays.value))
    total += day.clipCount
  return total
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

const calendarMonthLabels = computed(() => {
  const weeks = calendarWeeks.value
  const labels: Array<{ label: string, left: number, monthIndex: number }> = []
  for (let month = 0; month < 12; month++) {
    const column = weeks.findIndex(week => week.some(cell => cell && cell.monthIndex === month))
    if (column < 0)
      continue
    labels.push({
      label: MONTH_LABELS[month],
      left: CAL_WEEKDAY_WIDTH + column * (CAL_CELL + CAL_GAP),
      monthIndex: month,
    })
  }
  return labels
})

const calendarGridWidth = computed(() => CAL_WEEKDAY_WIDTH + calendarWeeks.value.length * (CAL_CELL + CAL_GAP) - CAL_GAP)

const dayVideoByMinute = computed(() => {
  const map = new Map<number, number>()
  for (const [ts, value] of dayPoints.value) {
    const index = Math.floor((ts - selectedDayStart.value) / 60000)
    if (index >= 0 && index < MINUTES_PER_DAY)
      map.set(index, Math.max(map.get(index) ?? -Infinity, value))
  }
  return map
})

const dayAudioByMinute = computed(() => {
  const map = new Map<number, number>()
  for (const [ts, value] of dayAudio.value) {
    const index = Math.floor((ts - selectedDayStart.value) / 60000)
    if (index >= 0 && index < MINUTES_PER_DAY)
      map.set(index, Math.max(map.get(index) ?? -Infinity, value))
  }
  return map
})

const selectedDayData = computed(() => calendarDays.value[selectedDateKey.value] ?? null)
const selectedDayMaxVideo = computed(() => {
  const fromDay = selectedDayData.value?.maxVideo
  if (typeof fromDay === 'number')
    return fromDay
  let max: number | null = null
  for (const value of dayVideoByMinute.value.values())
    max = Math.max(max ?? -Infinity, value)
  return max
})
const selectedDayMaxAudio = computed(() => {
  const fromDay = selectedDayData.value?.maxAudio
  if (typeof fromDay === 'number')
    return fromDay
  let max: number | null = null
  for (const value of dayAudioByMinute.value.values())
    max = Math.max(max ?? -Infinity, value)
  return max
})
const selectedDayClipCount = computed(() => events.value.length)
const selectedDayClipDuration = computed(() => events.value.reduce((sum, event) => sum + Math.max(0, event.durationMs), 0))

const calendarTick = computed(() => {
  const hours: Array<{ label: string, pct: number }> = []
  for (let hour = 0; hour <= 24; hour += 3)
    hours.push({ label: `${pad2(hour)}:00`, pct: (hour / 24) * 100 })
  return hours
})

const eventRangeText = computed(() => {
  const event = selectedEvent.value
  if (!event)
    return ''
  const end = event.endedAt ?? Date.now()
  return `${formatTime(event.startedAt)} – ${formatTime(end)} · ${formatDuration(event.durationMs)}`
})

const selectedEventUrl = computed(() => selectedEvent.value ? `/api/clips/${selectedEvent.value.clipId}/file` : '')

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

function isCellDim(cell: CalendarCell) {
  const dayEnd = nextDateKeyMs(cell.key)
  const cutoff = Date.now() - calendarRetentionDays.value * 24 * 60 * 60 * 1000
  if (dayEnd <= cutoff)
    return true
  return dateKeyToMs(cell.key) > Date.now()
}

function calendarCellClasses(cell: CalendarCell) {
  return {
    'cal-cell-alt': cell.monthIndex % 2 === 1,
    'cal-cell-selected': cell.key === selectedDateKey.value,
    'cal-cell-today': cell.key === todayKey.value,
    'cal-cell-dim': isCellDim(cell),
  }
}

function calendarCellTitle(cell: CalendarCell) {
  const day = calendarDays.value[cell.key]
  const clips = day?.clipCount ?? 0
  const duration = formatDuration(day?.durationMs ?? 0)
  const maxVideo = typeof day?.maxVideo === 'number' ? `${day.maxVideo.toFixed(1)}%` : 'no data'
  return `${formatDateLong(cell.key)} · ${clips} clip${clips === 1 ? '' : 's'} · ${duration} · max video ${maxVideo}`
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
  if (cell.key === selectedDateKey.value)
    return
  selectedDateKey.value = cell.key
}

function setYear(year: number) {
  if (year === selectedYear.value)
    return
  calendarHover.value = null
  selectedYear.value = year
  if (selectedDateKey.value.slice(0, 4) !== String(year)) {
    const currentYear = new Date().getFullYear()
    selectedDateKey.value = year === currentYear ? todayKey.value : `${year}-01-01`
  }
}

function onVerticalMove(event: MouseEvent) {
  const canvas = verticalCanvasEl.value
  const wrapper = verticalWrapEl.value
  if (!canvas || !wrapper)
    return
  const rect = canvas.getBoundingClientRect()
  const ratio = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
  const minute = Math.min(MINUTES_PER_DAY - 1, Math.floor(ratio * MINUTES_PER_DAY))
  const ts = selectedDayStart.value + minute * 60000
  const videoValue = dayVideoByMinute.value.get(minute)
  const audioValue = dayAudioByMinute.value.get(minute)
  const videoText = videoValue === undefined
    ? 'no data'
    : `${videoValue.toFixed(1)}% · ${videoValue >= store.data.sensitivity ? 'motion' : 'below threshold'}`
  const audioText = audioValue === undefined
    ? 'no data'
    : `${audioValue.toFixed(1)}% (${scoreToDb(audioValue)} dB) · ${audioValue >= store.data.soundThreshold ? 'sound' : 'below threshold'}`
  const wrapperRect = wrapper.getBoundingClientRect()
  verticalHover.value = {
    visible: true,
    x: Math.max(80, Math.min(wrapperRect.width - 40, event.clientX - wrapperRect.left)),
    y: event.clientY - wrapperRect.top,
    time: formatTime(ts, false),
    videoText,
    audioText,
  }
}

function drawVertical() {
  const canvas = verticalCanvasEl.value
  if (!canvas)
    return
  const dpr = window.devicePixelRatio || 1
  canvas.width = Math.max(1, Math.round(V_WIDTH * dpr))
  canvas.height = MINUTES_PER_DAY
  const ctx = canvas.getContext('2d')
  if (!ctx)
    return
  ctx.setTransform(dpr, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, V_WIDTH, MINUTES_PER_DAY)
  ctx.fillStyle = 'rgba(148, 163, 184, 0.14)'
  ctx.fillRect(0, 0, V_LANE_WIDTH, MINUTES_PER_DAY)
  ctx.fillRect(V_LANE_WIDTH + V_GAP, 0, V_LANE_WIDTH, MINUTES_PER_DAY)
  const videoLimit = Math.max(1, store.data.sensitivity)
  const soundLimit = Math.max(1, store.data.soundThreshold)
  for (const [minute, value] of dayVideoByMinute.value) {
    ctx.fillStyle = heatColor(value, videoLimit, 190)
    ctx.fillRect(0, minute, V_LANE_WIDTH, 1)
  }
  for (const [minute, value] of dayAudioByMinute.value) {
    ctx.fillStyle = heatColor(value, soundLimit, 220)
    ctx.fillRect(V_LANE_WIDTH + V_GAP, minute, V_LANE_WIDTH, 1)
  }
  if (selectedDateKey.value === todayKey.value) {
    const nowMinute = Math.floor((Date.now() - selectedDayStart.value) / 60000)
    if (nowMinute >= 0 && nowMinute < MINUTES_PER_DAY) {
      ctx.fillStyle = 'rgba(20, 184, 166, 0.95)'
      ctx.fillRect(0, nowMinute, V_WIDTH, 4)
    }
  }
}

async function fetchCalendar() {
  const my = ++calendarRequest
  const year = selectedYear.value
  const from = new Date(year, 0, 1).getTime()
  const to = new Date(year + 1, 0, 1).getTime()
  const tzOffset = new Date(year, 6, 1).getTimezoneOffset()
  try {
    const res = await fetch('/api/calendar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source: filterSource.value || undefined,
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

async function fetchDayData() {
  const my = ++dayRequest
  const source = filterSource.value || undefined
  const from = selectedDayStart.value
  const to = selectedDayEnd.value
  const [activityResult, eventsResult] = await Promise.allSettled([
    fetch('/api/activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, from, to, bucket: 60 }),
    }),
    fetch('/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source, from, to }),
    }),
  ])
  if (my !== dayRequest)
    return
  if (activityResult.status === 'fulfilled' && activityResult.value.ok) {
    try {
      const data = await activityResult.value.json()
      dayPoints.value = Array.isArray(data?.points) ? data.points : []
      dayAudio.value = Array.isArray(data?.audio) ? data.audio : []
    }
    catch {}
  }
  if (eventsResult.status === 'fulfilled' && eventsResult.value.ok) {
    try {
      const data = await eventsResult.value.json()
      events.value = Array.isArray(data?.events) ? data.events : []
      eventsError.value = ''
    }
    catch {}
  }
  else {
    eventsError.value = 'Failed to load events'
  }
  drawVertical()
}

function openEvent(event: ClipEvent) {
  selectedEvent.value = event
}

function closeEventModal() {
  selectedEvent.value = null
}

function onWindowKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && selectedEvent.value)
    closeEventModal()
}

function onThumbError(clipId: number) {
  thumbFailed.value = { ...thumbFailed.value, [clipId]: true }
}

function hasThumb(event: ClipEvent) {
  return Boolean(event.thumbnailUrl) && !thumbFailed.value[event.clipId]
}

function onSelectionChange() {
  calendarHover.value = null
  verticalHover.value.visible = false
  selectedEvent.value = null
  events.value = []
  dayPoints.value = []
  dayAudio.value = []
  fetchDayData()
  drawVertical()
}

watch(streamOptions, (options) => {
  if (filterKey.value && !options.some(option => option.value === filterKey.value))
    filterKey.value = ''
})

watch([filterSource, selectedYear], () => {
  calendarDays.value = {}
  calendarHover.value = null
  fetchCalendar()
})

watch([filterSource, selectedDateKey], () => {
  onSelectionChange()
})

onMounted(() => {
  store.hydrate()
  nextTick(() => drawVertical())
  fetchCalendar()
  fetchDayData()
  window.addEventListener('keydown', onWindowKeydown)
  calendarTimer = setInterval(fetchCalendar, CALENDAR_POLL_MS)
  dayTimer = setInterval(fetchDayData, DAY_POLL_MS)
})

onBeforeUnmount(() => {
  calendarRequest++
  dayRequest++
  if (calendarTimer)
    clearInterval(calendarTimer)
  if (dayTimer)
    clearInterval(dayTimer)
  window.removeEventListener('keydown', onWindowKeydown)
})
</script>

<template>
  <div class="mt-3 text-xs space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <span class="text-sm font-medium">History</span>
      <label class="flex items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400">
        Stream filter
        <select
          v-model="filterKey"
          class="cursor-pointer border border-gray-300 rounded bg-transparent px-2 py-1 text-xs text-gray-700 outline-none dark:border-gray-600 focus:border-teal-600 dark:text-gray-200"
          aria-label="Stream filter"
        >
          <option value="">
            All streams
          </option>
          <option v-for="option in streamOptions" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
      </label>
    </div>

    <section ref="calendarSectionEl" class="relative border border-gray-200 rounded p-3 dark:border-gray-700">
      <div class="flex items-start gap-2">
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <span class="text-sm font-medium">
              {{ calendarTotalClips }} clip{{ calendarTotalClips === 1 ? '' : 's' }} in {{ selectedYear }}
            </span>
            <span class="inline-flex items-center gap-1 text-[10px] text-gray-500 dark:text-gray-400">
              less
              <span class="inline-flex gap-0.5">
                <span class="h-2 w-2 rounded-sm bg-gray-500/20" />
                <span class="h-2 w-2 rounded-sm bg-teal-500/30" />
                <span class="h-2 w-2 rounded-sm bg-teal-500/55" />
                <span class="h-2 w-2 rounded-sm bg-teal-500/80" />
                <span class="h-2 w-2 rounded-sm bg-teal-600" />
              </span>
              more
            </span>
          </div>

          <p v-if="calendarError" class="mt-2 text-red-600 dark:text-red-400">
            Failed to load calendar: {{ calendarError }}
          </p>

          <div class="mt-3 overflow-x-auto pb-1">
            <div class="relative" :style="{ width: `${calendarGridWidth}px`, paddingTop: '15px' }">
              <span
                v-for="month in calendarMonthLabels"
                :key="month.monthIndex"
                class="absolute top-0 text-[9px] text-gray-500 leading-none dark:text-gray-400"
                :class="month.monthIndex % 2 === 0 ? 'opacity-80' : 'opacity-50'"
                :style="{ left: `${month.left}px` }"
              >{{ month.label }}</span>

              <div class="flex">
                <div class="flex shrink-0 flex-col" :style="{ width: `${CAL_WEEKDAY_WIDTH - 2}px`, gap: `${CAL_GAP}px` }">
                  <div
                    v-for="(label, index) in WEEKDAY_LABELS"
                    :key="index"
                    class="text-[9px] text-gray-500 leading-none dark:text-gray-400"
                    :style="{ height: `${CAL_CELL}px` }"
                  >
                    {{ label }}
                  </div>
                </div>

                <div class="flex" :style="{ gap: `${CAL_GAP}px` }">
                  <div
                    v-for="(week, weekIndex) in calendarWeeks"
                    :key="weekIndex"
                    class="flex flex-col"
                    :style="{ gap: `${CAL_GAP}px` }"
                  >
                    <template v-for="(cell, dayIndex) in week" :key="dayIndex">
                      <button
                        v-if="cell"
                        type="button"
                        class="cal-cell"
                        :class="calendarCellClasses(cell)"
                        :style="calendarCellStyle(cell)"
                        :aria-label="calendarCellTitle(cell)"
                        :aria-pressed="cell.key === selectedDateKey"
                        :data-date="cell.key"
                        @click="selectDay(cell)"
                        @mouseenter="onCalendarCellEnter(cell, $event)"
                        @focus="onCalendarCellEnter(cell, $event)"
                        @mouseleave="onCalendarCellLeave"
                        @blur="onCalendarCellLeave"
                      />
                      <span
                        v-else
                        class="block"
                        :style="{ width: `${CAL_CELL}px`, height: `${CAL_CELL}px` }"
                      />
                    </template>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="flex shrink-0 flex-col gap-1" aria-label="Year selector">
          <button
            v-for="year in yearOptions"
            :key="year"
            type="button"
            class="w-9 cursor-pointer rounded px-1 py-1 text-right text-xs"
            :class="year === selectedYear
              ? 'bg-teal-600 font-medium text-white'
              : 'text-gray-600 hover:bg-gray-500/10 dark:text-gray-300'"
            :aria-pressed="year === selectedYear"
            @click="setYear(year)"
          >
            {{ year }}
          </button>
        </div>
      </div>

      <div
        v-if="calendarHover"
        class="pointer-events-none absolute z-30 w-40 rounded bg-gray-900/95 px-2 py-1 text-[11px] text-white shadow-lg"
        :style="{ left: `${calendarHover.x}px`, top: `${calendarHover.y + 12}px`, transform: 'translateX(-50%)' }"
      >
        <div class="font-medium">
          {{ formatDateLong(calendarHover.cell.key) }}
        </div>
        <div>Clips: {{ calendarHover.date?.clipCount ?? 0 }}</div>
        <div>Duration: {{ formatDuration(calendarHover.date?.durationMs ?? 0) }}</div>
        <div>Max video: {{ typeof calendarHover.date?.maxVideo === 'number' ? `${calendarHover.date.maxVideo.toFixed(1)}%` : 'no data' }}</div>
      </div>
    </section>

    <section class="border border-gray-200 rounded p-3 dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <span class="text-sm font-medium">Video + Audio · {{ formatDateLong(selectedDateKey) }}</span>
        <span class="text-[10px] text-gray-500 dark:text-gray-400">Selected day, 00:00–24:00</span>
      </div>

      <div class="mt-3 flex flex-wrap items-start gap-4">
        <div ref="verticalWrapEl" class="relative">
          <div class="mb-1 flex text-[10px] text-gray-500 dark:text-gray-400" :style="{ width: `${V_WIDTH}px` }">
            <span class="text-center" :style="{ width: `${V_LANE_WIDTH}px` }">Video</span>
            <span :style="{ width: `${V_GAP}px` }" />
            <span class="text-center" :style="{ width: `${V_LANE_WIDTH}px` }">Audio</span>
          </div>
          <div class="flex items-start gap-2">
            <canvas
              ref="verticalCanvasEl"
              class="block cursor-crosshair rounded-sm"
              :style="{ width: `${V_WIDTH}px`, height: `${V_HEIGHT}px` }"
              aria-label="Selected day video and audio activity"
              @mousemove="onVerticalMove"
              @mouseleave="verticalHover.visible = false"
            />
            <div class="relative w-10 shrink-0" :style="{ height: `${V_HEIGHT}px` }">
              <span
                v-for="tick in calendarTick"
                :key="tick.label"
                class="absolute left-0 text-[10px] text-gray-500 leading-none font-mono dark:text-gray-400"
                :style="{ top: `${tick.pct}%`, transform: tick.pct === 100 ? 'translateY(-100%)' : tick.pct === 0 ? 'none' : 'translateY(-50%)' }"
              >{{ tick.label }}</span>
            </div>
          </div>

          <div
            v-if="verticalHover.visible"
            class="pointer-events-none absolute z-30 w-44 rounded bg-gray-900/95 px-2 py-1 text-[11px] text-white shadow-lg"
            :style="{ left: `${Math.max(100, verticalHover.x)}px`, top: `${verticalHover.y}px`, transform: 'translate(8px, -50%)' }"
          >
            <div class="font-mono">
              {{ verticalHover.time }}
            </div>
            <div class="whitespace-nowrap">
              Video: {{ verticalHover.videoText }}
            </div>
            <div class="whitespace-nowrap">
              Audio: {{ verticalHover.audioText }}
            </div>
          </div>
        </div>

        <dl class="min-w-0 flex-1 text-gray-600 space-y-1 dark:text-gray-300">
          <div class="flex items-baseline justify-between gap-2">
            <dt>Clips</dt>
            <dd class="font-mono">
              {{ selectedDayClipCount }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <dt>Clip duration</dt>
            <dd class="font-mono">
              {{ formatDuration(selectedDayClipDuration) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <dt>Max video activity</dt>
            <dd class="font-mono">
              {{ selectedDayMaxVideo !== null ? `${selectedDayMaxVideo.toFixed(1)}%` : '—' }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <dt>Max audio level</dt>
            <dd class="font-mono">
              {{ selectedDayMaxAudio !== null ? `${selectedDayMaxAudio.toFixed(1)}%` : '—' }}
            </dd>
          </div>
        </dl>
      </div>
    </section>

    <section class="border border-gray-200 rounded p-3 dark:border-gray-700">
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
          <span class="absolute top-5 h-2 w-2 rounded-full bg-teal-500 -left-[21px]" />
          <div class="flex gap-3">
            <button
              type="button"
              class="h-14 w-24 shrink-0 cursor-pointer overflow-hidden border border-gray-200 rounded bg-gray-500/10 dark:border-gray-700"
              :title="hasThumb(event) ? 'Play clip' : (event.status === 'recording' ? 'Recording…' : 'No preview')"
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
            </button>
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-baseline justify-between gap-2">
                <span class="font-medium">{{ event.type === 'video' ? 'Video clip' : event.type }}</span>
                <span class="text-gray-500 font-mono dark:text-gray-400">{{ formatTime(event.startedAt) }}</span>
              </div>
              <div class="mt-0.5 text-gray-500 dark:text-gray-400">
                {{ formatDuration(event.durationMs) }} · {{ event.sourceLabel }}
                <span v-if="event.status === 'recording'"> · recording…</span>
              </div>
            </div>
          </div>
        </li>
      </ol>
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
        <div class="max-w-3xl w-full overflow-hidden border border-gray-300 rounded-lg bg-white shadow-xl dark:border-gray-700 dark:bg-gray-900">
          <div class="flex items-center justify-between gap-3 border-b border-gray-200 px-3 py-2 text-xs dark:border-gray-700">
            <span class="font-mono">{{ eventRangeText }}</span>
            <button
              type="button"
              class="h-6 w-6 inline-flex shrink-0 cursor-pointer items-center justify-center rounded text-gray-500 hover:bg-gray-500/10 dark:text-gray-400"
              aria-label="Close"
              title="Close"
              @click="closeEventModal"
            >
              ✕
            </button>
          </div>
          <video
            :key="selectedEvent.clipId"
            :src="selectedEventUrl"
            controls
            class="block max-h-[75vh] w-full bg-black"
          />
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.cal-cell {
  width: 8px;
  height: 8px;
  padding: 0;
  border: 0;
  border-radius: 2px;
  background-color: rgba(148, 163, 184, 0.16);
  cursor: pointer;
}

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
  outline: 2px solid #14b8a6;
  outline-offset: 1px;
}

.cal-cell-today {
  box-shadow: inset 0 0 0 1px #f59e0b;
}

.cal-cell-dim {
  opacity: 0.35;
}

.cal-cell:focus-visible {
  outline: 2px solid #14b8a6;
  outline-offset: 1px;
}
</style>
