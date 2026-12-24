import { defineStore } from 'pinia'

/** Crop area for the home page slider: frame fractions 0..1 */
export interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

export interface StreamConfig {
  /** Optional display title (max 150 characters) */
  title: string
  source: string
  quality: string
  /** 'on' | 'off' — whether to include the audio track in HLS */
  audio: string
  /** Crop area (for the slider) or null — show the whole frame */
  crop: CropRect | null
}

export const MAX_STREAM_TITLE_LENGTH = 150

export function normalizeStreamTitle(value: unknown) {
  return typeof value === 'string' ? value.trim().slice(0, MAX_STREAM_TITLE_LENGTH) : ''
}

export const DEFAULT_SENSITIVITY = 10
export const DEFAULT_SOUND_THRESHOLD = 30
export const MIN_SENSITIVITY = 1
export const MAX_SENSITIVITY = 100

export const DEFAULT_CLIP_THRESHOLD = 60
export const DEFAULT_CLIP_RELEASE_THRESHOLD = 40
export const DEFAULT_CLIP_HOLD_SEC = 5
export const DEFAULT_CLIP_MIN_SEC = 3
export const DEFAULT_CLIP_PRE_ROLL_SEC = 5
export const DEFAULT_CLIP_RETENTION_DAYS = 30
export const DEFAULT_CLIP_STORAGE_LIMIT_GB = 30
export const MAX_CLIP_HOLD_SEC = 120
export const MAX_CLIP_MIN_SEC = 60
export const MAX_CLIP_PRE_ROLL_SEC = 20
export const MAX_CLIP_RETENTION_DAYS = 365
export const MAX_CLIP_STORAGE_LIMIT_GB = 1000

export interface WebdavEndpoint {
  type: 'webdav'
  enabled: boolean
  url: string
  username: string
  password: string
  remotePath: string
}

export interface EmailEndpoint {
  type: 'email'
  email: string
}

export type EndpointConfig = WebdavEndpoint | EmailEndpoint

export interface SenderMailConfig {
  enabled: boolean
  smtpHost: string
  smtpPort: number
  secure: boolean
  username: string
  password: string
  from: string
}

export const DEFAULT_WEBDAV_ENDPOINT: WebdavEndpoint = {
  type: 'webdav',
  enabled: false,
  url: '',
  username: '',
  password: '',
  remotePath: '',
}

export const DEFAULT_EMAIL_ENDPOINT: EmailEndpoint = {
  type: 'email',
  email: '',
}

export const DEFAULT_SENDER_MAIL_CONFIG: SenderMailConfig = {
  enabled: false,
  smtpHost: '',
  smtpPort: 587,
  secure: false,
  username: '',
  password: '',
  from: '',
}

function copyWebdavEndpoint(value?: Partial<WebdavEndpoint>): WebdavEndpoint {
  return {
    type: 'webdav',
    enabled: value?.enabled === true,
    url: typeof value?.url === 'string' ? value.url.trim() : '',
    username: typeof value?.username === 'string' ? value.username.trim() : '',
    password: typeof value?.password === 'string' ? value.password : '',
    remotePath: typeof value?.remotePath === 'string' ? value.remotePath.trim() : '',
  }
}

function copyEmailEndpoint(value?: Partial<EmailEndpoint>): EmailEndpoint {
  return {
    type: 'email',
    email: typeof value?.email === 'string' ? value.email.trim() : '',
  }
}

function copySenderMail(value?: Partial<SenderMailConfig>): SenderMailConfig {
  return {
    enabled: value?.enabled === true,
    smtpHost: typeof value?.smtpHost === 'string' ? value.smtpHost.trim() : '',
    smtpPort: clampInt(Number(value?.smtpPort), 587, 1, 65535),
    secure: value?.secure === true,
    username: typeof value?.username === 'string' ? value.username.trim() : '',
    password: typeof value?.password === 'string' ? value.password : '',
    from: typeof value?.from === 'string' ? value.from.trim() : '',
  }
}

function defaultEndpoints(): EndpointConfig[] {
  return [copyWebdavEndpoint(DEFAULT_WEBDAV_ENDPOINT), copyEmailEndpoint(DEFAULT_EMAIL_ENDPOINT)]
}

