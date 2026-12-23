<script setup lang="ts">
defineOptions({
  name: 'StatsPage',
})

interface StatsResponse {
  disk: { totalBytes: number, freeBytes: number, usedBytes: number } | null
  database: {
    bytes: number
    rows: { activity: number, sources: number, clips: number }
  }
  clips: {
    count: number
    sizeBytes: number
    recording: number
    oldestAt: number | null
    newestAt: number | null
  }
  limits: {
    retentionDays: number
    storageLimitGb: number
    threshold: number
    releaseThreshold: number
  }
}

const stats = ref<StatsResponse | null>(null)
const error = ref('')
const loading = ref(false)
let pollTimer: ReturnType<typeof setInterval> | null = null

useHead({
  title: 'Stats — rtsp-lab',
})

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0)
    return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / (1024 ** exponent)
  const digits = exponent === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2
  return `${value.toFixed(digits)} ${units[exponent]}`
}

function formatCount(value: number) {
  return new Intl.NumberFormat('en-US').format(value)
}

function formatDate(ms: number | null) {
  if (!ms)
    return '—'
  return new Date(ms).toLocaleString()
}

const diskUsedPercent = computed(() => {
  const disk = stats.value?.disk
  if (!disk || disk.totalBytes <= 0)
    return 0
  return Math.min(100, Math.max(0, (disk.usedBytes / disk.totalBytes) * 100))
})

const clipLimitBytes = computed(() => (stats.value?.limits.storageLimitGb ?? 0) * 1024 ** 3)
const clipUsedPercent = computed(() => {
  if (clipLimitBytes.value <= 0)
    return 0
  return Math.min(100, Math.max(0, ((stats.value?.clips.sizeBytes ?? 0) / clipLimitBytes.value) * 100))
})

async function loadStats() {
  loading.value = true
  try {
    const res = await fetch('/api/stats', { cache: 'no-store' })
    if (!res.ok)
      throw new Error(`HTTP ${res.status}`)
    stats.value = await res.json()
    error.value = ''
  }
  catch (e) {
    error.value = e instanceof Error ? e.message : 'Request failed'
  }
  finally {
    loading.value = false
  }
}

onMounted(() => {
  loadStats()
  pollTimer = setInterval(loadStats, 5000)
})

onBeforeUnmount(() => {
  if (pollTimer)
    clearInterval(pollTimer)
})
</script>

<template>
  <div class="mx-auto max-w-2xl p-6 text-sm">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h1 class="text-lg font-medium">
        Stats
      </h1>
      <button
        type="button"
        class="cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        :disabled="loading"
        @click="loadStats"
      >
        {{ loading ? 'Refreshing…' : 'Refresh' }}
      </button>
    </div>

    <p class="mt-1 text-gray-500 dark:text-gray-400">
      Local storage on the server: host filesystem disk space, SQLite database data and recorded clips.
    </p>

    <p v-if="error" class="mt-4 rounded bg-red-500/10 px-3 py-2 text-red-600 dark:text-red-400">
      Failed to load stats: {{ error }}
    </p>

    <template v-if="stats">
      <section class="mt-4 border border-gray-200 rounded p-4 dark:border-gray-700">
        <h2 class="font-medium">
          Disk (host filesystem)
        </h2>
        <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
          Free/used/total space of the filesystem where the data volume lives. It covers the whole host disk
          (OS, Docker images/containers and other data), not only rtsp-lab.
        </p>
        <dl class="mt-3 space-y-1">
          <div class="flex items-baseline justify-between gap-2">
            <dt class="text-gray-600 dark:text-gray-300">
              Free
            </dt>
            <dd class="font-mono">
              {{ stats.disk ? formatBytes(stats.disk.freeBytes) : '—' }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <dt class="text-gray-600 dark:text-gray-300">
              Used
            </dt>
            <dd class="font-mono">
              {{ stats.disk ? formatBytes(stats.disk.usedBytes) : '—' }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <dt class="text-gray-600 dark:text-gray-300">
              Total
            </dt>
            <dd class="font-mono">
              {{ stats.disk ? formatBytes(stats.disk.totalBytes) : '—' }}
            </dd>
          </div>
        </dl>
        <div v-if="stats.disk" class="mt-3 h-2 overflow-hidden rounded-full bg-gray-500/15">
          <div class="h-full rounded-full bg-teal-500" :style="{ width: `${diskUsedPercent}%` }" />
        </div>
        <p v-if="stats.disk" class="mt-1 text-right text-xs text-gray-500 dark:text-gray-400">
          {{ diskUsedPercent.toFixed(1) }}% used
        </p>
      </section>

      <section class="mt-4 border border-gray-200 rounded p-4 dark:border-gray-700">
        <h2 class="font-medium">
          Database data
        </h2>
        <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
          SQLite database files (activity.db, WAL and shared memory) and row counts
        </p>
        <dl class="mt-3 space-y-1">
          <div class="flex items-baseline justify-between gap-2">
            <dt class="text-gray-600 dark:text-gray-300">
              Database size
            </dt>
            <dd class="font-mono">
              {{ formatBytes(stats.database.bytes) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <dt class="text-gray-600 dark:text-gray-300">
              Activity points
            </dt>
            <dd class="font-mono">
              {{ formatCount(stats.database.rows.activity) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <dt class="text-gray-600 dark:text-gray-300">
              Sources
            </dt>
            <dd class="font-mono">
              {{ formatCount(stats.database.rows.sources) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <dt class="text-gray-600 dark:text-gray-300">
              Clip records
            </dt>
            <dd class="font-mono">
              {{ formatCount(stats.database.rows.clips) }}
            </dd>
          </div>
        </dl>
      </section>

      <section class="mt-4 border border-gray-200 rounded p-4 dark:border-gray-700">
        <h2 class="font-medium">
          Clips
        </h2>
        <dl class="mt-3 space-y-1">
          <div class="flex items-baseline justify-between gap-2">
            <dt class="text-gray-600 dark:text-gray-300">
              Files
            </dt>
            <dd class="font-mono">
              {{ formatCount(stats.clips.count) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <dt class="text-gray-600 dark:text-gray-300">
              Recording now
            </dt>
            <dd class="font-mono">
              {{ formatCount(stats.clips.recording) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <dt class="text-gray-600 dark:text-gray-300">
              Size
            </dt>
            <dd class="font-mono">
              {{ formatBytes(stats.clips.sizeBytes) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <dt class="text-gray-600 dark:text-gray-300">
              Oldest clip
            </dt>
            <dd class="font-mono">
              {{ formatDate(stats.clips.oldestAt) }}
            </dd>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <dt class="text-gray-600 dark:text-gray-300">
              Newest clip
            </dt>
            <dd class="font-mono">
              {{ formatDate(stats.clips.newestAt) }}
            </dd>
          </div>
        </dl>
        <div class="mt-3 h-2 overflow-hidden rounded-full bg-gray-500/15">
          <div class="h-full rounded-full bg-amber-500" :style="{ width: `${clipUsedPercent}%` }" />
        </div>
        <div class="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500 dark:text-gray-400">
          <span>
            {{ formatBytes(stats.clips.sizeBytes) }} of {{ stats.limits.storageLimitGb }} GB limit
          </span>
          <span>
            kept {{ stats.limits.retentionDays }} days
          </span>
        </div>
        <p class="mt-3 text-xs text-gray-500 dark:text-gray-400">
          Recording: video ≥ {{ stats.limits.threshold }}%, stop below {{ stats.limits.releaseThreshold }}% with hold settings from Options.
        </p>
      </section>
    </template>
  </div>
</template>

<route lang="yaml">
name: Stats
</route>
