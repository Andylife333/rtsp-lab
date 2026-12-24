<script setup lang="ts">
import {
  DEFAULT_CLIP_HOLD_SEC,
  DEFAULT_CLIP_MIN_SEC,
  DEFAULT_CLIP_PRE_ROLL_SEC,
  DEFAULT_CLIP_RELEASE_THRESHOLD,
  DEFAULT_CLIP_RETENTION_DAYS,
  DEFAULT_CLIP_STORAGE_LIMIT_GB,
  DEFAULT_CLIP_THRESHOLD,
  DEFAULT_SENDER_MAIL_CONFIG,
  DEFAULT_SENSITIVITY,
  DEFAULT_SOUND_THRESHOLD,
  MAX_CLIP_HOLD_SEC,
  MAX_CLIP_MIN_SEC,
  MAX_CLIP_PRE_ROLL_SEC,
  MAX_CLIP_RETENTION_DAYS,
  MAX_CLIP_STORAGE_LIMIT_GB,
  MAX_SENSITIVITY,
  MIN_SENSITIVITY,
} from '~/stores/storage'

defineOptions({
  name: 'OptionsPage',
})

useHead({
  title: 'Options — rtsp-lab',
})

const store = useStorageStore()

const draft = reactive({
  sensitivity: DEFAULT_SENSITIVITY,
  soundThreshold: DEFAULT_SOUND_THRESHOLD,
  clipThreshold: DEFAULT_CLIP_THRESHOLD,
  clipReleaseThreshold: DEFAULT_CLIP_RELEASE_THRESHOLD,
  clipHoldSec: DEFAULT_CLIP_HOLD_SEC,
  clipMinSec: DEFAULT_CLIP_MIN_SEC,
  clipPreRollSec: DEFAULT_CLIP_PRE_ROLL_SEC,
  clipRetentionDays: DEFAULT_CLIP_RETENTION_DAYS,
  clipStorageLimitGb: DEFAULT_CLIP_STORAGE_LIMIT_GB,
})

const senderDraft = reactive({
  enabled: DEFAULT_SENDER_MAIL_CONFIG.enabled,
  smtpHost: DEFAULT_SENDER_MAIL_CONFIG.smtpHost,
  smtpPort: DEFAULT_SENDER_MAIL_CONFIG.smtpPort,
  secure: DEFAULT_SENDER_MAIL_CONFIG.secure,
  username: DEFAULT_SENDER_MAIL_CONFIG.username,
  password: DEFAULT_SENDER_MAIL_CONFIG.password,
  from: DEFAULT_SENDER_MAIL_CONFIG.from,
})

const normalizedSenderMail = computed(() => {
  const port = Number(senderDraft.smtpPort)
  return {
    enabled: senderDraft.enabled,
    smtpHost: senderDraft.smtpHost.trim(),
    smtpPort: Number.isFinite(port) ? Math.min(65535, Math.max(1, Math.round(port))) : 587,
    secure: senderDraft.secure,
    username: senderDraft.username.trim(),
    password: senderDraft.password,
    from: senderDraft.from.trim(),
  }
})

const senderMailChanged = computed(() => JSON.stringify(normalizedSenderMail.value) !== JSON.stringify(store.data.senderMail))

function readDraft() {
  draft.sensitivity = store.data.sensitivity
  draft.soundThreshold = store.data.soundThreshold
  draft.clipThreshold = store.data.clipThreshold
  draft.clipReleaseThreshold = store.data.clipReleaseThreshold
  draft.clipHoldSec = store.data.clipHoldSec
  draft.clipMinSec = store.data.clipMinSec
  draft.clipPreRollSec = store.data.clipPreRollSec
  draft.clipRetentionDays = store.data.clipRetentionDays
  draft.clipStorageLimitGb = store.data.clipStorageLimitGb
  Object.assign(senderDraft, store.data.senderMail)
}