function normalizeEndpointList(
  rawList: unknown,
  legacyWebdav?: unknown,
  legacyEmail?: Record<string, unknown>,
): EndpointConfig[] {
  let webdav: WebdavEndpoint | null = null
  let email: EmailEndpoint | null = null
  if (Array.isArray(rawList)) {
    for (const item of rawList) {
      if (!item || typeof item !== 'object' || Array.isArray(item))
        continue
      const record = item as Record<string, unknown>
      if (record.type === 'webdav' && !webdav)
        webdav = copyWebdavEndpoint(record as Partial<WebdavEndpoint>)
      else if (record.type === 'email' && !email)
        email = copyEmailEndpoint(record as Partial<EmailEndpoint>)
    }
  }
  if (!webdav) {
    const legacy = legacyWebdav && typeof legacyWebdav === 'object' && !Array.isArray(legacyWebdav)
      ? legacyWebdav as Partial<WebdavEndpoint>
      : DEFAULT_WEBDAV_ENDPOINT
    webdav = copyWebdavEndpoint(legacy)
  }
  if (!email) {
    const legacyTo = legacyEmail && typeof legacyEmail.to === 'string' ? legacyEmail.to : ''
    email = copyEmailEndpoint({ email: legacyTo })
  }
  return [webdav, email]
}

function round4(value: number) {
  return Math.round(value * 10000) / 10000
}

function clampSensitivity(value: number) {
  if (!Number.isFinite(value))
    return DEFAULT_SENSITIVITY
  return Math.min(MAX_SENSITIVITY, Math.max(MIN_SENSITIVITY, Math.round(value)))
}

function clampInt(value: number, fallback: number, min: number, max: number) {
  if (!Number.isFinite(value))
    return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

function clampReleaseThreshold(value: number, startThreshold: number) {
  if (!Number.isFinite(value))
    return Math.min(DEFAULT_CLIP_RELEASE_THRESHOLD, startThreshold)
  return Math.min(startThreshold, Math.max(0, Math.round(value)))
}

function parseCrop(value: unknown): CropRect | null {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return null
  const c = value as Record<string, unknown>
  const x = Number(c.x)
  const y = Number(c.y)
  const w = Number(c.w)
  const h = Number(c.h)
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0)
    return null
  const cx = Math.min(1, Math.max(0, x))
  const cy = Math.min(1, Math.max(0, y))
  const cw = Math.min(w, 1 - cx)
  const ch = Math.min(h, 1 - cy)
  if (cw <= 0 || ch <= 0)
    return null
  return { x: round4(cx), y: round4(cy), w: round4(cw), h: round4(ch) }
}

function copyCrop(crop: CropRect | null | undefined): CropRect | null {
  return crop ? { x: crop.x, y: crop.y, w: crop.w, h: crop.h } : null
}

export interface StorageData {
  streams: StreamConfig[]
  /** Video activity threshold in percent (1..100): scores at or above it are highlighted as motion */
  sensitivity: number
  /** Sound level threshold in percent (1..100): scores at or above it are highlighted as sound */
  soundThreshold: number
  /** Video activity threshold in percent (1..100) that starts clip recording */
  clipThreshold: number
  /** Video activity threshold in percent (0..100) below which recording may stop */
  clipReleaseThreshold: number
  /** Seconds to keep recording below clipReleaseThreshold before stopping */
  clipHoldSec: number
  /** Clips shorter than this many seconds are discarded */
  clipMinSec: number
  /** Seconds of pre-roll kept before the trigger (from the in-RAM ring buffer) */
  clipPreRollSec: number
  /** Days to keep clip files */
  clipRetentionDays: number
  /** Total clip storage limit in GB; oldest clips are removed first */
  clipStorageLimitGb: number
  /** Notification/cloud endpoints (WebDAV, Email, ...) */
  endpoints: EndpointConfig[]
  /** Outgoing mail sender settings (SMTP) */
  senderMail: SenderMailConfig
}

export const STORAGE_LS_KEY = 'rtsp-lab:storage'

