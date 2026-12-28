// RTSP → HLS relay built on ffmpeg.
// Used both in the Vite dev/preview server (as middleware) and in the standalone server/index.mjs.
import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, statfs } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg'
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe'
const RTSP_TRANSPORT = process.env.RTSP_TRANSPORT || 'tcp'
const START_TIMEOUT_MS = Number(process.env.STREAM_START_TIMEOUT_MS) || 30_000
const PROBE_TIMEOUT_MS = Number(process.env.STREAM_PROBE_TIMEOUT_MS) || 15_000
const STREAM_START_ATTEMPTS = Math.max(1, Number(process.env.STREAM_START_ATTEMPTS) || 3)
const STREAM_RETRY_DELAY_MS = Number(process.env.STREAM_RETRY_DELAY_MS) || 800
const STREAM_PROBE_RELEASE_MS = Number(process.env.STREAM_PROBE_RELEASE_MS) || 200
const IDLE_TIMEOUT_MS = Number(process.env.STREAM_IDLE_TIMEOUT_MS) || 60_000
const MAX_STREAMS = Number(process.env.MAX_STREAMS) || 6
const MONITOR_MAX_STREAMS = Number(process.env.MONITOR_MAX_STREAMS) || 8
const MONITOR_RETRY_MS = Number(process.env.MONITOR_RETRY_MS) || 5_000
const HLS_TIME = 1
const HLS_LIST_SIZE = 6
const BASE_DIR = path.join(tmpdir(), 'rtsp-lab-streams')
const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data')
const ACTIVITY_DB_FILE = path.join(DATA_DIR, 'activity.db')
const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url))
const APP_ROOT = path.resolve(SERVER_DIR, '..')

function readSharedEnvFile() {
  try {
    const text = readFileSync(path.join(APP_ROOT, '.env'), 'utf8')
    const values = {}
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#') || !line.includes('='))
        continue
      const index = line.indexOf('=')
      const key = line.slice(0, index).trim()
      let value = line.slice(index + 1).trim()
      if (value.length >= 2 && value[0] === value[value.length - 1] && (value[0] === '"' || value[0] === '\''))
        value = value.slice(1, -1)
      values[key] = value
    }
    return values
  }
  catch {
    return {}
  }
}

const SHARED_ENV = readSharedEnvFile()
const RECORDINGS_DIR = path.resolve(process.env.OUTPUT_DIR || SHARED_ENV.OUTPUT_DIR || path.join(DATA_DIR, 'recordings'))
const PYTHON_BIN = process.env.PYTHON_PATH || 'python3'
const ARCHIVE_SCRIPT = process.env.ARCHIVE_SCRIPT || path.join(APP_ROOT, 'python-dvr', 'debug_archive2.py')
const CAMERA_LIST_SCRIPT = process.env.CAMERA_LIST_SCRIPT || path.join(APP_ROOT, 'python-dvr', 'list_recordings.py')
const CAMERA_LIST_TIMEOUT_MS = 60 * 1000
const CAMERA_TODAY_CACHE_TTL_MS = 5 * 60 * 1000
const CAMERA_DAY_CACHE_TTL_MS = 24 * 60 * 60 * 1000
const CAMERA_EMPTY_DAYS_LIMIT = 14
// Legacy folder with clips recorded by older versions (read/delete only; recording is disabled)
const CLIPS_DIR = path.join(DATA_DIR, 'clips')
// Legacy state file from v1.3–v1.4, imported into SQLite once and renamed
const LEGACY_MONITOR_STATE_FILE = path.join(DATA_DIR, 'monitor-state.json')
const ACTIVITY_MAX_WINDOW_MS = 60 * 60 * 1000
const ACTIVITY_RETENTION_MS = Math.max(1000, (Number(process.env.ACTIVITY_RETENTION_DAYS) || 30) * 24 * 60 * 60 * 1000)
const ACTIVITY_FLUSH_MS = 1000
const ACTIVITY_MAINTENANCE_MS = 10 * 60 * 1000
const MONITOR_WIDTH = 64
const MONITOR_HEIGHT = 36
const MONITOR_FRAME_SIZE = MONITOR_WIDTH * MONITOR_HEIGHT
const MONITOR_PIXEL_DELTA = 24
const MONITOR_AUDIO_RATE = 8000
const MONITOR_AUDIO_BYTES_PER_SECOND = MONITOR_AUDIO_RATE * 2
const MONITOR_AUDIO_FLOOR_DB = -60
const DEFAULT_SENSITIVITY = 10
const DEFAULT_SOUND_THRESHOLD = 30
const DEFAULT_CLIP_THRESHOLD = 60
const DEFAULT_CLIP_RELEASE_THRESHOLD = 40
const DEFAULT_CLIP_HOLD_SEC = 5
const DEFAULT_CLIP_MIN_SEC = 3
const DEFAULT_CLIP_PRE_ROLL_SEC = 5
const DEFAULT_CLIP_RETENTION_DAYS = 30
const DEFAULT_CLIP_STORAGE_LIMIT_GB = 30
const MAX_CLIP_HOLD_SEC = 120
const MAX_CLIP_MIN_SEC = 60
const MAX_CLIP_PRE_ROLL_SEC = 20
const MAX_CLIP_RETENTION_DAYS = 365
const MAX_CLIP_STORAGE_LIMIT_GB = 1000
const MAX_STREAM_TITLE_LENGTH = 150
const DEFAULT_SMTP_PORT = 587
const DEFAULT_MAX_WIDTH = 1280
const DEFAULT_AUDIO_BITRATE = '64k'

// Quality profiles: affect transcoded streams (video/audio bitrate and frame width).
// H.264 video is still copied (not transcoded), so quality does not affect it.
const QUALITY_PROFILES = {
  low: { maxWidth: 640, videoBitrate: 400_000, maxrate: 480_000, bufsize: 800_000, audioBitrate: '48k' },
  middle: { maxWidth: 960, videoBitrate: 1_000_000, maxrate: 1_200_000, bufsize: 2_000_000, audioBitrate: '64k' },
  high: { maxWidth: 1280, videoBitrate: 2_000_000, maxrate: 2_400_000, bufsize: 4_000_000, audioBitrate: '96k' },
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

/** @type {Map<string, any>} */
const streams = new Map()

// Background activity monitors (one lightweight ffmpeg process per configured source).
// They keep running even when no browser is open; config and history live in SQLite (DATA_DIR).
/** @type {Map<string, any>} */
const monitors = new Map()
/** @type {Array<{ source: string, audio: boolean }>} */
let monitorSourceList = []
/** @type {DatabaseSync | null} */
let db = null
/** @type {Record<string, any> | null} */
let dbStatements = null
/** @type {Map<string, { sourceId: string, ts: number, video: number | null, audio: number | null }>} */
const pendingActivity = new Map()
/** @type {Set<string>} */
const activeSourceIds = new Set()
/** Legacy clip settings (kept in config JSON for backward compatibility; recording is disabled). */
let clipSettings = {
  clipThreshold: DEFAULT_CLIP_THRESHOLD,
  clipReleaseThreshold: DEFAULT_CLIP_RELEASE_THRESHOLD,
  clipHoldSec: DEFAULT_CLIP_HOLD_SEC,
  clipMinSec: DEFAULT_CLIP_MIN_SEC,
  clipPreRollSec: DEFAULT_CLIP_PRE_ROLL_SEC,
  clipRetentionDays: DEFAULT_CLIP_RETENTION_DAYS,
  clipStorageLimitGb: DEFAULT_CLIP_STORAGE_LIMIT_GB,
}
/** @type {ReturnType<typeof setInterval> | null>} */
let activityFlushTimer = null
/** @type {ReturnType<typeof setInterval> | null>} */
let activityMaintenanceTimer = null
let monitorsStopping = false
/** @type {Promise<void>} */
let monitorReady = Promise.resolve()
/** @type {Map<string, any>} */
const archiveJobs = new Map()
/** @type {any[]} */
const archiveQueue = []
/** @type {any | null} */
let archiveActiveJob = null
/** @type {Map<string, { at: number, videos: any[] }>} */
const archiveScanCache = new Map()
const archiveScanInflight = new Map()
const ARCHIVE_SCAN_CACHE_TTL_MS = 5000
const ARCHIVE_QUEUE_LIMIT = 20
const cameraListJobs = new Map()
const computerDownloadJobs = new Map()
const cloudUploadJobs = new Map()
/** @type {Map<string, Buffer>} */
const archiveThumbnailCache = new Map()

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

// Camera/RTSP server errors that are often transient (session limit, busy camera, network hiccup)
function isRetryableRtspError(message) {
  return /operation not permitted|temporarily unavailable|resource temporarily unavailable|connection refused|connection reset|broken pipe|timed out|input\/output error|no route to host|network is unreachable/i.test(String(message || ''))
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

// audio: 'on' (default) or 'off' — with 'off' the audio track is not included in HLS
function resolveAudio(rawAudio) {
  if (rawAudio === false || rawAudio === 0)
    return false
  const value = typeof rawAudio === 'string' ? rawAudio.trim().toLowerCase() : ''
  return value !== 'off' && value !== 'false' && value !== '0'
}

// Frame size after scale='min(maxWidth,iw)':-2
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
    throw new RelayError(400, 'Enter an RTSP stream URL')
  const url = value.trim()
  if (!url || url.length > 2048)
    throw new RelayError(400, 'Invalid URL')
  let protocol = ''
  try {
    protocol = new URL(url).protocol.toLowerCase()
  }
  catch {
    // some cameras return URLs with non-standard characters in the password — accept by prefix
    if (!/^rtsps?:\/\/\S+$/i.test(url))
      throw new RelayError(400, 'Invalid URL')
    protocol = 'rtsp:'
  }
  if (protocol !== 'rtsp:' && protocol !== 'rtsps:')
    throw new RelayError(400, 'Only rtsp:// and rtsps:// URLs are supported')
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
      resolve({ ok: false, error: `Failed to start ffprobe: ${err.message}` })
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
    timer = setTimeout(finish, PROBE_TIMEOUT_MS, { ok: false, error: 'Timed out waiting for the stream' })

    proc.stdout.on('data', chunk => (out += chunk))
    proc.stderr.on('data', (chunk) => {
      if (err.length < 8000)
        err += chunk
    })
    proc.on('error', (e) => {
      finish({ ok: false, error: e.code === 'ENOENT' ? 'ffprobe not found: install ffmpeg and add it to PATH' : e.message })
    })
    proc.on('close', (code) => {
      if (code !== 0) {
        finish({ ok: false, error: sanitize(err) || `ffprobe exited with code ${code}` })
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
        finish({ ok: false, error: 'Failed to parse ffprobe output' })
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

  // H.264 is served without re-encoding; other codecs (HEVC, MPEG-4, MJPEG…) are transcoded to H.264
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

// Estimate HLS bitrate from segment sizes in the current playlist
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
      throw new RelayError(422, stream.error || 'ffmpeg exited before playback started')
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
  throw new RelayError(504, lastError(stream.stderr) || 'Stream did not start playing in time')
}

async function startStream(rawUrl, rawQuality, rawAudio) {
  const url = parseRtspUrl(rawUrl)
  const quality = resolveQuality(rawQuality)

  if (streams.size >= MAX_STREAMS)
    throw new RelayError(429, 'Maximum number of concurrent streams reached')

  const pauseHolder = randomBytes(8).toString('hex')
  await pauseMonitorForSource(url, pauseHolder)
  try {
    let attempt = 0
    while (attempt < STREAM_START_ATTEMPTS) {
      attempt++
      try {
        return await startStreamAttempt(url, quality, rawAudio, pauseHolder)
      }
      catch (err) {
        if (attempt >= STREAM_START_ATTEMPTS || !(err instanceof RelayError) || !isRetryableRtspError(err.message))
          throw err
        await delay(STREAM_RETRY_DELAY_MS * attempt)
        if (streams.size >= MAX_STREAMS)
          throw new RelayError(429, 'Maximum number of concurrent streams reached')
      }
    }
    throw new RelayError(500, 'Failed to start stream')
  }
  catch (err) {
    resumeMonitorForSource(url, pauseHolder)
    throw err
  }
}

async function startStreamAttempt(url, quality, rawAudio, pauseHolder) {
  const id = randomBytes(8).toString('hex')
  const dir = path.join(BASE_DIR, id)
  return startStreamAttemptInner(id, dir, url, quality, rawAudio, pauseHolder)
}

async function startStreamAttemptInner(id, dir, url, quality, rawAudio, pauseHolder) {
  await mkdir(dir, { recursive: true })

  const probe = await runProbe(url)
  if (!probe.ok) {
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {})
    throw new RelayError(422, probe.error || 'Failed to connect to the stream')
  }
  if (!probe.video) {
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {})
    throw new RelayError(422, 'No video track found in the stream')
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
    pauseHolder,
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

  // Let the camera release the short ffprobe RTSP session before ffmpeg connects
  if (STREAM_PROBE_RELEASE_MS > 0)
    await delay(STREAM_PROBE_RELEASE_MS)

  let proc
  try {
    proc = spawn(FFMPEG, buildFfmpegArgs(url, dir, probe, quality, audioEnabled), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
  }
  catch (err) {
    streams.delete(id)
    await rm(dir, { recursive: true, force: true }).catch(() => {})
    throw new RelayError(500, `Failed to start ffmpeg: ${err.message}`)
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
    stream.error = e.code === 'ENOENT' ? 'ffmpeg not found: install ffmpeg and add it to PATH' : e.message
  })
  proc.on('close', (code, signal) => {
    stream.exited = true
    if (stderrBuf.trim())
      stream.stderr.push(stderrBuf.trim())
    if (stream.stopping)
      return
    stream.status = 'error'
    stream.error = stream.error || lastError(stream.stderr) || `ffmpeg exited (code ${code ?? signal})`
  })

  const checkEvery = Math.max(1000, Math.min(10_000, Math.floor(IDLE_TIMEOUT_MS / 2)))
  stream.idleTimer = setInterval(() => {
    // 'starting' waits for its own start timeout; 'running' and 'error' (ffmpeg crashed) are cleaned up when idle
    if (stream.status === 'starting')
      return
    if (Date.now() - stream.lastAccess > IDLE_TIMEOUT_MS)
      stopStream(id).catch(() => {})
  }, checkEvery)
  stream.idleTimer.unref?.()

  try {
    await waitForPlaylist(stream)
    if (stream.exited)
      throw new RelayError(422, stream.error || 'Stream exited right after starting')
  }
  catch (err) {
    await stopStream(id)
    throw err
  }
  stream.status = 'running'
  stream.lastAccess = Date.now()
  return { ...streamInfo(stream), stats: await readHlsStats(stream) }
}

async function killProcessAndWait(proc, timeoutMs = 2000) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null)
    return
  await new Promise((resolve) => {
    let settled = false
    let timer
    const finish = () => {
      if (settled)
        return
      settled = true
      clearTimeout(timer)
      resolve()
    }
    timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL')
      }
      catch {}
      finish()
    }, timeoutMs)
    timer.unref?.()
    proc.once('close', finish)
    killQuietly(proc)
  })
}

async function stopStream(id) {
  const stream = streams.get(id)
  if (!stream)
    return false
  streams.delete(id)
  stream.stopping = true
  if (stream.idleTimer)
    clearInterval(stream.idleTimer)
  await killProcessAndWait(stream.proc)
  await rm(stream.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  if (stream.status !== 'starting' && stream.pauseHolder)
    resumeMonitorForSource(stream.url, stream.pauseHolder)
  return true
}

// ── Background frame-activity monitors ──────────────────────────────────

function activityKey(url) {
  return createHash('sha256').update(String(url)).digest('hex').slice(0, 16)
}

function sanitizeActivityPoints(raw) {
  const cutoff = Date.now() - ACTIVITY_RETENTION_MS
  const bySecond = new Map()
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!Array.isArray(item) || item.length < 2)
        continue
      const t = Number(item[0])
      const v = Number(item[1])
      if (!Number.isFinite(t) || !Number.isFinite(v) || t < cutoff)
        continue
      const second = Math.floor(t / 1000) * 1000
      bySecond.set(second, [second, Math.min(100, Math.max(0, Math.round(v * 100) / 100))])
    }
  }
  return [...bySecond.values()].sort((a, b) => a[0] - b[0])
}

function buildMonitorArgs(url, hasAudio, crop = null) {
  const analysisFilters = ['format=gray']
  if (crop)
    analysisFilters.push(`crop=iw*${crop.w}:ih*${crop.h}:iw*${crop.x}:ih*${crop.y}`)
  analysisFilters.push('fps=1', `scale=${MONITOR_WIDTH}:${MONITOR_HEIGHT}`)
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    '-rtsp_transport',
    RTSP_TRANSPORT,
    '-timeout',
    '15000000',
    '-fflags',
    'nobuffer',
    '-flags',
    'low_delay',
    '-analyzeduration',
    '1000000',
    '-probesize',
    '500000',
    '-i',
    url,
    '-map',
    '0:v:0',
    '-an',
    '-vf',
    analysisFilters.join(','),
    '-f',
    'rawvideo',
    '-pix_fmt',
    'gray',
    'pipe:1',
  ]
  if (hasAudio) {
    args.push(
      '-map',
      '0:a:0',
      '-vn',
      '-ac',
      '1',
      '-ar',
      String(MONITOR_AUDIO_RATE),
      '-c:a',
      'pcm_s16le',
      '-f',
      's16le',
      'pipe:3',
    )
  }
  return args
}

function monitorActivityPercent(prev, cur) {
  let changed = 0
  for (let i = 0; i < MONITOR_FRAME_SIZE; i++) {
    if (Math.abs(cur[i] - prev[i]) > MONITOR_PIXEL_DELTA)
      changed++
  }
  return Math.round((changed / MONITOR_FRAME_SIZE) * 10000) / 100
}

function queueActivityPoint(sourceId, kind, score) {
  if (!activeSourceIds.has(sourceId))
    return
  const monitor = monitors.get(sourceId)
  if (!monitor || monitor.userStopped || monitor.paused)
    return
  const ts = Math.floor(Date.now() / 1000) * 1000
  const key = `${sourceId}|${ts}`
  let row = pendingActivity.get(key)
  if (!row) {
    row = { sourceId, ts, video: null, audio: null }
    pendingActivity.set(key, row)
  }
  row[kind] = row[kind] === null ? score : Math.max(row[kind], score)
}

function addMonitorPoint(monitor, score) {
  queueActivityPoint(monitor.key, 'video', score)
}

function addMonitorAudioPoint(monitor, score) {
  queueActivityPoint(monitor.key, 'audio', score)
}

function monitorAudioPercent(block) {
  const samples = MONITOR_AUDIO_RATE
  let sum = 0
  for (let i = 0; i < samples; i++) {
    const sample = block.readInt16LE(i * 2)
    sum += sample * sample
  }
  const rms = Math.sqrt(sum / samples)
  const dbfs = rms > 0 ? 20 * Math.log10(rms / 32768) : MONITOR_AUDIO_FLOOR_DB
  const percent = ((dbfs - MONITOR_AUDIO_FLOOR_DB) / -MONITOR_AUDIO_FLOOR_DB) * 100
  return Math.round(Math.min(100, Math.max(0, percent)) * 100) / 100
}

function onMonitorData(monitor, chunk) {
  monitor.buf = monitor.buf.length ? Buffer.concat([monitor.buf, chunk]) : chunk
  while (monitor.buf.length >= MONITOR_FRAME_SIZE) {
    const frame = Buffer.from(monitor.buf.subarray(0, MONITOR_FRAME_SIZE))
    monitor.buf = monitor.buf.length === MONITOR_FRAME_SIZE ? Buffer.alloc(0) : Buffer.from(monitor.buf.subarray(MONITOR_FRAME_SIZE))
    monitor.status = 'running'
    monitor.error = null
    if (!monitor.prevFrame) {
      monitor.prevFrame = frame
      continue
    }
    const score = monitorActivityPercent(monitor.prevFrame, frame)
    monitor.prevFrame = frame
    addMonitorPoint(monitor, score)
  }
}

