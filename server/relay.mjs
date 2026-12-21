// RTSP → HLS relay на ffmpeg.
// Используется и в dev/preview-сервере Vite (как middleware), и в standalone server/index.mjs.
import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg'
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe'
const RTSP_TRANSPORT = process.env.RTSP_TRANSPORT || 'tcp'
const START_TIMEOUT_MS = Number(process.env.STREAM_START_TIMEOUT_MS) || 30_000
const PROBE_TIMEOUT_MS = Number(process.env.STREAM_PROBE_TIMEOUT_MS) || 15_000
const IDLE_TIMEOUT_MS = Number(process.env.STREAM_IDLE_TIMEOUT_MS) || 60_000
const MAX_STREAMS = Number(process.env.MAX_STREAMS) || 6
const HLS_TIME = 1
const HLS_LIST_SIZE = 6
const BASE_DIR = path.join(tmpdir(), 'rtsp-lab-streams')
const DEFAULT_MAX_WIDTH = 1280
const DEFAULT_AUDIO_BITRATE = '64k'

// Профили качества: влияют на перекодируемые потоки (битрейт видео/аудио и ширина кадра).
// H.264-видео по-прежнему идёт копией (без перекодирования), качество на него не влияет.
const QUALITY_PROFILES = {
  low: { maxWidth: 640, videoBitrate: 400_000, maxrate: 480_000, bufsize: 800_000, audioBitrate: '48k' },
  middle: { maxWidth: 960, videoBitrate: 1_000_000, maxrate: 1_200_000, bufsize: 2_000_000, audioBitrate: '64k' },
  high: { maxWidth: 1280, videoBitrate: 2_000_000, maxrate: 2_400_000, bufsize: 4_000_000, audioBitrate: '96k' },
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

/** @type {Map<string, any>} */
const streams = new Map()

class RelayError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function sanitize(text) {
  return String(text || '')
    .replace(/rtsps?:\/\/\S+/gi, 'rtsp://…')
    .replace(/\s+/g, ' ')
    .trim()
}

function lastError(stderr) {
  return stderr.slice(-4).map(sanitize).filter(Boolean).join(' | ').slice(0, 500)
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function toPositiveNumber(value) {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : null
}

function resolveQuality(rawQuality) {
  const requested = typeof rawQuality === 'string' ? rawQuality.trim().toLowerCase() : ''
  const profile = requested && Object.hasOwn(QUALITY_PROFILES, requested) ? QUALITY_PROFILES[requested] : null
  return { requested: requested || null, name: profile ? requested : null, profile }
}

// audio: 'on' (по умолчанию) или 'off' — при 'off' звуковая дорожка в HLS не включается
function resolveAudio(rawAudio) {
  if (rawAudio === false || rawAudio === 0)
    return false
  const value = typeof rawAudio === 'string' ? rawAudio.trim().toLowerCase() : ''
  return value !== 'off' && value !== 'false' && value !== '0'
}

// Размер кадра после scale='min(maxWidth,iw)':-2
function scaledSize(width, height, maxWidth) {
  if (!width || !height)
    return null
  if (width <= maxWidth)
    return { width, height }
  const w = maxWidth
  const h = Math.max(2, Math.round((height * w) / width / 2) * 2)
  return { width: w, height: h }
}

function parseFraction(value) {
  const m = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(String(value || ''))
  if (!m)
    return null
  const num = Number(m[1])
  const den = Number(m[2])
  return den > 0 && num > 0 ? Math.round((num / den) * 100) / 100 : null
}

function killQuietly(proc) {
  if (!proc)
    return
  try {
    proc.kill()
  }
  catch {}
}

function endQuietly(res) {
  try {
    res.end()
  }
  catch {}
}

function parseRtspUrl(value) {
  if (typeof value !== 'string')
    throw new RelayError(400, 'Укажите ссылку на RTSP-поток')
  const url = value.trim()
  if (!url || url.length > 2048)
    throw new RelayError(400, 'Некорректная ссылка')
  let protocol = ''
  try {
    protocol = new URL(url).protocol.toLowerCase()
  }
  catch {
    // некоторые камеры отдают ссылки с нестандартными символами в пароле — принимаем по префиксу
    if (!/^rtsps?:\/\/\S+$/i.test(url))
      throw new RelayError(400, 'Некорректная ссылка')
    protocol = 'rtsp:'
  }
  if (protocol !== 'rtsp:' && protocol !== 'rtsps:')
    throw new RelayError(400, 'Поддерживаются только ссылки rtsp:// и rtsps://')
  return url
}

function runProbe(url) {
  return new Promise((resolve) => {
    const args = [
      '-v',
      'error',
      '-rtsp_transport',
      RTSP_TRANSPORT,
      '-timeout',
      '15000000',
      '-show_entries',
      'stream=codec_type,codec_name,profile,width,height,pix_fmt,r_frame_rate,avg_frame_rate,bit_rate,sample_rate,channels:format=format_name,format_long_name,bit_rate',
      '-of',
      'json',
      url,
    ]
    let proc
    try {
      proc = spawn(FFPROBE, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    }
    catch (err) {
      resolve({ ok: false, error: `Не удалось запустить ffprobe: ${err.message}` })
      return
    }
    let out = ''
    let err = ''
    let done = false
    let timer = null

    const finish = (result) => {
      if (done)
        return
      done = true
      clearTimeout(timer)
      if (proc.exitCode === null)
        killQuietly(proc)
      resolve(result)
    }
    timer = setTimeout(finish, PROBE_TIMEOUT_MS, { ok: false, error: 'Истекло время ожидания ответа от потока' })

    proc.stdout.on('data', chunk => (out += chunk))
    proc.stderr.on('data', (chunk) => {
      if (err.length < 8000)
        err += chunk
    })
    proc.on('error', (e) => {
      finish({ ok: false, error: e.code === 'ENOENT' ? 'ffprobe не найден: установите ffmpeg и добавьте его в PATH' : e.message })
    })
    proc.on('close', (code) => {
      if (code !== 0) {
        finish({ ok: false, error: sanitize(err) || `ffprobe завершился с кодом ${code}` })
        return
      }
      try {
        const parsed = JSON.parse(out)
        const list = parsed.streams || []
        finish({
          ok: true,
          video: list.find(s => s.codec_type === 'video') || null,
          audio: list.find(s => s.codec_type === 'audio') || null,
          format: parsed.format || null,
        })
      }
      catch {
        finish({ ok: false, error: 'Не удалось разобрать ответ ffprobe' })
      }
    })
  })
}

function buildFfmpegArgs(url, dir, probe, quality, audioEnabled) {
  const profile = quality.profile
  const args = [
    '-hide_banner',
    '-loglevel',
    'warning',
    '-nostdin',
    '-rtsp_transport',
    RTSP_TRANSPORT,
    '-timeout',
    '15000000',
    '-i',
    url,
    '-map',
    '0:v:0',
  ]

  // H.264 отдаём без перекодирования, остальные кодеки (HEVC, MPEG-4, MJPEG…) — в H.264
  if (probe.video.codec_name === 'h264') {
    args.push('-c:v', 'copy')
  }
  else {
    const maxWidth = profile?.maxWidth ?? DEFAULT_MAX_WIDTH
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-tune',
      'zerolatency',
      '-pix_fmt',
      'yuv420p',
      '-vf',
      `scale='min(${maxWidth},iw)':-2`,
    )
    if (profile) {
      args.push(
        '-b:v',
        String(profile.videoBitrate),
        '-maxrate',
        String(profile.maxrate),
        '-bufsize',
        String(profile.bufsize),
      )
    }
    args.push(
      '-force_key_frames',
      'expr:gte(t,n_forced*1)',
    )
  }

  if (probe.audio && audioEnabled) {
    args.push(
      '-map',
      '0:a:0',
      '-c:a',
      'aac',
      '-b:a',
      profile?.audioBitrate ?? DEFAULT_AUDIO_BITRATE,
      '-ac',
      '1',
      '-ar',
      '44100',
    )
  }
  else {
    args.push('-an')
  }

  args.push(
    '-f',
    'hls',
    '-hls_time',
    String(HLS_TIME),
    '-hls_list_size',
    String(HLS_LIST_SIZE),
    '-hls_flags',
    'delete_segments+omit_endlist+independent_segments',
    '-hls_segment_filename',
    path.join(dir, 'seg_%06d.ts'),
    path.join(dir, 'index.m3u8'),
  )
  return args
}

function streamInfo(stream) {
  return {
    ...stream.info,
    status: stream.status,
    ...(stream.status === 'error' ? { error: stream.error } : {}),
  }
}

// Оценка битрейта HLS по размерам сегментов из текущего плейлиста
async function readHlsStats(stream) {
  const empty = { bitrate: null, segments: 0, bufferedSeconds: 0 }
  try {
    const text = await readFile(path.join(stream.dir, 'index.m3u8'), 'utf8')
    const lines = text.split(/\r?\n/)
    let bytes = 0
    let duration = 0
    let segments = 0
    for (let i = 0; i < lines.length; i++) {
      const m = /^#EXTINF:([\d.]+)/.exec(lines[i])
      if (!m)
        continue
      const name = (lines[i + 1] || '').trim()
      if (!/^seg_\d+\.ts$/.test(name))
        continue
      try {
        const info = await stat(path.join(stream.dir, name))
        bytes += info.size
        duration += Number(m[1])
        segments += 1
      }
      catch {}
    }
    if (!segments || duration <= 0)
      return empty
    return {
      bitrate: Math.round((bytes * 8) / duration),
      segments,
      bufferedSeconds: Math.round(duration * 10) / 10,
    }
  }
  catch {
    return empty
  }
}

async function waitForPlaylist(stream) {
  const playlistPath = path.join(stream.dir, 'index.m3u8')
  const deadline = Date.now() + START_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (stream.exited)
      throw new RelayError(422, stream.error || 'ffmpeg завершился до начала воспроизведения')
    try {
      const text = await readFile(playlistPath, 'utf8')
      const segments = [...text.matchAll(/^(seg_[\w-]+\.ts)\s*$/gm)].map(m => m[1])
      const last = segments.at(-1)
      if (last) {
        await stat(path.join(stream.dir, last))
        return
      }
    }
    catch {}
    await delay(150)
  }
  throw new RelayError(504, lastError(stream.stderr) || 'Поток не начал воспроизводиться за отведённое время')
}

async function startStream(rawUrl, rawQuality, rawAudio) {
  const url = parseRtspUrl(rawUrl)
  const quality = resolveQuality(rawQuality)

  if (streams.size >= MAX_STREAMS)
    throw new RelayError(429, 'Достигнут лимит одновременных потоков')

  const id = randomBytes(8).toString('hex')
  const dir = path.join(BASE_DIR, id)
  await mkdir(dir, { recursive: true })

  const probe = await runProbe(url)
  if (!probe.ok) {
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {})
    throw new RelayError(422, probe.error || 'Не удалось подключиться к потоку')
  }
  if (!probe.video) {
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {})
    throw new RelayError(422, 'В потоке не найдено видеодорожки')
  }

  const transcoded = probe.video.codec_name !== 'h264'
  const audioEnabled = resolveAudio(rawAudio)
  const activeProfile = transcoded ? quality.profile : null
  const outputSize = transcoded
    ? scaledSize(probe.video.width, probe.video.height, activeProfile?.maxWidth ?? DEFAULT_MAX_WIDTH)
    : null

  const stream = {
    id,
    url,
    dir,
    status: 'starting',
    error: null,
    exited: false,
    stopping: false,
    proc: null,
    stderr: [],
    createdAt: Date.now(),
    lastAccess: Date.now(),
    idleTimer: null,
    info: {
      id,
      hlsUrl: `/hls/${id}/index.m3u8`,
      transport: RTSP_TRANSPORT,
      quality: {
        requested: quality.requested,
        applied: Boolean(activeProfile),
        profile: activeProfile
          ? {
              name: quality.name,
              maxWidth: activeProfile.maxWidth,
              videoBitrate: activeProfile.videoBitrate,
              audioBitrate: activeProfile.audioBitrate,
            }
          : null,
      },
      video: {
        codec: probe.video.codec_name,
        profile: probe.video.profile ?? null,
        transcoded,
        width: probe.video.width ?? null,
        height: probe.video.height ?? null,
        fps: parseFraction(probe.video.avg_frame_rate) ?? parseFraction(probe.video.r_frame_rate),
        output: outputSize,
      },
      audio: probe.audio
        ? {
            codec: probe.audio.codec_name,
            sampleRate: toPositiveNumber(probe.audio.sample_rate),
            channels: toPositiveNumber(probe.audio.channels),
            enabled: audioEnabled,
          }
        : null,
      format: {
        name: probe.format?.format_name ?? null,
        longName: probe.format?.format_long_name ?? null,
        bitrate: toPositiveNumber(probe.format?.bit_rate),
      },
    },
  }
  streams.set(id, stream)

  let proc
  try {
    proc = spawn(FFMPEG, buildFfmpegArgs(url, dir, probe, quality, audioEnabled), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
  }
  catch (err) {
    streams.delete(id)
    await rm(dir, { recursive: true, force: true }).catch(() => {})
    throw new RelayError(500, `Не удалось запустить ffmpeg: ${err.message}`)
  }
  stream.proc = proc

  let stderrBuf = ''
  proc.stderr.on('data', (chunk) => {
    stderrBuf += chunk.toString()
    const lines = stderrBuf.split(/\r?\n/)
    stderrBuf = lines.pop() ?? ''
    for (const line of lines) {
      const t = line.trim()
      if (t) {
        stream.stderr.push(t)
        if (stream.stderr.length > 20)
          stream.stderr.shift()
      }
    }
  })
  proc.on('error', (e) => {
    stream.exited = true
    stream.error = e.code === 'ENOENT' ? 'ffmpeg не найден: установите ffmpeg и добавьте его в PATH' : e.message
  })
  proc.on('close', (code, signal) => {
    stream.exited = true
    if (stderrBuf.trim())
      stream.stderr.push(stderrBuf.trim())
    if (stream.stopping)
      return
    stream.status = 'error'
    stream.error = stream.error || lastError(stream.stderr) || `ffmpeg завершился (код ${code ?? signal})`
  })

  const checkEvery = Math.max(1000, Math.min(10_000, Math.floor(IDLE_TIMEOUT_MS / 2)))
  stream.idleTimer = setInterval(() => {
    // 'starting' ждёт своего таймаута запуска; 'running' и 'error' (ffmpeg упал) убираются по простою
    if (stream.status === 'starting')
      return
    if (Date.now() - stream.lastAccess > IDLE_TIMEOUT_MS)
      stopStream(id).catch(() => {})
  }, checkEvery)
  stream.idleTimer.unref?.()

  try {
    await waitForPlaylist(stream)
    if (stream.exited)
      throw new RelayError(422, stream.error || 'Поток завершился сразу после запуска')
  }
  catch (err) {
    await stopStream(id)
    throw err
  }
  stream.status = 'running'
  stream.lastAccess = Date.now()
  return { ...streamInfo(stream), stats: await readHlsStats(stream) }
}

