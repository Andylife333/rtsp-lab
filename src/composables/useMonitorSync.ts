let syncTimer: ReturnType<typeof setTimeout> | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
let lastSent = ''

function monitorEntries(streams: Array<{ source: string, audio: string }>) {
  const bySource = new Map<string, boolean>()
  for (const stream of streams) {
    const source = stream.source.trim()
    if (!source)
      continue
    const audio = stream.audio !== 'off'
    bySource.set(source, (bySource.get(source) ?? false) || audio)
  }
  return [...bySource.entries()].map(([source, audio]) => ({ source, audio }))
}

/**
 * Keeps the relay's background activity monitors in sync with the stream list
 * from localStorage: sources plus whether audio analysis is enabled for each source
 * (sensitivity/thresholds are applied on the client).
 */
export function useMonitorSync() {
  const store = useStorageStore()

  async function syncNow() {
    if (typeof window === 'undefined')
      return
    const sources = monitorEntries(store.data.streams)
    // A fresh browser without local config must not wipe monitors saved on the server
    if (!store.hasLocalData && sources.length === 0 && !lastSent)
      return
    const payload = JSON.stringify({ sources })
    if (payload === lastSent)
      return
    try {
      const res = await fetch('/api/monitor/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      })
      if (!res.ok)
        throw new Error(`HTTP ${res.status}`)
      lastSent = payload
    }
    catch {
      lastSent = ''
      if (!retryTimer) {
        retryTimer = setTimeout(() => {
          retryTimer = null
          schedule(0)
        }, 5000)
      }
    }
  }

  function schedule(delay = 300) {
    if (typeof window === 'undefined')
      return
    if (syncTimer)
      clearTimeout(syncTimer)
    syncTimer = setTimeout(() => {
      syncTimer = null
      syncNow()
    }, delay)
  }

  const sourcesKey = computed(() =>
    store.data.streams.map(s => `${s.source.trim()}\u0000${s.audio === 'off' ? 'off' : 'on'}`).join('\u0001'),
  )

  watch(sourcesKey, () => schedule())

  onMounted(() => {
    store.hydrate()
    schedule(0)
    window.addEventListener('online', syncNow)
  })

  onBeforeUnmount(() => {
    if (syncTimer) {
      clearTimeout(syncTimer)
      syncTimer = null
    }
    if (retryTimer) {
      clearTimeout(retryTimer)
      retryTimer = null
    }
    window.removeEventListener('online', syncNow)
  })
}