async function pauseMonitorForSource(url, holder) {
  await monitorReady
  const monitor = monitors.get(activityKey(url))
  if (!monitor)
    return
  if (!monitor.pausedBy)
    monitor.pausedBy = new Set()
  const wasPaused = monitor.pausedBy.size > 0
  monitor.pausedBy.add(holder)
  if (wasPaused)
    return
  monitor.paused = true
  if (monitor.restartTimer) {
    clearTimeout(monitor.restartTimer)
    monitor.restartTimer = null
  }
  while (monitor.probing)
    await delay(100)
  const proc = monitor.proc
  monitor.proc = null
  if (proc && proc.exitCode === null) {
    killQuietly(proc)
    await killProcessAndWait(proc, 2000)
  }
  monitor.prevFrame = null
  monitor.buf = Buffer.alloc(0)
  monitor.audioBuf = Buffer.alloc(0)
  monitor.status = 'paused'
  monitor.error = null
  if (STREAM_PROBE_RELEASE_MS > 0)
    await delay(Math.max(STREAM_PROBE_RELEASE_MS, 250))
}

function resumeMonitorForSource(url, holder) {
  const monitor = monitors.get(activityKey(url))
  if (!monitor || !monitor.pausedBy)
    return
  monitor.pausedBy.delete(holder)
  if (monitor.pausedBy.size > 0)
    return
  monitor.paused = false
  if (monitor.stopping || monitorsStopping)
    return
  if (monitor.restartTimer)
    clearTimeout(monitor.restartTimer)
  monitor.restartTimer = setTimeout(() => {
    monitor.restartTimer = null
    if (!monitor.stopping && !monitorsStopping && !monitor.paused)
      void startMonitorProcess(monitor)
  }, 500)
  monitor.restartTimer.unref?.()
}

function onMonitorAudioData(monitor, chunk) {
  if (!chunk || !chunk.length)
    return
  monitor.audioBuf = monitor.audioBuf.length ? Buffer.concat([monitor.audioBuf, chunk]) : chunk
  while (monitor.audioBuf.length >= MONITOR_AUDIO_BYTES_PER_SECOND) {
    const block = monitor.audioBuf.subarray(0, MONITOR_AUDIO_BYTES_PER_SECOND)
    monitor.audioBuf = monitor.audioBuf.length === MONITOR_AUDIO_BYTES_PER_SECOND
      ? Buffer.alloc(0)
      : Buffer.from(monitor.audioBuf.subarray(MONITOR_AUDIO_BYTES_PER_SECOND))
    addMonitorAudioPoint(monitor, monitorAudioPercent(block))
  }
}

function scheduleMonitorRestart(monitor, message) {
  if (monitor.stopping || monitorsStopping || monitor.paused)
    return
  monitor.status = 'error'
  monitor.error = message
  monitor.prevFrame = null
  monitor.buf = Buffer.alloc(0)
  monitor.audioBuf = Buffer.alloc(0)
  if (monitor.restartTimer)
    clearTimeout(monitor.restartTimer)
  monitor.restartTimer = setTimeout(() => {
    monitor.restartTimer = null
    startMonitorProcess(monitor)
  }, MONITOR_RETRY_MS)
  monitor.restartTimer.unref?.()
}

async function startMonitorProcess(monitor) {
  if (monitor.stopping || monitorsStopping || monitor.probing || monitor.paused)
    return
  monitor.probing = true
  monitor.status = 'connecting'
  monitor.error = null
  monitor.prevFrame = null
  monitor.buf = Buffer.alloc(0)
  monitor.audioBuf = Buffer.alloc(0)
  monitor.stderr = []

  let probe
  try {
    probe = await runProbe(monitor.url)
  }
  finally {
    monitor.probing = false
  }
  if (monitor.stopping || monitorsStopping || monitor.paused)
    return
  if (!probe.ok) {
    scheduleMonitorRestart(monitor, probe.error || 'Failed to connect to the stream')
    return
  }
  if (!probe.video) {
    scheduleMonitorRestart(monitor, 'No video track found in the stream')
    return
  }
  const hasAudio = Boolean(probe.audio)
  monitor.hasAudio = hasAudio
  const withAudio = monitor.audioEnabled && hasAudio

  if (STREAM_PROBE_RELEASE_MS > 0)
    await delay(STREAM_PROBE_RELEASE_MS)
  if (monitor.stopping || monitorsStopping || monitor.paused)
    return

  let proc
  try {
    proc = spawn(FFMPEG, buildMonitorArgs(monitor.url, withAudio, monitor.crop), {
      windowsHide: true,
      stdio: withAudio ? ['ignore', 'pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe'],
    })
  }
  catch (err) {
    scheduleMonitorRestart(monitor, `Failed to start ffmpeg: ${err.message}`)
    return
  }
  monitor.proc = proc

  proc.stdout.on('data', chunk => onMonitorData(monitor, chunk))
  if (withAudio) {
    const audioOut = proc.stdio[3]
    if (audioOut)
      audioOut.on('data', chunk => onMonitorAudioData(monitor, chunk))
  }
  proc.stderr.on('data', (chunk) => {
    const text = chunk.toString()
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim()
      if (t) {
        monitor.stderr.push(t)
        if (monitor.stderr.length > 20)
          monitor.stderr.shift()
      }
    }
  })
  proc.on('error', (e) => {
    if (monitor.proc !== proc)
      return
    monitor.proc = null
    scheduleMonitorRestart(monitor, e.code === 'ENOENT' ? 'ffmpeg not found: install ffmpeg and add it to PATH' : e.message)
  })
  proc.on('close', (code, signal) => {
    if (monitor.proc !== proc)
      return
    monitor.proc = null
    if (monitor.stopping)
      return
    scheduleMonitorRestart(monitor, lastError(monitor.stderr) || `ffmpeg exited (code ${code ?? signal})`)
  })
}

function restartMonitorProcess(monitor) {
  if (monitor.stopping || monitorsStopping)
    return
  if (monitor.restartTimer) {
    clearTimeout(monitor.restartTimer)
    monitor.restartTimer = null
  }
  const proc = monitor.proc
  monitor.proc = null
  if (proc && proc.exitCode === null)
    killQuietly(proc)
  monitor.prevFrame = null
  monitor.buf = Buffer.alloc(0)
  monitor.audioBuf = Buffer.alloc(0)
  if (!monitor.probing)
    startMonitorProcess(monitor)
}

function sameCropRect(a, b) {
  if (!a && !b)
    return true
  if (!a || !b)
    return false
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
}

function ensureMonitor(entry) {
  const key = activityKey(entry.source)
  const audioEnabled = entry.audio !== false
  const crop = normalizeCropRect(entry.crop)
  let monitor = monitors.get(key)
  if (!monitor) {
    monitor = {
      key,
      url: entry.source,
      audioEnabled,
      crop,
      status: 'connecting',
      error: null,
      proc: null,
      restartTimer: null,
      probing: false,
      prevFrame: null,
      buf: Buffer.alloc(0),
      audioBuf: Buffer.alloc(0),
      hasAudio: null,
      stderr: [],
      stopping: false,
      paused: false,
      pausedBy: new Set(),
      userStopped: false,
    }
    monitors.set(key, monitor)
    startMonitorProcess(monitor)
    return monitor
  }
  monitor.stopping = false
  const audioChanged = monitor.audioEnabled !== audioEnabled
  const cropChanged = !sameCropRect(monitor.crop, crop)
  if (audioChanged) {
    monitor.audioEnabled = audioEnabled
    if (!audioEnabled)
      monitor.audioBuf = Buffer.alloc(0)
  }
  if (cropChanged)
    monitor.crop = crop
  if (audioChanged || cropChanged) {
    restartMonitorProcess(monitor)
    return monitor
  }
  if (!monitor.proc && !monitor.restartTimer && !monitor.probing && !monitor.paused)
    startMonitorProcess(monitor)
  return monitor
}

function stopMonitor(key) {
  const monitor = monitors.get(key)
  if (!monitor)
    return
  monitor.stopping = true
  if (monitor.restartTimer) {
    clearTimeout(monitor.restartTimer)
    monitor.restartTimer = null
  }
  if (monitor.proc && monitor.proc.exitCode === null)
    killQuietly(monitor.proc)
  monitor.proc = null
  monitors.delete(key)
}

function deleteSourceData(sourceId) {
  for (const [key, row] of [...pendingActivity.entries()]) {
    if (row.sourceId === sourceId)
      pendingActivity.delete(key)
  }
  if (!dbStatements)
    return
  try {
    const clipFiles = dbStatements.selectSourceClipPaths.all(sourceId)
    dbStatements.deleteSourceActivity.run(sourceId)
    dbStatements.deleteSourceEvents.run(sourceId)
    dbStatements.deleteSourceClips.run(sourceId)
    dbStatements.deleteSource.run(sourceId)
    for (const row of clipFiles) {
      rm(path.join(CLIPS_DIR, path.basename(row.path)), { force: true }).catch(() => {})
      if (row.thumb_path)
        rm(path.join(CLIPS_DIR, path.basename(row.thumb_path)), { force: true }).catch(() => {})
    }
  }
  catch (err) {
    console.error('[activity] failed to delete source data:', err.message)
  }
}

function normalizeMonitorEntries(rawSources) {
  const bySource = new Map()
  if (!Array.isArray(rawSources))
    return []
  for (const raw of rawSources) {
    let rawUrl
    let audio = true
    let crop = null
    if (typeof raw === 'string') {
      rawUrl = raw
    }
    else if (raw && typeof raw === 'object' && typeof raw.source === 'string') {
      rawUrl = raw.source
      audio = raw.audio !== false
      crop = normalizeCropRect(raw.crop)
    }
    else {
      continue
    }
    let url
    try {
      url = parseRtspUrl(rawUrl)
    }
    catch {
      continue
    }
    const previous = bySource.get(url)
    if (previous === undefined)
      bySource.set(url, { audio, crop })
    else
      previous.audio = previous.audio || audio
  }
  return [...bySource.entries()].map(([source, value]) => ({ source, audio: value.audio, crop: value.crop }))
}

function syncMonitors(entries) {
  if (!dbStatements)
    return
  const limited = entries.slice(0, Math.max(0, MONITOR_MAX_STREAMS))
  monitorSourceList = limited
  const wanted = new Set(limited.map(entry => activityKey(entry.source)))
  activeSourceIds.clear()
  for (const id of wanted)
    activeSourceIds.add(id)
  for (const key of [...monitors.keys()]) {
    if (!wanted.has(key))
      stopMonitor(key)
  }
  const existingIds = dbStatements.selectSourceIds.all().map(row => row.id)
  for (const id of existingIds) {
    if (!wanted.has(id))
      deleteSourceData(id)
  }
  const now = Date.now()
  for (const entry of limited) {
    const id = activityKey(entry.source)
    dbStatements.upsertSource.run(id, entry.source, entry.audio ? 1 : 0, now, now)
    ensureMonitor(entry)
  }
}

// ── SQLite storage: config, sources, activity, future events/clips ───────

