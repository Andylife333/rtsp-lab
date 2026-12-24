import { parseStorage } from '~/stores/storage'

/**
 * Keeps the app config (streams + sensitivity + sound threshold) in sync with the
 * server-side config storage (SQLite): on load the server config wins (a fresh
 * browser gets the saved streams), local changes are pushed with a short debounce.
 */
export function useConfigSync() {
  const store = useStorageStore()

  let stopped = false
  let watchStop: (() => void) | null = null
  let syncTimer: ReturnType<typeof setTimeout> | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let initialized = false
  let lastSent = ''
  let applyingRemote = false

  function serialize() {
    return JSON.stringify({
      streams: store.data.streams.map(s => ({
        title: s.title,
        source: s.source,
        quality: s.quality,
        audio: s.audio,
        crop: s.crop ? { ...s.crop } : null,
      })),
      sensitivity: store.data.sensitivity,
      soundThreshold: store.data.soundThreshold,
      clipThreshold: store.data.clipThreshold,
      clipReleaseThreshold: store.data.clipReleaseThreshold,
      clipHoldSec: store.data.clipHoldSec,
      clipMinSec: store.data.clipMinSec,
      clipPreRollSec: store.data.clipPreRollSec,
      clipRetentionDays: store.data.clipRetentionDays,
      clipStorageLimitGb: store.data.clipStorageLimitGb,
      endpoints: store.data.endpoints.map(endpoint => ({ ...endpoint })),
      senderMail: { ...store.data.senderMail },
    })
  }

  async function pushConfig(force = false) {
    if (typeof window === 'undefined' || stopped)
      return
    const body = serialize()
    if (!force && body === lastSent)
      return
    try {
      const res = await fetch('/api/config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body,
      })
      if (!res.ok)
        throw new Error(`HTTP ${res.status}`)
      lastSent = body
      initialized = true
    }
    catch {
      if (!retryTimer && !stopped) {
        retryTimer = setTimeout(() => {
          retryTimer = null
          pushConfig()
        }, 5000)
      }
    }
  }

  async function loadFromServer() {
    try {
      const res = await fetch('/api/config')
      if (!res.ok)
        throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      if (stopped)
        return
      if (data?.config) {
        const parsed = parseStorage(data.config)
        if (parsed.data) {
          applyingRemote = true
          store.setData(parsed.data)
          lastSent = serialize()
          applyingRemote = false
        }
        initialized = true
      }
      else if (store.hasLocalData || store.data.streams.length > 0) {
        await pushConfig(true)
      }
      else {
        lastSent = serialize()
      }
      initialized = true
    }
    catch {
      if (!retryTimer && !stopped) {
        retryTimer = setTimeout(() => {
          retryTimer = null
          loadFromServer()
        }, 5000)
      }
    }
  }

  function schedule(delay = 300) {
    if (typeof window === 'undefined' || stopped)
      return
    if (syncTimer)
      clearTimeout(syncTimer)
    syncTimer = setTimeout(() => {
      syncTimer = null
      if (initialized)
        pushConfig()
    }, delay)
  }

  const configKey = computed(() => serialize())

  function onOnline() {
    if (initialized)
      pushConfig()
  }

  onMounted(() => {
    store.hydrate()
    watchStop = watch(configKey, () => {
      if (!applyingRemote && initialized)
        schedule()
    })
    loadFromServer()
    window.addEventListener('online', onOnline)
  })

  onBeforeUnmount(() => {
    stopped = true
    watchStop?.()
    if (syncTimer)
      clearTimeout(syncTimer)
    if (retryTimer)
      clearTimeout(retryTimer)
    syncTimer = null
    retryTimer = null
    window.removeEventListener('online', onOnline)
  })
}
