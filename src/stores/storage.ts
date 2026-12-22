import { defineStore } from 'pinia'

/** Crop area for the home page slider: frame fractions 0..1 */
export interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

export interface StreamConfig {
  source: string
  quality: string
  /** 'on' | 'off' — whether to include the audio track in HLS */
  audio: string
  /** Crop area (for the slider) or null — show the whole frame */
  crop: CropRect | null
}

export const DEFAULT_SENSITIVITY = 10
export const DEFAULT_SOUND_THRESHOLD = 30
export const MIN_SENSITIVITY = 1
export const MAX_SENSITIVITY = 100

function round4(value: number) {
  return Math.round(value * 10000) / 10000
}

function clampSensitivity(value: number) {
  if (!Number.isFinite(value))
    return DEFAULT_SENSITIVITY
  return Math.min(MAX_SENSITIVITY, Math.max(MIN_SENSITIVITY, Math.round(value)))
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
}

export const STORAGE_LS_KEY = 'rtsp-lab:storage'

export function createEmptyStorage(): StorageData {
  return { streams: [], sensitivity: DEFAULT_SENSITIVITY, soundThreshold: DEFAULT_SOUND_THRESHOLD }
}

/**
 * Validates and normalizes storage data from localStorage.
 * Old records without audio get audio: 'on'; old records with a "key" field
 * (before sensitivity existed) get the default sensitivity, and records without
 * soundThreshold get the default sound threshold.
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
      if (s.quality !== undefined && typeof s.quality !== 'string')
        return { data: null, error: `streams[${i}].quality must be a string` }
      if (s.audio !== undefined && typeof s.audio !== 'string')
        return { data: null, error: `streams[${i}].audio must be a string ("on" or "off")` }
      streams.push({
        source: s.source,
        quality: typeof s.quality === 'string' ? s.quality : '',
        audio: typeof s.audio === 'string' && s.audio.trim().toLowerCase() === 'off' ? 'off' : 'on',
        crop: parseCrop(s.crop),
      })
    }
  }

  if (raw.sensitivity !== undefined && (typeof raw.sensitivity !== 'number' || !Number.isFinite(raw.sensitivity)))
    return { data: null, error: 'The "sensitivity" field must be a number between 1 and 100' }
  if (raw.soundThreshold !== undefined && (typeof raw.soundThreshold !== 'number' || !Number.isFinite(raw.soundThreshold)))
    return { data: null, error: 'The "soundThreshold" field must be a number between 1 and 100' }

  return {
    data: {
      streams,
      sensitivity: typeof raw.sensitivity === 'number' ? clampSensitivity(raw.sensitivity) : DEFAULT_SENSITIVITY,
      soundThreshold: typeof raw.soundThreshold === 'number' ? clampSensitivity(raw.soundThreshold) : DEFAULT_SOUND_THRESHOLD,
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
    data.value = {
      streams: next.streams.map(s => ({ source: s.source, quality: s.quality, audio: s.audio, crop: copyCrop(s.crop) })),
      sensitivity: clampSensitivity(next.sensitivity),
      soundThreshold: clampSensitivity(next.soundThreshold),
    }
  }

  function addStream(stream: StreamConfig): number {
    data.value.streams.push({ source: stream.source, quality: stream.quality, audio: stream.audio, crop: copyCrop(stream.crop) })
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

  return { data, hasLocalData, hydrate, setData, addStream, removeStream, setSensitivity, setSoundThreshold }
})