function initSchema() {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS config (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL UNIQUE,
      audio_enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS activity (
      source_id TEXT NOT NULL,
      ts INTEGER NOT NULL,
      video REAL,
      audio REAL,
      PRIMARY KEY (source_id, ts)
    ) WITHOUT ROWID;

    CREATE INDEX IF NOT EXISTS idx_activity_ts ON activity(ts);

    CREATE TABLE IF NOT EXISTS camera_days (
      source_id TEXT NOT NULL,
      date TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (source_id, date)
    ) WITHOUT ROWID;

    CREATE TABLE IF NOT EXISTS camera_recordings (
      source_id TEXT NOT NULL,
      date TEXT NOT NULL,
      time_key TEXT NOT NULL,
      begin_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      started_at INTEGER NOT NULL DEFAULT 0,
      ended_at INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      file_name TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (source_id, date, time_key)
    ) WITHOUT ROWID;

    CREATE INDEX IF NOT EXISTS idx_camera_recordings_source_date ON camera_recordings(source_id, date);

    CREATE TABLE IF NOT EXISTS cloud_files (
      source_id TEXT NOT NULL,
      date TEXT NOT NULL,
      recording TEXT NOT NULL,
      file_name TEXT NOT NULL,
      relative_path TEXT NOT NULL,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      uploaded_at INTEGER NOT NULL,
      PRIMARY KEY (source_id, relative_path)
    ) WITHOUT ROWID;

    CREATE INDEX IF NOT EXISTS idx_cloud_files_source_date ON cloud_files(source_id, date);

    -- Reserved for Stage 3: motion/sound events, clip files in DATA_DIR/clips, notifications
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id TEXT NOT NULL,
      ts INTEGER NOT NULL,
      type TEXT NOT NULL,
      score REAL,
      value REAL,
      clip_path TEXT,
      meta TEXT,
      notified_at INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_events_source_ts ON events(source_id, ts);

    CREATE TABLE IF NOT EXISTS clips (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      ended_at INTEGER,
      path TEXT NOT NULL,
      thumb_path TEXT,
      duration_ms INTEGER,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'recording',
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_clips_source_started ON clips(source_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_clips_started ON clips(started_at);
  `)
  const clipColumns = db.prepare('PRAGMA table_info(clips)').all().map(row => row.name)
  if (!clipColumns.includes('thumb_path'))
    db.exec('ALTER TABLE clips ADD COLUMN thumb_path TEXT')
  const cameraDayColumns = db.prepare('PRAGMA table_info(camera_days)').all().map(row => row.name)
  if (!cameraDayColumns.includes('size_bytes'))
    db.exec('ALTER TABLE camera_days ADD COLUMN size_bytes INTEGER NOT NULL DEFAULT 0')
  try {
    db.exec(`
      UPDATE camera_days
      SET updated_at = 0
      WHERE count > 0 AND NOT EXISTS (
        SELECT 1 FROM camera_recordings cr
        WHERE cr.source_id = camera_days.source_id AND cr.date = camera_days.date
      )
    `)
  }
  catch {}
}

function prepareDbStatements() {
  dbStatements = {
    selectSourceIds: db.prepare('SELECT id FROM sources'),
    selectSources: db.prepare('SELECT id, source, audio_enabled FROM sources ORDER BY created_at, id'),
    upsertSource: db.prepare(`
      INSERT INTO sources (id, source, audio_enabled, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        source = excluded.source,
        audio_enabled = excluded.audio_enabled,
        updated_at = excluded.updated_at
    `),
    deleteSource: db.prepare('DELETE FROM sources WHERE id = ?'),
    deleteSourceActivity: db.prepare('DELETE FROM activity WHERE source_id = ?'),
    deleteSourceEvents: db.prepare('DELETE FROM events WHERE source_id = ?'),
    selectCameraDays: db.prepare('SELECT date, count, duration_ms, size_bytes, updated_at FROM camera_days WHERE source_id = ? AND date >= ? AND date <= ? ORDER BY date'),
    upsertCameraDay: db.prepare(`
      INSERT INTO camera_days (source_id, date, count, duration_ms, size_bytes, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_id, date) DO UPDATE SET
        count = excluded.count,
        duration_ms = excluded.duration_ms,
        size_bytes = excluded.size_bytes,
        updated_at = excluded.updated_at
    `),
    selectCloudDays: db.prepare(`
      SELECT date, COUNT(*) AS count
      FROM cloud_files
      WHERE source_id = ? AND date >= ? AND date <= ? AND file_name = 'video.mp4'
      GROUP BY date
      ORDER BY date
    `),
    selectCloudSize: db.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS total FROM cloud_files WHERE source_id = ? AND date >= ? AND date <= ?'),
    selectCloudVideosByDate: db.prepare(`
      SELECT date, recording, size_bytes
      FROM cloud_files
      WHERE source_id = ? AND date = ? AND file_name = 'video.mp4'
      ORDER BY recording
    `),
    selectCloudFilesRange: db.prepare('SELECT relative_path, date, recording FROM cloud_files WHERE source_id = ? AND date >= ? AND date <= ?'),
    deleteCloudFilesRange: db.prepare('DELETE FROM cloud_files WHERE source_id = ? AND date >= ? AND date <= ?'),
    deleteCameraRecordingsForDay: db.prepare('DELETE FROM camera_recordings WHERE source_id = ? AND date = ?'),
    insertCameraRecording: db.prepare(`
      INSERT INTO camera_recordings (source_id, date, time_key, begin_time, end_time, started_at, ended_at, duration_ms, size_bytes, file_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_id, date, time_key) DO UPDATE SET
        begin_time = excluded.begin_time,
        end_time = excluded.end_time,
        started_at = excluded.started_at,
        ended_at = excluded.ended_at,
        duration_ms = excluded.duration_ms,
        size_bytes = excluded.size_bytes,
        file_name = excluded.file_name
    `),
    selectCameraRecordingsByDate: db.prepare(`
      SELECT date, time_key, begin_time, end_time, started_at, ended_at, duration_ms, size_bytes, file_name
      FROM camera_recordings
      WHERE source_id = ? AND date = ?
      ORDER BY started_at
    `),
    upsertCloudFile: db.prepare(`
      INSERT INTO cloud_files (source_id, date, recording, file_name, relative_path, size_bytes, uploaded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_id, relative_path) DO UPDATE SET
        date = excluded.date,
        recording = excluded.recording,
        file_name = excluded.file_name,
        size_bytes = excluded.size_bytes,
        uploaded_at = excluded.uploaded_at
    `),
    upsertActivity: db.prepare(`
      INSERT INTO activity (source_id, ts, video, audio)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(source_id, ts) DO UPDATE SET
        video = COALESCE(excluded.video, activity.video),
        audio = COALESCE(excluded.audio, activity.audio)
    `),
    selectActivity: db.prepare('SELECT ts, video, audio FROM activity WHERE source_id = ? AND ts >= ? ORDER BY ts'),
    selectActivityBuckets: db.prepare(`
      SELECT CAST((ts - ?) / ? AS INTEGER) * ? + ? AS bucket_ts,
             MAX(video) AS video,
             MAX(audio) AS audio
      FROM activity
      WHERE source_id = ? AND ts >= ? AND ts < ?
      GROUP BY bucket_ts
      ORDER BY bucket_ts
    `),
    selectActivityBucketsAll: db.prepare(`
      SELECT CAST((ts - ?) / ? AS INTEGER) * ? + ? AS bucket_ts,
             MAX(video) AS video,
             MAX(audio) AS audio
      FROM activity
      WHERE ts >= ? AND ts < ?
      GROUP BY bucket_ts
      ORDER BY bucket_ts
    `),
    selectActivityAll: db.prepare('SELECT ts, video, audio FROM activity WHERE ts >= ? AND ts < ? ORDER BY ts'),
    selectActivityDayMaxSource: db.prepare(`
      SELECT CAST((ts - ?) / 86400000 AS INTEGER) AS day_index,
             MAX(video) AS video,
             MAX(audio) AS audio
      FROM activity
      WHERE source_id = ? AND ts >= ? AND ts < ?
      GROUP BY day_index
      ORDER BY day_index
    `),
    selectActivityDayMaxAll: db.prepare(`
      SELECT CAST((ts - ?) / 86400000 AS INTEGER) AS day_index,
             MAX(video) AS video,
             MAX(audio) AS audio
      FROM activity
      WHERE ts >= ? AND ts < ?
      GROUP BY day_index
      ORDER BY day_index
    `),
    purgeActivity: db.prepare('DELETE FROM activity WHERE ts < ?'),
    purgeEvents: db.prepare('DELETE FROM events WHERE ts < ?'),
    getConfig: db.prepare('SELECT data, updated_at FROM config WHERE id = 1'),
    upsertConfig: db.prepare(`
      INSERT INTO config (id, data, updated_at)
      VALUES (1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
    `),
    deleteClip: db.prepare('DELETE FROM clips WHERE id = ?'),
    selectClipById: db.prepare('SELECT id, source_id, started_at, ended_at, path, thumb_path, duration_ms, size_bytes, status FROM clips WHERE id = ?'),
    selectClipsBySourceRange: db.prepare(`
      SELECT id, source_id, started_at, ended_at, path, thumb_path, duration_ms, size_bytes, status
      FROM clips
      WHERE source_id = ? AND started_at < ? AND (ended_at IS NULL OR ended_at >= ?)
      ORDER BY started_at
    `),
    selectClipsByRange: db.prepare(`
      SELECT id, source_id, started_at, ended_at, path, thumb_path, duration_ms, size_bytes, status
      FROM clips
      WHERE started_at < ? AND (ended_at IS NULL OR ended_at >= ?)
      ORDER BY started_at
    `),
    selectSourceClipPaths: db.prepare('SELECT id, path, thumb_path, status FROM clips WHERE source_id = ?'),
    deleteSourceClips: db.prepare('DELETE FROM clips WHERE source_id = ?'),
    selectClipStats: db.prepare(`
      SELECT COUNT(*) AS count,
             COALESCE(SUM(size_bytes), 0) AS bytes,
             MIN(started_at) AS oldest,
             MAX(COALESCE(ended_at, started_at)) AS newest,
             SUM(CASE WHEN status = 'recording' THEN 1 ELSE 0 END) AS recording
      FROM clips
    `),
    countActivity: db.prepare('SELECT COUNT(*) AS count FROM activity'),
    countSources: db.prepare('SELECT COUNT(*) AS count FROM sources'),
    countClips: db.prepare('SELECT COUNT(*) AS count FROM clips'),
  }
}

function dbTransaction(fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    fn()
    db.exec('COMMIT')
  }
  catch (err) {
    try {
      db.exec('ROLLBACK')
    }
    catch {}
    throw err
  }
}

function flushActivity() {
  if (!db || !dbStatements || !pendingActivity.size)
    return
  const rows = [...pendingActivity.values()].filter(row => !monitors.get(row.sourceId)?.userStopped)
  pendingActivity.clear()
  try {
    dbTransaction(() => {
      for (const row of rows)
        dbStatements.upsertActivity.run(row.sourceId, row.ts, row.video, row.audio)
    })
  }
  catch (err) {
    console.error('[activity] failed to flush points:', err.message)
    for (const row of rows) {
      const key = `${row.sourceId}|${row.ts}`
      if (!pendingActivity.has(key))
        pendingActivity.set(key, row)
    }
  }
}

function purgeOldActivity() {
  if (!dbStatements)
    return
  const cutoff = Date.now() - ACTIVITY_RETENTION_MS
  try {
    dbStatements.purgeActivity.run(cutoff)
    dbStatements.purgeEvents.run(cutoff)
  }
  catch (err) {
    console.error('[activity] retention cleanup failed:', err.message)
  }
}

function clampPercent(value, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n))
    return fallback
  return Math.min(100, Math.max(1, Math.round(n)))
}

function clampInt(value, fallback, min, max) {
  const n = Number(value)
  if (!Number.isFinite(n))
    return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

function normalizeCropRect(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return null
  const x = Number(raw.x)
  const y = Number(raw.y)
  const w = Number(raw.w)
  const h = Number(raw.h)
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0)
    return null
  const cx = Math.min(1, Math.max(0, x))
  const cy = Math.min(1, Math.max(0, y))
  const cw = Math.min(w, 1 - cx)
  const ch = Math.min(h, 1 - cy)
  if (cw <= 0 || ch <= 0)
    return null
  const round4 = value => Math.round(value * 10000) / 10000
  return { x: round4(cx), y: round4(cy), w: round4(cw), h: round4(ch) }
}

function normalizeAppConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new RelayError(400, 'Invalid config: expected an object')
  const rawStreams = Array.isArray(raw.streams) ? raw.streams : []
  const rawWebdav = raw.webdav && typeof raw.webdav === 'object' && !Array.isArray(raw.webdav) ? raw.webdav : {}
  const rawEmail = raw.email && typeof raw.email === 'object' && !Array.isArray(raw.email) ? raw.email : {}
  const rawSenderMail = raw.senderMail && typeof raw.senderMail === 'object' && !Array.isArray(raw.senderMail)
    ? raw.senderMail
    : rawEmail
  const rawEndpoints = Array.isArray(raw.endpoints) ? raw.endpoints : null
  if (rawStreams.length > 100)
    throw new RelayError(400, 'Too many streams in config')
  const streams = []
  for (const item of rawStreams) {
    if (!item || typeof item !== 'object' || typeof item.source !== 'string')
      continue
    let source
    try {
      source = parseRtspUrl(item.source)
    }
    catch {
      throw new RelayError(400, 'Invalid stream source in config')
    }
    streams.push({
      title: typeof item.title === 'string' ? item.title.trim().slice(0, MAX_STREAM_TITLE_LENGTH) : '',
      source,
      quality: typeof item.quality === 'string' ? item.quality : '',
      audio: item.audio === 'off' ? 'off' : 'on',
      crop: normalizeCropRect(item.crop),
    })
  }
  const clipThreshold = clampPercent(raw.clipThreshold, DEFAULT_CLIP_THRESHOLD)
  const clipReleaseThreshold = Math.min(
    clipThreshold,
    clampInt(raw.clipReleaseThreshold, DEFAULT_CLIP_RELEASE_THRESHOLD, 0, 100),
  )
  return {
    streams,
    sensitivity: clampPercent(raw.sensitivity, DEFAULT_SENSITIVITY),
    soundThreshold: clampPercent(raw.soundThreshold, DEFAULT_SOUND_THRESHOLD),
    clipThreshold,
    clipReleaseThreshold,
    clipHoldSec: clampInt(raw.clipHoldSec, DEFAULT_CLIP_HOLD_SEC, 0, MAX_CLIP_HOLD_SEC),
    clipMinSec: clampInt(raw.clipMinSec, DEFAULT_CLIP_MIN_SEC, 0, MAX_CLIP_MIN_SEC),
    clipPreRollSec: clampInt(raw.clipPreRollSec, DEFAULT_CLIP_PRE_ROLL_SEC, 0, MAX_CLIP_PRE_ROLL_SEC),
    clipRetentionDays: clampInt(raw.clipRetentionDays, DEFAULT_CLIP_RETENTION_DAYS, 1, MAX_CLIP_RETENTION_DAYS),
    clipStorageLimitGb: clampInt(raw.clipStorageLimitGb, DEFAULT_CLIP_STORAGE_LIMIT_GB, 1, MAX_CLIP_STORAGE_LIMIT_GB),
    endpoints: normalizeEndpointsConfig(rawEndpoints, rawWebdav, rawEmail),
    senderMail: {
      enabled: rawSenderMail.enabled === true,
      smtpHost: normalizeConfigString(rawSenderMail.smtpHost).trim(),
      smtpPort: clampInt(rawSenderMail.smtpPort, DEFAULT_SMTP_PORT, 1, 65535),
      secure: rawSenderMail.secure === true,
      username: normalizeConfigString(rawSenderMail.username).trim(),
      password: normalizeConfigString(rawSenderMail.password),
      from: normalizeConfigString(rawSenderMail.from).trim(),
    },
  }
}

function normalizeEndpointsConfig(rawList, legacyWebdav = {}, legacyEmail = {}) {
  let webdav = null
  let email = null
  if (Array.isArray(rawList)) {
    for (const item of rawList) {
      if (!item || typeof item !== 'object' || Array.isArray(item))
        continue
      if (item.type === 'webdav' && !webdav)
        webdav = item
      else if (item.type === 'email' && !email)
        email = item
    }
  }
  const sourceWebdav = webdav || legacyWebdav
  const sourceEmail = email || { email: normalizeConfigString(legacyEmail.to) }
  return [
    {
      type: 'webdav',
      enabled: sourceWebdav.enabled === true,
      url: normalizeConfigString(sourceWebdav.url).trim(),
      username: normalizeConfigString(sourceWebdav.username).trim(),
      password: normalizeConfigString(sourceWebdav.password),
      remotePath: normalizeConfigString(sourceWebdav.remotePath).trim(),
    },
    {
      type: 'email',
      email: normalizeConfigString(sourceEmail.email).trim(),
    },
  ]
}

function normalizeConfigString(value) {
  return typeof value === 'string' ? value : ''
}

function applyClipSettings(config) {
  if (!config)
    return
  clipSettings = {
    clipThreshold: config.clipThreshold,
    clipReleaseThreshold: config.clipReleaseThreshold,
    clipHoldSec: config.clipHoldSec,
    clipMinSec: config.clipMinSec,
    clipPreRollSec: config.clipPreRollSec,
    clipRetentionDays: config.clipRetentionDays,
    clipStorageLimitGb: config.clipStorageLimitGb,
  }
}

function deriveEntriesFromConfig(config) {
  const bySource = new Map()
  for (const stream of config.streams || []) {
    const source = stream.source.trim()
    if (!source)
      continue
    const audio = stream.audio !== 'off'
    const crop = normalizeCropRect(stream.crop)
    const previous = bySource.get(source)
    if (previous === undefined)
      bySource.set(source, { audio, crop })
    else
      previous.audio = previous.audio || audio
  }
  return [...bySource.entries()].map(([source, value]) => ({ source, audio: value.audio, crop: value.crop }))
}

function readStoredConfig() {
  if (!dbStatements)
    return null
  const row = dbStatements.getConfig.get()
  if (!row?.data)
    return null
  try {
    return normalizeAppConfig(JSON.parse(row.data))
  }
  catch (err) {
    console.error('[config] invalid stored config:', err.message)
    return null
  }
}

function getAppConfigResponse() {
  if (!dbStatements)
    return { config: null, updatedAt: null }
  const row = dbStatements.getConfig.get()
  if (!row?.data)
    return { config: null, updatedAt: null }
  try {
    return { config: normalizeAppConfig(JSON.parse(row.data)), updatedAt: row.updated_at }
  }
  catch {
    return { config: null, updatedAt: null }
  }
}

async function saveAppConfig(rawConfig) {
  await monitorReady
  const config = normalizeAppConfig(rawConfig)
  applyClipSettings(config)
  const now = Date.now()
  dbStatements.upsertConfig.run(JSON.stringify(config), now)
  syncMonitors(deriveEntriesFromConfig(config))
  invalidateArchiveCache()
  return {
    config,
    updatedAt: now,
    sources: monitorSourceList.map(entry => entry.source),
    active: monitors.size,
    max: MONITOR_MAX_STREAMS,
  }
}

async function migrateLegacyMonitorState() {
  try {
    const raw = await readFile(LEGACY_MONITOR_STATE_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    const entries = normalizeMonitorEntries(parsed?.sources)
    const legacyActivity = parsed?.activity && typeof parsed.activity === 'object' ? parsed.activity : {}
    const hasConfig = Boolean(dbStatements.getConfig.get())
    const sourceCount = dbStatements.selectSourceIds.all().length
    if (!hasConfig && sourceCount === 0 && (entries.length || Object.keys(legacyActivity).length)) {
      const now = Date.now()
      dbTransaction(() => {
        for (const entry of entries) {
          const id = activityKey(entry.source)
          dbStatements.upsertSource.run(id, entry.source, entry.audio ? 1 : 0, now, now)
          const saved = legacyActivity[id]
          if (!saved || typeof saved !== 'object')
            continue
          const byTs = new Map()
          for (const [ts, value] of sanitizeActivityPoints(saved.points))
            byTs.set(ts, { ts, video: value, audio: null })
          for (const [ts, value] of sanitizeActivityPoints(saved.audioPoints)) {
            const row = byTs.get(ts) || { ts, video: null, audio: null }
            row.audio = value
            byTs.set(ts, row)
          }
          for (const row of byTs.values())
            dbStatements.upsertActivity.run(id, row.ts, row.video, row.audio)
        }
      })
      console.log(`[activity] migrated legacy monitor-state.json: ${entries.length} source(s)`)
    }
    await rename(LEGACY_MONITOR_STATE_FILE, `${LEGACY_MONITOR_STATE_FILE}.migrated`).catch(() => {})
  }
  catch (err) {
    if (err.code !== 'ENOENT')
      console.error('[activity] legacy migration failed:', err.message)
  }
}

async function initMonitorStorage() {
  await mkdir(DATA_DIR, { recursive: true })
  await mkdir(RECORDINGS_DIR, { recursive: true }).catch(() => {})
  db = new DatabaseSync(ACTIVITY_DB_FILE)
  initSchema()
  prepareDbStatements()
  await migrateLegacyMonitorState()

  const storedConfig = readStoredConfig()
  let entries
  if (storedConfig) {
    applyClipSettings(storedConfig)
    entries = deriveEntriesFromConfig(storedConfig)
  }
  else {
    entries = dbStatements.selectSources.all().map(row => ({ source: row.source, audio: Boolean(row.audio_enabled) }))
  }
  syncMonitors(entries)
  purgeOldActivity()

  activityFlushTimer = setInterval(flushActivity, ACTIVITY_FLUSH_MS)
  activityFlushTimer.unref?.()
  activityMaintenanceTimer = setInterval(purgeOldActivity, ACTIVITY_MAINTENANCE_MS)
  activityMaintenanceTimer.unref?.()
}

async function setMonitorUserStopped(rawSource, action) {
  await monitorReady
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  if (!source)
    throw new RelayError(400, 'Stream source is required')
  if (action !== 'start' && action !== 'stop')
    throw new RelayError(400, 'Invalid monitor action')
  const monitor = monitors.get(activityKey(source))
  if (!monitor)
    throw new RelayError(404, 'Monitor not found')
  if (action === 'stop') {
    monitor.userStopped = true
    await pauseMonitorForSource(source, 'user')
    for (const [key, row] of [...pendingActivity.entries()]) {
      if (row.sourceId === monitor.key)
        pendingActivity.delete(key)
    }
  }
  else {
    monitor.userStopped = false
    resumeMonitorForSource(source, 'user')
    if (!monitor.paused && monitor.status === 'paused')
      monitor.status = 'connecting'
  }
  return {
    source,
    status: monitor.status,
    userStopped: monitor.userStopped === true,
    error: monitor.error || undefined,
  }
}

async function applyMonitorConfig(rawSources) {
  await monitorReady
  if (!Array.isArray(rawSources))
    throw new RelayError(400, 'The "sources" field must be an array')
  const valid = normalizeMonitorEntries(rawSources)
  monitorsStopping = false
  syncMonitors(valid)
  return {
    sources: monitorSourceList.map(entry => entry.source),
    entries: monitorSourceList,
    active: monitors.size,
    max: MONITOR_MAX_STREAMS,
  }
}

function getMonitorActivity(rawSource, query = {}) {
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  const now = Date.now()
  const rawFrom = Number(query?.from)
  const rawTo = Number(query?.to)
  const hasRange = Number.isFinite(rawFrom) && Number.isFinite(rawTo) && rawTo > rawFrom
  const MAX_RANGE_MS = 32 * 24 * 60 * 60 * 1000
  let from
  let to
  let bucketSeconds
  if (hasRange) {
    from = Math.max(0, rawFrom)
    to = Math.min(rawTo, from + MAX_RANGE_MS)
    bucketSeconds = Math.min(3600, Math.max(1, Math.floor(Number(query?.bucket) || 60)))
  }
  else {
    const windowSeconds = Math.min(ACTIVITY_MAX_WINDOW_MS / 1000, Math.max(60, Number(query?.window) || 900))
    from = now - windowSeconds * 1000
    to = now + 1
  }
  const monitor = source ? monitors.get(activityKey(source)) : null
  if (source && !monitor) {
    return {
      source,
      status: 'inactive',
      userStopped: false,
      audioStatus: 'inactive',
      bucket: bucketSeconds,
      from,
      to,
      now,
      points: [],
      audio: [],
    }
  }
  if (!dbStatements) {
    return {
      source,
      status: 'inactive',
      userStopped: false,
      audioStatus: 'inactive',
      bucket: bucketSeconds,
      from,
      to,
      now,
      points: [],
      audio: [],
    }
  }
  flushActivity()
  let rows
  if (bucketSeconds) {
    const bucketMs = bucketSeconds * 1000
    rows = monitor
      ? dbStatements.selectActivityBuckets.all(from, bucketMs, bucketMs, from, monitor.key, from, to)
      : dbStatements.selectActivityBucketsAll.all(from, bucketMs, bucketMs, from, from, to)
  }
  else {
    rows = monitor
      ? dbStatements.selectActivity.all(monitor.key, from)
      : dbStatements.selectActivityAll.all(from, to)
  }
  const pointMap = new Map()
  const audioMap = new Map()
  for (const row of rows) {
    const ts = bucketSeconds ? row.bucket_ts : row.ts
    if (row.video !== null && row.video !== undefined)
      pointMap.set(ts, Math.max(pointMap.get(ts) ?? -Infinity, row.video))
    if (row.audio !== null && row.audio !== undefined)
      audioMap.set(ts, Math.max(audioMap.get(ts) ?? -Infinity, row.audio))
  }
  const points = [...pointMap.entries()].sort((a, b) => a[0] - b[0])
  const audio = [...audioMap.entries()].sort((a, b) => a[0] - b[0])
  const updatedAt = points.length ? points[points.length - 1][0] : undefined
  const audioUpdatedAt = audio.length ? audio[audio.length - 1][0] : undefined
  const status = monitor ? monitor.status : (monitors.size ? 'running' : 'inactive')
  const audioStatus = monitor
    ? (!monitor.audioEnabled ? 'disabled' : monitor.hasAudio === false ? 'none' : monitor.status)
    : (monitors.size ? 'running' : 'inactive')
  return {
    source,
    status,
    userStopped: monitor ? monitor.userStopped === true : false,
    error: monitor?.error || undefined,
    audioStatus,
    audioEnabled: monitor ? monitor.audioEnabled : undefined,
    bucket: bucketSeconds,
    from,
    to,
    now,
    updatedAt,
    audioUpdatedAt,
    points,
    audio,
  }
}

function parseClipQueryRange(query, now) {
  const rawFrom = Number(query?.from)
  const rawTo = Number(query?.to)
  if (Number.isFinite(rawFrom) && Number.isFinite(rawTo) && rawTo > rawFrom)
    return { from: rawFrom, to: rawTo }
  return { from: now - 24 * 60 * 60 * 1000, to: now + 1 }
}

function archiveDateKeyToMs(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''))
  if (!match)
    return NaN
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(year, month - 1, day, 0, 0, 0, 0)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day)
    return NaN
  return date.getTime()
}

function cameraFolderForNumber(number) {
  return `camera_${String(number).padStart(3, '0')}`
}

function parseArchiveRecordingStart(dateKey, folderName) {
  const full = /^(\d{4})-(\d{2})-(\d{2})[_T-](\d{2})-(\d{2})-(\d{2})/.exec(folderName)
  if (full) {
    return new Date(
      Number(full[1]),
      Number(full[2]) - 1,
      Number(full[3]),
      Number(full[4]),
      Number(full[5]),
      Number(full[6]),
    ).getTime()
  }
  const time = /^(\d{2})-(\d{2})-(\d{2})(?:_\d+)?$/.exec(folderName)
  const dateMs = archiveDateKeyToMs(dateKey)
  if (!time || !Number.isFinite(dateMs))
    return NaN
  const d = new Date(dateMs)
  const value = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    Number(time[1]),
    Number(time[2]),
    Number(time[3]),
  ).getTime()
  return value
}

function probeArchiveDurationMs(filePath) {
  return new Promise((resolve) => {
    let proc
    try {
      proc = spawn(FFPROBE, [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=nw=1:nk=1',
        filePath,
      ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    }
    catch {
      resolve(0)
      return
    }
    let out = ''
    let done = false
    let timer = null
    const finish = (value) => {
      if (done)
        return
      done = true
      if (timer)
        clearTimeout(timer)
      resolve(value)
    }
    timer = setTimeout(() => {
      if (proc.exitCode === null)
        killQuietly(proc)
      finish(0)
    }, 5000)
    timer.unref?.()
    proc.stdout.on('data', chunk => (out += chunk))
    proc.on('error', () => finish(0))
    proc.on('close', (code) => {
      if (code !== 0) {
        finish(0)
        return
      }
      const seconds = Number(String(out).trim())
      finish(Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0)
    })
  })
}

function resolveArchiveCameras(source) {
  const streams = readStoredConfig()?.streams || []
  const cameras = []
  streams.forEach((stream, index) => {
    if (source && stream.source !== source)
      return
    cameras.push({
      folder: cameraFolderForNumber(index + 1),
      cameraNumber: index + 1,
      source: stream.source,
      sourceId: activityKey(stream.source),
      label: stream.title?.trim() || `Stream #${index + 1}`,
    })
  })
  return cameras
}

async function readArchiveRecording(camera, dateKey, recName) {
  const recDir = path.join(RECORDINGS_DIR, camera.folder, dateKey, recName)
  const mp4Path = path.join(recDir, 'video.mp4')
  let info
  try {
    info = await stat(mp4Path)
  }
  catch {
    return null
  }
  if (!info.isFile() || info.size <= 0)
    return null

  let meta = null
  try {
    const metaText = await readFile(path.join(recDir, 'meta.json'), 'utf8')
    meta = JSON.parse(metaText.replace(/^\uFEFF/, ''))
  }
  catch {}

  let startedAt = Number(meta?.startedAt)
  if (!Number.isFinite(startedAt))
    startedAt = parseArchiveRecordingStart(dateKey, recName)
  if (!Number.isFinite(startedAt))
    startedAt = Math.round(info.mtimeMs)

  let endedAt = Number(meta?.endedAt)
  let durationMs = Number(meta?.durationMs)
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    if (Number.isFinite(endedAt) && endedAt > startedAt)
      durationMs = endedAt - startedAt
    else
      durationMs = await probeArchiveDurationMs(mp4Path)
  }
  if (!Number.isFinite(endedAt) || endedAt < startedAt)
    endedAt = startedAt + durationMs
  if (endedAt < startedAt)
    endedAt = startedAt

  const relativePath = path.relative(RECORDINGS_DIR, mp4Path).split(path.sep).join('/')
  const id = Buffer.from(relativePath, 'utf8').toString('base64url')
  return {
    id,
    thumbnailUrl: `/api/clips/${id}/thumb`,
    relativePath,
    recordDir: recDir,
    cameraFolder: camera.folder,
    cameraNumber: camera.cameraNumber,
    source: camera.source,
    sourceId: camera.sourceId,
    sourceLabel: camera.label,
    startedAt,
    endedAt,
    durationMs,
    sizeBytes: info.size,
    status: 'completed',
    hasAudio: meta?.hasAudio === true,
  }
}

