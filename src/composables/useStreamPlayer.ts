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
    /** false — audio is disabled by the Audio: off setting */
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
 * One active RTSP stream playback through the relay (POST /api/streams + hls.js).
 * start() stops the previous stream/connection by itself, stop()/dispose() end the current one.
 */
export function useStreamPlayer() {
  const stream = ref<StreamInfo | null>(null)
  const loading = ref(false)
  /** A seamless switch (quality/audio) is in progress: the old stream is still playing while the new one is prepared */
  const switching = ref(false)
  const error = ref('')
  const videoEl = ref<HTMLVideoElement | null>(null)

  let hls: Hls | null = null
  let requestId = 0
  let statsTimer: ReturnType<typeof setInterval> | null = null
  let pendingDelete: Promise<void> = Promise.resolve()

  function delay(ms: number) {
    return new Promise(resolve => setTimeout(resolve, ms))
  }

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

  function deleteStream(id: string): Promise<void> {
    const task = fetch(`/api/streams/${id}`, { method: 'DELETE', keepalive: true })
      .then(() => undefined)
      .catch(() => undefined)
    pendingDelete = pendingDelete.then(() => task)
    return task
  }

  function destroyPlayer(): Promise<void> {
    stopLocalPlayer()
    if (stream.value) {
      const id = stream.value.id
      stream.value = null
      return deleteStream(id)
    }
    return pendingDelete
  }

  async function requestStream(link: string, quality: string, audio: string) {
    const res = await fetch('/api/streams', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: link, quality, audio }),
    })
    const data = await res.json().catch(() => null)
    if (!res.ok)
      throw new Error(data?.error || `Server returned error ${res.status}`)
    return data as StreamInfo
  }

  function isSessionBusyError(err: unknown) {
    const message = err instanceof Error ? err.message : String(err || '')
    return /operation not permitted|session|too many|temporarily unavailable|resource temporarily unavailable/i.test(message)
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
          loseStream('Stream was stopped')
          return
        }
        const data = await res.json()
        if (data.status === 'error') {
          loseStream(data.error || 'Stream ended')
          return
        }
        if (data.stats)
          stream.value = { ...stream.value, stats: data.stats }
      }
      catch {}
    }, 2000)
  }

  function tryPlay(video: HTMLVideoElement) {
    // browsers allow autoplay only when muted — try with sound first, then mute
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
          loseStream('Stream playback error')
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
      loseStream('This browser does not support HLS playback')
    }
  }

  async function start(rawLink: string, quality = '', audio = 'on', seamless = false) {
    const link = (rawLink || '').trim()
    if (!link) {
      error.value = 'Enter an RTSP stream URL'
      return
    }
    if (!/^rtsps?:\/\//i.test(link)) {
      error.value = 'The URL must start with rtsp:// or rtsps://'
      return
    }

    const my = ++requestId
    error.value = ''
    // Seamless switch (quality/audio): the old stream keeps playing until the new one is ready
    const keepCurrent = seamless && Boolean(stream.value)
    let retained = keepCurrent
    if (keepCurrent) {
      switching.value = true
    }
    else {
      stopStatsPolling()
      loading.value = true
      // Wait until the old stream is fully stopped on the server (camera session released)
      await destroyPlayer()
      if (my !== requestId)
        return
    }
    try {
      let data: StreamInfo
      try {
        data = await requestStream(link, quality, audio)
      }
      catch (err) {
        if (retained && isSessionBusyError(err)) {
          // Camera is busy (often a limit on simultaneous RTSP sessions): free the old
          // stream on the server, give the camera a moment to release the session, retry.
          retained = false
          stopStatsPolling()
          await destroyPlayer()
          if (my !== requestId)
            return
          await delay(300)
          if (my !== requestId)
            return
          data = await requestStream(link, quality, audio)
        }
        else {
          throw err
        }
      }

      if (my !== requestId) {
        // while connecting, the user started another stream or a new switch
        if (data?.id)
          deleteStream(data.id)
        return
      }

      if (retained) {
        // replace the old stream with the new one on the same <video>; switching is cleared in tryPlay
        stopStatsPolling()
        await destroyPlayer()
      }
      stream.value = data
      // clear loading before playInVideo so <video> renders and the ref is available
      loading.value = false
      startStatsPolling(data.id)
      await playInVideo(data)
    }
    catch (e) {
      if (my === requestId) {
        if (retained) {
          // switch failed — keep the old stream playing
          switching.value = false
          error.value = e instanceof Error ? e.message : 'Failed to switch stream'
        }
        else {
          stopStatsPolling()
          await destroyPlayer()
          loading.value = false
          switching.value = false
          error.value = e instanceof Error ? e.message : 'Failed to start stream'
        }
      }
    }
    finally {
      if (my === requestId)
        loading.value = false
    }
  }

  /** Stop playback and the stream on the server; an unfinished connection is cancelled */
  function stop() {
    requestId++
    stopStatsPolling()
    loading.value = false
    switching.value = false
    void destroyPlayer()
  }

  return { stream, loading, switching, error, videoEl, start, stop, dispose: stop }
}