const hasChanges = computed(() =>
  draft.sensitivity !== store.data.sensitivity
  || draft.soundThreshold !== store.data.soundThreshold
  || draft.clipThreshold !== store.data.clipThreshold
  || draft.clipReleaseThreshold !== store.data.clipReleaseThreshold
  || draft.clipHoldSec !== store.data.clipHoldSec
  || draft.clipMinSec !== store.data.clipMinSec
  || draft.clipPreRollSec !== store.data.clipPreRollSec
  || draft.clipRetentionDays !== store.data.clipRetentionDays
  || draft.clipStorageLimitGb !== store.data.clipStorageLimitGb
  || senderMailChanged.value,
)

function clampDraft(value: number | string, min: number, max: number) {
  const n = Number(value)
  if (!Number.isFinite(n))
    return min
  return Math.min(max, Math.max(min, Math.round(n)))
}

const sensitivity = computed({
  get: () => draft.sensitivity,
  set: (value: number | string) => {
    draft.sensitivity = clampDraft(value, MIN_SENSITIVITY, MAX_SENSITIVITY)
  },
})

const soundThreshold = computed({
  get: () => draft.soundThreshold,
  set: (value: number | string) => {
    draft.soundThreshold = clampDraft(value, MIN_SENSITIVITY, MAX_SENSITIVITY)
  },
})

const clipThreshold = computed({
  get: () => draft.clipThreshold,
  set: (value: number | string) => {
    draft.clipThreshold = clampDraft(value, MIN_SENSITIVITY, MAX_SENSITIVITY)
    if (draft.clipReleaseThreshold > draft.clipThreshold)
      draft.clipReleaseThreshold = draft.clipThreshold
  },
})

const clipReleaseThreshold = computed({
  get: () => draft.clipReleaseThreshold,
  set: (value: number | string) => {
    draft.clipReleaseThreshold = Math.min(draft.clipThreshold, clampDraft(value, 0, 100))
  },
})

const clipHoldSec = computed({
  get: () => draft.clipHoldSec,
  set: (value: number | string) => {
    draft.clipHoldSec = clampDraft(value, 0, MAX_CLIP_HOLD_SEC)
  },
})

const clipMinSec = computed({
  get: () => draft.clipMinSec,
  set: (value: number | string) => {
    draft.clipMinSec = clampDraft(value, 0, MAX_CLIP_MIN_SEC)
  },
})

const clipPreRollSec = computed({
  get: () => draft.clipPreRollSec,
  set: (value: number | string) => {
    draft.clipPreRollSec = clampDraft(value, 0, MAX_CLIP_PRE_ROLL_SEC)
  },
})

const clipRetentionDays = computed({
  get: () => draft.clipRetentionDays,
  set: (value: number | string) => {
    draft.clipRetentionDays = clampDraft(value, 1, MAX_CLIP_RETENTION_DAYS)
  },
})

const clipStorageLimitGb = computed({
  get: () => draft.clipStorageLimitGb,
  set: (value: number | string) => {
    draft.clipStorageLimitGb = clampDraft(value, 1, MAX_CLIP_STORAGE_LIMIT_GB)
  },
})

function resetSensitivity() {
  draft.sensitivity = DEFAULT_SENSITIVITY
}

function resetSoundThreshold() {
  draft.soundThreshold = DEFAULT_SOUND_THRESHOLD
}

function resetClipThreshold() {
  draft.clipThreshold = DEFAULT_CLIP_THRESHOLD
  if (draft.clipReleaseThreshold > draft.clipThreshold)
    draft.clipReleaseThreshold = draft.clipThreshold
}

function resetClipReleaseThreshold() {
  draft.clipReleaseThreshold = Math.min(DEFAULT_CLIP_RELEASE_THRESHOLD, draft.clipThreshold)
}

function resetClipHoldSec() {
  draft.clipHoldSec = DEFAULT_CLIP_HOLD_SEC
}

function resetClipMinSec() {
  draft.clipMinSec = DEFAULT_CLIP_MIN_SEC
}

function resetClipPreRollSec() {
  draft.clipPreRollSec = DEFAULT_CLIP_PRE_ROLL_SEC
}

function resetClipRetentionDays() {
  draft.clipRetentionDays = DEFAULT_CLIP_RETENTION_DAYS
}

function resetClipStorageLimitGb() {
  draft.clipStorageLimitGb = DEFAULT_CLIP_STORAGE_LIMIT_GB
}