async function scanArchiveVideos(rawSource = '', from = null, to = null, dateKey = null) {
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  const cacheKey = `${source}|${Number.isFinite(from) ? from : ''}|${Number.isFinite(to) ? to : ''}|${dateKey || ''}`
  const cached = archiveScanCache.get(cacheKey)
  if (cached && Date.now() - cached.at < ARCHIVE_SCAN_CACHE_TTL_MS)
    return cached.videos.slice()
  const inflight = archiveScanInflight.get(cacheKey)
  if (inflight)
    return (await inflight).slice()
  const promise = scanArchiveVideosUncached(rawSource, from, to, dateKey)
  archiveScanInflight.set(cacheKey, promise)
  try {
    return (await promise).slice()
  }
  finally {
    if (archiveScanInflight.get(cacheKey) === promise)
      archiveScanInflight.delete(cacheKey)
  }
}

async function scanArchiveVideosUncached(rawSource = '', from = null, to = null, dateKey = null) {
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  const cacheKey = `${source}|${Number.isFinite(from) ? from : ''}|${Number.isFinite(to) ? to : ''}|${dateKey || ''}`

  const cameraMap = new Map()
  for (const camera of resolveArchiveCameras(source))
    cameraMap.set(camera.folder, camera)
  if (!source) {
    const rootEntries = await readdir(RECORDINGS_DIR, { withFileTypes: true }).catch(() => [])
    for (const entry of rootEntries) {
      if (!entry.isDirectory() || !/^camera_\d{3}$/.test(entry.name) || cameraMap.has(entry.name))
        continue
      const cameraNumber = Number(entry.name.slice(7))
      cameraMap.set(entry.name, {
        folder: entry.name,
        cameraNumber,
        source: '',
        sourceId: '',
        label: entry.name,
      })
    }
  }
  const videos = []
  const DAY_MS = 24 * 60 * 60 * 1000
  for (const camera of cameraMap.values()) {
    const cameraDir = path.join(RECORDINGS_DIR, camera.folder)
    const dateEntries = await readdir(cameraDir, { withFileTypes: true }).catch(() => [])
    for (const dateEntry of dateEntries) {
      if (!dateEntry.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(dateEntry.name))
        continue
      if (dateKey && dateEntry.name !== dateKey)
        continue
      const dayMs = archiveDateKeyToMs(dateEntry.name)
      if (Number.isFinite(from) && Number.isFinite(to) && Number.isFinite(dayMs)) {
        if (dayMs >= to + 2 * DAY_MS || dayMs + DAY_MS <= from - 2 * DAY_MS)
          continue
      }
      const dayDir = path.join(cameraDir, dateEntry.name)
      const recEntries = await readdir(dayDir, { withFileTypes: true }).catch(() => [])
      for (const recEntry of recEntries) {
        if (!recEntry.isDirectory())
          continue
        const video = await readArchiveRecording(camera, dateEntry.name, recEntry.name)
        if (!video)
          continue
        if (Number.isFinite(from) && video.startedAt < from && video.endedAt < from)
          continue
        if (Number.isFinite(to) && video.startedAt >= to)
          continue
        videos.push(video)
      }
    }
  }
  const sorted = videos.sort((a, b) => a.startedAt - b.startedAt)
  if (archiveScanCache.size >= 200)
    archiveScanCache.clear()
  archiveScanCache.set(cacheKey, { at: Date.now(), videos: sorted })
  return sorted.slice()
}

function invalidateArchiveCache() {
  archiveScanCache.clear()
}

function archiveRelativePathFromId(id) {
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id))
    return null
  let relativePath
  try {
    relativePath = Buffer.from(id, 'base64url').toString('utf8')
  }
  catch {
    return null
  }
  const parts = relativePath.split('/')
  if (parts.length !== 4)
    return null
  if (!/^camera_\d{3}$/.test(parts[0]) || !/^\d{4}-\d{2}-\d{2}$/.test(parts[1]))
    return null
  if (!parts[2] || parts[3] !== 'video.mp4')
    return null
  return relativePath
}

function archiveFilePathFromRelative(relativePath) {
  const root = path.resolve(RECORDINGS_DIR)
  const filePath = path.resolve(root, relativePath)
  if (!filePath.startsWith(root + path.sep))
    return null
  return filePath
}

async function deleteArchiveVideoById(id) {
  const relativePath = archiveRelativePathFromId(id)
  if (!relativePath)
    return false
  const filePath = archiveFilePathFromRelative(relativePath)
  if (!filePath)
    return false
  const recDir = path.dirname(filePath)
  try {
    await stat(filePath)
  }
  catch {
    return false
  }
  try {
    await rm(recDir, { recursive: true, force: true })
    invalidateArchiveCache()
    return true
  }
  catch {
    return false
  }
}

async function deleteArchiveVideos(source, from, to) {
  const videos = await scanArchiveVideos(source, from, to)
  let deleted = 0
  for (const video of videos) {
    if (await deleteArchiveVideoById(video.id))
      deleted++
  }
  return deleted
}

