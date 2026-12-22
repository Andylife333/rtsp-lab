let syncTimer: ReturnType<typeof setTimeout> | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
let lastSent = ''

/**
 * Keeps the relay's background activity monitors in sync with the stream list
 * from localStorage (sources only — sensitivity is applied on the client).
 */
export function useMonitorSync() {
  const store = useStorageStore()

  async function syncNow() {
    if (typeof window === 'undefined')
      return
    const sources = [...new Set(store.data.streams.map(s => s.source.trim()).filter(Boolean))]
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

  const sourcesKey = computed(() => store.data.streams.map(s => s.source.trim()).join('\n'))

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
