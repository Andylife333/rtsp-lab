<script setup lang="ts">
import {
  DEFAULT_SENDER_MAIL_CONFIG,
  DEFAULT_SENSITIVITY,
  DEFAULT_SOUND_THRESHOLD,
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
  Object.assign(senderDraft, store.data.senderMail)
}

const hasChanges = computed(() =>
  draft.sensitivity !== store.data.sensitivity
  || draft.soundThreshold !== store.data.soundThreshold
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

function resetSensitivity() {
  draft.sensitivity = DEFAULT_SENSITIVITY
}

function resetSoundThreshold() {
  draft.soundThreshold = DEFAULT_SOUND_THRESHOLD
}

function saveOptions() {
  store.setData({
    streams: store.data.streams,
    sensitivity: draft.sensitivity,
    soundThreshold: draft.soundThreshold,
    clipThreshold: store.data.clipThreshold,
    clipReleaseThreshold: store.data.clipReleaseThreshold,
    clipHoldSec: store.data.clipHoldSec,
    clipMinSec: store.data.clipMinSec,
    clipPreRollSec: store.data.clipPreRollSec,
    clipRetentionDays: store.data.clipRetentionDays,
    clipStorageLimitGb: store.data.clipStorageLimitGb,
    endpoints: store.data.endpoints,
    senderMail: normalizedSenderMail.value,
  })
  readDraft()
}

watch(
  () => [
    store.data.sensitivity,
    store.data.soundThreshold,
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