function parseArchiveSourceCredentials(source) {
  const decode = (value) => {
    if (typeof value !== 'string')
      return ''
    try {
      return decodeURIComponent(value)
    }
    catch {
      return value
    }
  }
  try {
    const url = new URL(source)
    if (url.hostname)
      return { host: url.hostname, user: decode(url.username) || 'admin', password: decode(url.password) }
  }
  catch {}
  const match = /^rtsps?:\/\/(?:([^:@/?#]*)(?::([^@/?#]*))?@)?(\[[^\]]+\]|[^/:?#]+)/i.exec(source)
  if (!match || !match[3])
    throw new RelayError(400, 'Stream source has no host')
  return {
    host: match[3].replace(/^\[|\]$/g, ''),
    user: decode(match[1]) || 'admin',
    password: decode(match[2]),
  }
}

function formatUtcDateKey(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

function cameraJobKey(source, year) {
  return `${source}\u0000${year}`
}

function addDaysKey(dateKey, delta) {
  const [year, month, day] = dateKey.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day + delta))
  return formatUtcDateKey(date)
}

function buildCameraScanDates(year, todayKey) {
  const startKey = todayKey.startsWith(`${year}-`) ? todayKey : `${year}-12-31`
  const endKey = `${year}-01-01`
  const dates = []
  let current = startKey
  while (current >= endKey && dates.length < 400) {
    dates.push(current)
    current = addDaysKey(current, -1)
  }
  return dates
}

function readCameraDayRows(source, startKey, endKey) {
  const map = new Map()
  if (!dbStatements)
    return map
  try {
    const rows = dbStatements.selectCameraDays.all(activityKey(source), startKey, endKey) || []
    for (const row of rows) {
      if (!row?.date)
        continue
      map.set(row.date, {
        count: Number(row.count) || 0,
        durationMs: Number(row.duration_ms) || 0,
        sizeBytes: Number(row.size_bytes) || 0,
        updatedAt: Number(row.updated_at) || 0,
      })
    }
  }
  catch {}
  return map
}

function writeCameraDayRow(source, date, count, durationMs, sizeBytes) {
  if (!dbStatements)
    return
  try {
    dbStatements.upsertCameraDay.run(
      activityKey(source),
      date,
      Math.max(0, Math.round(count)),
      Math.max(0, Math.round(durationMs)),
      Math.max(0, Math.round(sizeBytes || 0)),
      Date.now(),
    )
  }
  catch {}
}

function cameraDayFresh(row, dateKey, todayKey) {
  if (!row)
    return false
  if ((Number(row.count) || 0) > 0 && (Number(row.sizeBytes) || 0) <= 0)
    return false
  const age = Date.now() - row.updatedAt
  if (dateKey === todayKey)
    return age < CAMERA_TODAY_CACHE_TTL_MS
  return age < CAMERA_DAY_CACHE_TTL_MS
}

function sumCameraDayRows(rows) {
  let total = 0
  for (const row of rows.values())
    total += Number(row.count) || 0
  return total
}

function publicCameraListJob(job) {
  return {
    status: job.status,
    phase: job.phase,
    percent: job.percent,
    count: job.count,
    cameraNumber: job.cameraNumber,
    year: job.year,
    activeDate: job.activeDate,
    dayPercent: job.dayPercent,
    dayCount: job.dayCount,
    processedDays: job.processedDays,
    totalDays: job.totalDays,
    message: job.message,
    error: job.error,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  }
}

function updateCameraScanPercent(job) {
  if (job.status === 'done') {
    job.percent = 100
    return
  }
  const fraction = job.activeDate ? Math.min(1, Math.max(0, job.dayPercent / 100)) : 0
  const value = job.totalDays > 0 ? ((job.processedDays + fraction) / job.totalDays) * 100 : 0
  let rounded = Math.round(value)
  if (job.status === 'running' && rounded < 1)
    rounded = 1
  job.percent = Math.max(0, Math.min(99, rounded))
}

function updateCameraScanMessage(job) {
  if (job.status === 'paused')
    return
  if (job.status === 'error') {
    job.message = `Camera listing failed: ${job.error}`
    return
  }
  if (job.status === 'done') {
    job.message = `Camera #${job.cameraNumber}: ${job.count} recording${job.count === 1 ? '' : 's'} for ${job.year}`
    return
  }
  if (job.activeDate) {
    job.message = `Checking camera #${job.cameraNumber}: ${job.activeDate} (${job.index + 1}/${job.totalDays})… ${job.dayPercent}% · ${job.dayCount} found`
  }
  else {
    job.message = `Checking camera #${job.cameraNumber} for ${job.year}…`
  }
  job.lastProgressMessage = job.message
}

function updateCameraDayProgress(job, data) {
  if (!data || typeof data !== 'object')
    return
  const percent = Number(data.percent)
  if (Number.isFinite(percent))
    job.dayPercent = Math.min(100, Math.max(0, Math.round(percent)))
  const count = Number(data.count)
  if (Number.isFinite(count))
    job.dayCount = Math.max(0, Math.round(count))
  job.updatedAt = Date.now()
  if (job.status !== 'paused') {
    updateCameraScanPercent(job)
    updateCameraScanMessage(job)
  }
}

function failCameraScanJob(job, message) {
  if (job.finishedAt)
    return
  if (job.timer) {
    clearTimeout(job.timer)
    job.timer = null
  }
  job.proc = null
  job.finishedAt = Date.now()
  job.status = 'error'
  job.phase = 'error'
  job.error = message || 'Camera listing failed'
  job.activeDate = null
  job.dayPercent = 0
  job.dayCount = 0
  job.percent = 0
  updateCameraScanMessage(job)
}

function finishCameraScanJob(job, stoppedEarly = false) {
  if (job.finishedAt)
    return
  if (job.timer) {
    clearTimeout(job.timer)
    job.timer = null
  }
  job.proc = null
  job.status = 'done'
  job.phase = 'done'
  job.activeDate = null
  job.dayPercent = 0
  job.dayCount = 0
  job.percent = 100
  job.count = sumCameraDayRows(job.rows)
  job.error = null
  job.finishedAt = Date.now()
  if (stoppedEarly) {
    job.message = `No recordings for ${CAMERA_EMPTY_DAYS_LIMIT} days — stopped scanning camera #${job.cameraNumber} for ${job.year}`
    job.lastProgressMessage = job.message
  }
  else {
    updateCameraScanMessage(job)
  }
}

function armCameraDayTimeout(job) {
  if (job.timer)
    clearTimeout(job.timer)
  job.timer = setTimeout(() => {
    job.timer = null
    if (job.proc)
      killQuietly(job.proc)
    failCameraScanJob(job, 'Camera recording list request timed out')
  }, CAMERA_LIST_TIMEOUT_MS)
  job.timer.unref?.()
}

function processCameraListStdout(job, chunk) {
  job.stdout += chunk
  for (;;) {
    const index = job.stdout.indexOf('\n')
    if (index < 0)
      break
    const line = job.stdout.slice(0, index).trim()
    job.stdout = job.stdout.slice(index + 1)
    processCameraListLine(job, line)
  }
}

function processCameraListLine(job, line) {
  if (line.startsWith('PROGRESS:')) {
    try {
      const data = JSON.parse(line.slice(9))
      if (job.activeDate) {
        if (data.phase === 'connecting') {
          job.dayPercent = 0
          job.dayCount = 0
          job.updatedAt = Date.now()
          if (job.status !== 'paused') {
            updateCameraScanPercent(job)
            updateCameraScanMessage(job)
          }
        }
        else {
          updateCameraDayProgress(job, data)
        }
      }
    }
    catch {}
  }
  else if (line.startsWith('RESULT:')) {
    try {
      job.activeResult = JSON.parse(line.slice(7))
    }
    catch {}
  }
}

function launchCameraDayProcess(job, dateKey) {
  job.activeDate = dateKey
  job.dayPercent = 0
  job.dayCount = 0
  job.activeResult = null
  job.stdout = ''
  job.stderr = ''
  job.updatedAt = Date.now()
  updateCameraScanPercent(job)
  updateCameraScanMessage(job)
  let proc
  try {
    proc = spawn(PYTHON_BIN, [
      CAMERA_LIST_SCRIPT,
      '--start',
      `${dateKey} 00:00:00`,
      '--end',
      `${dateKey} 23:59:59`,
      '--host',
      job.credentials.host,
      '--user',
      job.credentials.user,
      '--camera',
      String(job.cameraNumber),
      '--channel',
      '0',
    ], {
      cwd: APP_ROOT,
      env: { ...process.env, DVR_PASSWORD: job.credentials.password },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  }
  catch (err) {
    failCameraScanJob(job, `Cannot start camera listing: ${err.message}`)
    return
  }
  job.proc = proc
  proc.stdout.on('data', chunk => processCameraListStdout(job, String(chunk)))
  proc.stderr.on('data', (chunk) => {
    job.stderr = (job.stderr + String(chunk)).slice(-4000)
  })
  proc.on('error', (err) => {
    if (!job.finishedAt)
      failCameraScanJob(job, err.message)
  })
  proc.on('close', (code) => {
    if (job.finishedAt)
      return
    const rest = job.stdout.trim()
    if (rest)
      processCameraListLine(job, rest)
    job.stdout = ''
    const lines = job.stderr.trim().split(/\r?\n/).filter(Boolean)
    completeCameraDayProcess(job, code, lines[lines.length - 1] || '')
  })
  armCameraDayTimeout(job)
}

function storeCameraRecordingsForDay(source, dateKey, result) {
  if (!dbStatements)
    return
  try {
    const sourceId = activityKey(source)
    dbTransaction(() => {
      dbStatements.deleteCameraRecordingsForDay.run(sourceId, dateKey)
      for (const recording of result?.recordings || []) {
        if (!recording || recording.date !== dateKey)
          continue
        const match = /(\d{2}:\d{2}:\d{2})/.exec(recording.beginTime || '')
        if (!match)
          continue
        dbStatements.insertCameraRecording.run(
          sourceId,
          dateKey,
          match[1],
          recording.beginTime || '',
          recording.endTime || '',
          Math.round(Number(recording.startedAt) || 0),
          Math.round(Number(recording.endedAt) || 0),
          Math.max(0, Math.round(Number(recording.durationMs) || 0)),
          Math.max(0, Math.round(Number(recording.sizeBytes) || 0)),
          String(recording.fileName || ''),
        )
      }
    })
  }
  catch {}
}

function completeCameraDayProcess(job, code, stderrMessage) {
  if (job.finishedAt)
    return
  if (job.timer) {
    clearTimeout(job.timer)
    job.timer = null
  }
  job.proc = null
  const dateKey = job.activeDate
  const result = job.activeResult
  job.activeResult = null
  if (!dateKey || !result) {
    failCameraScanJob(job, stderrMessage || (code !== 0 ? `exit code ${code}` : 'Camera listing returned no result'))
    return
  }
  const day = (result.days || []).find(entry => entry?.date === dateKey)
  const count = day ? Number(day.count) || 0 : Number(result.total) || 0
  const durationMs = day ? Number(day.durationMs) || 0 : 0
  const sizeBytes = day ? Number(day.sizeBytes) || 0 : 0
  storeCameraRecordingsForDay(job.source, dateKey, result)
  writeCameraDayRow(job.source, dateKey, count, durationMs, sizeBytes)
  job.rows.set(dateKey, { count, durationMs, sizeBytes, updatedAt: Date.now() })
  job.count = sumCameraDayRows(job.rows)
  job.emptyStreak = count > 0 ? 0 : job.emptyStreak + 1
  job.processedDays++
  job.index++
  job.activeDate = null
  job.dayPercent = 0
  job.dayCount = 0
  job.updatedAt = Date.now()
  updateCameraScanPercent(job)
  if (job.emptyStreak >= CAMERA_EMPTY_DAYS_LIMIT) {
    finishCameraScanJob(job, true)
    return
  }
  if (job.processedDays >= job.totalDays || job.index >= job.dates.length) {
    finishCameraScanJob(job)
    return
  }
  if (job.status === 'paused')
    return
  updateCameraScanMessage(job)
  continueCameraScanJob(job)
}

function continueCameraScanJob(job) {
  if (job.finishedAt || job.status !== 'running')
    return
  while (job.index < job.dates.length) {
    const dateKey = job.dates[job.index]
    const row = job.rows.get(dateKey)
    if (!job.forceAll && cameraDayFresh(row, dateKey, job.todayKey)) {
      job.emptyStreak = (Number(row?.count) || 0) > 0 ? 0 : job.emptyStreak + 1
      job.processedDays++
      job.index++
      job.updatedAt = Date.now()
      updateCameraScanPercent(job)
      if (job.emptyStreak >= CAMERA_EMPTY_DAYS_LIMIT) {
        finishCameraScanJob(job, true)
        return
      }
      continue
    }
    launchCameraDayProcess(job, dateKey)
    return
  }
  finishCameraScanJob(job)
}

function activeCameraArchiveJob() {
  for (const job of cameraListJobs.values()) {
    if (job.status === 'running' || job.status === 'paused')
      return job
  }
  for (const job of computerDownloadJobs.values()) {
    if (job.status === 'running' || job.status === 'paused')
      return job
  }
  return null
}

function ensureCameraScanJob(rawSource, year, startKey, endKey, todayKey, forceAll = false) {
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  if (!source)
    throw new RelayError(400, 'Select a stream first')
  const streams = readStoredConfig()?.streams || []
  const streamIndex = streams.findIndex(stream => stream.source === source)
  if (streamIndex < 0)
    throw new RelayError(404, 'Stream not found in config')
  const key = cameraJobKey(source, year)
  const existing = cameraListJobs.get(key)
  if (existing && (existing.status === 'running' || existing.status === 'paused'))
    return existing
  if (activeCameraArchiveJob())
    throw new RelayError(409, 'Another camera process is already running — stop or cancel it first')
  if (cameraListJobs.size >= 50) {
    for (const [jobKey, oldJob] of cameraListJobs) {
      if (oldJob.finishedAt && Date.now() - oldJob.finishedAt > 10 * 60 * 1000)
        cameraListJobs.delete(jobKey)
    }
  }
  const rows = readCameraDayRows(source, startKey, endKey)
  const dates = buildCameraScanDates(year, todayKey)
  const hasStale = forceAll || dates.some(dateKey => !cameraDayFresh(rows.get(dateKey), dateKey, todayKey))
  if (!hasStale)
    return existing && existing.status === 'done' ? existing : null
  const credentials = parseArchiveSourceCredentials(source)
  const job = {
    key,
    source,
    credentials,
    year,
    cameraNumber: streamIndex + 1,
    status: 'running',
    phase: 'listing',
    percent: 0,
    count: sumCameraDayRows(rows),
    activeDate: null,
    dayPercent: 0,
    dayCount: 0,
    emptyStreak: 0,
    processedDays: 0,
    totalDays: dates.length,
    rows,
    dates,
    index: 0,
    todayKey,
    forceAll,
    message: `Checking camera #${streamIndex + 1} for ${year}…`,
    lastProgressMessage: '',
    error: null,
    startedAt: Date.now(),
    updatedAt: Date.now(),
    finishedAt: null,
    proc: null,
    timer: null,
    stdout: '',
    stderr: '',
    activeResult: null,
  }
  job.lastProgressMessage = job.message
  cameraListJobs.set(key, job)
  continueCameraScanJob(job)
  return job
}

function getCameraCalendarState(rawSource, startKey, endKey, year) {
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  if (!source)
    throw new RelayError(400, 'Select a stream first')
  const job = cameraListJobs.get(cameraJobKey(source, year)) || null
  const rows = readCameraDayRows(source, startKey, endKey)
  const cameraDays = []
  let totalClips = 0
  let totalSizeBytes = 0
  for (const [date, row] of rows) {
    if (date < startKey || date > endKey)
      continue
    const clipCount = Number(row.count) || 0
    if (clipCount <= 0)
      continue
    cameraDays.push({
      date,
      clipCount,
      durationMs: Number(row.durationMs) || 0,
      maxVideo: null,
      maxAudio: null,
    })
    totalClips += clipCount
    totalSizeBytes += Number(row.sizeBytes) || 0
  }
  cameraDays.sort((a, b) => a.date.localeCompare(b.date))
  return { days: cameraDays, totalClips, totalSizeBytes, job }
}

function controlCameraListJob(rawSource, rawYear, action, rawToday) {
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  const year = Number(rawYear)
  if (!source)
    throw new RelayError(400, 'Select a stream first')
  if (!Number.isInteger(year) || year < 2000 || year > 2100)
    throw new RelayError(400, 'Invalid year')
  if (action === 'cancel') {
    const key = cameraJobKey(source, year)
    const job = cameraListJobs.get(key)
    if (!job)
      return null
    if (job.timer) {
      clearTimeout(job.timer)
      job.timer = null
    }
    if (job.proc) {
      try {
        job.proc.kill('SIGKILL')
      }
      catch {}
      job.proc = null
    }
    cameraListJobs.delete(key)
    return null
  }
  if (action === 'rescan') {
    const today = typeof rawToday === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawToday)
      ? rawToday
      : formatUtcDateKey(new Date())
    const job = ensureCameraScanJob(source, year, `${year}-01-01`, `${year}-12-31`, today, true)
    if (!job)
      throw new RelayError(500, 'Cannot start camera rescan')
    return publicCameraListJob(job)
  }
  if (action !== 'pause' && action !== 'resume')
    throw new RelayError(400, 'Invalid action')
  const job = cameraListJobs.get(cameraJobKey(source, year))
  if (!job)
    throw new RelayError(404, 'No camera listing job')
  if (action === 'pause') {
    if (job.status !== 'running')
      return publicCameraListJob(job)
    if (job.timer) {
      clearTimeout(job.timer)
      job.timer = null
    }
    if (job.proc) {
      try {
        job.proc.kill('SIGSTOP')
      }
      catch {}
    }
    job.status = 'paused'
    job.updatedAt = Date.now()
    job.message = job.activeDate
      ? `Paused — ${job.activeDate} · ${job.dayPercent}% (${job.processedDays}/${job.totalDays} days)`
      : `Paused — ${job.processedDays}/${job.totalDays} days`
    return publicCameraListJob(job)
  }
  if (job.status !== 'paused')
    return publicCameraListJob(job)
  job.status = 'running'
  job.updatedAt = Date.now()
  if (job.proc) {
    job.message = job.lastProgressMessage || `Checking camera #${job.cameraNumber}…`
    try {
      job.proc.kill('SIGCONT')
    }
    catch {}
    armCameraDayTimeout(job)
  }
  else {
    updateCameraScanMessage(job)
    continueCameraScanJob(job)
  }
  return publicCameraListJob(job)
}

function publicComputerDownloadJob(job) {
  return {
    status: job.status,
    phase: job.phase,
    percent: job.percent,
    activeDate: job.activeDate,
    dayTotal: job.dayTotal,
    dayIndex: job.dayIndex,
    dayProcessed: job.dayProcessed,
    dayFailed: job.dayFailed,
    processedDays: job.processedDays,
    totalDays: job.totalDays,
    cameraNumber: job.cameraNumber,
    year: job.year,
    message: job.message,
    error: job.error,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  }
}

function getComputerDownloadJob(rawSource, rawYear) {
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  const year = Number(rawYear)
  if (!source || !Number.isInteger(year))
    return null
  return computerDownloadJobs.get(cameraJobKey(source, year)) || null
}

function computerDownloadMessage(job) {
  if (job.status === 'paused')
    return
  if (job.status === 'done') {
    if (job.stoppedEarly)
      job.message = `No recordings for ${CAMERA_EMPTY_DAYS_LIMIT} days — stopped downloading camera #${job.cameraNumber} for ${job.year}`
    else
      job.message = `Camera #${job.cameraNumber}: download finished for ${job.year}`
    job.lastProgressMessage = job.message
    return
  }
  if (job.status === 'error') {
    job.message = `Download failed: ${job.error}`
    job.lastProgressMessage = job.message
    return
  }
  if (!job.activeDate) {
    job.message = `Preparing download from camera #${job.cameraNumber} for ${job.year}…`
  }
  else if (job.dayTotal > 0) {
    const phase = job.phase === 'transcoding'
      ? 'transcoding'
      : job.phase === 'downloading'
        ? 'downloading'
        : job.phase === 'done' || job.phase === 'item-done'
          ? 'done'
          : job.phase || 'listing'
    const position = phase === 'done'
      ? `${job.dayProcessed}/${job.dayTotal}`
      : `${Math.max(1, job.dayIndex)}/${job.dayTotal}`
    job.message = `${job.activeDate} · ${position} · ${phase}`
  }
  else {
    job.message = `${job.activeDate} · checking camera`
  }
  job.lastProgressMessage = job.message
}

function updateComputerDayPercent(job) {
  if (job.dayTotal <= 0) {
    job.percent = 0
    return
  }
  if (job.phase === 'done') {
    job.percent = 100
    return
  }
  if (job.phase === 'item-done') {
    job.percent = Math.max(0, Math.min(99, Math.round((job.dayProcessed / job.dayTotal) * 100)))
    return
  }
  if (job.phase === 'downloading' || job.phase === 'transcoding') {
    const index = Math.max(1, job.dayIndex || 1)
    job.percent = Math.max(1, Math.min(99, Math.round(((index - 0.5) / job.dayTotal) * 100)))
    return
  }
  job.percent = 0
}

function updateComputerDownloadProgress(job, data) {
  if (!data || typeof data !== 'object')
    return
  const num = value => (value === undefined || value === null ? null : Number(value))
  const total = num(data.total)
  const processed = num(data.processed)
  const index = num(data.index)
  const failed = num(data.failed)
  if (total !== null && Number.isFinite(total))
    job.dayTotal = Math.max(0, total)
  if (processed !== null && Number.isFinite(processed))
    job.dayProcessed = Math.max(0, processed)
  if (index !== null && Number.isFinite(index))
    job.dayIndex = Math.max(0, index)
  if (failed !== null && Number.isFinite(failed))
    job.dayFailed = Math.max(0, failed)
  const phase = typeof data.phase === 'string' ? data.phase : job.phase
  job.phase = phase
  if (phase === 'done')
    job.dayFinished = true
  if (phase === 'error')
    job.scriptError = typeof data.error === 'string' ? data.error : 'Archive error'
  job.updatedAt = Date.now()
  updateComputerDayPercent(job)
  if (job.status !== 'paused')
    computerDownloadMessage(job)
  if (phase === 'item-done' && data.skipped !== true && !data.error)
    invalidateArchiveCache()
}

function processComputerStdout(job, chunk) {
  job.stdout += chunk
  for (;;) {
    const index = job.stdout.indexOf('\n')
    if (index < 0)
      break
    const line = job.stdout.slice(0, index).trim()
    job.stdout = job.stdout.slice(index + 1)
    processComputerLine(job, line)
  }
}

function processComputerLine(job, line) {
  if (!line.startsWith('PROGRESS:'))
    return
  try {
    updateComputerDownloadProgress(job, JSON.parse(line.slice(9)))
  }
  catch {}
}

function signalComputerProcess(proc, signal) {
  if (!proc || proc.exitCode !== null)
    return
  try {
    if (process.platform !== 'win32' && proc.pid)
      process.kill(-proc.pid, signal)
    else
      proc.kill(signal)
  }
  catch {
    try {
      proc.kill(signal)
    }
    catch {}
  }
}

function armComputerDownloadTimeout(job) {
  if (job.timer)
    clearTimeout(job.timer)
  job.timer = setTimeout(() => {
    job.timer = null
    if (job.proc)
      signalComputerProcess(job.proc, 'SIGTERM')
    failComputerDownloadJob(job, 'Download timed out')
  }, 60 * 60 * 1000)
  job.timer.unref?.()
}

function failComputerDownloadJob(job, message) {
  if (job.finishedAt)
    return
  if (job.timer) {
    clearTimeout(job.timer)
    job.timer = null
  }
  job.proc = null
  job.finishedAt = Date.now()
  job.status = 'error'
  job.phase = 'error'
  job.error = message || 'Download failed'
  job.activeDate = null
  job.percent = 0
  computerDownloadMessage(job)
}

function finishComputerDownloadJob(job, stoppedEarly = false) {
  if (job.finishedAt)
    return
  if (job.timer) {
    clearTimeout(job.timer)
    job.timer = null
  }
  job.proc = null
  job.status = 'done'
  job.phase = 'done'
  job.activeDate = null
  job.percent = 100
  job.stoppedEarly = stoppedEarly
  job.finishedAt = Date.now()
  invalidateArchiveCache()
  computerDownloadMessage(job)
}

function completeComputerDay(job, code, stderrMessage) {
  if (job.finishedAt)
    return
  if (job.timer) {
    clearTimeout(job.timer)
    job.timer = null
  }
  job.proc = null
  if (job.scriptError || (!job.dayFinished && code !== 0)) {
    failComputerDownloadJob(job, job.scriptError || stderrMessage || (code !== 0 ? `exit code ${code}` : 'Download failed'))
    return
  }
  const dayTotal = job.dayTotal
  job.emptyStreak = dayTotal > 0 ? 0 : job.emptyStreak + 1
  job.processedDays++
  job.index++
  job.activeDate = null
  job.dayTotal = 0
  job.dayIndex = 0
  job.dayProcessed = 0
  job.dayFailed = 0
  job.percent = 0
  job.updatedAt = Date.now()
  invalidateArchiveCache()
  if (job.emptyStreak >= CAMERA_EMPTY_DAYS_LIMIT) {
    finishComputerDownloadJob(job, true)
    return
  }
  if (job.processedDays >= job.totalDays || job.index >= job.dates.length) {
    finishComputerDownloadJob(job)
    return
  }
  if (job.status === 'paused')
    return
  continueComputerDownloadJob(job)
}

function launchComputerDownloadDay(job, dateKey) {
  job.activeDate = dateKey
  job.phase = 'listing'
  job.percent = 0
  job.dayTotal = 0
  job.dayIndex = 0
  job.dayProcessed = 0
  job.dayFailed = 0
  job.dayFinished = false
  job.scriptError = null
  job.stdout = ''
  job.stderr = ''
  job.updatedAt = Date.now()
  computerDownloadMessage(job)
  let proc
  try {
    proc = spawn(PYTHON_BIN, [
      ARCHIVE_SCRIPT,
      '--start',
      `${dateKey} 00:00:00`,
      '--end',
      `${dateKey} 23:59:59`,
      '--host',
      job.credentials.host,
      '--user',
      job.credentials.user,
      '--camera',
      String(job.cameraNumber),
    ], {
      cwd: path.join(APP_ROOT, 'python-dvr'),
      env: {
        ...process.env,
        DVR_PASSWORD: job.credentials.password,
        OUTPUT_DIR: RECORDINGS_DIR,
        PYTHONUNBUFFERED: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    })
  }
  catch (err) {
    failComputerDownloadJob(job, `Cannot start Python: ${err.message}`)
    return
  }
  job.proc = proc
  proc.stdout.setEncoding('utf8')
  proc.stderr.setEncoding('utf8')
  proc.stdout.on('data', chunk => processComputerStdout(job, String(chunk)))
  proc.stderr.on('data', (chunk) => {
    job.stderr = (job.stderr + String(chunk)).slice(-4000)
  })
  proc.on('error', (err) => {
    if (!job.finishedAt)
      failComputerDownloadJob(job, err.code === 'ENOENT' ? 'python3 not found in the app container' : err.message)
  })
  proc.on('close', (code) => {
    if (job.finishedAt)
      return
    const rest = job.stdout.trim()
    if (rest)
      processComputerLine(job, rest)
    job.stdout = ''
    const lines = job.stderr.trim().split(/\r?\n/).filter(Boolean)
    completeComputerDay(job, code, lines[lines.length - 1] || '')
  })
  armComputerDownloadTimeout(job)
}

function continueComputerDownloadJob(job) {
  if (job.finishedAt || job.status !== 'running')
    return
  if (job.index >= job.dates.length) {
    finishComputerDownloadJob(job)
    return
  }
  launchComputerDownloadDay(job, job.dates[job.index])
}

function controlComputerDownloadJob(rawSource, rawYear, action, rawToday) {
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  const year = Number(rawYear)
  if (!source)
    throw new RelayError(400, 'Select a stream first')
  if (!Number.isInteger(year) || year < 2000 || year > 2100)
    throw new RelayError(400, 'Invalid year')
  if (!['start', 'pause', 'resume', 'cancel'].includes(action))
    throw new RelayError(400, 'Invalid action')
  const key = cameraJobKey(source, year)
  if (action === 'cancel') {
    const job = computerDownloadJobs.get(key)
    if (!job)
      return null
    if (job.timer) {
      clearTimeout(job.timer)
      job.timer = null
    }
    if (job.proc) {
      signalComputerProcess(job.proc, 'SIGKILL')
      job.proc = null
    }
    job.finishedAt = Date.now()
    computerDownloadJobs.delete(key)
    return null
  }
  if (action === 'start') {
    const streams = readStoredConfig()?.streams || []
    const streamIndex = streams.findIndex(stream => stream.source === source)
    if (streamIndex < 0)
      throw new RelayError(404, 'Stream not found in config')
    const existing = computerDownloadJobs.get(key)
    if (existing && (existing.status === 'running' || existing.status === 'paused'))
      return publicComputerDownloadJob(existing)
    if (activeCameraArchiveJob())
      throw new RelayError(409, 'Another camera process is already running — stop or cancel it first')
    const today = typeof rawToday === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawToday)
      ? rawToday
      : formatUtcDateKey(new Date())
    const dates = buildCameraScanDates(year, today)
    const credentials = parseArchiveSourceCredentials(source)
    const job = {
      key,
      source,
      credentials,
      year,
      cameraNumber: streamIndex + 1,
      status: 'running',
      phase: 'idle',
      percent: 0,
      activeDate: null,
      dayTotal: 0,
      dayIndex: 0,
      dayProcessed: 0,
      dayFailed: 0,
      processedDays: 0,
      totalDays: dates.length,
      emptyStreak: 0,
      dates,
      index: 0,
      message: `Preparing download from camera #${streamIndex + 1} for ${year}…`,
      lastProgressMessage: '',
      error: null,
      startedAt: Date.now(),
      updatedAt: Date.now(),
      finishedAt: null,
      stoppedEarly: false,
      proc: null,
      timer: null,
      stdout: '',
      stderr: '',
      dayFinished: false,
      scriptError: null,
    }
    job.lastProgressMessage = job.message
    computerDownloadJobs.set(key, job)
    continueComputerDownloadJob(job)
    return publicComputerDownloadJob(job)
  }
  const job = computerDownloadJobs.get(key)
  if (!job)
    throw new RelayError(404, 'No computer download job')
  if (action === 'pause') {
    if (job.status !== 'running')
      return publicComputerDownloadJob(job)
    if (job.timer) {
      clearTimeout(job.timer)
      job.timer = null
    }
    if (job.proc)
      signalComputerProcess(job.proc, 'SIGSTOP')
    job.status = 'paused'
    job.updatedAt = Date.now()
    const progress = job.dayTotal > 0
      ? `${job.activeDate || ''} · ${Math.max(1, job.dayIndex)}/${job.dayTotal} · ${job.phase}`
      : `${job.activeDate || ''} · paused`
    job.message = `Paused — ${progress}`
    return publicComputerDownloadJob(job)
  }
  if (job.status !== 'paused')
    return publicComputerDownloadJob(job)
  job.status = 'running'
  job.updatedAt = Date.now()
  if (job.proc) {
    job.message = job.lastProgressMessage || `Resuming download…`
    if (job.proc)
      signalComputerProcess(job.proc, 'SIGCONT')
    armComputerDownloadTimeout(job)
  }
  else {
    computerDownloadMessage(job)
    continueComputerDownloadJob(job)
  }
  return publicComputerDownloadJob(job)
}

function getWebdavConfig() {
  const config = readStoredConfig()
  const webdav = (config?.endpoints || []).find(endpoint => endpoint?.type === 'webdav')
  if (!webdav || !webdav.enabled || !webdav.url)
    throw new RelayError(400, 'WebDAV endpoint is not configured')
  let url
  try {
    url = new URL(webdav.url)
  }
  catch {
    throw new RelayError(400, 'Invalid WebDAV URL')
  }
  const basePath = [
    url.pathname.replace(/^\/+|\/+$/g, ''),
    String(webdav.remotePath || '').replace(/^\/+|\/+$/g, ''),
  ].filter(Boolean).join('/')
  return {
    url,
    basePath,
    username: webdav.username || '',
    password: webdav.password || '',
  }
}

function webdavAuthHeader(wd) {
  return `Basic ${Buffer.from(`${wd.username}:${wd.password}`).toString('base64')}`
}

function webdavUrlFor(wd, relativePath = '', isDir = false) {
  const url = new URL(wd.url.toString())
  const full = [wd.basePath, relativePath].filter(Boolean).join('/')
  url.pathname = `/${full.split('/').filter(Boolean).map(segment => encodeURIComponent(segment)).join('/')}`
  if (isDir && !url.pathname.endsWith('/'))
    url.pathname += '/'
  return url.toString()
}

function cloudMimeType(fileName) {
  if (fileName.endsWith('.mp4'))
    return 'video/mp4'
  if (fileName.endsWith('.json'))
    return 'application/json'
  if (fileName.endsWith('.jpg') || fileName.endsWith('.jpeg'))
    return 'image/jpeg'
  return 'application/octet-stream'
}

let webdavRequestChain = Promise.resolve()
const WEBDAV_REQUEST_GAP_MS = 80

function withWebdavLock(fn) {
  const run = webdavRequestChain.then(fn, fn)
  const next = () => new Promise(resolve => setTimeout(resolve, WEBDAV_REQUEST_GAP_MS))
  webdavRequestChain = run.then(next, next)
  return run
}

function isRetryableWebdavError(err) {
  if (!err || err.name === 'AbortError')
    return false
  const code = String(err.code || '')
  const message = String(err.message || '')
  return ['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'ECONNABORTED', 'EAI_AGAIN'].includes(code)
    || /socket hang up|ECONNRESET|aborted|timed out/i.test(message)
}

function webdavRawRequest(urlString, options = {}) {
  const makeAbortError = () => {
    const err = new Error('WebDAV request paused')
    err.name = 'AbortError'
    return err
  }
  if (options.signal?.aborted)
    return Promise.reject(makeAbortError())
  return withWebdavLock(async () => {
    let lastError
    for (let attempt = 0; attempt < 3; attempt++) {
      if (options.signal?.aborted)
        throw makeAbortError()
      try {
        return await webdavRawRequestOnce(urlString, options)
      }
      catch (err) {
        if (err?.name === 'AbortError' || options.signal?.aborted)
          throw err
        lastError = err
        if (!isRetryableWebdavError(err) || attempt === 2)
          throw err
        await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)))
      }
    }
    throw lastError
  })
}

function webdavRawRequestOnce(urlString, { method = 'GET', headers = {}, bodyPath = null, size = 0, contentType = '', signal = null } = {}) {
  const makeAbortError = () => {
    const err = new Error('WebDAV request paused')
    err.name = 'AbortError'
    return err
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(makeAbortError())
      return
    }
    const url = new URL(urlString)
    const requestFn = url.protocol === 'https:' ? httpsRequest : httpRequest
    let settled = false
    let stream = null
    let req = null
    let abortHandler = null
    const cleanup = () => {
      if (signal && abortHandler)
        signal.removeEventListener('abort', abortHandler)
    }
    const finish = (fn, value) => {
      if (settled)
        return
      settled = true
      cleanup()
      fn(value)
    }
    abortHandler = () => {
      if (stream)
        stream.destroy()
      if (req)
        req.destroy()
      finish(reject, makeAbortError())
    }
    const requestHeaders = { ...headers, Connection: 'close' }
    if (bodyPath) {
      requestHeaders['Content-Length'] = String(size)
      if (contentType)
        requestHeaders['Content-Type'] = contentType
    }
    try {
      req = requestFn(url, { method, headers: requestHeaders, agent: false }, (res) => {
        const chunks = []
        let total = 0
        res.on('data', (chunk) => {
          if (method !== 'HEAD' && total < 65536) {
            chunks.push(chunk)
            total += chunk.length
          }
        })
        res.on('end', () => {
          finish(resolve, {
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        })
        res.on('error', err => finish(reject, err))
      })
    }
    catch (err) {
      finish(reject, err)
      return
    }
    req.on('error', err => finish(reject, err))
    req.setTimeout(120_000, () => {
      req.destroy(new Error('WebDAV request timed out'))
    })
    if (signal)
      signal.addEventListener('abort', abortHandler, { once: true })
    if (bodyPath) {
      stream = createReadStream(bodyPath)
      stream.on('error', (err) => {
        req.destroy()
        finish(reject, err)
      })
      stream.pipe(req)
    }
    else {
      req.end()
    }
  })
}

async function webdavFileInfo(wd, relativePath, signal) {
  const url = webdavUrlFor(wd, relativePath)
  const auth = webdavAuthHeader(wd)
  try {
    const res = await webdavRawRequest(url, {
      method: 'HEAD',
      headers: { Authorization: auth },
      signal,
    })
    if (res.status === 404)
      return { exists: false, size: null }
    if (res.status === 401 || res.status === 403)
      throw new RelayError(502, `WebDAV HTTP ${res.status}`)
    if (res.status >= 200 && res.status < 300) {
      const rawLength = res.headers['content-length']
      const length = rawLength === undefined ? NaN : Number(Array.isArray(rawLength) ? rawLength[0] : rawLength)
      if (Number.isFinite(length) && length >= 0)
        return { exists: true, size: length }
    }
    if (![405, 501].includes(res.status) && !(res.status >= 200 && res.status < 300))
      throw new RelayError(502, `WebDAV HTTP ${res.status}`)
  }
  catch (err) {
    if (err?.name === 'AbortError' || err instanceof RelayError)
      throw err
    throw new RelayError(502, `WebDAV request failed: ${err.message}`)
  }
  const res = await webdavRawRequest(url, {
    method: 'PROPFIND',
    headers: { Authorization: auth, Depth: '0' },
    signal,
  })
  if (res.status === 404)
    return { exists: false, size: null }
  if (res.status === 401 || res.status === 403)
    throw new RelayError(502, `WebDAV HTTP ${res.status}`)
  if (res.status !== 207 && !(res.status >= 200 && res.status < 300))
    throw new RelayError(502, `WebDAV HTTP ${res.status}`)
  const match = /<(?:[a-z0-9]+:)?getcontentlength[^>]*>(\d+)</i.exec(res.body)
  return { exists: true, size: match ? Number(match[1]) : null }
}

async function webdavEnsureDir(wd, dirPath, job, signal) {
  if (!dirPath || job.ensuredDirs.has(dirPath))
    return
  const slash = dirPath.lastIndexOf('/')
  if (slash >= 0)
    await webdavEnsureDir(wd, dirPath.slice(0, slash), job, signal)
  const res = await webdavRawRequest(webdavUrlFor(wd, dirPath, true), {
    method: 'MKCOL',
    headers: { Authorization: webdavAuthHeader(wd) },
    signal,
  })
  if (res.status === 401 || res.status === 403)
    throw new RelayError(502, `WebDAV MKCOL HTTP ${res.status}`)
  if (![200, 201, 204, 301, 405].includes(res.status))
    throw new RelayError(502, `WebDAV MKCOL HTTP ${res.status}`)
  job.ensuredDirs.add(dirPath)
}

async function webdavPutFile(wd, relativePath, filePath, size, signal) {
  const res = await webdavRawRequest(webdavUrlFor(wd, relativePath), {
    method: 'PUT',
    headers: { Authorization: webdavAuthHeader(wd) },
    bodyPath: filePath,
    size,
    contentType: cloudMimeType(relativePath),
    signal,
  })
  if (res.status < 200 || res.status >= 300)
    throw new RelayError(502, `WebDAV PUT HTTP ${res.status}`)
}
async function listLocalArchiveCloudFiles(source, dateKey) {
  const camera = resolveArchiveCameras(source)[0]
  if (!camera)
    throw new RelayError(404, 'Stream not found in config')
  const dayDir = path.join(RECORDINGS_DIR, camera.folder, dateKey)
  const entries = await readdir(dayDir, { withFileTypes: true }).catch(() => [])
  const files = []
  let videoCount = 0
  for (const recEntry of entries.filter(entry => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const recDir = path.join(dayDir, recEntry.name)
    let videoInfo
    try {
      videoInfo = await stat(path.join(recDir, 'video.mp4'))
    }
    catch {
      continue
    }
    if (!videoInfo.isFile() || videoInfo.size <= 0)
      continue
    videoCount++
    for (const fileName of ['meta.json', 'thumb.jpg', 'video.mp4']) {
      const filePath = path.join(recDir, fileName)
      let info
      try {
        info = await stat(filePath)
      }
      catch {
        continue
      }
      if (!info.isFile() || info.size <= 0)
        continue
      files.push({
        date: dateKey,
        recording: recEntry.name,
        fileName,
        filePath,
        relativePath: `recordings/${camera.folder}/${dateKey}/${recEntry.name}/${fileName}`,
        sizeBytes: info.size,
        videoIndex: videoCount,
        isVideo: fileName === 'video.mp4',
      })
    }
  }
  return { camera, files, videoCount }
}

function upsertCloudFileRecord(source, file) {
  if (!dbStatements)
    return
  try {
    dbStatements.upsertCloudFile.run(
      activityKey(source),
      file.date,
      file.recording,
      file.fileName,
      file.relativePath,
      Math.max(0, Math.round(file.sizeBytes)),
      Date.now(),
    )
  }
  catch {}
}

function readCloudDayCounts(source, startKey, endKey) {
  if (!dbStatements)
    return []
  try {
    return dbStatements.selectCloudDays.all(activityKey(source), startKey, endKey)
      .map(row => ({ date: row.date, count: Number(row.count) || 0 }))
      .filter(row => row.date && row.count > 0)
  }
  catch {
    return []
  }
}

function publicCloudUploadJob(job) {
  return {
    status: job.status,
    phase: job.phase,
    percent: job.percent,
    activeDate: job.activeDate,
    dayTotal: job.dayTotal,
    dayIndex: job.dayIndex,
    dayProcessed: job.dayProcessed,
    dayFailed: job.dayFailed,
    processedDays: job.processedDays,
    totalDays: job.totalDays,
    cameraNumber: job.cameraNumber,
    year: job.year,
    message: job.message,
    error: job.error,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  }
}

function getArchiveJobsStatus(rawSource, rawYear) {
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  const year = Number(rawYear)
  if (!source || !Number.isInteger(year))
    return { camera: null, computer: null, cloud: null }
  const key = cameraJobKey(source, year)
  const camera = cameraListJobs.get(key)
  const computer = computerDownloadJobs.get(key)
  const cloud = cloudUploadJobs.get(key)
  return {
    camera: camera ? publicCameraListJob(camera) : null,
    computer: computer ? publicComputerDownloadJob(computer) : null,
    cloud: cloud ? publicCloudUploadJob(cloud) : null,
  }
}

function getCloudUploadJob(rawSource, rawYear) {
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  const year = Number(rawYear)
  if (!source || !Number.isInteger(year))
    return null
  return cloudUploadJobs.get(cameraJobKey(source, year)) || null
}

function cloudUploadMessage(job) {
  if (job.status === 'paused')
    return
  if (job.status === 'error') {
    job.message = `Upload failed: ${job.error}`
    job.lastProgressMessage = job.message
    return
  }
  if (job.status === 'done') {
    if (job.stoppedEarly)
      job.message = `No local recordings for ${CAMERA_EMPTY_DAYS_LIMIT} days — stopped cloud upload for ${job.year}`
    else
      job.message = `Cloud upload finished for ${job.year}`
    job.lastProgressMessage = job.message
    return
  }
  if (!job.activeDate) {
    job.message = `Preparing cloud upload for ${job.year}…`
  }
  else if (job.dayTotal > 0) {
    const phase = job.phase === 'uploading' ? 'uploading' : job.phase === 'done' ? 'done' : job.phase || 'uploading'
    const position = phase === 'done'
      ? `${job.dayProcessed}/${job.dayTotal}`
      : `${Math.max(1, job.dayIndex)}/${job.dayTotal}`
    job.message = `${job.activeDate} · ${position} · ${phase}`
  }
  else {
    job.message = `${job.activeDate} · checking local files`
  }
  job.lastProgressMessage = job.message
}

function updateCloudUploadPercent(job) {
  if (job.dayTotal <= 0) {
    job.percent = 0
    return
  }
  if (job.phase === 'done') {
    job.percent = 100
    return
  }
  if (job.phase === 'uploading') {
    job.percent = Math.max(1, Math.min(99, Math.round(((job.dayProcessed + 0.5) / job.dayTotal) * 100)))
    return
  }
  job.percent = 0
}

function failCloudUploadJob(job, message) {
  if (job.finishedAt)
    return
  job.fileBusy = false
  job.abortController = null
  job.finishedAt = Date.now()
  job.status = 'error'
  job.phase = 'error'
  job.error = message || 'Upload failed'
  job.activeDate = null
  job.percent = 0
  job.files = []
  cloudUploadMessage(job)
}

function finishCloudUploadJob(job, stoppedEarly = false) {
  if (job.finishedAt)
    return
  job.fileBusy = false
  job.abortController = null
  job.status = 'done'
  job.phase = 'done'
  job.activeDate = null
  job.files = []
  job.percent = 100
  job.stoppedEarly = stoppedEarly
  job.finishedAt = Date.now()
  cloudUploadMessage(job)
}

function completeCloudUploadDay(job) {
  if (job.finishedAt)
    return
  const hadLocal = job.dayTotal > 0
  job.emptyStreak = hadLocal ? 0 : job.emptyStreak + 1
  job.processedDays++
  job.index++
  job.activeDate = null
  job.files = []
  job.fileIndex = 0
  job.dayTotal = 0
  job.dayIndex = 0
  job.dayProcessed = 0
  job.dayFailed = 0
  job.percent = 0
  job.fileBusy = false
  job.abortController = null
  job.dayPreparing = false
  job.updatedAt = Date.now()
  if (job.emptyStreak >= CAMERA_EMPTY_DAYS_LIMIT) {
    finishCloudUploadJob(job, true)
    return
  }
  if (job.processedDays >= job.totalDays || job.index >= job.dates.length) {
    finishCloudUploadJob(job)
    return
  }
  if (job.status !== 'running')
    return
  continueCloudUploadJob(job)
}

async function startCloudUploadDay(job, dateKey) {
  if (job.finishedAt || job.status !== 'running')
    return
  job.activeDate = dateKey
  job.phase = 'listing'
  job.percent = 0
  job.dayTotal = 0
  job.dayIndex = 0
  job.dayProcessed = 0
  job.dayFailed = 0
  job.files = []
  job.fileIndex = 0
  job.fileBusy = false
  job.abortController = null
  job.dayPreparing = true
  job.ensuredDirs = new Set()
  job.updatedAt = Date.now()
  cloudUploadMessage(job)
  let listing
  try {
    listing = await listLocalArchiveCloudFiles(job.source, dateKey)
  }
  catch (err) {
    job.dayPreparing = false
    failCloudUploadJob(job, err instanceof RelayError ? err.message : (err?.message || 'Cannot read local archive'))
    return
  }
  job.dayPreparing = false
  if (job.finishedAt || job.activeDate !== dateKey)
    return
  job.files = listing.files
  job.dayTotal = listing.videoCount
  job.fileIndex = 0
  job.dayIndex = 0
  job.dayProcessed = 0
  job.updatedAt = Date.now()
  if (!listing.files.length) {
    cloudUploadMessage(job)
    completeCloudUploadDay(job)
    return
  }
  if (job.status !== 'running')
    return
  void processNextCloudFile(job)
}

async function processNextCloudFile(job) {
  if (job.finishedAt || job.status !== 'running' || job.fileBusy)
    return
  if (job.fileIndex >= job.files.length) {
    completeCloudUploadDay(job)
    return
  }
  const file = job.files[job.fileIndex]
  job.fileBusy = true
  job.dayIndex = file.videoIndex || job.dayIndex || 1
  job.phase = 'uploading'
  job.updatedAt = Date.now()
  updateCloudUploadPercent(job)
  cloudUploadMessage(job)
  const controller = new AbortController()
  job.abortController = controller
  try {
    const wd = getWebdavConfig()
    const remote = await webdavFileInfo(wd, file.relativePath, controller.signal)
    const alreadyUploaded = remote.exists && remote.size !== null && remote.size === file.sizeBytes
    if (!alreadyUploaded) {
      const slash = file.relativePath.lastIndexOf('/')
      if (slash > 0)
        await webdavEnsureDir(wd, file.relativePath.slice(0, slash), job, controller.signal)
      await webdavPutFile(wd, file.relativePath, file.filePath, file.sizeBytes, controller.signal)
    }
    if (controller.signal.aborted || job.status === 'paused' || job.finishedAt) {
      if (job.abortController === controller) {
        job.fileBusy = false
        job.abortController = null
      }
      return
    }
    upsertCloudFileRecord(job.source, file)
    job.fileBusy = false
    job.abortController = null
    job.fileIndex++
    if (file.isVideo)
      job.dayProcessed++
    job.updatedAt = Date.now()
    if (job.fileIndex >= job.files.length) {
      completeCloudUploadDay(job)
      return
    }
    void processNextCloudFile(job)
  }
  catch (err) {
    if (job.abortController === controller) {
      job.fileBusy = false
      job.abortController = null
    }
    if (controller.signal.aborted || job.status === 'paused' || err?.name === 'AbortError')
      return
    const message = err instanceof RelayError ? err.message : (err?.message || 'Upload failed')
    failCloudUploadJob(job, `${file.relativePath}: ${message}`)
  }
}

function continueCloudUploadJob(job) {
  if (job.finishedAt || job.status !== 'running')
    return
  if (job.index >= job.dates.length) {
    finishCloudUploadJob(job)
    return
  }
  void startCloudUploadDay(job, job.dates[job.index])
}

async function resumeCloudUploadJob(job) {
  for (let i = 0; i < 10 && job.fileBusy; i++)
    await new Promise(resolve => setTimeout(resolve, 50))
  if (job.finishedAt || job.status !== 'running')
    return
  if (job.files.length > 0 && job.fileIndex < job.files.length) {
    void processNextCloudFile(job)
    return
  }
  if (job.dayPreparing)
    return
  if (!job.activeDate)
    continueCloudUploadJob(job)
}

function controlCloudUploadJob(rawSource, rawYear, action, rawToday) {
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  const year = Number(rawYear)
  if (!source)
    throw new RelayError(400, 'Select a stream first')
  if (!Number.isInteger(year) || year < 2000 || year > 2100)
    throw new RelayError(400, 'Invalid year')
  if (!['start', 'pause', 'resume', 'cancel'].includes(action))
    throw new RelayError(400, 'Invalid action')
  const key = cameraJobKey(source, year)
  if (action === 'cancel') {
    const job = cloudUploadJobs.get(key)
    if (!job)
      return null
    if (job.abortController)
      job.abortController.abort()
    job.finishedAt = Date.now()
    job.files = []
    cloudUploadJobs.delete(key)
    return null
  }
  if (action === 'start') {
    const streams = readStoredConfig()?.streams || []
    const streamIndex = streams.findIndex(stream => stream.source === source)
    if (streamIndex < 0)
      throw new RelayError(404, 'Stream not found in config')
    getWebdavConfig()
    const existing = cloudUploadJobs.get(key)
    if (existing && (existing.status === 'running' || existing.status === 'paused'))
      return publicCloudUploadJob(existing)
    for (const [jobKey, other] of cloudUploadJobs) {
      if (jobKey !== key && (other.status === 'running' || other.status === 'paused'))
        throw new RelayError(409, 'Another WebDAV upload is already running — stop or cancel it first')
    }
    const today = typeof rawToday === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawToday)
      ? rawToday
      : formatUtcDateKey(new Date())
    const dates = buildCameraScanDates(year, today)
    const job = {
      key,
      source,
      year,
      cameraNumber: streamIndex + 1,
      status: 'running',
      phase: 'idle',
      percent: 0,
      activeDate: null,
      dayTotal: 0,
      dayIndex: 0,
      dayProcessed: 0,
      dayFailed: 0,
      processedDays: 0,
      totalDays: dates.length,
      emptyStreak: 0,
      dates,
      index: 0,
      files: [],
      fileIndex: 0,
      fileBusy: false,
      dayPreparing: false,
      abortController: null,
      ensuredDirs: new Set(),
      message: `Preparing cloud upload for ${year}…`,
      lastProgressMessage: '',
      error: null,
      startedAt: Date.now(),
      updatedAt: Date.now(),
      finishedAt: null,
      stoppedEarly: false,
    }
    job.lastProgressMessage = job.message
    cloudUploadJobs.set(key, job)
    continueCloudUploadJob(job)
    return publicCloudUploadJob(job)
  }
  const job = cloudUploadJobs.get(key)
  if (!job)
    throw new RelayError(404, 'No cloud upload job')
  if (action === 'pause') {
    if (job.status !== 'running')
      return publicCloudUploadJob(job)
    job.status = 'paused'
    job.updatedAt = Date.now()
    if (job.abortController)
      job.abortController.abort()
    const progress = job.dayTotal > 0
      ? `${job.activeDate || ''} · ${Math.max(1, job.dayIndex)}/${job.dayTotal} · uploading`
      : `${job.activeDate || ''} · paused`
    job.message = `Paused — ${progress}`
    return publicCloudUploadJob(job)
  }
  if (job.status !== 'paused')
    return publicCloudUploadJob(job)
  job.status = 'running'
  job.updatedAt = Date.now()
  job.message = job.lastProgressMessage || `Resuming cloud upload…`
  void resumeCloudUploadJob(job)
  return publicCloudUploadJob(job)
}
function archiveJobKey(source, date) {
  return `${source}\u0000${date}`
}

function publicArchiveJob(job) {
  return {
    date: job.date,
    cameraFolder: job.cameraFolder,
    cameraNumber: job.cameraNumber,
    status: job.status,
    phase: job.phase,
    index: job.index,
    total: job.total,
    processed: job.processed,
    failed: job.failed,
    percent: job.percent,
    message: job.message,
    error: job.error,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
  }
}

function getArchiveJob(source, date) {
  const job = archiveJobs.get(archiveJobKey(String(source || '').trim(), String(date || '').trim()))
  return job ? publicArchiveJob(job) : null
}

function updateArchiveJob(job, data) {
  if (!data || typeof data !== 'object')
    return
  const num = value => (value === undefined || value === null ? null : Number(value))
  const total = num(data.total)
  const processed = num(data.processed)
  const index = num(data.index)
  const failed = num(data.failed)
  if (total !== null && Number.isFinite(total))
    job.total = Math.max(0, total)
  if (processed !== null && Number.isFinite(processed))
    job.processed = Math.max(0, processed)
  if (index !== null && Number.isFinite(index))
    job.index = Math.max(0, index)
  if (failed !== null && Number.isFinite(failed))
    job.failed = Math.max(0, failed)
  const phase = typeof data.phase === 'string' ? data.phase : job.phase
  job.phase = phase
  if (job.total > 0)
    job.percent = Math.min(100, Math.max(0, Math.round((job.processed / job.total) * 100)))

  switch (phase) {
    case 'listing':
      job.percent = 0
      job.message = `Searching recordings on camera #${job.cameraNumber}...`
      break
    case 'found':
      job.message = `${job.total} recording${job.total === 1 ? '' : 's'} found`
      break
    case 'downloading':
      job.message = `${data.index ?? job.index}/${job.total} - downloading source file from camera #${job.cameraNumber}`
      break
    case 'transcoding':
      job.message = `${data.index ?? job.index}/${job.total} - transcoding to mp4`
      break
    case 'item-done':
      if (data.skipped)
        job.message = `${data.index ?? job.index}/${job.total} - already exists`
      else if (data.error)
        job.message = `${data.index ?? job.index}/${job.total} - failed`
      break
    case 'done':
      job.percent = 100
      job.message = job.total > 0
        ? `${job.total}/${job.total} - done`
        : 'No recordings found for this day'
      break
    case 'error':
      job.status = 'error'
      job.error = data.error || 'Archive error'
      job.message = job.error
      break
  }
  if (phase === 'item-done' || phase === 'done' || phase === 'error')
    invalidateArchiveCache()
}

function handleArchiveProgressLine(job, line) {
  if (!line.startsWith('PROGRESS:'))
    return
  try {
    updateArchiveJob(job, JSON.parse(line.slice(9)))
  }
  catch {}
}

function killArchiveProcess(proc) {
  if (!proc || proc.exitCode !== null)
    return
  const kill = (signal) => {
    try {
      if (process.platform !== 'win32' && proc.pid)
        process.kill(-proc.pid, signal)
      else
        proc.kill(signal)
    }
    catch {
      try {
        proc.kill(signal)
      }
      catch {}
    }
  }
  kill('SIGTERM')
  const timer = setTimeout(() => {
    if (proc.exitCode === null)
      kill('SIGKILL')
  }, 2000)
  timer.unref?.()
}

function completeArchiveJob(job) {
  if (!job.finishedAt)
    job.finishedAt = Date.now()
  job.proc = null
  invalidateArchiveCache()
  if (archiveActiveJob === job) {
    archiveActiveJob = null
    startNextArchiveJob()
  }
}

function startNextArchiveJob() {
  if (archiveActiveJob)
    return
  while (archiveQueue.length) {
    const nextJob = archiveQueue.shift()
    if (!nextJob || nextJob.status !== 'running' || nextJob.stopRequested)
      continue
    launchArchiveJob(nextJob)
    return
  }
}

function launchArchiveJob(job) {
  archiveActiveJob = job
  job.phase = 'starting'
  job.message = `Starting download for ${job.date}...`
  job.startedAt = Date.now()
  job.finishedAt = null
  job.proc = null

  const args = [
    ARCHIVE_SCRIPT,
    '--start',
    `${job.date} 00:00:00`,
    '--end',
    `${job.date} 23:59:59`,
    '--host',
    job.credentials.host,
    '--user',
    job.credentials.user,
    '--camera',
    String(job.cameraNumber),
  ]
  let proc
  try {
    proc = spawn(PYTHON_BIN, args, {
      cwd: path.join(APP_ROOT, 'python-dvr'),
      env: {
        ...process.env,
        DVR_PASSWORD: job.credentials.password,
        OUTPUT_DIR: RECORDINGS_DIR,
        PYTHONUNBUFFERED: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    })
  }
  catch (err) {
    job.status = 'error'
    job.error = `Failed to start Python: ${err.message}`
    job.message = job.error
    completeArchiveJob(job)
    return
  }
  job.proc = proc

  let stdoutBuf = ''
  let stderrBuf = ''
  proc.stdout.setEncoding('utf8')
  proc.stderr.setEncoding('utf8')
  proc.stdout.on('data', (chunk) => {
    stdoutBuf += chunk
    const lines = stdoutBuf.split(/\r?\n/)
    stdoutBuf = lines.pop() ?? ''
    for (const line of lines)
      handleArchiveProgressLine(job, line)
  })
  proc.stderr.on('data', (chunk) => {
    stderrBuf += chunk
    if (stderrBuf.length > 8000)
      stderrBuf = stderrBuf.slice(-8000)
  })
  proc.on('error', (err) => {
    if (job.finishedAt)
      return
    if (job.stopRequested) {
      job.status = 'stopped'
      job.phase = 'stopped'
      job.message = 'Stopped'
      completeArchiveJob(job)
      return
    }
    job.status = 'error'
    job.error = err.code === 'ENOENT' ? 'python3 not found in the app container' : err.message
    job.message = job.error
    completeArchiveJob(job)
  })
  proc.on('close', (code) => {
    if (stdoutBuf.trim())
      handleArchiveProgressLine(job, stdoutBuf.trim())
    if (job.finishedAt)
      return
    if (job.stopRequested) {
      job.status = 'stopped'
      job.phase = 'stopped'
      job.message = 'Stopped'
      completeArchiveJob(job)
      return
    }
    if (code === 0 && job.status !== 'error') {
      job.status = 'done'
      job.phase = 'done'
      job.percent = 100
      job.message = job.total > 0
        ? `${job.total}/${job.total} - done${job.failed ? ` (${job.failed} failed)` : ''}`
        : 'No recordings found for this day'
    }
    else if (job.status !== 'error') {
      job.status = 'error'
      job.phase = 'error'
      job.error = sanitize(stderrBuf).slice(-500) || `Python exited with code ${code}`
      job.message = job.error
    }
    completeArchiveJob(job)
  })
}

async function stopArchiveDownload(rawSource, rawDate) {
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  const date = typeof rawDate === 'string' ? rawDate.trim() : ''
  const job = archiveJobs.get(archiveJobKey(source, date))
  if (!job)
    return { job: null }
  if (job.status === 'running') {
    job.stopRequested = true
    if (job.proc) {
      job.message = 'Stopping...'
      killArchiveProcess(job.proc)
    }
    else {
      const index = archiveQueue.indexOf(job)
      if (index >= 0)
        archiveQueue.splice(index, 1)
      job.status = 'stopped'
      job.phase = 'stopped'
      job.message = 'Stopped'
      job.finishedAt = Date.now()
      invalidateArchiveCache()
    }
  }
  return { job: publicArchiveJob(job) }
}

async function startArchiveDownload(rawSource, rawDate) {
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  const date = typeof rawDate === 'string' ? rawDate.trim() : ''
  if (!source)
    throw new RelayError(400, 'Select a stream first')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(archiveDateKeyToMs(date)))
    throw new RelayError(400, 'Invalid date')
  const streams = readStoredConfig()?.streams || []
  const streamIndex = streams.findIndex(stream => stream.source === source)
  if (streamIndex < 0)
    throw new RelayError(404, 'Stream not found in config')
  const cameraNumber = streamIndex + 1
  const cameraFolder = cameraFolderForNumber(cameraNumber)
  const key = archiveJobKey(source, date)
  const previous = archiveJobs.get(key)
  if (previous?.status === 'running')
    return { job: publicArchiveJob(previous) }

  for (const [jobKey, job] of archiveJobs) {
    if (job.finishedAt && Date.now() - job.finishedAt > 24 * 60 * 60 * 1000)
      archiveJobs.delete(jobKey)
  }

  const credentials = parseArchiveSourceCredentials(source)
  try {
    await mkdir(RECORDINGS_DIR, { recursive: true })
  }
  catch (err) {
    throw new RelayError(500, `Cannot create recordings directory: ${err.message}`)
  }

  const queued = Boolean(archiveActiveJob)
  if (queued && archiveQueue.length >= ARCHIVE_QUEUE_LIMIT)
    throw new RelayError(429, 'Archive download queue is full')

  const job = {
    source,
    credentials,
    date,
    cameraFolder,
    cameraNumber,
    status: 'running',
    phase: queued ? 'queued' : 'starting',
    index: 0,
    total: 0,
    processed: 0,
    failed: 0,
    percent: 0,
    message: queued ? 'Queued...' : `Starting download for ${date}...`,
    error: null,
    startedAt: Date.now(),
    finishedAt: null,
    proc: null,
    stopRequested: false,
  }
  archiveJobs.set(key, job)
  if (queued) {
    archiveQueue.push(job)
    return { job: publicArchiveJob(job) }
  }
  launchArchiveJob(job)
  return { job: publicArchiveJob(job) }
}

async function getMonitorClips(rawSource, query = {}) {
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  const now = Date.now()
  const { from, to } = parseClipQueryRange(query, now)
  const videos = await scanArchiveVideos(source, from, to)
  const clips = videos
    .filter(video => video.startedAt < to && video.endedAt >= from)
    .map(video => ({
      id: video.id,
      sourceId: video.sourceId,
      startedAt: video.startedAt,
      endedAt: video.endedAt,
      durationMs: video.durationMs,
      sizeBytes: video.sizeBytes,
      status: 'completed',
      hasAudio: video.hasAudio,
      videoUrl: `/api/clips/${video.id}/file`,
    }))
  return { source, from, to, now, clips }
}

async function getCalendarSummary(rawSource, query = {}) {
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  const now = Date.now()
  const rawFrom = Number(query?.from)
  const rawTo = Number(query?.to)
  let from
  let to
  if (Number.isFinite(rawFrom) && Number.isFinite(rawTo) && rawTo > rawFrom) {
    from = Math.floor(rawFrom)
    to = Math.min(Math.floor(rawTo), from + 2 * 365 * 24 * 60 * 60 * 1000)
  }
  else {
    const year = new Date(now).getFullYear()
    from = new Date(year, 0, 1).getTime()
    to = new Date(year + 1, 0, 1).getTime()
  }
  const rawOffset = Number(query?.tzOffset)
  const tzOffset = Number.isFinite(rawOffset) ? Math.min(840, Math.max(-840, Math.round(rawOffset))) : 0
  const offsetMs = tzOffset * 60 * 1000
  const target = query?.target === 'camera' ? 'camera' : query?.target === 'cloud' ? 'cloud' : 'computer'
  const dayKey = dayIndex => new Date(dayIndex * 86400000).toISOString().slice(0, 10)
  if (target === 'camera') {
    const localFrom = new Date(from - offsetMs)
    const localTo = new Date(to - 1 - offsetMs)
    const startKey = formatUtcDateKey(localFrom)
    const endKey = formatUtcDateKey(localTo)
    const year = localFrom.getUTCFullYear()
    const state = getCameraCalendarState(source, startKey, endKey, year)
    const cameraJob = state.job ? publicCameraListJob(state.job) : null
    const pending = Boolean(state.job && (state.job.status === 'running' || state.job.status === 'paused'))
    return {
      source,
      from,
      to,
      tzOffset,
      now,
      target,
      retentionDays: 36500,
      totalClips: state.totalClips,
      totalSizeBytes: state.totalSizeBytes,
      days: state.days,
      pending,
      cameraJob,
    }
  }
  if (target === 'cloud') {
    const localFrom = new Date(from - offsetMs)
    const localTo = new Date(to - 1 - offsetMs)
    const startKey = formatUtcDateKey(localFrom)
    const endKey = formatUtcDateKey(localTo)
    const year = localFrom.getUTCFullYear()
    const cloudRows = source ? readCloudDayCounts(source, startKey, endKey) : []
    const cloudDays = cloudRows.map(row => ({
      date: row.date,
      clipCount: row.count,
      durationMs: 0,
      maxVideo: null,
      maxAudio: null,
    }))
    const totalClips = cloudRows.reduce((sum, row) => sum + row.count, 0)
    let totalSizeBytes = 0
    if (dbStatements && source) {
      try {
        totalSizeBytes = Number(dbStatements.selectCloudSize.get(activityKey(source), startKey, endKey)?.total) || 0
      }
      catch {}
    }
    const job = getCloudUploadJob(source, year)
    return {
      source,
      from,
      to,
      tzOffset,
      now,
      target,
      retentionDays: 36500,
      totalClips,
      totalSizeBytes,
      days: cloudDays,
      uploadJob: job ? publicCloudUploadJob(job) : null,
    }
  }
  const days = new Map()
  const ensureDay = (key) => {
    let entry = days.get(key)
    if (!entry) {
      entry = { date: key, clipCount: 0, durationMs: 0, maxVideo: null, maxAudio: null }
      days.set(key, entry)
    }
    return entry
  }
  let totalClips = 0
  let totalSizeBytes = 0
  const videos = await scanArchiveVideos(source, from, to)
  for (const video of videos) {
    if (video.startedAt < from || video.startedAt >= to)
      continue
    const dayIndex = Math.floor((video.startedAt - offsetMs) / 86400000)
    const entry = ensureDay(dayKey(dayIndex))
    entry.clipCount++
    entry.durationMs += video.durationMs
    totalClips++
    totalSizeBytes += Number(video.sizeBytes) || 0
  }
  if (dbStatements) {
    const sourceId = source ? activityKey(source) : null
    const activityRows = source
      ? dbStatements.selectActivityDayMaxSource.all(offsetMs, sourceId, from, to)
      : dbStatements.selectActivityDayMaxAll.all(offsetMs, from, to)
    for (const row of activityRows) {
      const entry = ensureDay(dayKey(row.day_index))
      if (row.video !== null && row.video !== undefined)
        entry.maxVideo = Math.max(entry.maxVideo ?? -Infinity, row.video)
      if (row.audio !== null && row.audio !== undefined)
        entry.maxAudio = Math.max(entry.maxAudio ?? -Infinity, row.audio)
    }
  }
  const computerYear = new Date(from - offsetMs).getUTCFullYear()
  const computerJob = getComputerDownloadJob(source, computerYear)
  return {
    source,
    from,
    to,
    tzOffset,
    now,
    target,
    retentionDays: 36500,
    totalClips,
    totalSizeBytes,
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    downloadJob: computerJob ? publicComputerDownloadJob(computerJob) : null,
  }
}

function timeKeyFromRecordingFolder(folderName) {
  const match = /^(\d{2})-(\d{2})-(\d{2})/.exec(String(folderName || ''))
  return match ? `${match[1]}:${match[2]}:${match[3]}` : ''
}

async function deleteCloudVideos(source, fromKey, toKey) {
  if (!source)
    throw new RelayError(400, 'Select a stream first')
  if (!dbStatements)
    return 0
  const wd = getWebdavConfig()
  const sourceId = activityKey(source)
  const rows = dbStatements.selectCloudFilesRange.all(sourceId, fromKey, toKey) || []
  if (!rows.length)
    return 0
  const dirs = new Set()
  for (const row of rows) {
    const slash = String(row.relative_path || '').lastIndexOf('/')
    if (slash > 0)
      dirs.add(row.relative_path.slice(0, slash))
  }
  for (const dir of dirs) {
    const res = await webdavRawRequest(webdavUrlFor(wd, dir, true), {
      method: 'DELETE',
      headers: { Authorization: webdavAuthHeader(wd) },
    })
    if (res.status === 404)
      continue
    if (res.status === 401 || res.status === 403)
      throw new RelayError(502, `WebDAV DELETE HTTP ${res.status}`)
    if (!(res.status >= 200 && res.status < 300))
      throw new RelayError(502, `WebDAV DELETE HTTP ${res.status}`)
  }
  dbStatements.deleteCloudFilesRange.run(sourceId, fromKey, toKey)
  return rows.filter(row => String(row.relative_path || '').endsWith('/video.mp4')).length
}

async function getEvents(rawSource, query = {}) {
  const source = typeof rawSource === 'string' ? rawSource.trim() : ''
  const now = Date.now()
  const { from, to } = parseClipQueryRange(query, now)
  const dateKey = typeof query?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.date)
    ? query.date
    : formatUtcDateKey(new Date(from))
  const cameraInfo = source ? resolveArchiveCameras(source)[0] || null : null
  const sourceId = cameraInfo?.sourceId || (source ? activityKey(source) : '')
  const sourceLabel = cameraInfo?.label || 'Stream'
  const cameraFolder = cameraInfo?.folder || ''
  const entries = new Map()

  const ensureEntry = (key, defaults = {}) => {
    let entry = entries.get(key)
    if (!entry) {
      entry = {
        key,
        startedAt: Number(defaults.startedAt) || 0,
        endedAt: Number(defaults.endedAt) || 0,
        durationMs: Math.max(0, Number(defaults.durationMs) || 0),
        sizeBytes: Math.max(0, Number(defaults.sizeBytes) || 0),
        sources: new Set(),
        local: null,
        hasAudio: false,
        thumbnailUrl: null,
        videoUrl: '',
        clipId: `remote-${Buffer.from(key).toString('base64url')}`,
      }
      entries.set(key, entry)
    }
    return entry
  }

  if (dbStatements && source) {
    try {
      const cameraRows = dbStatements.selectCameraRecordingsByDate.all(activityKey(source), dateKey) || []
      for (const row of cameraRows) {
        const key = `${dateKey}T${row.time_key}`
        const entry = ensureEntry(key, {
          startedAt: row.started_at,
          endedAt: row.ended_at,
          durationMs: row.duration_ms,
          sizeBytes: row.size_bytes,
        })
        entry.sources.add('camera')
        if (!entry.startedAt)
          entry.startedAt = Number(row.started_at) || 0
        if (!entry.endedAt)
          entry.endedAt = Number(row.ended_at) || entry.startedAt
        if (!entry.durationMs)
          entry.durationMs = Math.max(0, Number(row.duration_ms) || 0)
        if (!entry.sizeBytes)
          entry.sizeBytes = Math.max(0, Number(row.size_bytes) || 0)
      }
    }
    catch {}
    try {
      const cloudRows = dbStatements.selectCloudVideosByDate.all(activityKey(source), dateKey) || []
      for (const row of cloudRows) {
        const timeKey = timeKeyFromRecordingFolder(row.recording)
        const fallbackStart = parseArchiveRecordingStart(dateKey, row.recording)
        const startedAt = Number.isFinite(fallbackStart) ? fallbackStart : archiveDateKeyToMs(dateKey)
        const key = timeKey ? `${dateKey}T${timeKey}` : `cloud-${row.recording}`
        const entry = ensureEntry(key, {
          startedAt,
          endedAt: startedAt,
          durationMs: 0,
          sizeBytes: row.size_bytes,
        })
        entry.sources.add('cloud')
        if (!entry.sizeBytes)
          entry.sizeBytes = Math.max(0, Number(row.size_bytes) || 0)
      }
    }
    catch {}
  }

  const videos = await scanArchiveVideos(source, from, to)
  for (const video of videos) {
    if (video.startedAt < from || video.startedAt >= to)
      continue
    const parts = String(video.relativePath || '').split('/')
    const folderName = parts.length >= 3 ? parts[2] : ''
    const timeKey = timeKeyFromRecordingFolder(folderName)
    const key = timeKey ? `${dateKey}T${timeKey}` : `local-${video.id}`
    const entry = ensureEntry(key, {
      startedAt: video.startedAt,
      endedAt: video.endedAt,
      durationMs: video.durationMs,
      sizeBytes: video.sizeBytes,
    })
    entry.sources.add('computer')
    entry.local = video
    entry.startedAt = video.startedAt
    entry.endedAt = video.endedAt
    entry.durationMs = video.durationMs
    entry.sizeBytes = video.sizeBytes
    entry.hasAudio = Boolean(video.hasAudio)
    entry.thumbnailUrl = video.thumbnailUrl
    entry.videoUrl = `/api/clips/${video.id}/file`
    entry.clipId = video.id
  }

  const sourceOrder = ['camera', 'computer', 'cloud']
  const events = [...entries.values()]
    .map(entry => ({
      id: `clip-${entry.key}`,
      type: 'video',
      clipId: entry.clipId,
      sourceId,
      sourceLabel,
      cameraFolder,
      startedAt: entry.startedAt,
      endedAt: entry.endedAt,
      durationMs: entry.durationMs,
      sizeBytes: entry.sizeBytes,
      status: 'completed',
      hasAudio: entry.hasAudio,
      thumbnailUrl: entry.thumbnailUrl,
      videoUrl: entry.videoUrl,
      sources: sourceOrder.filter(name => entry.sources.has(name)),
    }))
    .sort((a, b) => b.startedAt - a.startedAt)
  return { source, from, to, now, date: dateKey, events }
}