export function createEmptyStorage(): StorageData {
  return {
    streams: [],
    sensitivity: DEFAULT_SENSITIVITY,
    soundThreshold: DEFAULT_SOUND_THRESHOLD,
    clipThreshold: DEFAULT_CLIP_THRESHOLD,
    clipReleaseThreshold: DEFAULT_CLIP_RELEASE_THRESHOLD,
    clipHoldSec: DEFAULT_CLIP_HOLD_SEC,
    clipMinSec: DEFAULT_CLIP_MIN_SEC,
    clipPreRollSec: DEFAULT_CLIP_PRE_ROLL_SEC,
    clipRetentionDays: DEFAULT_CLIP_RETENTION_DAYS,
    clipStorageLimitGb: DEFAULT_CLIP_STORAGE_LIMIT_GB,
    endpoints: defaultEndpoints(),
    senderMail: copySenderMail(DEFAULT_SENDER_MAIL_CONFIG),
  }
}

/**
 * Validates and normalizes storage data from localStorage.
 * Old records without audio get audio: 'on'; old records with a "key" field
 * (before sensitivity existed) get the default sensitivity, records without
 * soundThreshold or clip settings get their default values.
 */
export function parseStorage(value: unknown): { data: StorageData | null, error: string | null } {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { data: null, error: 'Expected a JSON object like { "streams": [ ... ], "sensitivity": 10, "soundThreshold": 30 }' }

  const raw = value as Record<string, unknown>
  const streams: StreamConfig[] = []

  if (raw.streams !== undefined) {
    if (!Array.isArray(raw.streams))
      return { data: null, error: 'The "streams" field must be an array' }

    for (const [i, item] of raw.streams.entries()) {
      if (!item || typeof item !== 'object' || Array.isArray(item))
        return { data: null, error: `streams[${i}] must be an object like { "source": "...", "quality": "...", "audio": "on", "crop": null }` }
      const s = item as Record<string, unknown>
      if (typeof s.source !== 'string')
        return { data: null, error: `streams[${i}].source must be a string` }
      if (s.title !== undefined && typeof s.title !== 'string')
        return { data: null, error: `streams[${i}].title must be a string (max ${MAX_STREAM_TITLE_LENGTH} characters)` }
      if (s.quality !== undefined && typeof s.quality !== 'string')
        return { data: null, error: `streams[${i}].quality must be a string` }
      if (s.audio !== undefined && typeof s.audio !== 'string')
        return { data: null, error: `streams[${i}].audio must be a string ("on" or "off")` }
      streams.push({
        title: normalizeStreamTitle(s.title),
        source: s.source,
        quality: typeof s.quality === 'string' ? s.quality : '',
        audio: typeof s.audio === 'string' && s.audio.trim().toLowerCase() === 'off' ? 'off' : 'on',
        crop: parseCrop(s.crop),
      })
    }
  }

  const numericKeys = [
    'sensitivity',
    'soundThreshold',
    'clipThreshold',
    'clipReleaseThreshold',
    'clipHoldSec',
    'clipMinSec',
    'clipPreRollSec',
    'clipRetentionDays',
    'clipStorageLimitGb',
  ] as const
  for (const key of numericKeys) {
    if (raw[key] !== undefined && (typeof raw[key] !== 'number' || !Number.isFinite(raw[key])))
      return { data: null, error: `The "${key}" field must be a number` }
  }
  if (raw.endpoints !== undefined && !Array.isArray(raw.endpoints))
    return { data: null, error: 'The "endpoints" field must be an array' }
  if (raw.senderMail !== undefined && (!raw.senderMail || typeof raw.senderMail !== 'object' || Array.isArray(raw.senderMail)))
    return { data: null, error: 'The "senderMail" field must be an object' }
  const legacyEmailRaw = raw.email && typeof raw.email === 'object' && !Array.isArray(raw.email)
    ? raw.email as Record<string, unknown>
    : {}
  const senderMailRaw = raw.senderMail && typeof raw.senderMail === 'object' && !Array.isArray(raw.senderMail)
    ? raw.senderMail as Record<string, unknown>
    : legacyEmailRaw
  if (senderMailRaw.smtpPort !== undefined && (typeof senderMailRaw.smtpPort !== 'number' || !Number.isFinite(senderMailRaw.smtpPort)))
    return { data: null, error: 'The "senderMail.smtpPort" field must be a number' }

  const sensitivity = typeof raw.sensitivity === 'number' ? clampSensitivity(raw.sensitivity) : DEFAULT_SENSITIVITY
  const soundThreshold = typeof raw.soundThreshold === 'number' ? clampSensitivity(raw.soundThreshold) : DEFAULT_SOUND_THRESHOLD
  const clipThreshold = typeof raw.clipThreshold === 'number'
    ? clampSensitivity(raw.clipThreshold)
    : DEFAULT_CLIP_THRESHOLD
  const clipReleaseThreshold = clampReleaseThreshold(
    typeof raw.clipReleaseThreshold === 'number' ? raw.clipReleaseThreshold : DEFAULT_CLIP_RELEASE_THRESHOLD,
    clipThreshold,
  )

  return {
    data: {
      streams,
      sensitivity,
      soundThreshold,
      clipThreshold,
      clipReleaseThreshold,
      clipHoldSec: typeof raw.clipHoldSec === 'number'
        ? clampInt(raw.clipHoldSec, DEFAULT_CLIP_HOLD_SEC, 0, MAX_CLIP_HOLD_SEC)
        : DEFAULT_CLIP_HOLD_SEC,
      clipMinSec: typeof raw.clipMinSec === 'number'
        ? clampInt(raw.clipMinSec, DEFAULT_CLIP_MIN_SEC, 0, MAX_CLIP_MIN_SEC)
        : DEFAULT_CLIP_MIN_SEC,
      clipPreRollSec: typeof raw.clipPreRollSec === 'number'
        ? clampInt(raw.clipPreRollSec, DEFAULT_CLIP_PRE_ROLL_SEC, 0, MAX_CLIP_PRE_ROLL_SEC)
        : DEFAULT_CLIP_PRE_ROLL_SEC,
      clipRetentionDays: typeof raw.clipRetentionDays === 'number'
        ? clampInt(raw.clipRetentionDays, DEFAULT_CLIP_RETENTION_DAYS, 1, MAX_CLIP_RETENTION_DAYS)
        : DEFAULT_CLIP_RETENTION_DAYS,
      clipStorageLimitGb: typeof raw.clipStorageLimitGb === 'number'
        ? clampInt(raw.clipStorageLimitGb, DEFAULT_CLIP_STORAGE_LIMIT_GB, 1, MAX_CLIP_STORAGE_LIMIT_GB)
        : DEFAULT_CLIP_STORAGE_LIMIT_GB,
      endpoints: normalizeEndpointList(raw.endpoints, raw.webdav, legacyEmailRaw),
      senderMail: copySenderMail(senderMailRaw as Partial<SenderMailConfig>),
    },
    error: null,
  }
}

