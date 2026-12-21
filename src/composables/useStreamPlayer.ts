import Hls from 'hls.js'

export interface StreamInfo {
  id: string
  hlsUrl: string
  status: string
  transport?: string
  quality?: {
    requested: string | null
    applied: boolean
    profile: {
      name: string
      maxWidth: number
      videoBitrate: number
      audioBitrate: string
    } | null
  }
  video: {
    codec: string
    profile?: string | null
    transcoded: boolean
    width: number | null
    height: number | null
    fps?: number | null
    output?: {
      width: number
      height: number
    } | null
  }
  audio: {
    codec: string
    sampleRate?: number | null
    channels?: number | null
    /** false — звук отключён настройкой Audio: off */
    enabled?: boolean
  } | null
  format?: {
    name: string | null
    longName: string | null
    bitrate: number | null
  }
  stats?: {
    bitrate: number | null
    segments: number
    bufferedSeconds: number
  }
  error?: string
}

/**
 * Одно активное воспроизведение RTSP-потока через релей (POST /api/streams + hls.js).
 * start() сам останавливает предыдущий поток/подключение, stop()/dispose() — завершают текущее.
 */
export function useStreamPlayer() {
  const stream = ref<StreamInfo | null>(null)
  const loading = ref(false)
  /** Идёт плавное переключение (quality/audio): старый поток ещё играет, новый уже готовится */
  const switching = ref(false)
  const error = ref('')
  const videoEl = ref<HTMLVideoElement | null>(null)

  let hls: Hls | null = null
  let requestId = 0
  let statsTimer: ReturnType<typeof setInterval> | null = null

  function stopLocalPlayer() {
    if (hls) {
      hls.destroy()
      hls = null
    }
    const video = videoEl.value
    if (video) {
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
  }

  function deleteStream(id: string) {
    fetch(`/api/streams/${id}`, { method: 'DELETE', keepalive: true }).catch(() => {})
  }

  function destroyPlayer() {
    stopLocalPlayer()
    if (stream.value) {
      const id = stream.value.id
      stream.value = null
      deleteStream(id)
    }
  }

  function stopStatsPolling() {
    if (statsTimer) {
      clearInterval(statsTimer)
      statsTimer = null
    }
  }

  function loseStream(message: string) {
    stopStatsPolling()
    destroyPlayer()
    loading.value = false
    switching.value = false
    error.value = message
  }

  function startStatsPolling(id: string) {
    stopStatsPolling()
    statsTimer = setInterval(async () => {
      if (stream.value?.id !== id)
        return
      try {
        const res = await fetch(`/api/streams/${id}`)
        if (stream.value?.id !== id)
          return
        if (res.status === 404) {
          loseStream('Поток был остановлен')
          return
        }
        const data = await res.json()
        if (data.status === 'error') {
          loseStream(data.error || 'Поток завершился')
          return
        }
        if (data.stats)
          stream.value = { ...stream.value, stats: data.stats }
      }
      catch {}
    }, 2000)
  }

  function tryPlay(video: HTMLVideoElement) {
    // браузеры разрешают автозапуск только без звука — сначала пробуем со звуком, потом mute
    const played = () => {
      switching.value = false
    }
    video.play().then(played).catch(() => {
      video.muted = true
      video.play().then(played).catch(played)
    })
  }

  async function playInVideo(info: StreamInfo) {
    await nextTick()
    const video = videoEl.value
    if (!video)
      return

    if (Hls.isSupported()) {
      const instance = new Hls({
        liveSyncDurationCount: 2,
        manifestLoadingMaxRetry: 2,
        fragLoadingMaxRetry: 6,
      })
      hls = instance
      instance.on(Hls.Events.MANIFEST_PARSED, () => tryPlay(video))
      instance.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal)
          return
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          instance.startLoad()
        }
        else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          instance.recoverMediaError()
        }
        else {
          loseStream('Ошибка воспроизведения потока')
        }
      })
      instance.loadSource(info.hlsUrl)
      instance.attachMedia(video)
    }
    else if (video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = info.hlsUrl
      video.addEventListener('loadedmetadata', () => tryPlay(video), { once: true })
    }
    else {
      loseStream('Браузер не поддерживает воспроизведение HLS')
    }
  }

  async function start(rawLink: string, quality = '', audio = 'on', seamless = false) {
    const link = (rawLink || '').trim()
    if (!link) {
      error.value = 'Укажите ссылку на RTSP-поток'
      return
    }
    if (!/^rtsps?:\/\//i.test(link)) {
      error.value = 'Ссылка должна начинаться с rtsp:// или rtsps://'
      return
    }

    const my = ++requestId
    error.value = ''
    // Плавное переключение (quality/audio): старый поток продолжает играть, пока не готов новый
    const keepCurrent = seamless && Boolean(stream.value)
    if (keepCurrent) {
      switching.value = true
    }
    else {
      stopStatsPolling()
      destroyPlayer()
      loading.value = true
    }
    try {
      const res = await fetch('/api/streams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: link, quality, audio }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok)
        throw new Error(data?.error || `Сервер вернул ошибку ${res.status}`)

      if (my !== requestId) {
        // пока подключались, пользователь запустил другой поток или новое переключение
        if (data?.id)
          deleteStream(data.id)
        return
      }

      if (keepCurrent) {
        // заменяем старый поток новым на том же <video>; switching снимется в tryPlay
        stopStatsPolling()
        destroyPlayer()
      }
      stream.value = data
      // снимаем loading до playInVideo, чтобы <video> успел отрендериться и ref был доступен
      loading.value = false
      startStatsPolling(data.id)
      await playInVideo(data)
    }
    catch (e) {
      if (my === requestId) {
        if (keepCurrent) {
          // переключиться не удалось — оставляем играть старый поток
          switching.value = false
          error.value = e instanceof Error ? e.message : 'Не удалось переключить поток'
        }
        else {
          stopStatsPolling()
          destroyPlayer()
          loading.value = false
          error.value = e instanceof Error ? e.message : 'Не удалось запустить поток'
        }
      }
    }
    finally {
      if (my === requestId)
        loading.value = false
    }
  }

  /** Остановить воспроизведение и поток на сервере; незавершённое подключение отменяется */
  function stop() {
    requestId++
    stopStatsPolling()
    loading.value = false
    switching.value = false
    destroyPlayer()
  }

  return { stream, loading, switching, error, videoEl, start, stop, dispose: stop }
}