async function getFileSize(file) {
  try {
    return (await stat(file)).size
  }
  catch {
    return 0
  }
}

async function getStorageStats() {
  const dbBytes = await getFileSize(ACTIVITY_DB_FILE)
    + await getFileSize(`${ACTIVITY_DB_FILE}-wal`)
    + await getFileSize(`${ACTIVITY_DB_FILE}-shm`)
  let disk = null
  try {
    const info = await statfs(DATA_DIR)
    const blockSize = Number(info.bsize)
    const totalBytes = Number(info.blocks) * blockSize
    const freeBytes = Number(info.bavail) * blockSize
    disk = {
      totalBytes,
      freeBytes,
      usedBytes: Math.max(0, totalBytes - freeBytes),
    }
  }
  catch {}
  const videos = await scanArchiveVideos('', null, null)
  const clipCount = videos.length
  const clipBytes = videos.reduce((sum, video) => sum + (video.sizeBytes || 0), 0)
  let oldestAt = null
  let newestAt = null
  for (const video of videos) {
    oldestAt = oldestAt === null ? video.startedAt : Math.min(oldestAt, video.startedAt)
    newestAt = newestAt === null ? video.startedAt : Math.max(newestAt, video.startedAt)
  }
  return {
    disk,
    database: {
      bytes: dbBytes,
      rows: {
        activity: Number(dbStatements.countActivity.get()?.count || 0),
        sources: Number(dbStatements.countSources.get()?.count || 0),
        clips: Number(dbStatements.countClips.get()?.count || 0),
      },
    },
    clips: {
      count: clipCount,
      sizeBytes: clipBytes,
      recording: 0,
      oldestAt,
      newestAt,
    },
    limits: {
      retentionDays: clipSettings.clipRetentionDays,
      storageLimitGb: clipSettings.clipStorageLimitGb,
      threshold: clipSettings.clipThreshold,
      releaseThreshold: clipSettings.clipReleaseThreshold,
    },
  }
}

