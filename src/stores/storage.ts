import { defineStore } from 'pinia'

/** Область кадрирования для слайдера на главной: доли кадра 0..1 */
export interface CropRect {
  x: number
  y: number
  w: number
  h: number
}

export interface StreamConfig {
  source: string
  quality: string
  /** 'on' | 'off' — включать ли звуковую дорожку в HLS */
  audio: string
  /** Область кадрирования (для слайдера) или null — показывать кадр целиком */
  crop: CropRect | null
}

function round4(value: number) {
  return Math.round(value * 10000) / 10000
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
  key: string
}

export const STORAGE_LS_KEY = 'rtsp-lab:storage'

export function createEmptyStorage(): StorageData {
  return { streams: [], key: 'none' }
}

/**
 * Проверяет и нормализует данные хранилища из localStorage.
 * Старые записи без audio получают audio: 'on'.
 */
export function parseStorage(value: unknown): { data: StorageData | null, error: string | null } {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { data: null, error: 'Ожидается JSON-объект вида { "streams": [ ... ], "key": "none" }' }

  const raw = value as Record<string, unknown>
  const streams: StreamConfig[] = []

  if (raw.streams !== undefined) {
    if (!Array.isArray(raw.streams))
      return { data: null, error: 'Поле "streams" должно быть массивом' }

    for (const [i, item] of raw.streams.entries()) {
      if (!item || typeof item !== 'object' || Array.isArray(item))
        return { data: null, error: `streams[${i}] должен быть объектом вида { "source": "...", "quality": "...", "audio": "on", "crop": null }` }
      const s = item as Record<string, unknown>
      if (typeof s.source !== 'string')
        return { data: null, error: `streams[${i}].source должен быть строкой` }
      if (s.quality !== undefined && typeof s.quality !== 'string')
        return { data: null, error: `streams[${i}].quality должен быть строкой` }
      if (s.audio !== undefined && typeof s.audio !== 'string')
        return { data: null, error: `streams[${i}].audio должен быть строкой ("on" или "off")` }
      streams.push({
        source: s.source,
        quality: typeof s.quality === 'string' ? s.quality : '',
        audio: typeof s.audio === 'string' && s.audio.trim().toLowerCase() === 'off' ? 'off' : 'on',
        crop: parseCrop(s.crop),
      })
    }
  }

  if (raw.key !== undefined && typeof raw.key !== 'string')
    return { data: null, error: 'Поле "key" должно быть строкой' }

  return {
    data: { streams, key: typeof raw.key === 'string' ? raw.key : 'none' },
    error: null,
  }
}

export const useStorageStore = defineStore('storage', () => {
  const data = ref<StorageData>(createEmptyStorage())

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

  /** Загружает данные из localStorage (вызывать в onMounted, чтобы не ломать гидрацию SSG) */
  function hydrate() {
    if (hydrated)
      return
    hydrated = true
    if (typeof window === 'undefined')
      return
    try {
      const raw = window.localStorage.getItem(STORAGE_LS_KEY)
      if (raw) {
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
      key: next.key,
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

  return { data, hydrate, setData, addStream, removeStream }
})