function saveOptions() {
  store.setData({
    streams: store.data.streams,
    sensitivity: draft.sensitivity,
    soundThreshold: draft.soundThreshold,
    clipThreshold: draft.clipThreshold,
    clipReleaseThreshold: draft.clipReleaseThreshold,
    clipHoldSec: draft.clipHoldSec,
    clipMinSec: draft.clipMinSec,
    clipPreRollSec: draft.clipPreRollSec,
    clipRetentionDays: draft.clipRetentionDays,
    clipStorageLimitGb: draft.clipStorageLimitGb,
    endpoints: store.data.endpoints,
    senderMail: normalizedSenderMail.value,
  })
  readDraft()
}

watch(
  () => [
    store.data.sensitivity,
    store.data.soundThreshold,
    store.data.clipThreshold,
    store.data.clipReleaseThreshold,
    store.data.clipHoldSec,
    store.data.clipMinSec,
    store.data.clipPreRollSec,
    store.data.clipRetentionDays,
    store.data.clipStorageLimitGb,
    JSON.stringify(store.data.senderMail),
  ],
  () => {
    if (!hasChanges.value)
      readDraft()
  },
)

onMounted(() => {
  store.hydrate()
  readDraft()
})
</script>

<template>
  <div class="mx-auto max-w-2xl p-6">
    <h1 class="text-lg font-medium">
      Options
    </h1>

    <section class="mt-4 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="sensitivity" class="font-medium">
          Motion sensitivity threshold
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ sensitivity }}%</span>
      </div>

      <input
        id="sensitivity"
        v-model="sensitivity"
        type="range"
        :min="MIN_SENSITIVITY"
        :max="MAX_SENSITIVITY"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>{{ MIN_SENSITIVITY }}% — more sensitive</span>
        <span>{{ MAX_SENSITIVITY }}% — less sensitive</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        Frame activity is the share of pixels that visibly change between frames. Scores at or above this threshold
        are highlighted as motion on the Main timeline. The value is saved to the storage JSON as
        <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">sensitivity</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetSensitivity"
      >
        Reset to default ({{ DEFAULT_SENSITIVITY }}%)
      </button>
    </section>

    <section class="mt-4 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="sound-threshold" class="font-medium">
          Sound threshold
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ soundThreshold }}%</span>
      </div>

      <input
        id="sound-threshold"
        v-model="soundThreshold"
        type="range"
        :min="MIN_SENSITIVITY"
        :max="MAX_SENSITIVITY"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>{{ MIN_SENSITIVITY }}% — quieter sounds count</span>
        <span>{{ MAX_SENSITIVITY }}% — only loud sounds count</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        Sound level is measured once per second from the audio track: 0% is the silence floor (−60 dBFS) and 100% is
        full scale (0 dBFS). Scores at or above this threshold are highlighted as sound on the Main timeline. The value
        is saved to the storage JSON as
        <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">soundThreshold</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetSoundThreshold"
      >
        Reset to default ({{ DEFAULT_SOUND_THRESHOLD }}%)
      </button>
    </section>

    <h2 class="mt-6 text-base font-medium">
      Clip recording
    </h2>

    <section class="mt-3 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="clip-threshold" class="font-medium">
          Recording start threshold
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ clipThreshold }}%</span>
      </div>

      <input
        id="clip-threshold"
        v-model="clipThreshold"
        type="range"
        :min="MIN_SENSITIVITY"
        :max="MAX_SENSITIVITY"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>{{ MIN_SENSITIVITY }}% — record almost any motion</span>
        <span>{{ MAX_SENSITIVITY }}% — only strong motion</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        A background recording starts when video activity reaches this threshold. The cropped area (or the whole
        frame when no crop is set) is saved as an MP4 clip; audio is included when it is turned on for the stream.
        Saved as <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">clipThreshold</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetClipThreshold"
      >
        Reset to default ({{ DEFAULT_CLIP_THRESHOLD }}%)
      </button>
    </section>

    <section class="mt-4 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="clip-release-threshold" class="font-medium">
          Recording stop threshold
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ clipReleaseThreshold }}%</span>
      </div>

      <input
        id="clip-release-threshold"
        v-model="clipReleaseThreshold"
        type="range"
        :min="0"
        :max="clipThreshold"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>0% — stop only on full calm</span>
        <span>{{ clipThreshold }}% — cannot exceed start threshold</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        Once activity drops below this threshold the hold timer starts; the clip is closed when the timer runs out.
        This lower stop threshold gives recording its hysteresis. Saved as
        <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">clipReleaseThreshold</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetClipReleaseThreshold"
      >
        Reset to default ({{ DEFAULT_CLIP_RELEASE_THRESHOLD }}%)
      </button>
    </section>

    <section class="mt-4 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="clip-hold-sec" class="font-medium">
          Hold recording after drop
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ clipHoldSec }} s</span>
      </div>

      <input
        id="clip-hold-sec"
        v-model="clipHoldSec"
        type="range"
        min="0"
        :max="MAX_CLIP_HOLD_SEC"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>0 s — stop right at the drop</span>
        <span>{{ MAX_CLIP_HOLD_SEC }} s</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        How long the current clip keeps recording after activity falls below the stop threshold. If activity rises
        again during this time, the same clip continues. Saved as
        <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">clipHoldSec</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetClipHoldSec"
      >
        Reset to default ({{ DEFAULT_CLIP_HOLD_SEC }} s)
      </button>
    </section>

    <section class="mt-4 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="clip-pre-roll-sec" class="font-medium">
          Pre-roll before trigger
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ clipPreRollSec }} s</span>
      </div>

      <input
        id="clip-pre-roll-sec"
        v-model="clipPreRollSec"
        type="range"
        min="0"
        :max="MAX_CLIP_PRE_ROLL_SEC"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>0 s — start at the trigger</span>
        <span>{{ MAX_CLIP_PRE_ROLL_SEC }} s (in-RAM buffer)</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        The relay continuously keeps the last 20 seconds of the stream in RAM (as 2-second segments in tmpfs).
        When recording starts, this many seconds before the trigger are included in the saved clip so the beginning
        of the motion is not cut off. Saved as
        <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">clipPreRollSec</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetClipPreRollSec"
      >
        Reset to default ({{ DEFAULT_CLIP_PRE_ROLL_SEC }} s)
      </button>
    </section>

    <section class="mt-4 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="clip-min-sec" class="font-medium">
          Minimum clip duration
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ clipMinSec }} s</span>
      </div>

      <input
        id="clip-min-sec"
        v-model="clipMinSec"
        type="range"
        min="0"
        :max="MAX_CLIP_MIN_SEC"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>0 s — keep every clip</span>
        <span>{{ MAX_CLIP_MIN_SEC }} s</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        Clips shorter than this are discarded together with their files and timeline marks. Saved as
        <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">clipMinSec</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetClipMinSec"
      >
        Reset to default ({{ DEFAULT_CLIP_MIN_SEC }} s)
      </button>
    </section>

    <h2 class="mt-6 text-base font-medium">
      Clip storage
    </h2>

    <section class="mt-3 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="clip-retention-days" class="font-medium">
          Clip retention
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ clipRetentionDays }} days</span>
      </div>

      <input
        id="clip-retention-days"
        v-model="clipRetentionDays"
        type="range"
        min="1"
        :max="MAX_CLIP_RETENTION_DAYS"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>1 day</span>
        <span>{{ MAX_CLIP_RETENTION_DAYS }} days</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        Clips older than this are deleted automatically (metadata and files). One value applies to all streams.
        Saved as <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">clipRetentionDays</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetClipRetentionDays"
      >
        Reset to default ({{ DEFAULT_CLIP_RETENTION_DAYS }} days)
      </button>
    </section>

    <section class="mt-4 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-baseline justify-between gap-2">
        <label for="clip-storage-limit" class="font-medium">
          Clip storage limit
        </label>
        <span class="text-teal-600 font-medium font-mono dark:text-teal-400">{{ clipStorageLimitGb }} GB</span>
      </div>

      <input
        id="clip-storage-limit"
        v-model="clipStorageLimitGb"
        type="range"
        min="1"
        :max="MAX_CLIP_STORAGE_LIMIT_GB"
        step="1"
        class="mt-3 w-full cursor-pointer accent-teal-600"
      >

      <div class="mt-1 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
        <span>1 GB</span>
        <span>{{ MAX_CLIP_STORAGE_LIMIT_GB }} GB</span>
      </div>

      <p class="mt-3 text-gray-600 dark:text-gray-300">
        Total size limit for clip files; when it is exceeded, the oldest clips are removed until the folder fits.
        Saved as <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">clipStorageLimitGb</code>.
      </p>

      <button
        type="button"
        class="mt-3 cursor-pointer border border-gray-300 rounded px-3 py-1 text-xs dark:border-gray-600 hover:bg-gray-500/10"
        @click="resetClipStorageLimitGb"
      >
        Reset to default ({{ DEFAULT_CLIP_STORAGE_LIMIT_GB }} GB)
      </button>
    </section>

    <section class="mt-4 border border-gray-200 rounded p-4 text-sm dark:border-gray-700">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="font-medium">
          Sender mail
        </h2>
        <label class="inline-flex cursor-pointer items-center gap-2 text-xs">
          <input v-model="senderDraft.enabled" type="checkbox" class="cursor-pointer accent-teal-600">
          Enabled
        </label>
      </div>
      <p class="mt-1 text-xs text-gray-500 dark:text-gray-400">
        Outgoing mail settings (SMTP server and sender). Notification recipients are configured on the Endpoints page.
        Saved in the config JSON as <code class="rounded bg-gray-500/10 px-1 text-xs font-mono">senderMail</code>.
      </p>

      <div class="mt-4 space-y-3">
        <div class="flex flex-wrap gap-3">
          <label class="min-w-0 flex-1">
            <span class="text-xs text-gray-500 dark:text-gray-400">SMTP host</span>
            <input
              v-model="senderDraft.smtpHost"
              type="text"
              placeholder="smtp.example.com"
              spellcheck="false"
              autocomplete="off"
              class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600 placeholder-gray-400"
            >
          </label>
          <label class="w-32 shrink-0">
            <span class="text-xs text-gray-500 dark:text-gray-400">SMTP port</span>
            <input
              v-model.number="senderDraft.smtpPort"
              type="number"
              min="1"
              max="65535"
              class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600"
            >
          </label>
        </div>

        <label class="inline-flex cursor-pointer items-center gap-2 text-xs">
          <input v-model="senderDraft.secure" type="checkbox" class="cursor-pointer accent-teal-600">
          Use TLS/SSL (SMTPS, usually port 465)
        </label>

        <div class="flex flex-wrap gap-3">
          <label class="min-w-0 flex-1">
            <span class="text-xs text-gray-500 dark:text-gray-400">Username</span>
            <input
              v-model="senderDraft.username"
              type="text"
              autocomplete="off"
              spellcheck="false"
              class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600"
            >
          </label>
          <label class="min-w-0 flex-1">
            <span class="text-xs text-gray-500 dark:text-gray-400">Password</span>
            <input
              v-model="senderDraft.password"
              type="password"
              autocomplete="new-password"
              class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600"
            >
          </label>
        </div>

        <label class="block">
          <span class="text-xs text-gray-500 dark:text-gray-400">From</span>
          <input
            v-model="senderDraft.from"
            type="email"
            placeholder="rtsp-lab@example.com"
            autocomplete="off"
            spellcheck="false"
            class="mt-1 w-full border border-gray-300 rounded bg-transparent px-3 py-2 text-sm outline-none dark:border-gray-700 focus:border-teal-600 placeholder-gray-400"
          >
        </label>
      </div>
    </section>

    <div class="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-gray-200 pt-4 dark:border-gray-700">
      <span v-if="hasChanges" class="text-xs text-amber-600 dark:text-amber-400">Unsaved changes</span>
      <button
        type="button"
        class="cursor-pointer rounded bg-teal-600 px-4 py-1.5 text-sm text-white font-medium disabled:cursor-default hover:bg-teal-700 disabled:opacity-40"
        :disabled="!hasChanges"
        @click="saveOptions"
      >
        Save
      </button>
    </div>
  </div>
</template>

<route lang="yaml">
name: Options
</route>