export async function stopAllMonitors() {
  monitorsStopping = true
  activeSourceIds.clear()
  for (const monitor of monitors.values()) {
    monitor.stopping = true
    if (monitor.restartTimer) {
      clearTimeout(monitor.restartTimer)
      monitor.restartTimer = null
    }
    if (monitor.proc && monitor.proc.exitCode === null)
      killQuietly(monitor.proc)
    monitor.proc = null
  }
  if (activityFlushTimer) {
    clearInterval(activityFlushTimer)
    activityFlushTimer = null
  }
  if (activityMaintenanceTimer) {
    clearInterval(activityMaintenanceTimer)
    activityMaintenanceTimer = null
  }
  flushActivity()
  if (db) {
    try {
      db.close()
    }
    catch {}
    db = null
    dbStatements = null
  }
}

export function killAllMonitorsSync() {
  monitorsStopping = true
  activeSourceIds.clear()
  for (const monitor of monitors.values()) {
    monitor.stopping = true
    if (monitor.restartTimer)
      clearTimeout(monitor.restartTimer)
    killQuietly(monitor.proc)
  }
}

monitorReady = initMonitorStorage().catch((err) => {
  console.error('[monitor] init failed:', err.status ? err.message : err)
})

export async function stopAllStreams() {
  await Promise.all([...streams.keys()].map(id => stopStream(id)))
  await stopAllMonitors()
}