async function stopStream(id) {
  const stream = streams.get(id)
  if (!stream)
    return false
  streams.delete(id)
  stream.stopping = true
  if (stream.idleTimer)
    clearInterval(stream.idleTimer)
  const proc = stream.proc
  if (proc && !stream.exited && proc.exitCode === null)
    killQuietly(proc)
  await rm(stream.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  return true
}

export async function stopAllStreams() {
  await Promise.all([...streams.keys()].map(id => stopStream(id)))
}

export function killAllStreamsSync() {
  for (const stream of streams.values()) {
    stream.stopping = true
    if (stream.idleTimer)
      clearInterval(stream.idleTimer)
    killQuietly(stream.proc)
  }
  streams.clear()
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...CORS_HEADERS,
  })
  res.end(body)
}

function sendText(res, status, text) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    ...CORS_HEADERS,
  })
  res.end(text)
}

async function readJsonBody(req, limit = 16 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit)
      throw new RelayError(413, 'Слишком большой запрос')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  }
  catch {
    throw new RelayError(400, 'Некорректный JSON в теле запроса')
  }
}

/**
 * Обрабатывает /api/* и /hls/*. Возвращает true, если запрос обработан релеем.
 */
export async function handleRelayRequest(req, res) {
  const { pathname } = new URL(req.url || '/', 'http://localhost')
  if (!pathname.startsWith('/api/') && !pathname.startsWith('/hls/'))
    return false

  const method = req.method || 'GET'
  if (method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS)
    res.end()
    return true
  }

  if (pathname === '/api/health' && method === 'GET') {
    sendJson(res, 200, { ok: true, streams: streams.size })
    return true
  }

  if (pathname === '/api/streams' && method === 'POST') {
    const body = await readJsonBody(req)
    const info = await startStream(body?.url, body?.quality, body?.audio)
    sendJson(res, 200, info)
    return true
  }

  if (pathname === '/api/streams' && method === 'GET') {
    sendJson(res, 200, { streams: [...streams.values()].map(streamInfo) })
    return true
  }

  const streamMatch = pathname.match(/^\/api\/streams\/([a-f0-9]{16})$/)
  if (streamMatch && method === 'GET') {
    const stream = streams.get(streamMatch[1])
    if (!stream) {
      sendJson(res, 404, { error: 'Поток не найден' })
      return true
    }
    sendJson(res, 200, { ...streamInfo(stream), stats: await readHlsStats(stream) })
    return true
  }

  if (streamMatch && method === 'DELETE') {
    const stopped = await stopStream(streamMatch[1])
    sendJson(res, stopped ? 200 : 404, { ok: stopped })
    return true
  }

  const hlsMatch = pathname.match(/^\/hls\/([a-f0-9]{16})\/(seg_\d+\.ts|index\.m3u8)$/)
  if (hlsMatch && (method === 'GET' || method === 'HEAD')) {
    const stream = streams.get(hlsMatch[1])
    if (!stream) {
      sendText(res, 404, 'Stream not found')
      return true
    }
    stream.lastAccess = Date.now()
    const file = hlsMatch[2]
    try {
      const data = await readFile(path.join(stream.dir, file))
      res.writeHead(200, {
        'Content-Type': file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t',
        'Content-Length': data.length,
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      })
      res.end(method === 'HEAD' ? undefined : data)
    }
    catch {
      sendText(res, 404, 'Not found')
    }
    return true
  }

  sendJson(res, 404, { error: 'Не найдено' })
  return true
}

/**
 * Connect-совместимый middleware: (req, res, next).
 */
export function relayMiddleware(req, res, next) {
  handleRelayRequest(req, res)
    .then((handled) => {
      if (!handled)
        next?.()
    })
    .catch((err) => {
      if (res.headersSent) {
        endQuietly(res)
        return
      }
      if (err instanceof RelayError) {
        sendJson(res, err.status, { error: err.message })
        return
      }
      console.error('[rtsp-relay]', err)
      sendJson(res, 500, { error: 'Внутренняя ошибка релея' })
    })
}