export const useStorageStore = defineStore('storage', () => {
  const data = ref<StorageData>(createEmptyStorage())
  /** Whether saved data was found in localStorage when hydrated */
  const hasLocalData = ref(false)

  let hydrated = false
  let canPersist = false

  function persist() {
    if (!canPersist || typeof window === 'undefined')
      return
    try {
      window.localStorage.setItem(STORAGE_LS_KEY, JSON.stringify(data.value))
    }
    catch {}
  }

  watch(data, persist, { deep: true })

  /** Loads data from localStorage (call in onMounted to keep SSG hydration intact) */
  function hydrate() {
    if (hydrated)
      return
    hydrated = true
    if (typeof window === 'undefined')
      return
    try {
      const raw = window.localStorage.getItem(STORAGE_LS_KEY)
      if (raw) {
        hasLocalData.value = true
        const parsed = parseStorage(JSON.parse(raw))
        if (parsed.data)
          data.value = parsed.data
      }
    }
    catch {}
    canPersist = true
  }

  function setData(next: StorageData) {
    const clipThreshold = clampSensitivity(next.clipThreshold)
    data.value = {
      streams: next.streams.map(s => ({ title: normalizeStreamTitle(s.title), source: s.source, quality: s.quality, audio: s.audio, crop: copyCrop(s.crop) })),
      sensitivity: clampSensitivity(next.sensitivity),
      soundThreshold: clampSensitivity(next.soundThreshold),
      clipThreshold,
      clipReleaseThreshold: clampReleaseThreshold(next.clipReleaseThreshold, clipThreshold),
      clipHoldSec: clampInt(next.clipHoldSec, DEFAULT_CLIP_HOLD_SEC, 0, MAX_CLIP_HOLD_SEC),
      clipMinSec: clampInt(next.clipMinSec, DEFAULT_CLIP_MIN_SEC, 0, MAX_CLIP_MIN_SEC),
      clipPreRollSec: clampInt(next.clipPreRollSec, DEFAULT_CLIP_PRE_ROLL_SEC, 0, MAX_CLIP_PRE_ROLL_SEC),
      clipRetentionDays: clampInt(next.clipRetentionDays, DEFAULT_CLIP_RETENTION_DAYS, 1, MAX_CLIP_RETENTION_DAYS),
      clipStorageLimitGb: clampInt(next.clipStorageLimitGb, DEFAULT_CLIP_STORAGE_LIMIT_GB, 1, MAX_CLIP_STORAGE_LIMIT_GB),
      endpoints: normalizeEndpointList(next.endpoints ?? []),
      senderMail: copySenderMail(next.senderMail),
    }
  }

  function addStream(stream: StreamConfig): number {
    data.value.streams.push({
      title: normalizeStreamTitle(stream.title),
      source: stream.source,
      quality: stream.quality,
      audio: stream.audio,
      crop: copyCrop(stream.crop),
    })
    return data.value.streams.length - 1
  }

  function removeStream(index: number) {
    if (index >= 0 && index < data.value.streams.length)
      data.value.streams.splice(index, 1)
  }

  function setSensitivity(value: number) {
    data.value.sensitivity = clampSensitivity(value)
  }

  function setSoundThreshold(value: number) {
    data.value.soundThreshold = clampSensitivity(value)
  }

  function setClipThreshold(value: number) {
    const next = clampSensitivity(value)
    data.value.clipThreshold = next
    if (data.value.clipReleaseThreshold > next)
      data.value.clipReleaseThreshold = next
  }

  function setClipReleaseThreshold(value: number) {
    data.value.clipReleaseThreshold = clampReleaseThreshold(value, data.value.clipThreshold)
  }

  function setClipHoldSec(value: number) {
    data.value.clipHoldSec = clampInt(value, DEFAULT_CLIP_HOLD_SEC, 0, MAX_CLIP_HOLD_SEC)
  }

  function setClipMinSec(value: number) {
    data.value.clipMinSec = clampInt(value, DEFAULT_CLIP_MIN_SEC, 0, MAX_CLIP_MIN_SEC)
  }

  function setClipPreRollSec(value: number) {
    data.value.clipPreRollSec = clampInt(value, DEFAULT_CLIP_PRE_ROLL_SEC, 0, MAX_CLIP_PRE_ROLL_SEC)
  }

  function setClipRetentionDays(value: number) {
    data.value.clipRetentionDays = clampInt(value, DEFAULT_CLIP_RETENTION_DAYS, 1, MAX_CLIP_RETENTION_DAYS)
  }

  function setClipStorageLimitGb(value: number) {
    data.value.clipStorageLimitGb = clampInt(value, DEFAULT_CLIP_STORAGE_LIMIT_GB, 1, MAX_CLIP_STORAGE_LIMIT_GB)
  }

  function setEndpoints(value: EndpointConfig[]) {
    data.value.endpoints = normalizeEndpointList(value)
  }

  function setSenderMail(value: SenderMailConfig) {
    data.value.senderMail = copySenderMail(value)
  }

  return {
    data,
    hasLocalData,
    hydrate,
    setData,
    addStream,
    removeStream,
    setSensitivity,
    setSoundThreshold,
    setClipThreshold,
    setClipReleaseThreshold,
    setClipHoldSec,
    setClipMinSec,
    setClipPreRollSec,
    setClipRetentionDays,
    setClipStorageLimitGb,
    setEndpoints,
    setSenderMail,
  }
})