export function killAllStreamsSync() {
  for (const stream of streams.values()) {
    stream.stopping = true
    if (stream.idleTimer)
      clearInterval(stream.idleTimer)
    killQuietly(stream.proc)
  }
  streams.clear()
  killAllMonitorsSync()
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
      throw new RelayError(413, 'Request body too large')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  }
  catch {
    throw new RelayError(400, 'Invalid JSON in request body')
  }
}

function generateArchiveThumbnail(filePath) {
  return new Promise((resolve) => {
    let proc
    try {
      proc = spawn(FFMPEG, [
        '-hide_banner',
        '-loglevel',
        'error',
        '-ss',
        '0.5',
        '-i',
        filePath,
        '-frames:v',
        '1',
        '-vf',
        `scale='min(320,iw)':-2`,
        '-q:v',
        '4',
        '-f',
        'image2pipe',
        '-vcodec',
        'mjpeg',
        'pipe:1',
      ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    }
    catch {
      resolve(null)
      return
    }
    const chunks = []
    let done = false
    let timer = null
    const finish = (value) => {
      if (done)
        return
      done = true
      if (timer)
        clearTimeout(timer)
      resolve(value)
    }
    timer = setTimeout(() => {
      if (proc.exitCode === null)
        killQuietly(proc)
      finish(null)
    }, 10_000)
    timer.unref?.()
    proc.stdout.on('data', chunk => chunks.push(chunk))
    proc.on('error', () => finish(null))
    proc.on('close', (code) => {
      if (code !== 0) {
        finish(null)
        return
      }
      const data = Buffer.concat(chunks)
      finish(data.length ? data : null)
    })
  })
}

function serveTranscodedClip(req, res, filePath) {
  return new Promise((resolve) => {
    let info = null
    stat(filePath).then((value) => {
      info = value
    }).catch(() => {}).then(() => {
      if (!info || !info.isFile()) {
        sendJson(res, 404, { error: 'Clip not found' })
        resolve()
        return
      }
      let proc
      try {
        proc = spawn(FFMPEG, [
          '-hide_banner',
          '-loglevel',
          'error',
          '-i',
          filePath,
          '-map',
          '0:v:0',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-pix_fmt',
          'yuv420p',
          '-movflags',
          'frag_keyframe+empty_moov+default_base_moof',
          '-f',
          'mp4',
          'pipe:1',
        ], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
      }
      catch (err) {
        sendJson(res, 500, { error: `Failed to start ffmpeg: ${err.message}` })
        resolve()
        return
      }
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Cache-Control': 'no-store',
        ...CORS_HEADERS,
      })
      if (req.method === 'HEAD') {
        killQuietly(proc)
        res.end()
        resolve()
        return
      }
      req.on('close', () => {
        if (proc.exitCode === null)
          killQuietly(proc)
      })
      proc.stdout.on('error', () => {})
      proc.on('error', () => endQuietly(res))
      proc.on('close', () => {
        if (!res.writableEnded)
          endQuietly(res)
        resolve()
      })
      proc.stdout.pipe(res)
    })
  })
}

async function serveClipFile(req, res, filePath) {
  let info
  try {
    info = await stat(filePath)
    if (!info.isFile())
      info = null
  }
  catch {}
  if (!info) {
    sendJson(res, 404, { error: 'Clip file not found' })
    return
  }
  const total = info.size
  const headers = {
    'Content-Type': 'video/mp4',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    ...CORS_HEADERS,
  }
  const range = req.headers.range
  if (typeof range === 'string' && range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
    let start = 0
    let end = total - 1
    let valid = Boolean(match)
    if (match) {
      if (match[1] === '' && match[2] !== '') {
        const suffix = Number(match[2])
        if (Number.isFinite(suffix) && suffix > 0) {
          start = Math.max(0, total - suffix)
          end = total - 1
        }
        else {
          valid = false
        }
      }
      else if (match[1] !== '') {
        start = Number(match[1])
        end = match[2] === '' ? total - 1 : Math.min(total - 1, Number(match[2]))
        if (!Number.isFinite(end) || end < start || start >= total)
          valid = false
      }
      else {
        valid = false
      }
    }
    if (!valid || total <= 0) {
      res.writeHead(416, {
        ...headers,
        'Content-Range': `bytes */${total}`,
      })
      res.end()
      return
    }
    res.writeHead(206, {
      ...headers,
      'Content-Length': end - start + 1,
      'Content-Range': `bytes ${start}-${end}/${total}`,
    })
    if (req.method === 'HEAD') {
      res.end()
      return
    }
    createReadStream(filePath, { start, end })
      .on('error', () => endQuietly(res))
      .pipe(res)
    return
  }
  res.writeHead(200, {
    ...headers,
    'Content-Length': total,
  })
  if (req.method === 'HEAD') {
    res.end()
    return
  }
  createReadStream(filePath)
    .on('error', () => endQuietly(res))
    .pipe(res)
}

/**
 * Handles /api/* and /hls/*. Returns true if the request was handled by the relay.
 */
export async function handleRelayRequest(req, res) {
  const parsedUrl = new URL(req.url || '/', 'http://localhost')
  const { pathname } = parsedUrl
  if (!pathname.startsWith('/api/') && !pathname.startsWith('/hls/'))
    return false

  const method = req.method || 'GET'
  if (method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS)
    res.end()
    return true
  }

  if (pathname === '/api/health' && method === 'GET') {
    sendJson(res, 200, { ok: true, streams: streams.size, monitors: monitors.size })
    return true
  }

  if (pathname === '/api/config' && method === 'GET') {
    await monitorReady
    sendJson(res, 200, getAppConfigResponse())
    return true
  }

  if (pathname === '/api/config' && (method === 'PUT' || method === 'POST')) {
    const body = await readJsonBody(req, 64 * 1024)
    await monitorReady
    sendJson(res, 200, await saveAppConfig(body))
    return true
  }

  if (pathname === '/api/monitor/config' && method === 'GET') {
    await monitorReady
    sendJson(res, 200, {
      sources: monitorSourceList.map(entry => entry.source),
      entries: monitorSourceList,
      active: monitors.size,
      max: MONITOR_MAX_STREAMS,
    })
    return true
  }

  if (pathname === '/api/monitor/config' && method === 'POST') {
    const body = await readJsonBody(req)
    sendJson(res, 200, await applyMonitorConfig(body?.sources))
    return true
  }

  if (pathname === '/api/monitor/control' && method === 'POST') {
    const body = await readJsonBody(req)
    await monitorReady
    sendJson(res, 200, await setMonitorUserStopped(body?.source, body?.action))
    return true
  }

  if (pathname === '/api/activity' && method === 'POST') {
    const body = await readJsonBody(req)
    await monitorReady
    sendJson(res, 200, getMonitorActivity(body?.source, body))
    return true
  }

  if (pathname === '/api/archive/download' && method === 'POST') {
    const body = await readJsonBody(req)
    await monitorReady
    sendJson(res, 200, await startArchiveDownload(body?.source, body?.date))
    return true
  }

  if (pathname === '/api/archive/stop' && method === 'POST') {
    const body = await readJsonBody(req)
    await monitorReady
    sendJson(res, 200, await stopArchiveDownload(body?.source, body?.date))
    return true
  }

  if (pathname === '/api/archive/status' && method === 'GET') {
    await monitorReady
    const source = parsedUrl.searchParams.get('source') || ''
    const date = parsedUrl.searchParams.get('date') || ''
    sendJson(res, 200, { job: getArchiveJob(source, date) })
    return true
  }

  if (pathname === '/api/archive/camera/control' && method === 'POST') {
    const body = await readJsonBody(req)
    await monitorReady
    sendJson(res, 200, { job: controlCameraListJob(body?.source, body?.year, body?.action, body?.today) })
    return true
  }

  if (pathname === '/api/archive/computer/control' && method === 'POST') {
    const body = await readJsonBody(req)
    await monitorReady
    sendJson(res, 200, { job: controlComputerDownloadJob(body?.source, body?.year, body?.action, body?.today) })
    return true
  }

  if (pathname === '/api/archive/cloud/control' && method === 'POST') {
    const body = await readJsonBody(req)
    await monitorReady
    sendJson(res, 200, { job: controlCloudUploadJob(body?.source, body?.year, body?.action, body?.today) })
    return true
  }

  if (pathname === '/api/archive/jobs' && method === 'POST') {
    const body = await readJsonBody(req)
    await monitorReady
    sendJson(res, 200, getArchiveJobsStatus(body?.source, body?.year))
    return true
  }

  if (pathname === '/api/clips' && method === 'POST') {
    const body = await readJsonBody(req)
    await monitorReady
    sendJson(res, 200, await getMonitorClips(body?.source, body))
    return true
  }

  if (pathname === '/api/clips/delete' && method === 'POST') {
    const body = await readJsonBody(req)
    await monitorReady
    const rawFrom = Number(body?.from)
    const rawTo = Number(body?.to)
    if (!Number.isFinite(rawFrom) || !Number.isFinite(rawTo) || rawTo <= rawFrom)
      throw new RelayError(400, 'Invalid period')
    const source = typeof body?.source === 'string' ? body.source.trim() : ''
    if (body?.target === 'cloud') {
      const fromKey = typeof body?.fromKey === 'string' ? body.fromKey : ''
      const toKey = typeof body?.toKey === 'string' ? body.toKey : ''
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fromKey) || !/^\d{4}-\d{2}-\d{2}$/.test(toKey) || fromKey > toKey)
        throw new RelayError(400, 'Invalid period')
      const deleted = await deleteCloudVideos(source, fromKey, toKey)
      sendJson(res, 200, { ok: true, deleted })
      return true
    }
    const deleted = await deleteArchiveVideos(source, rawFrom, rawTo)
    sendJson(res, 200, { ok: true, deleted })
    return true
  }

  const clipMatch = pathname.match(/^\/api\/clips\/([\w-]+)$/)
  if (clipMatch && method === 'DELETE') {
    await monitorReady
    const deleted = await deleteArchiveVideoById(clipMatch[1])
    if (!deleted) {
      sendJson(res, 404, { error: 'Clip not found' })
      return true
    }
    sendJson(res, 200, { ok: true })
    return true
  }

  if (pathname === '/api/calendar' && method === 'POST') {
    const body = await readJsonBody(req)
    await monitorReady
    sendJson(res, 200, await getCalendarSummary(body?.source, body))
    return true
  }

  if (pathname === '/api/events' && method === 'POST') {
    const body = await readJsonBody(req)
    await monitorReady
    sendJson(res, 200, await getEvents(body?.source, body))
    return true
  }

  const clipFileMatch = pathname.match(/^\/api\/clips\/([\w-]+)\/file$/)
  if (clipFileMatch && (method === 'GET' || method === 'HEAD')) {
    await monitorReady
    const relativePath = archiveRelativePathFromId(clipFileMatch[1])
    const filePath = relativePath ? archiveFilePathFromRelative(relativePath) : null
    if (!filePath) {
      sendJson(res, 404, { error: 'Clip not found' })
      return true
    }
    if (parsedUrl.searchParams.get('transcode') === '1')
      await serveTranscodedClip(req, res, filePath)
    else
      await serveClipFile(req, res, filePath)
    return true
  }

  const clipThumbMatch = pathname.match(/^\/api\/clips\/([\w-]+)\/thumb$/)
  if (clipThumbMatch && (method === 'GET' || method === 'HEAD')) {
    await monitorReady
    const id = clipThumbMatch[1]
    const relativePath = archiveRelativePathFromId(id)
    const filePath = relativePath ? archiveFilePathFromRelative(relativePath) : null
    if (!filePath) {
      sendJson(res, 404, { error: 'Thumbnail not found' })
      return true
    }
    const thumbPath = path.join(path.dirname(filePath), 'thumb.jpg')
    let data = null
    try {
      const info = await stat(thumbPath)
      if (info.isFile() && info.size > 0)
        data = await readFile(thumbPath)
    }
    catch {}
    if (!data)
      data = archiveThumbnailCache.get(id) || null
    if (!data) {
      data = await generateArchiveThumbnail(filePath)
      if (data) {
        archiveThumbnailCache.set(id, data)
        if (archiveThumbnailCache.size > 200)
          archiveThumbnailCache.delete(archiveThumbnailCache.keys().next().value)
      }
    }
    if (!data) {
      sendJson(res, 404, { error: 'Thumbnail not found' })
      return true
    }
    res.writeHead(200, {
      'Content-Type': 'image/jpeg',
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
      ...CORS_HEADERS,
    })
    res.end(method === 'HEAD' ? undefined : data)
    return true
  }

  if (pathname === '/api/stats' && method === 'GET') {
    await monitorReady
    sendJson(res, 200, await getStorageStats())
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
      sendJson(res, 404, { error: 'Stream not found' })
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

  sendJson(res, 404, { error: 'Not found' })
  return true
}

/**
 * Connect-compatible middleware: (req, res, next).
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
      sendJson(res, 500, { error: 'Internal relay error' })
    })
}
